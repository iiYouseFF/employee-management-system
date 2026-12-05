-- Migration 0051: multi-unit packaging (package/carton vs single unit).
--
-- Adds optional packaging metadata to products and records how every stock
-- movement was sold (single unit vs package) on invoice, sales-return and
-- supplier-purchase lines. Stock continues to be tracked in BASE units:
--   base_qty = ROUND(qty * conversion_factor, 4)
-- The conversion factor is derived server-side from the product's
-- `units_per_package`; clients may not inflate it. Legacy rows are backfilled
-- with conversion_factor = 1 and base_qty = qty, so behaviour is unchanged
-- until a product is explicitly sold by package.
--
-- Additive and idempotent: new columns use IF NOT EXISTS, functions use
-- CREATE OR REPLACE (product_stock_summary_v3 is dropped/recreated only to
-- widen its return type), and no existing data is rewritten destructively.
--
-- Rollback notes (run in a new migration / manually, never edit this file):
--   DROP TRIGGER IF EXISTS trg_packaging_lines ON public.invoice_lines;
--   DROP TRIGGER IF EXISTS trg_packaging_lines ON public.sales_return_lines;
--   DROP TRIGGER IF EXISTS trg_packaging_lines ON public.supplier_purchase_lines;
--   DROP FUNCTION IF EXISTS public.set_packaging_line_fields();
--   DROP FUNCTION IF EXISTS public.resolve_line_packaging(uuid, text, text);
--   ALTER TABLE public.invoice_lines
--     DROP COLUMN IF EXISTS sold_unit_type,
--     DROP COLUMN IF EXISTS unit_label,
--     DROP COLUMN IF EXISTS conversion_factor,
--     DROP COLUMN IF EXISTS base_qty;
--   (repeat for sales_return_lines and supplier_purchase_lines)
--   ALTER TABLE public.products
--     DROP COLUMN IF EXISTS has_package,
--     DROP COLUMN IF EXISTS package_unit,
--     DROP COLUMN IF EXISTS units_per_package,
--     DROP COLUMN IF EXISTS package_price,
--     DROP COLUMN IF EXISTS package_cost;
--   Restore the previous definitions of product_reserved_qty,
--   product_stock_summary_v3 and the four save_* RPCs from migrations
--   0018/0034 (or the previous database dump) if a full rollback is needed.

-- ─── 1. Product packaging metadata ───────────────────────────────────────────
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS has_package       boolean        NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS package_unit      text,
  ADD COLUMN IF NOT EXISTS units_per_package numeric(14,4)  NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS package_price     numeric(14,2)  NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS package_cost      numeric(14,2)  NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_units_per_package_check'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_units_per_package_check
      CHECK (units_per_package >= 1);
  END IF;
END $$;

