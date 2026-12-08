-- Migration 0055: restore packaging-aware cash/credit invoice RPCs.
--
-- WHY
--   0054 recreated save_cash_invoice / save_credit_invoice from the
--   0041/0050 bodies, which predate 0051_product_packaging_units. That
--   silently removed resolve_line_packaging(), sold_unit_type/unit_label/
--   conversion_factor/base_qty persistence, the base-unit ATP/on-hand checks,
--   the zero-quantity guard, and base_qty stock movements. The marketplace
--   importer's package toggle therefore did nothing, and a 10-carton sale
--   deducted 10 units instead of 10 * units_per_package.
--
-- WHAT
--   1. source_app CHECK constraints on cash_invoices / credit_invoices so the
--      duplicate-import index key stays well formed.
--   2. save_cash_invoice(jsonb, jsonb) recreated from the 0051 body PLUS
--      source_app / external_order_id. On UPDATE the values are preserved when
--      the caller omits them (COALESCE), so editing an imported invoice does
--      not wipe its duplicate guard.
--   3. save_credit_invoice(jsonb, jsonb, boolean) recreated the same way.
--   4. Read-only sales-rep SELECT policy on product_external_aliases so rep
--      imports can reuse learned aliases. Writes stay manager-only.
--
-- Additive & idempotent: ADD CONSTRAINT guarded by pg_constraint, CREATE OR
-- REPLACE FUNCTION, DROP POLICY IF EXISTS before CREATE POLICY. No applied
-- migration is edited and no data is rewritten.
--
-- Signatures are unchanged:
--   save_cash_invoice(p_invoice jsonb, p_lines jsonb)
--   save_credit_invoice(p_invoice jsonb, p_lines jsonb, p_manager_override boolean)
--
-- Rollback notes (manual):
--   Recreate both functions from the save_cash_invoice / save_credit_invoice
--   section of 0051_product_packaging_units.sql (the correct packaging
--   baseline). That loses source_app / external_order_id persistence but keeps
--   the columns and indexes. Then:
--     DROP POLICY IF EXISTS product_external_aliases_rep_select
--       ON public.product_external_aliases;
--     ALTER TABLE public.cash_invoices
--       DROP CONSTRAINT IF EXISTS cash_invoices_source_app_check;
--     ALTER TABLE public.credit_invoices
--       DROP CONSTRAINT IF EXISTS credit_invoices_source_app_check;

