-- Migration 0057: Invoice discount support and Cartona view exposure.
--
-- Adds:
--   1. public.cash_invoices.discount_amount / public.credit_invoices.discount_amount
--      (numeric(14,2) >= 0, default 0) so invoices can record a header discount
--      whose net total (`GREATEST(0, lines_total - discount_amount)`) feeds
--      balances, statements, and KPIs.
--   2. Partial indexes on (owner_id, source_app) for fast Cartona / marketplace
--      filtering in the dedicated Cartona tab.
--   3. save_cash_invoice(jsonb, jsonb) and save_credit_invoice(jsonb, jsonb,
--      boolean) recreated from 0055_restore_packaging_invoice_rpcs.sql to
--      validate and persist discount_amount and compute net amount.
--   4. public.v_credit_invoices recreated from 0050_customer_opening_balance_ledger.sql
--      keeping all 15 existing columns in identical order/types and appending
--      source_app, external_order_id, and discount_amount at the end.
--   5. public.kpi_summary(date, date) recreated from 0050 to subtract
--      discount_amount when computing cash_sales / credit_sales from lines.
--
-- Additive & idempotent: ADD COLUMN IF NOT EXISTS, guarded pg_constraint
-- checks, CREATE INDEX IF NOT EXISTS, CREATE OR REPLACE VIEW / FUNCTION.
--
-- Rollback notes (manual in a NEW migration; never edit this file):
--   Recreate public.v_credit_invoices and public.kpi_summary from
--     0050_customer_opening_balance_ledger.sql.
--   Recreate public.save_cash_invoice and public.save_credit_invoice from
--     0055_restore_packaging_invoice_rpcs.sql.
--   DROP INDEX IF EXISTS public.idx_cash_invoices_source_app;
--   DROP INDEX IF EXISTS public.idx_credit_invoices_source_app;
--   ALTER TABLE public.cash_invoices DROP CONSTRAINT IF EXISTS cash_invoices_discount_amount_check;
--   ALTER TABLE public.credit_invoices DROP CONSTRAINT IF EXISTS credit_invoices_discount_amount_check;
--   ALTER TABLE public.cash_invoices DROP COLUMN IF EXISTS discount_amount;
--   ALTER TABLE public.credit_invoices DROP COLUMN IF EXISTS discount_amount;

-- ─── 1. Discount columns & source_app indexes ────────────────────────────────
ALTER TABLE public.cash_invoices
  ADD COLUMN IF NOT EXISTS discount_amount numeric(14,2) NOT NULL DEFAULT 0;