-- ─── 2. Line-level packaging fields ──────────────────────────────────────────
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['invoice_lines', 'sales_return_lines', 'supplier_purchase_lines']
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS sold_unit_type text NOT NULL DEFAULT ''unit''',
      v_table
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS unit_label text',
      v_table
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS conversion_factor numeric(14,4) NOT NULL DEFAULT 1',
      v_table
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS base_qty numeric(14,4)',
      v_table
    );

    EXECUTE format(
      'UPDATE public.%I SET base_qty = qty WHERE base_qty IS NULL',
      v_table
    );
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN base_qty SET DEFAULT 1',
      v_table
    );
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN base_qty SET NOT NULL',
      v_table
    );

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = v_table || '_sold_unit_type_check'
        AND conrelid = ('public.' || v_table)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (sold_unit_type IN (''unit'', ''package''))',
        v_table, v_table || '_sold_unit_type_check'
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = v_table || '_conversion_factor_check'
        AND conrelid = ('public.' || v_table)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (conversion_factor > 0)',
        v_table, v_table || '_conversion_factor_check'
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = v_table || '_base_qty_check'
        AND conrelid = ('public.' || v_table)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (base_qty >= 0)',
        v_table, v_table || '_base_qty_check'
      );
    END IF;
  END LOOP;
END $$;

-- Legacy invoice lines already store their chosen unit; reuse it as the label.
UPDATE public.invoice_lines
SET unit_label = COALESCE(NULLIF(btrim(unit), ''), unit_label)
WHERE unit_label IS NULL;

-- Fall back to the product's base unit for the other legacy tables.
UPDATE public.sales_return_lines l
SET unit_label = p.unit
FROM public.products p
WHERE p.id = l.product_id AND l.unit_label IS NULL;

UPDATE public.supplier_purchase_lines l
SET unit_label = p.unit
FROM public.products p
WHERE p.id = l.product_id AND l.unit_label IS NULL;

-- ─── 3. Server-side packaging resolver ───────────────────────────────────────
-- Always returns exactly one row so callers can SELECT ... INTO safely even if
-- the product id is stale. Package conversion is only honoured when the product
-- is actually marked as packaged; otherwise it degrades to a single unit.
CREATE OR REPLACE FUNCTION public.resolve_line_packaging(
  p_product_id    uuid,
  p_sold_unit_type text DEFAULT 'unit',
  p_unit_label    text DEFAULT NULL
)
RETURNS TABLE(sold_unit_type text, unit_label text, conversion_factor numeric)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN COALESCE(NULLIF(btrim(p_sold_unit_type), ''), 'unit') = 'package' THEN 'package'
      ELSE 'unit'
    END AS sold_unit_type,
    CASE
      WHEN COALESCE(NULLIF(btrim(p_sold_unit_type), ''), 'unit') = 'package'
        THEN COALESCE(NULLIF(btrim(p_unit_label), ''), NULLIF(btrim(p.package_unit), ''), 'كرتونة')
      ELSE COALESCE(NULLIF(btrim(p_unit_label), ''), NULLIF(btrim(p.unit), ''), 'قطعة')
    END AS unit_label,
    CASE
      WHEN COALESCE(NULLIF(btrim(p_sold_unit_type), ''), 'unit') = 'package'
        AND COALESCE(p.has_package, false)
        THEN GREATEST(COALESCE(p.units_per_package, 1), 1)
      ELSE 1
    END AS conversion_factor
  FROM (SELECT p_product_id AS id) v
  LEFT JOIN public.products p ON p.id = v.id;
$$;

-- ─── 4. Consistency trigger for direct writes ────────────────────────────────
-- RPCs derive these values themselves for validation, but the trigger keeps any
-- direct insert/update (imports, scripts) consistent as well.
CREATE OR REPLACE FUNCTION public.set_packaging_line_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_has_package       boolean;
  v_units_per_package numeric(14,4);
  v_package_unit      text;
  v_base_unit         text;
BEGIN
  SELECT p.has_package, p.units_per_package, p.package_unit, p.unit
  INTO v_has_package, v_units_per_package, v_package_unit, v_base_unit
  FROM public.products p
  WHERE p.id = NEW.product_id;

  IF COALESCE(NULLIF(btrim(NEW.sold_unit_type), ''), 'unit') = 'package' THEN
    NEW.sold_unit_type := 'package';
    IF COALESCE(v_has_package, false) THEN
      NEW.conversion_factor := GREATEST(COALESCE(v_units_per_package, 1), 1);
      NEW.unit_label := COALESCE(
        NULLIF(btrim(NEW.unit_label), ''),
        NULLIF(btrim(v_package_unit), ''),
        'كرتونة'
      );
    ELSE
      -- Packaging was disabled after the row was written: keep its stored factor.
      NEW.conversion_factor := GREATEST(COALESCE(NEW.conversion_factor, 1), 1);
      NEW.unit_label := COALESCE(NULLIF(btrim(NEW.unit_label), ''), 'كرتونة');
    END IF;
  ELSE
    NEW.sold_unit_type := 'unit';
    NEW.conversion_factor := 1;
    NEW.unit_label := COALESCE(
      NULLIF(btrim(NEW.unit_label), ''),
      NULLIF(btrim(v_base_unit), ''),
      'قطعة'
    );
  END IF;

  NEW.base_qty := ROUND(NEW.qty * NEW.conversion_factor, 4);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_packaging_lines ON public.invoice_lines;
CREATE TRIGGER trg_packaging_lines
  BEFORE INSERT OR UPDATE ON public.invoice_lines
  FOR EACH ROW EXECUTE FUNCTION public.set_packaging_line_fields();

DROP TRIGGER IF EXISTS trg_packaging_lines ON public.sales_return_lines;
CREATE TRIGGER trg_packaging_lines
  BEFORE INSERT OR UPDATE ON public.sales_return_lines
  FOR EACH ROW EXECUTE FUNCTION public.set_packaging_line_fields();

DROP TRIGGER IF EXISTS trg_packaging_lines ON public.supplier_purchase_lines;
CREATE TRIGGER trg_packaging_lines
  BEFORE INSERT OR UPDATE ON public.supplier_purchase_lines
  FOR EACH ROW EXECUTE FUNCTION public.set_packaging_line_fields();

-- ─── 5. Reservations now count base units ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.product_reserved_qty(p_owner_id uuid, p_product_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = 'public'
AS $$
  SELECT COALESCE(SUM(il.base_qty), 0)
  FROM public.invoice_lines il
  WHERE il.owner_id = p_owner_id
    AND il.product_id = p_product_id
    AND (
      (il.invoice_type = 'cash' AND EXISTS (
        SELECT 1 FROM public.cash_invoices ci
        WHERE ci.id = il.invoice_id AND ci.owner_id = p_owner_id AND ci.status = 'draft'
      ))
      OR
      (il.invoice_type = 'credit' AND EXISTS (
        SELECT 1 FROM public.credit_invoices cri
        WHERE cri.id = il.invoice_id AND cri.owner_id = p_owner_id AND cri.status = 'draft'
      ))
    );
$$;

-- ─── 6. save_cash_invoice ────────────────────────────────────────────────────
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
      (owner_id, date, invoice_no, customer_id, rep_id, item, notes, status, amount)
    VALUES (
      v_owner_id,
      (p_invoice->>'date')::date,
      p_invoice->>'invoice_no',
      NULLIF(p_invoice->>'customer_id','')::uuid,
      NULLIF(p_invoice->>'rep_id','')::uuid,
      COALESCE(p_invoice->>'item', ''),
      p_invoice->>'notes',
      v_status,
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

-- ─── 7. save_credit_invoice ──────────────────────────────────────────────────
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
      (owner_id, date, invoice_no, customer_id, rep_id, item, due_date, amount, paid)
    VALUES (
      v_owner_id,
      (p_invoice->>'date')::date,
      p_invoice->>'invoice_no',
      NULLIF(p_invoice->>'customer_id','')::uuid,
      NULLIF(p_invoice->>'rep_id','')::uuid,
      COALESCE(p_invoice->>'item', ''),
      NULLIF(p_invoice->>'due_date','')::date,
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

-- ─── 8. save_sales_return ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.save_sales_return(p_return jsonb, p_lines jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id      uuid := public.get_manager_id();
  v_return_id     uuid;
  v_line          jsonb;
  v_product_id    uuid;
  v_qty           numeric(14,4);
  v_unit_price    numeric(14,2);
  v_sold_unit_type text;
  v_unit_label    text;
  v_conversion    numeric(14,4);
  v_base_qty      numeric(14,4);
  v_condition     text;
  v_avg_cost      numeric(14,2);
  v_total_amount  numeric(14,2) := 0;
  v_pids          uuid[];
BEGIN
  IF NOT (public.is_manager() OR public.rep_has_permission('create_return')) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF public.is_sales_rep() THEN
    IF NOT public.rep_can_write_for(
      NULLIF(p_return->>'rep_id', '')::uuid,
      NULLIF(p_return->>'customer_id', '')::uuid
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    p_return := jsonb_set(p_return, '{rep_id}', to_jsonb(public.get_current_rep_id()::text));

    IF NULLIF(p_return->>'invoice_id', '') IS NOT NULL
       AND NOT public.rep_can_read_invoice(
         NULLIF(p_return->>'invoice_type', ''),
         (p_return->>'invoice_id')::uuid
       ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
  END IF;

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

  IF p_return->>'id' IS NOT NULL AND p_return->>'id' != '' THEN
    v_return_id := (p_return->>'id')::uuid;

    IF public.is_sales_rep() AND NOT EXISTS (
      SELECT 1 FROM public.sales_returns sr
      WHERE sr.id = v_return_id AND sr.owner_id = v_owner_id
        AND sr.rep_id = public.get_current_rep_id()
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;

    INSERT INTO public.stock_movements
      (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
       reference_type, reference_id, notes, created_by)
    SELECT
      owner_id, product_id, 'adjustment', -1 * qty, unit_cost, avg_cost_snapshot,
      'reversal', id,
      'تعديل مرتجع مبيعات ' || v_return_id::text,
      auth.uid()
    FROM public.stock_movements
    WHERE reference_type = 'sales_return'
      AND reference_id = v_return_id
      AND owner_id = v_owner_id
      AND movement_type = 'in';

    INSERT INTO public.stock_movements
      (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
       reference_type, reference_id, notes, created_by)
    SELECT
      owner_id, product_id, 'adjustment', 0, unit_cost, avg_cost_snapshot,
      'reversal', id,
      'تعديل مرتجع مبيعات تالف ' || v_return_id::text,
      auth.uid()
    FROM public.stock_movements
    WHERE reference_type = 'sales_return_spoilage'
      AND reference_id = v_return_id
      AND owner_id = v_owner_id;

    DELETE FROM public.sales_return_lines
    WHERE return_id = v_return_id
      AND EXISTS (
        SELECT 1 FROM public.sales_returns sr
        WHERE sr.id = v_return_id AND sr.owner_id = v_owner_id
      );

    UPDATE public.sales_returns
    SET
      customer_id   = (p_return->>'customer_id')::uuid,
      rep_id        = NULLIF(p_return->>'rep_id', '')::uuid,
      invoice_type  = NULLIF(p_return->>'invoice_type', ''),
      invoice_id    = NULLIF(p_return->>'invoice_id', '')::uuid,
      return_date   = COALESCE(NULLIF(p_return->>'return_date', '')::date, current_date),
      refund_method = COALESCE(p_return->>'refund_method', 'credit_balance'),
      notes         = p_return->>'notes',
      total_amount  = 0
    WHERE id = v_return_id AND owner_id = v_owner_id;
  ELSE
    INSERT INTO public.sales_returns (
      owner_id, customer_id, rep_id, invoice_type, invoice_id,
      return_date, refund_method, total_amount, notes
    ) VALUES (
      v_owner_id,
      (p_return->>'customer_id')::uuid,
      NULLIF(p_return->>'rep_id', '')::uuid,
      NULLIF(p_return->>'invoice_type', ''),
      NULLIF(p_return->>'invoice_id', '')::uuid,
      COALESCE(NULLIF(p_return->>'return_date', '')::date, current_date),
      COALESCE(p_return->>'refund_method', 'credit_balance'),
      0,
      p_return->>'notes'
    )
    RETURNING id INTO v_return_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_product_id := (v_line->>'product_id')::uuid;
    v_qty        := (v_line->>'qty')::numeric;
    v_unit_price := (v_line->>'unit_price')::numeric;
    v_condition  := COALESCE(v_line->>'condition', 'salable');

    SELECT r.sold_unit_type, r.unit_label, r.conversion_factor
    INTO v_sold_unit_type, v_unit_label, v_conversion
    FROM public.resolve_line_packaging(
      v_product_id, v_line->>'sold_unit_type', v_line->>'unit_label'
    ) r;

    v_base_qty := ROUND(v_qty * COALESCE(v_conversion, 1), 4);
    IF v_base_qty <= 0 THEN
      RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر';
    END IF;

    v_avg_cost := public.product_avg_cost(v_owner_id, v_product_id);

    INSERT INTO public.sales_return_lines (
      return_id, product_id, qty, unit_price, avg_cost_snapshot, condition,
      sold_unit_type, unit_label, conversion_factor, base_qty
    ) VALUES (
      v_return_id, v_product_id, v_qty, v_unit_price, v_avg_cost, v_condition,
      v_sold_unit_type, v_unit_label, v_conversion, v_base_qty
    );

    v_total_amount := v_total_amount + (v_qty * v_unit_price);

    IF v_condition = 'salable' THEN
      INSERT INTO public.stock_movements (
        owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
        reference_type, reference_id, notes, created_by
      ) VALUES (
        v_owner_id, v_product_id, 'in', v_base_qty, v_avg_cost, v_avg_cost,
        'sales_return', v_return_id,
        'مرتجع مبيعات سليم - استرداد للمخزن',
        auth.uid()
      );
    ELSE
      INSERT INTO public.stock_movements (
        owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
        reference_type, reference_id, notes, created_by
      ) VALUES (
        v_owner_id, v_product_id, 'adjustment', 0, v_avg_cost, v_avg_cost,
        'sales_return_spoilage', v_return_id,
        'مرتجع مبيعات تالف / هالك - لا يضاف للمخزون الصالح',
        auth.uid()
      );
    END IF;
  END LOOP;

  UPDATE public.sales_returns
  SET total_amount = v_total_amount
  WHERE id = v_return_id;

  RETURN v_return_id;
END;
$function$;

-- ─── 9. save_supplier_purchase ───────────────────────────────────────────────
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

      v_available := public.product_on_hand(v_owner_id, v_movement.product_id);
      IF v_available < v_movement.qty THEN
        SELECT name_ar INTO v_product_name FROM public.products WHERE id = v_movement.product_id;
        RAISE EXCEPTION 'لا يمكن تعديل الفاتورة: الكمية المتاحة من "%" (%) أقل من كمية الفاتورة (%)',
          COALESCE(v_product_name, v_movement.product_id::text), v_available, v_movement.qty;
      END IF;

      INSERT INTO public.stock_movements
        (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
         reference_type, reference_id, notes, created_by)
      VALUES
        (v_owner_id, v_movement.product_id, 'adjustment', -v_movement.qty,
         v_movement.unit_cost, v_movement.unit_cost, 'reversal', v_movement.id,
         'تصحيح تعديل فاتورة مشتريات ' || v_purchase_id::text, auth.uid());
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

-- ─── 10. Stock summary v3: expose packaging metadata ─────────────────────────
-- The return type gains four columns, so the function must be dropped first.
-- No view depends on it (verified before applying); stock_alerts_summary calls
-- it by name at runtime and keeps working.
DROP FUNCTION IF EXISTS public.product_stock_summary_v3();

CREATE OR REPLACE FUNCTION public.product_stock_summary_v3()
RETURNS TABLE(
  product_id uuid,
  name_ar text,
  name_en text,
  sku text,
  unit text,
  category text,
  price numeric,
  on_hand numeric,
  reserved_qty numeric,
  available_qty numeric,
  avg_cost numeric,
  stock_value numeric,
  min_stock_alert numeric,
  expiry_date date,
  batch_number text,
  days_to_expiry integer,
  alert_status text,
  is_active boolean,
  has_package boolean,
  package_unit text,
  units_per_package numeric,
  package_price numeric
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH reserved AS (
    SELECT il.product_id, SUM(il.base_qty) AS res_qty
    FROM public.invoice_lines il
    WHERE il.owner_id = public.get_manager_id()
      AND (
        (il.invoice_type = 'cash' AND EXISTS (
          SELECT 1 FROM public.cash_invoices ci
          WHERE ci.id = il.invoice_id AND ci.owner_id = public.get_manager_id() AND ci.status = 'draft'
        ))
        OR
        (il.invoice_type = 'credit' AND EXISTS (
          SELECT 1 FROM public.credit_invoices cri
          WHERE cri.id = il.invoice_id AND cri.owner_id = public.get_manager_id() AND cri.status = 'draft'
        ))
      )
    GROUP BY il.product_id
  ),
  settings AS (
    SELECT COALESCE(s.low_stock_threshold, 10)::numeric(14,4) AS threshold
    FROM public.app_settings s
    WHERE s.owner_id = public.get_manager_id()
  ),
  base AS (
    SELECT
      p.id,
      p.name_ar,
      p.name_en,
      p.sku,
      p.unit,
      p.category,
      p.price,
      COALESCE(SUM(sm.qty), 0)::numeric(14,4) AS on_hand,
      COALESCE(r.res_qty, 0)::numeric(14,4) AS reserved_qty,
      (COALESCE(SUM(sm.qty), 0) - COALESCE(r.res_qty, 0))::numeric(14,4) AS available_qty,
      CASE
        WHEN SUM(CASE WHEN sm.qty > 0 THEN sm.qty ELSE 0 END) = 0 THEN 0::numeric(14,2)
        ELSE ROUND(
          SUM(CASE WHEN sm.qty > 0 THEN sm.qty * sm.unit_cost ELSE 0 END) /
          SUM(CASE WHEN sm.qty > 0 THEN sm.qty ELSE 0 END), 2
        )::numeric(14,2)
      END AS avg_cost,
      CASE
        WHEN p.min_stock_alert IS NULL OR p.min_stock_alert <= 1
          THEN COALESCE((SELECT threshold FROM settings), 10)::numeric(14,4)
        ELSE p.min_stock_alert::numeric(14,4)
      END AS effective_threshold,
      p.expiry_date,
      p.batch_number,
      p.is_active,
      p.sort_order,
      p.has_package,
      p.package_unit,
      p.units_per_package,
      p.package_price
    FROM public.products p
    LEFT JOIN public.stock_movements sm
      ON sm.product_id = p.id
      AND sm.owner_id = public.get_manager_id()
    LEFT JOIN reserved r ON r.product_id = p.id
    WHERE p.owner_id = public.get_manager_id()
      AND (NOT public.is_sales_rep() OR public.rep_has_permission('view_inventory'))
    GROUP BY
      p.id, p.name_ar, p.name_en, p.sku, p.unit, p.category, p.price,
      p.min_stock_alert, p.expiry_date, p.batch_number, p.is_active,
      p.sort_order, p.has_package, p.package_unit, p.units_per_package,
      p.package_price, r.res_qty
  )
  SELECT
    b.id AS product_id,
    b.name_ar,
    b.name_en,
    b.sku,
    b.unit,
    b.category,
    b.price,
    b.on_hand,
    b.reserved_qty,
    b.available_qty,
    b.avg_cost,
    (b.on_hand * b.avg_cost)::numeric(14,2) AS stock_value,
    b.effective_threshold AS min_stock_alert,
    b.expiry_date,
    b.batch_number,
    CASE WHEN b.expiry_date IS NOT NULL THEN (b.expiry_date - CURRENT_DATE)::integer ELSE NULL END AS days_to_expiry,
    CASE
      WHEN b.available_qty <= 0 THEN 'out_of_stock'
      WHEN b.expiry_date IS NOT NULL AND b.expiry_date < CURRENT_DATE THEN 'expired'
      WHEN b.expiry_date IS NOT NULL AND (b.expiry_date - CURRENT_DATE) <= 30 THEN 'expiring_soon'
      WHEN b.available_qty <= b.effective_threshold THEN 'low_stock'
      ELSE 'ok'
    END AS alert_status,
    b.is_active,
    COALESCE(b.has_package, false) AS has_package,
    b.package_unit,
    COALESCE(b.units_per_package, 1) AS units_per_package,
    COALESCE(b.package_price, 0) AS package_price
  FROM base b
  ORDER BY b.sort_order, b.name_ar;
$function$;

-- ─── 11. Grants ──────────────────────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.resolve_line_packaging(uuid, text, text)
  TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.product_stock_summary_v3()
  TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.product_stock_summary_v3() FROM PUBLIC, anon;

-- Stock helpers are SECURITY DEFINER and take an arbitrary owner id; only
-- signed-in callers (and the service role) may execute them.
REVOKE ALL ON FUNCTION public.product_on_hand(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.product_reserved_qty(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.product_atp(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.product_on_hand(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.product_reserved_qty(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.product_atp(uuid, uuid) TO authenticated, service_role;

-- ─── 12. PostgREST schema cache ──────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';