-- ─── 1. source_app domain checks ─────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cash_invoices_source_app_check'
      AND conrelid = 'public.cash_invoices'::regclass
  ) THEN
    ALTER TABLE public.cash_invoices
      ADD CONSTRAINT cash_invoices_source_app_check
      CHECK (source_app IS NULL OR source_app IN ('cartona', 'maxab', 'other'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'credit_invoices_source_app_check'
      AND conrelid = 'public.credit_invoices'::regclass
  ) THEN
    ALTER TABLE public.credit_invoices
      ADD CONSTRAINT credit_invoices_source_app_check
      CHECK (source_app IS NULL OR source_app IN ('cartona', 'maxab', 'other'));
  END IF;
END $$;

-- ─── 2. save_cash_invoice (0051 packaging body + external fields) ────────────
CREATE OR REPLACE FUNCTION public.save_cash_invoice(p_invoice jsonb, p_lines jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id      uuid := public.get_manager_id();
  v_invoice_id    uuid;
  v_status        text := COALESCE(p_invoice->>'status', 'confirmed');
  v_prev_status   text := NULL;
  v_allow_neg     boolean;
  v_line          jsonb;
  v_product_id    uuid;
  v_qty           numeric(14,4);
  v_unit_price    numeric(14,2);
  v_sold_unit_type text;
  v_unit_label    text;
  v_conversion    numeric(14,4);
  v_base_qty      numeric(14,4);
  v_atp           numeric(14,4);
  v_avg_cost      numeric(14,2);
  v_product_name  text;
  v_pids          uuid[];
BEGIN
  IF NOT (public.is_manager() OR public.rep_has_permission('create_cash_invoice')) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF public.is_sales_rep() THEN
    IF NOT public.rep_can_write_for(
      NULLIF(p_invoice->>'rep_id', '')::uuid,
      NULLIF(p_invoice->>'customer_id', '')::uuid
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    p_invoice := jsonb_set(p_invoice, '{rep_id}', to_jsonb(public.get_current_rep_id()::text));
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg
  FROM public.app_settings WHERE owner_id = v_owner_id;
  v_allow_neg := COALESCE(v_allow_neg, false);

  SELECT array_agg(DISTINCT (l->>'product_id')::uuid)
  INTO v_pids
  FROM jsonb_array_elements(p_lines) l
  WHERE (l->>'product_id') IS NOT NULL AND (l->>'product_id') != '';

  IF v_pids IS NOT NULL AND array_length(v_pids, 1) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = ANY(v_pids) AND p.owner_id IS DISTINCT FROM v_owner_id
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    PERFORM id FROM public.products
    WHERE id = ANY(v_pids) AND owner_id = v_owner_id
    ORDER BY id FOR UPDATE;
  END IF;

  IF p_invoice->>'id' IS NOT NULL AND p_invoice->>'id' != '' THEN
    v_invoice_id := (p_invoice->>'id')::uuid;

    IF public.is_sales_rep() AND NOT EXISTS (
      SELECT 1 FROM public.cash_invoices ci
      WHERE ci.id = v_invoice_id AND ci.owner_id = v_owner_id
        AND ci.rep_id = public.get_current_rep_id()
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;

    SELECT status INTO v_prev_status
    FROM public.cash_invoices
    WHERE id = v_invoice_id AND owner_id = v_owner_id;

    UPDATE public.cash_invoices SET
      date       = (p_invoice->>'date')::date,
      invoice_no = p_invoice->>'invoice_no',
      customer_id= NULLIF(p_invoice->>'customer_id','')::uuid,
      rep_id     = NULLIF(p_invoice->>'rep_id','')::uuid,
      item       = COALESCE(p_invoice->>'item', ''),
      notes      = p_invoice->>'notes',
      status     = v_status,
      source_app = COALESCE(NULLIF(p_invoice->>'source_app',''), source_app),
      external_order_id = COALESCE(NULLIF(p_invoice->>'external_order_id',''), external_order_id),
      amount     = 0
    WHERE id = v_invoice_id AND owner_id = v_owner_id;

    IF v_prev_status = 'confirmed' THEN
      INSERT INTO public.stock_movements
        (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
         reference_type, reference_id, notes, created_by)
      SELECT
        owner_id, product_id, 'adjustment',
        -1 * qty,
        unit_cost, unit_cost,
        'reversal', id,
        'تصحيح تعديل فاتورة نقدية ' || v_invoice_id::text,
        auth.uid()
      FROM public.stock_movements
      WHERE reference_type = 'cash_invoice'
        AND reference_id = v_invoice_id
        AND owner_id = v_owner_id
        AND movement_type = 'out';
    END IF;

    DELETE FROM public.invoice_lines
    WHERE invoice_type = 'cash' AND invoice_id = v_invoice_id AND owner_id = v_owner_id;

  ELSE
    INSERT INTO public.cash_invoices
      (owner_id, date, invoice_no, customer_id, rep_id, item, notes, status,
       source_app, external_order_id, amount)
    VALUES (
      v_owner_id,
      (p_invoice->>'date')::date,
      p_invoice->>'invoice_no',
      NULLIF(p_invoice->>'customer_id','')::uuid,
      NULLIF(p_invoice->>'rep_id','')::uuid,
      COALESCE(p_invoice->>'item', ''),
      p_invoice->>'notes',
      v_status,
      NULLIF(p_invoice->>'source_app',''),
      NULLIF(p_invoice->>'external_order_id',''),
      0
    )
    RETURNING id INTO v_invoice_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_product_id  := (v_line->>'product_id')::uuid;
    v_qty         := (v_line->>'qty')::numeric;
    v_unit_price  := (v_line->>'unit_price')::numeric;

    SELECT r.sold_unit_type, r.unit_label, r.conversion_factor
    INTO v_sold_unit_type, v_unit_label, v_conversion
    FROM public.resolve_line_packaging(
      v_product_id, v_line->>'sold_unit_type', v_line->>'unit_label'
    ) r;

    v_base_qty := ROUND(v_qty * COALESCE(v_conversion, 1), 4);
    IF v_base_qty <= 0 THEN
      RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر';
    END IF;

    v_atp := public.product_atp(v_owner_id, v_product_id);
    IF NOT v_allow_neg AND v_status != 'cancelled' AND v_atp < v_base_qty THEN
      SELECT name_ar INTO v_product_name FROM public.products WHERE id = v_product_id;
      RAISE EXCEPTION 'الكمية المتاحة للطلب (ATP) من "%" هي % فقط والمطلوب %',
        COALESCE(v_product_name, v_product_id::text), v_atp, v_base_qty;
    END IF;

    v_avg_cost := public.product_avg_cost(v_owner_id, v_product_id);

    INSERT INTO public.invoice_lines
      (owner_id, invoice_type, invoice_id, product_id, qty, unit_price, unit,
       sold_unit_type, unit_label, conversion_factor, base_qty)
    VALUES (
      v_owner_id, 'cash', v_invoice_id, v_product_id, v_qty, v_unit_price,
      COALESCE(NULLIF(btrim(v_line->>'unit'), ''), v_unit_label),
      v_sold_unit_type, v_unit_label, v_conversion, v_base_qty
    );

    IF v_status = 'confirmed' THEN
      INSERT INTO public.stock_movements
        (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
         reference_type, reference_id, notes, created_by)
      VALUES (
        v_owner_id, v_product_id, 'out', -v_base_qty,
        v_unit_price, v_avg_cost,
        'cash_invoice', v_invoice_id,
        'فاتورة نقدية ' || (p_invoice->>'invoice_no'),
        auth.uid()
      );
    END IF;
  END LOOP;

  UPDATE public.cash_invoices
  SET amount = COALESCE((
    SELECT SUM(line_total)
    FROM public.invoice_lines
    WHERE invoice_type = 'cash' AND invoice_id = v_invoice_id
  ), 0)
  WHERE id = v_invoice_id;

  RETURN v_invoice_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_cash_invoice(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_cash_invoice(jsonb, jsonb) TO authenticated, service_role;

-- ─── 3. save_credit_invoice (0051 packaging body + external fields) ──────────
CREATE OR REPLACE FUNCTION public.save_credit_invoice(
  p_invoice jsonb,
  p_lines jsonb,
  p_manager_override boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id      uuid := public.get_manager_id();
  v_invoice_id    uuid;
  v_customer_id   uuid;
  v_allow_neg     boolean;
  v_line          jsonb;
  v_product_id    uuid;
  v_qty           numeric(14,4);
  v_unit_price    numeric(14,2);
  v_sold_unit_type text;
  v_unit_label    text;
  v_conversion    numeric(14,4);
  v_base_qty      numeric(14,4);
  v_on_hand       numeric(14,4);
  v_avg_cost      numeric(14,2);
  v_product_name  text;
  v_pids          uuid[];
  v_amount        numeric(14,2);
  v_new_amount    numeric(14,2);
  v_down_payment  numeric(14,2);
  v_old_amount    numeric(14,2) := 0;
  v_old_paid      numeric(14,2) := 0;
  v_credit_limit  numeric(14,2);
  v_live_balance  numeric;
  v_projected     numeric;
  v_actor         text;
BEGIN
  IF NOT (public.is_manager() OR public.rep_has_permission('create_credit_invoice')) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF public.is_sales_rep() THEN
    IF NOT public.rep_can_write_for(
      NULLIF(p_invoice->>'rep_id', '')::uuid,
      NULLIF(p_invoice->>'customer_id', '')::uuid
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    p_invoice := jsonb_set(p_invoice, '{rep_id}', to_jsonb(public.get_current_rep_id()::text));
  END IF;

  v_customer_id := NULLIF(p_invoice->>'customer_id', '')::uuid;
  v_down_payment := COALESCE((p_invoice->>'paid')::numeric, 0);

  SELECT COALESCE(SUM((l->>'qty')::numeric * (l->>'unit_price')::numeric), 0)
  INTO v_new_amount
  FROM jsonb_array_elements(p_lines) l
  WHERE (l->>'product_id') IS NOT NULL AND (l->>'product_id') != ''
    AND (l->>'qty') IS NOT NULL AND (l->>'unit_price') IS NOT NULL;

  IF p_invoice->>'id' IS NOT NULL AND p_invoice->>'id' != '' THEN
    SELECT COALESCE(amount, 0), COALESCE(paid, 0)
    INTO v_old_amount, v_old_paid
    FROM public.credit_invoices
    WHERE id = (p_invoice->>'id')::uuid AND owner_id = v_owner_id;
  END IF;

  -- Projected balance includes the opening balance via v_customer_live_balances.
  -- For edits, replace the current invoice contribution rather than adding it twice.
  IF v_customer_id IS NOT NULL THEN
    SELECT credit_limit, live_balance
    INTO v_credit_limit, v_live_balance
    FROM public.v_customer_live_balances
    WHERE customer_id = v_customer_id AND owner_id = v_owner_id;

    v_projected := COALESCE(v_live_balance, 0)
      - COALESCE(v_old_amount, 0) + COALESCE(v_old_paid, 0)
      + COALESCE(v_new_amount, 0) - COALESCE(v_down_payment, 0);

    IF COALESCE(v_credit_limit, 0) > 0
       AND v_projected > v_credit_limit
       AND NOT (p_manager_override AND public.is_manager()) THEN
      RAISE EXCEPTION
        'الرصيد المتوقع بعد الفاتورة (%) يتجاوز حد الائتمان المسموح (%) للعميل. استخدم تجاوز المدير إذا لزم.',
        v_projected, v_credit_limit;
    END IF;
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg
  FROM public.app_settings WHERE owner_id = v_owner_id;
  v_allow_neg := COALESCE(v_allow_neg, false);

  SELECT array_agg(DISTINCT (l->>'product_id')::uuid)
  INTO v_pids
  FROM jsonb_array_elements(p_lines) l
  WHERE (l->>'product_id') IS NOT NULL AND (l->>'product_id') != '';

  IF v_pids IS NOT NULL AND array_length(v_pids, 1) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = ANY(v_pids) AND p.owner_id IS DISTINCT FROM v_owner_id
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    PERFORM id FROM public.products
    WHERE id = ANY(v_pids) AND owner_id = v_owner_id
    ORDER BY id FOR UPDATE;
  END IF;

  IF p_invoice->>'id' IS NOT NULL AND p_invoice->>'id' != '' THEN
    v_invoice_id := (p_invoice->>'id')::uuid;

    IF public.is_sales_rep() AND NOT EXISTS (
      SELECT 1 FROM public.credit_invoices ci
      WHERE ci.id = v_invoice_id AND ci.owner_id = v_owner_id
        AND ci.rep_id = public.get_current_rep_id()
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;

    UPDATE public.credit_invoices SET
      date       = (p_invoice->>'date')::date,
      invoice_no = p_invoice->>'invoice_no',
      customer_id= NULLIF(p_invoice->>'customer_id','')::uuid,
      rep_id     = NULLIF(p_invoice->>'rep_id','')::uuid,
      item       = COALESCE(p_invoice->>'item', ''),
      due_date   = NULLIF(p_invoice->>'due_date','')::date,
      source_app = COALESCE(NULLIF(p_invoice->>'source_app',''), source_app),
      external_order_id = COALESCE(NULLIF(p_invoice->>'external_order_id',''), external_order_id),
      amount     = 0
    WHERE id = v_invoice_id AND owner_id = v_owner_id;

    INSERT INTO public.stock_movements
      (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
       reference_type, reference_id, notes, created_by)
    SELECT
      owner_id, product_id, 'adjustment', -1 * qty, unit_cost, unit_cost,
      'reversal', id,
      'تصحيح تعديل فاتورة آجلة ' || v_invoice_id::text,
      auth.uid()
    FROM public.stock_movements
    WHERE reference_type = 'credit_invoice'
      AND reference_id = v_invoice_id
      AND owner_id = v_owner_id
      AND movement_type = 'out';

    DELETE FROM public.invoice_lines
    WHERE invoice_type = 'credit' AND invoice_id = v_invoice_id AND owner_id = v_owner_id;

  ELSE
    INSERT INTO public.credit_invoices
      (owner_id, date, invoice_no, customer_id, rep_id, item, due_date,
       source_app, external_order_id, amount, paid)
    VALUES (
      v_owner_id,
      (p_invoice->>'date')::date,
      p_invoice->>'invoice_no',
      NULLIF(p_invoice->>'customer_id','')::uuid,
      NULLIF(p_invoice->>'rep_id','')::uuid,
      COALESCE(p_invoice->>'item', ''),
      NULLIF(p_invoice->>'due_date','')::date,
      NULLIF(p_invoice->>'source_app',''),
      NULLIF(p_invoice->>'external_order_id',''),
      0,
      COALESCE((p_invoice->>'paid')::numeric, 0)
    )
    RETURNING id INTO v_invoice_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_product_id := (v_line->>'product_id')::uuid;
    v_qty        := (v_line->>'qty')::numeric;
    v_unit_price := (v_line->>'unit_price')::numeric;

    SELECT r.sold_unit_type, r.unit_label, r.conversion_factor
    INTO v_sold_unit_type, v_unit_label, v_conversion
    FROM public.resolve_line_packaging(
      v_product_id, v_line->>'sold_unit_type', v_line->>'unit_label'
    ) r;

    v_base_qty := ROUND(v_qty * COALESCE(v_conversion, 1), 4);
    IF v_base_qty <= 0 THEN
      RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر';
    END IF;

    v_on_hand := public.product_on_hand(v_owner_id, v_product_id);
    IF NOT v_allow_neg AND v_on_hand < v_base_qty THEN
      SELECT name_ar INTO v_product_name FROM public.products WHERE id = v_product_id;
      RAISE EXCEPTION 'الكمية المتاحة من "%" هي % فقط ولا تكفي لإتمام الفاتورة',
        COALESCE(v_product_name, v_product_id::text), v_on_hand;
    END IF;

    v_avg_cost := public.product_avg_cost(v_owner_id, v_product_id);

    INSERT INTO public.invoice_lines
      (owner_id, invoice_type, invoice_id, product_id, qty, unit_price, unit,
       sold_unit_type, unit_label, conversion_factor, base_qty)
    VALUES (
      v_owner_id, 'credit', v_invoice_id, v_product_id, v_qty, v_unit_price,
      COALESCE(NULLIF(btrim(v_line->>'unit'), ''), v_unit_label),
      v_sold_unit_type, v_unit_label, v_conversion, v_base_qty
    );

    INSERT INTO public.stock_movements
      (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
       reference_type, reference_id, notes, created_by)
    VALUES (
      v_owner_id, v_product_id, 'out', -v_base_qty,
      v_unit_price, v_avg_cost,
      'credit_invoice', v_invoice_id,
      'فاتورة آجلة ' || (p_invoice->>'invoice_no'),
      auth.uid()
    );
  END LOOP;

  UPDATE public.credit_invoices
  SET amount = COALESCE((
    SELECT SUM(line_total)
    FROM public.invoice_lines
    WHERE invoice_type = 'credit' AND invoice_id = v_invoice_id
  ), 0)
  WHERE id = v_invoice_id
  RETURNING amount INTO v_amount;

  IF p_manager_override THEN
    SELECT COALESCE(email, 'مستخدم') INTO v_actor
    FROM auth.users WHERE id = auth.uid();
    v_actor := COALESCE(v_actor, 'مستخدم');

    INSERT INTO public.notifications (
      owner_id, recipient_user_id, category, severity, title, message, target_tab, target_id
    ) VALUES (
      v_owner_id, NULL, 'override', 'warning',
      'تجاوز حد الائتمان',
      format('تم حفظ فاتورة آجل %s بقيمة %s ج.م مع تجاوز حد الائتمان بواسطة %s.',
        COALESCE(p_invoice->>'invoice_no', '-'), COALESCE(v_amount, 0)::text, v_actor),
      'credit', v_invoice_id
    );
  END IF;

  RETURN v_invoice_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_credit_invoice(jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_credit_invoice(jsonb, jsonb, boolean) TO authenticated, service_role;

-- ─── 4. Rep read-only access to learned aliases ──────────────────────────────
-- Writes remain manager-only via product_external_aliases_manager_all.
DROP POLICY IF EXISTS product_external_aliases_rep_select ON public.product_external_aliases;
CREATE POLICY product_external_aliases_rep_select
  ON public.product_external_aliases
  FOR SELECT
  USING (public.is_sales_rep() AND owner_id = public.current_owner_id());

-- ─── 5. PostgREST schema cache ───────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';