ALTER TABLE public.credit_invoices
  ADD COLUMN IF NOT EXISTS discount_amount numeric(14,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cash_invoices_discount_amount_check'
      AND conrelid = 'public.cash_invoices'::regclass
  ) THEN
    ALTER TABLE public.cash_invoices
      ADD CONSTRAINT cash_invoices_discount_amount_check
      CHECK (discount_amount >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'credit_invoices_discount_amount_check'
      AND conrelid = 'public.credit_invoices'::regclass
  ) THEN
    ALTER TABLE public.credit_invoices
      ADD CONSTRAINT credit_invoices_discount_amount_check
      CHECK (discount_amount >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_cash_invoices_source_app
  ON public.cash_invoices (owner_id, source_app)
  WHERE source_app IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_credit_invoices_source_app
  ON public.credit_invoices (owner_id, source_app)
  WHERE source_app IS NOT NULL;

-- ─── 2. save_cash_invoice (0055 packaging + discount_amount) ─────────────────
CREATE OR REPLACE FUNCTION public.save_cash_invoice(p_invoice jsonb, p_lines jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id          uuid := public.get_manager_id();
  v_invoice_id        uuid;
  v_status            text := COALESCE(p_invoice->>'status', 'confirmed');
  v_prev_status       text := NULL;
  v_allow_neg         boolean;
  v_line              jsonb;
  v_product_id        uuid;
  v_qty               numeric(14,4);
  v_unit_price        numeric(14,2);
  v_sold_unit_type    text;
  v_unit_label        text;
  v_conversion        numeric(14,4);
  v_base_qty          numeric(14,4);
  v_atp               numeric(14,4);
  v_avg_cost          numeric(14,2);
  v_product_name      text;
  v_pids              uuid[];
  v_has_discount      boolean := (p_invoice ? 'discount_amount') AND jsonb_typeof(p_invoice->'discount_amount') <> 'null';
  v_discount          numeric(14,2) := 0;
  v_existing_discount numeric(14,2) := 0;
  v_lines_total       numeric(14,2) := 0;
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

  IF v_has_discount THEN
    v_discount := ROUND(COALESCE(NULLIF(p_invoice->>'discount_amount', '')::numeric, 0), 2);
    IF v_discount < 0 THEN
      RAISE EXCEPTION 'قيمة الخصم يجب أن تكون أكبر من أو تساوي صفر';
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
      SELECT 1 FROM public.cash_invoices ci
      WHERE ci.id = v_invoice_id AND ci.owner_id = v_owner_id
        AND ci.rep_id = public.get_current_rep_id()
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;

    SELECT status, COALESCE(discount_amount, 0)
    INTO v_prev_status, v_existing_discount
    FROM public.cash_invoices
    WHERE id = v_invoice_id AND owner_id = v_owner_id;

    IF NOT v_has_discount THEN
      v_discount := COALESCE(v_existing_discount, 0);
    END IF;

    UPDATE public.cash_invoices SET
      date              = (p_invoice->>'date')::date,
      invoice_no        = p_invoice->>'invoice_no',
      customer_id       = NULLIF(p_invoice->>'customer_id','')::uuid,
      rep_id            = NULLIF(p_invoice->>'rep_id','')::uuid,
      item              = COALESCE(p_invoice->>'item', ''),
      notes             = p_invoice->>'notes',
      status            = v_status,
      source_app        = COALESCE(NULLIF(p_invoice->>'source_app',''), source_app),
      external_order_id = COALESCE(NULLIF(p_invoice->>'external_order_id',''), external_order_id),
      discount_amount   = v_discount,
      amount            = 0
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
       source_app, external_order_id, discount_amount, amount)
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
      v_discount,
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

  SELECT COALESCE(SUM(line_total), 0)
  INTO v_lines_total
  FROM public.invoice_lines
  WHERE invoice_type = 'cash' AND invoice_id = v_invoice_id;

  IF v_discount > v_lines_total THEN
    RAISE EXCEPTION 'قيمة الخصم (%) أكبر من إجمالي الأصناف (%)', v_discount, v_lines_total;
  END IF;

  UPDATE public.cash_invoices
  SET amount = GREATEST(0, v_lines_total - v_discount),
      discount_amount = v_discount
  WHERE id = v_invoice_id;

  RETURN v_invoice_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_cash_invoice(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_cash_invoice(jsonb, jsonb) TO authenticated, service_role;

-- ─── 3. save_credit_invoice (0055 packaging + discount_amount) ───────────────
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
  v_owner_id          uuid := public.get_manager_id();
  v_invoice_id        uuid;
  v_customer_id       uuid;
  v_allow_neg         boolean;
  v_line              jsonb;
  v_product_id        uuid;
  v_qty               numeric(14,4);
  v_unit_price        numeric(14,2);
  v_sold_unit_type    text;
  v_unit_label        text;
  v_conversion        numeric(14,4);
  v_base_qty          numeric(14,4);
  v_on_hand           numeric(14,4);
  v_avg_cost          numeric(14,2);
  v_product_name      text;
  v_pids              uuid[];
  v_amount            numeric(14,2);
  v_lines_total       numeric(14,2) := 0;
  v_new_amount        numeric(14,2);
  v_down_payment      numeric(14,2);
  v_old_amount        numeric(14,2) := 0;
  v_old_paid          numeric(14,2) := 0;
  v_has_discount      boolean := (p_invoice ? 'discount_amount') AND jsonb_typeof(p_invoice->'discount_amount') <> 'null';
  v_discount          numeric(14,2) := 0;
  v_existing_discount numeric(14,2) := 0;
  v_credit_limit      numeric(14,2);
  v_live_balance      numeric;
  v_projected         numeric;
  v_actor             text;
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
  INTO v_lines_total
  FROM jsonb_array_elements(p_lines) l
  WHERE (l->>'product_id') IS NOT NULL AND (l->>'product_id') != ''
    AND (l->>'qty') IS NOT NULL AND (l->>'unit_price') IS NOT NULL;

  IF p_invoice->>'id' IS NOT NULL AND p_invoice->>'id' != '' THEN
    SELECT COALESCE(amount, 0), COALESCE(paid, 0), COALESCE(discount_amount, 0)
    INTO v_old_amount, v_old_paid, v_existing_discount
    FROM public.credit_invoices
    WHERE id = (p_invoice->>'id')::uuid AND owner_id = v_owner_id;
  END IF;

  IF v_has_discount THEN
    v_discount := ROUND(COALESCE(NULLIF(p_invoice->>'discount_amount', '')::numeric, 0), 2);
  ELSE
    v_discount := COALESCE(v_existing_discount, 0);
  END IF;

  IF v_discount < 0 THEN
    RAISE EXCEPTION 'قيمة الخصم يجب أن تكون أكبر من أو تساوي صفر';
  END IF;
  IF v_discount > v_lines_total THEN
    RAISE EXCEPTION 'قيمة الخصم (%) أكبر من إجمالي الأصناف (%)', v_discount, v_lines_total;
  END IF;

  v_new_amount := GREATEST(0, v_lines_total - v_discount);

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
      date              = (p_invoice->>'date')::date,
      invoice_no        = p_invoice->>'invoice_no',
      customer_id       = NULLIF(p_invoice->>'customer_id','')::uuid,
      rep_id            = NULLIF(p_invoice->>'rep_id','')::uuid,
      item              = COALESCE(p_invoice->>'item', ''),
      due_date          = NULLIF(p_invoice->>'due_date','')::date,
      source_app        = COALESCE(NULLIF(p_invoice->>'source_app',''), source_app),
      external_order_id = COALESCE(NULLIF(p_invoice->>'external_order_id',''), external_order_id),
      discount_amount   = v_discount,
      amount            = 0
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
       source_app, external_order_id, discount_amount, amount, paid)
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
      v_discount,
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

  SELECT COALESCE(SUM(line_total), 0)
  INTO v_lines_total
  FROM public.invoice_lines
  WHERE invoice_type = 'credit' AND invoice_id = v_invoice_id;

  IF v_discount > v_lines_total THEN
    RAISE EXCEPTION 'قيمة الخصم (%) أكبر من إجمالي الأصناف (%)', v_discount, v_lines_total;
  END IF;

  UPDATE public.credit_invoices
  SET amount = GREATEST(0, v_lines_total - v_discount),
      discount_amount = v_discount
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

-- ─── 4. v_credit_invoices (append source_app, external_order_id, discount_amount)
CREATE OR REPLACE VIEW public.v_credit_invoices WITH (security_invoker = true) AS
WITH base AS (
  SELECT
    ci.id,
    ci.owner_id,
    ci.date,
    ci.invoice_no,
    ci.customer_id,
    ci.rep_id,
    ci.item,
    ci.amount,
    ci.due_date,
    ci.paid,
    ci.created_at,
    ci.source_app,
    ci.external_order_id,
    COALESCE(ci.discount_amount, 0)::numeric(14,2) AS discount_amount,
    CASE WHEN ci.status = 'confirmed' THEN GREATEST(ci.amount - ci.paid, 0) ELSE 0 END AS open_amount
  FROM public.credit_invoices ci
),
cum AS (
  SELECT
    b.id,
    b.owner_id,
    b.date,
    b.invoice_no,
    b.customer_id,
    b.rep_id,
    b.item,
    b.amount,
    b.due_date,
    b.paid,
    b.created_at,
    b.source_app,
    b.external_order_id,
    b.discount_amount,
    b.open_amount,
    COALESCE(sum(b.open_amount) OVER (
      PARTITION BY b.customer_id ORDER BY b.date, b.created_at, b.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ), 0) AS cum_after,
    COALESCE(sum(b.open_amount) OVER (
      PARTITION BY b.customer_id ORDER BY b.date, b.created_at, b.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ), 0) AS cum_before
  FROM base b
),
direct AS (
  SELECT credit_invoice_id, COALESCE(sum(amount), 0) AS amount
  FROM public.payments
  WHERE credit_invoice_id IS NOT NULL
  GROUP BY credit_invoice_id
),
pooled AS (
  SELECT customer_id, pooled_after_opening AS amount
  FROM public.v_customer_live_balances
  WHERE pooled_after_opening > 0
),
returns AS (
  SELECT invoice_type, invoice_id, COALESCE(sum(total_amount), 0) AS amount
  FROM public.sales_returns
  WHERE refund_method = 'credit_balance'
    AND invoice_id IS NOT NULL
  GROUP BY invoice_type, invoice_id
),
allocated AS (
  SELECT
    c.*,
    COALESCE(d.amount, 0) AS direct_payments,
    CASE
      WHEN c.customer_id IS NULL THEN 0
      ELSE GREATEST(0, LEAST(c.cum_after, COALESCE(pl.amount, 0)) - c.cum_before)
    END AS pooled_payments,
    COALESCE(r.amount, 0) AS credit_returns
  FROM cum c
  LEFT JOIN direct d ON d.credit_invoice_id = c.id
  LEFT JOIN pooled pl ON pl.customer_id = c.customer_id
  LEFT JOIN returns r ON r.invoice_type = 'credit' AND r.invoice_id = c.id
)
SELECT
  a.id,
  a.owner_id,
  a.date,
  a.invoice_no,
  a.customer_id,
  a.rep_id,
  a.item,
  a.amount,
  a.due_date,
  a.paid,
  a.created_at,
  (a.direct_payments + a.pooled_payments) AS linked_payments,
  CASE WHEN EXISTS (SELECT 1 FROM base b WHERE b.id = a.id AND b.open_amount > 0)
    THEN a.amount - a.paid - a.direct_payments - a.pooled_payments - a.credit_returns
    ELSE 0
  END AS remaining,
  CASE WHEN NOT EXISTS (SELECT 1 FROM base b WHERE b.id = a.id AND b.open_amount > 0)
    THEN 'مسدد'
  WHEN a.amount - a.paid - a.direct_payments - a.pooled_payments - a.credit_returns <= 0
    THEN 'مسدد'
  WHEN a.paid + a.direct_payments + a.pooled_payments + a.credit_returns > 0
    THEN 'جزئي'
  ELSE 'غير مسدد'
  END AS status,
  a.source_app,
  a.external_order_id,
  a.discount_amount
FROM allocated a;

REVOKE ALL ON public.v_credit_invoices FROM PUBLIC, anon;
GRANT SELECT ON public.v_credit_invoices TO authenticated, service_role;

-- ─── 5. kpi_summary (subtract discount_amount from line totals) ───────────────
CREATE OR REPLACE FUNCTION public.kpi_summary(
  p_from date DEFAULT (date_trunc('month', CURRENT_DATE::timestamp with time zone))::date,
  p_to date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id           uuid := public.get_manager_id();
  v_income             numeric;
  v_outcome            numeric;
  v_cash_sales         numeric;
  v_credit_sales       numeric;
  v_receivables        numeric;
  v_payables           numeric;
  v_dso                numeric;
  v_days               int;
  v_avg_coll           numeric;
  v_rate_30            numeric;
  v_cogs               numeric;
  v_gross_margin       numeric;
  v_returns_cash       numeric;
  v_returns_credit     numeric;
  v_purchase_ret_cash  numeric;
  v_purchase_ret_credit numeric;
BEGIN
  IF NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;

  v_days := (p_to - p_from) + 1;

  SELECT COALESCE(SUM(CASE WHEN refund_method = 'cash_refund' THEN total_amount ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN refund_method = 'credit_balance' THEN total_amount ELSE 0 END), 0)
  INTO v_returns_cash, v_returns_credit
  FROM public.sales_returns
  WHERE owner_id = v_owner_id AND return_date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(CASE WHEN settlement_method = 'cash_refund' THEN total_amount ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN settlement_method = 'reduce_payable' THEN total_amount ELSE 0 END), 0)
  INTO v_purchase_ret_cash, v_purchase_ret_credit
  FROM public.supplier_returns
  WHERE owner_id = v_owner_id AND return_date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(
    CASE
      WHEN EXISTS (SELECT 1 FROM public.invoice_lines il
                   WHERE il.invoice_type='cash' AND il.invoice_id=ci.id AND il.owner_id=v_owner_id)
      THEN GREATEST(0, (SELECT SUM(line_total) FROM public.invoice_lines il
                        WHERE il.invoice_type='cash' AND il.invoice_id=ci.id AND il.owner_id=v_owner_id) - COALESCE(ci.discount_amount, 0))
      ELSE ci.amount
    END
  ), 0)
  INTO v_cash_sales
  FROM public.cash_invoices ci
  WHERE ci.owner_id = v_owner_id AND ci.status = 'confirmed' AND ci.date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(
    CASE
      WHEN EXISTS (SELECT 1 FROM public.invoice_lines il
                   WHERE il.invoice_type='credit' AND il.invoice_id=cr.id AND il.owner_id=v_owner_id)
      THEN GREATEST(0, (SELECT SUM(line_total) FROM public.invoice_lines il
                        WHERE il.invoice_type='credit' AND il.invoice_id=cr.id AND il.owner_id=v_owner_id) - COALESCE(cr.discount_amount, 0))
      ELSE cr.amount
    END
  ), 0)
  INTO v_credit_sales
  FROM public.credit_invoices cr
  WHERE cr.owner_id = v_owner_id AND cr.status = 'confirmed' AND cr.date BETWEEN p_from AND p_to;

  SELECT (v_cash_sales + COALESCE(SUM(p.amount), 0) - v_returns_cash)
  INTO v_income
  FROM public.payments p
  WHERE p.owner_id = v_owner_id AND p.date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(sp.amount), 0)
  INTO v_outcome
  FROM public.supplier_payments sp
  WHERE sp.owner_id = v_owner_id AND sp.payment_date BETWEEN p_from AND p_to;

  v_outcome := v_outcome + COALESCE((
    SELECT SUM(total_amount)
    FROM public.supplier_purchases
    WHERE owner_id = v_owner_id
      AND payment_type = 'cash'
      AND purchase_date BETWEEN p_from AND p_to
  ), 0);

  v_outcome := v_outcome + COALESCE((
    SELECT SUM(amount)
    FROM public.expenses
    WHERE owner_id = v_owner_id AND date BETWEEN p_from AND p_to
  ), 0);

  v_outcome := v_outcome - v_purchase_ret_cash;

  SELECT COALESCE(SUM(lb.live_balance), 0)
  INTO v_receivables
  FROM public.v_customer_live_balances lb
  WHERE lb.owner_id = v_owner_id;

  SELECT COALESCE(SUM(
    sp.opening_balance
    + COALESCE((SELECT SUM(total_amount) FROM public.supplier_purchases pu
                WHERE pu.supplier_id=sp.id AND pu.payment_type='credit'), 0)
    - COALESCE((SELECT SUM(amount) FROM public.supplier_payments pa
                WHERE pa.supplier_id=sp.id), 0)
    - COALESCE((SELECT SUM(total_amount) FROM public.supplier_returns sr
                WHERE sr.supplier_id=sp.id AND sr.settlement_method='reduce_payable'), 0)
  ), 0)
  INTO v_payables
  FROM public.suppliers sp
  WHERE sp.owner_id = v_owner_id;

  v_dso := CASE WHEN (v_credit_sales - v_returns_credit) > 0
    THEN ROUND(v_receivables / (v_credit_sales - v_returns_credit) * v_days, 1)
    ELSE 0 END;

  SELECT COALESCE(AVG(p.date - cr.date), 0)
  INTO v_avg_coll
  FROM public.payments p
  JOIN public.credit_invoices cr ON cr.id = p.credit_invoice_id
  WHERE p.owner_id = v_owner_id AND p.date BETWEEN p_from AND p_to AND p.credit_invoice_id IS NOT NULL;

  SELECT CASE WHEN COUNT(*) = 0 THEN 0
    ELSE ROUND(100.0 * COUNT(*) FILTER (
      WHERE COALESCE((
        SELECT MIN(pp.date) FROM public.payments pp WHERE pp.credit_invoice_id = cr.id
      ), p_to + 1) - cr.date <= 30
    ) / COUNT(*), 1)
  END
  INTO v_rate_30
  FROM public.credit_invoices cr
  WHERE cr.owner_id = v_owner_id AND cr.status = 'confirmed' AND cr.date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(ABS(sm.qty) * COALESCE(sm.avg_cost_snapshot, sm.unit_cost)), 0)
  INTO v_cogs
  FROM public.stock_movements sm
  WHERE sm.owner_id = v_owner_id
    AND sm.movement_type = 'out'
    AND sm.created_at::date BETWEEN p_from AND p_to
    AND sm.reference_type IN ('cash_invoice','credit_invoice');

  v_cogs := GREATEST(0, v_cogs - COALESCE((
    SELECT SUM(srl.qty * srl.avg_cost_snapshot)
    FROM public.sales_return_lines srl
    JOIN public.sales_returns sr ON sr.id = srl.return_id
    WHERE sr.owner_id = v_owner_id
      AND sr.return_date BETWEEN p_from AND p_to
      AND srl.condition = 'salable'
  ), 0));

  v_gross_margin := ((v_cash_sales + v_credit_sales) - (v_returns_cash + v_returns_credit)) - v_cogs;

  RETURN jsonb_build_object(
    'income',                 v_income,
    'outcome',                v_outcome,
    'net_profit',             v_income - v_outcome,
    'cash_sales',             v_cash_sales,
    'credit_sales',           v_credit_sales,
    'returns_total',          v_returns_cash + v_returns_credit,
    'purchase_returns_total', v_purchase_ret_cash + v_purchase_ret_credit,
    'receivables',            v_receivables,
    'payables',               v_payables,
    'dso',                    v_dso,
    'avg_collection_days',    v_avg_coll,
    'collection_rate_30d',    v_rate_30,
    'cogs',                   v_cogs,
    'gross_margin',           v_gross_margin
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.kpi_summary(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_summary(date, date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
