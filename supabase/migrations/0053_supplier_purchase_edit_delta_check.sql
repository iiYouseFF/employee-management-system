-- 0053_supplier_purchase_edit_delta_check.sql
-- Fix: editing a supplier purchase failed when any of its received stock had
-- already been sold/consumed, because the edit reversed the FULL old receipt
-- quantity and required current on-hand >= old qty.
--
-- Real case: purchase qty 65, sold 10 (on_hand 55) -> editing the purchase
-- (e.g. adding another product) raised "لا يمكن تعديل الفاتورة..." since 55 < 65.
--
-- Change: on edit, compute per-product net delta (new_base_qty - old_base_qty).
-- Only block when a product is REDUCED by more than what is currently on hand
-- (on_hand < reduction). Pure additions, unchanged quantities, metadata edits,
-- and line re-pricing pass. The existing reversal+reinsert mechanism is kept.
--
-- Additive/idempotent: CREATE OR REPLACE FUNCTION only; no data rewrite.
-- Rollback: re-apply the save_supplier_purchase definition from 0051.

CREATE OR REPLACE FUNCTION public.save_supplier_purchase(p_purchase jsonb, p_lines jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_owner_id      uuid := public.get_manager_id();
  v_purchase_id   uuid;
  v_supplier_id   uuid;
  v_purchase_date date;
  v_payment_type  text;
  v_invoice_no    text;
  v_notes         text;
  v_line          jsonb;
  v_movement_ids  uuid[];
  v_movement_id   uuid;
  v_movement      public.stock_movements%ROWTYPE;
  v_product_id    uuid;
  v_qty           numeric(14,4);
  v_unit_cost     numeric(14,2);
  v_sold_unit_type text;
  v_unit_label    text;
  v_conversion    numeric(14,4);
  v_base_qty      numeric(14,4);
  v_available     numeric(14,4);
  v_product_name  text;
  v_old_totals    jsonb := '{}'::jsonb;
  v_new_totals    jsonb := '{}'::jsonb;
  v_resolved_lines jsonb := '[]'::jsonb;
  v_old_qty       numeric(14,4);
  v_new_qty       numeric(14,4);
  v_reduction     numeric(14,4);
  v_pid_text      text;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'يجب إضافة صنف واحد على الأقل لفاتورة المشتريات';
  END IF;

  v_supplier_id   := NULLIF(p_purchase->>'supplier_id', '')::uuid;
  v_purchase_date := COALESCE(NULLIF(p_purchase->>'purchase_date', '')::date, CURRENT_DATE);
  v_payment_type  := COALESCE(NULLIF(p_purchase->>'payment_type', ''), 'credit');
  v_invoice_no    := NULLIF(p_purchase->>'invoice_no', '');
  v_notes         := NULLIF(p_purchase->>'notes', '');

  IF v_supplier_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.suppliers
    WHERE id = v_supplier_id AND (owner_id = v_owner_id OR owner_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'المورد غير موجود';
  END IF;
  IF v_payment_type NOT IN ('cash', 'credit') THEN
    RAISE EXCEPTION 'نوع الدفع غير صالح';
  END IF;

  -- Pre-pass: validate lines and resolve packaging once, so we can compute
  -- per-product new totals for the delta check and then insert without
  -- re-resolving.
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_product_id := NULLIF(v_line->>'product_id', '')::uuid;
    v_qty        := (v_line->>'qty')::numeric;
    v_unit_cost  := COALESCE((v_line->>'unit_cost')::numeric, 0);

    IF v_product_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.products
      WHERE id = v_product_id AND (owner_id = v_owner_id OR owner_id = auth.uid())
    ) THEN
      RAISE EXCEPTION 'أحد المنتجات المختارة غير موجود';
    END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر';
    END IF;
    IF v_unit_cost < 0 THEN
      RAISE EXCEPTION 'تكلفة الوحدة لا يمكن أن تكون سالبة';
    END IF;

    SELECT r.sold_unit_type, r.unit_label, r.conversion_factor
    INTO v_sold_unit_type, v_unit_label, v_conversion
    FROM public.resolve_line_packaging(
      v_product_id, v_line->>'sold_unit_type', v_line->>'unit_label'
    ) r;

    v_base_qty := ROUND(v_qty * COALESCE(v_conversion, 1), 4);
    v_pid_text := v_product_id::text;

    v_new_totals := jsonb_set(
      v_new_totals,
      ARRAY[v_pid_text],
      to_jsonb(COALESCE((v_new_totals->>v_pid_text)::numeric, 0) + v_base_qty),
      true
    );

    v_resolved_lines := v_resolved_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'qty', v_qty,
      'unit_cost', v_unit_cost,
      'expiry_date', NULLIF(v_line->>'expiry_date', ''),
      'batch_number', NULLIF(v_line->>'batch_number', ''),
      'sold_unit_type', v_sold_unit_type,
      'unit_label', v_unit_label,
      'conversion_factor', v_conversion,
      'base_qty', v_base_qty
    ));
  END LOOP;

  IF p_purchase->>'id' IS NOT NULL AND p_purchase->>'id' <> '' THEN
    v_purchase_id := (p_purchase->>'id')::uuid;

    UPDATE public.supplier_purchases
    SET supplier_id   = v_supplier_id,
        purchase_date = v_purchase_date,
        invoice_no    = v_invoice_no,
        payment_type  = v_payment_type,
        notes         = v_notes,
        total_amount  = 0
    WHERE id = v_purchase_id AND owner_id = v_owner_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'فاتورة المشتريات غير موجودة';
    END IF;

    -- Old receipt totals per product (base units).
    SELECT COALESCE(jsonb_object_agg(product_id::text, old_qty), '{}'::jsonb)
    INTO v_old_totals
    FROM (
      SELECT product_id, SUM(qty) AS old_qty
      FROM public.stock_movements
      WHERE reference_type = 'supplier_purchase'
        AND reference_id = v_purchase_id
        AND owner_id = v_owner_id
        AND movement_type = 'in'
      GROUP BY product_id
    ) s;

    -- Block only reductions that exceed what is currently on hand.
    -- Current on_hand already includes the old receipt; reversing+reapplying
    -- means net change = new - old, so a reduction is safe when
    -- on_hand >= (old - new).
    FOR v_pid_text, v_old_qty IN
      SELECT key, value::numeric FROM jsonb_each_text(v_old_totals)
    LOOP
      v_new_qty := COALESCE((v_new_totals->>v_pid_text)::numeric, 0);
      v_reduction := v_old_qty - v_new_qty;
      IF v_reduction > 0 THEN
        v_product_id := v_pid_text::uuid;
        v_available := public.product_on_hand(v_owner_id, v_product_id);
        IF v_available < v_reduction THEN
          SELECT name_ar INTO v_product_name FROM public.products WHERE id = v_product_id;
          RAISE EXCEPTION 'لا يمكن تعديل الفاتورة: الكمية المتاحة من "%" (%) أقل من كمية التخفيض (%)',
            COALESCE(v_product_name, v_product_id::text), v_available, v_reduction;
        END IF;
      END IF;
    END LOOP;

    SELECT array_agg(id)
    INTO v_movement_ids
    FROM public.stock_movements
    WHERE reference_type = 'supplier_purchase'
      AND reference_id = v_purchase_id
      AND owner_id = v_owner_id
      AND movement_type = 'in';

    UPDATE public.stock_movements
    SET reference_type = 'supplier_purchase_history'
    WHERE id = ANY (COALESCE(v_movement_ids, ARRAY[]::uuid[]));

    FOREACH v_movement_id IN ARRAY COALESCE(v_movement_ids, ARRAY[]::uuid[])
    LOOP
      SELECT * INTO v_movement
      FROM public.stock_movements
      WHERE id = v_movement_id;

      INSERT INTO public.stock_movements
        (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
         reference_type, reference_id, notes, created_by)
      VALUES
        (v_owner_id, v_movement.product_id, 'adjustment', -v_movement.qty,
         v_movement.unit_cost, v_movement.unit_cost, 'reversal', v_movement.id,
         'عكس تعديل فاتورة مشتريات ' || v_purchase_id::text, auth.uid());
    END LOOP;

    DELETE FROM public.supplier_purchase_lines
    WHERE purchase_id = v_purchase_id AND owner_id = v_owner_id;
  ELSE
    INSERT INTO public.supplier_purchases
      (owner_id, supplier_id, purchase_date, invoice_no, payment_type, total_amount, notes, created_by)
    VALUES
      (v_owner_id, v_supplier_id, v_purchase_date, v_invoice_no, v_payment_type, 0, v_notes, auth.uid())
    RETURNING id INTO v_purchase_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_resolved_lines)
  LOOP
    v_product_id  := (v_line->>'product_id')::uuid;
    v_qty         := (v_line->>'qty')::numeric;
    v_unit_cost   := (v_line->>'unit_cost')::numeric;
    v_sold_unit_type := v_line->>'sold_unit_type';
    v_unit_label  := v_line->>'unit_label';
    v_conversion  := (v_line->>'conversion_factor')::numeric;
    v_base_qty    := (v_line->>'base_qty')::numeric;

    INSERT INTO public.supplier_purchase_lines
      (owner_id, purchase_id, product_id, qty, unit_cost, expiry_date, batch_number,
       sold_unit_type, unit_label, conversion_factor, base_qty)
    VALUES
      (v_owner_id, v_purchase_id, v_product_id, v_qty, v_unit_cost,
       NULLIF(v_line->>'expiry_date', '')::date, NULLIF(v_line->>'batch_number', ''),
       v_sold_unit_type, v_unit_label, v_conversion, v_base_qty);

    INSERT INTO public.stock_movements
      (owner_id, product_id, movement_type, qty, unit_cost, reference_type,
       reference_id, notes, expiry_date, batch_number, created_by)
    VALUES
      (v_owner_id, v_product_id, 'in', v_base_qty, v_unit_cost, 'supplier_purchase',
       v_purchase_id, 'فاتورة مشتريات ' || COALESCE(v_invoice_no, v_purchase_id::text),
       NULLIF(v_line->>'expiry_date', '')::date, NULLIF(v_line->>'batch_number', ''), auth.uid());
  END LOOP;

  UPDATE public.supplier_purchases
  SET total_amount = COALESCE((
    SELECT SUM(line_total)
    FROM public.supplier_purchase_lines
    WHERE purchase_id = v_purchase_id AND owner_id = v_owner_id
  ), 0)
  WHERE id = v_purchase_id AND owner_id = v_owner_id;

  RETURN v_purchase_id;
END;
$function$;
