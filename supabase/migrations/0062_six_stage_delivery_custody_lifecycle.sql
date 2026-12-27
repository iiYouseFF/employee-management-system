-- Migration 0062: Six-stage marketplace delivery / custody lifecycle.
-- Repo parity note: originally authored as 0059 and already applied remotely on
-- 2026-12-12 as `six_stage_delivery_custody_lifecycle`. Renumbered to 0062
-- because 0059-0061 are now HR migrations. Additive/idempotent; no remote apply
-- needed. Internal references to 0059 below use the original numbering.
--
-- Adds the strict Cartona / MaxAB order pipeline:
--   preparing -> loading -> delivery -> outcome -> in_custody -> posted
--
-- Adds:
--   1. public.marketplace_orders        — one row per imported marketplace order.
--   2. public.marketplace_order_lines   — ordered vs delivered quantity per product.
--   3. public.rep_custody_entries       — driver cash ledger (collected / deposit).
--   4. stock_movements.movement_type extended with 'route_dispatch' and
--      'route_return' so loading a truck and returning undelivered goods are
--      auditable without touching invoice RPCs.
--   5. Four SECURITY DEFINER transition RPCs:
--        assign_orders_to_loading(uuid[], uuid)
--        start_orders_delivery(uuid[])
--        record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric)
--        accountant_post_custody_orders(uuid[])
--
-- Stock convention:
--   route_dispatch  = negative base qty (goods leave the warehouse on a truck)
--   route_return    = positive base qty (undelivered goods come back)
--   accountant_post_custody_orders never moves stock again; the net effect of
--   dispatch + return equals the delivered base quantity.
--
-- Posting convention:
--   credit order -> one credit_invoices row (amount = delivered net,
--                   paid = driver cash + app settled, remainder = customer credit)
--   cash order   -> one cash_invoices row (amount = delivered net) so sales KPIs
--                   never double count; the driver/app split stays on
--                   marketplace_orders for reporting and custody.
--   driver cash  -> rep_custody_entries 'cash_collected' at custody handover and
--                   a matching 'deposit' when the accountant posts.
--
-- Additive & idempotent: CREATE TABLE/INDEX IF NOT EXISTS, DROP POLICY IF EXISTS,
-- CREATE OR REPLACE FUNCTION, guarded constraint swap. No applied migration is
-- edited and no existing data is rewritten.
--
-- Rollback notes (manual, in a NEW migration; never edit this file):
--   DROP FUNCTION IF EXISTS public.accountant_post_custody_orders(uuid[]);
--   DROP FUNCTION IF EXISTS public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric);
--   DROP FUNCTION IF EXISTS public.start_orders_delivery(uuid[]);
--   DROP FUNCTION IF EXISTS public.assign_orders_to_loading(uuid[], uuid);
--   DROP TABLE IF EXISTS public.rep_custody_entries;
--   DROP TABLE IF EXISTS public.marketplace_order_lines;
--   DROP TABLE IF EXISTS public.marketplace_orders;
--   Restore the movement_type CHECK:
--     ALTER TABLE public.stock_movements DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
--     ALTER TABLE public.stock_movements ADD CONSTRAINT stock_movements_movement_type_check
--       CHECK (movement_type IN ('in','out','adjustment'));
--   (Deleting the restored CHECK fails if route_* rows exist; archive or delete
--    those audit rows first.)

BEGIN;

-- ─── 1. marketplace_orders ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.marketplace_orders (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            uuid          NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_app          text          NOT NULL CHECK (source_app IN ('cartona', 'maxab')),
  external_order_id   text          NOT NULL,
  customer_id         uuid          REFERENCES public.customers(id) ON DELETE RESTRICT,
  rep_id              uuid          REFERENCES public.reps(id) ON DELETE SET NULL,
  order_date          date          NOT NULL DEFAULT CURRENT_DATE,
  invoice_type        text          NOT NULL DEFAULT 'cash' CHECK (invoice_type IN ('cash', 'credit')),
  stage               text          NOT NULL DEFAULT 'preparing'
                                    CHECK (stage IN ('preparing', 'loading', 'delivery', 'outcome', 'in_custody', 'posted')),
  total_amount        numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  discount_amount     numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  driver_cash_amount  numeric(14,2) NOT NULL DEFAULT 0 CHECK (driver_cash_amount >= 0),
  app_settled_amount  numeric(14,2) NOT NULL DEFAULT 0 CHECK (app_settled_amount >= 0),
  credit_amount       numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0),
  due_date            date,
  notes               text          NOT NULL DEFAULT '',
  created_by          uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  assigned_at         timestamptz,
  shipped_at          timestamptz,
  outcome_at          timestamptz,
  custody_at          timestamptz,
  posted_at           timestamptz,
  created_at          timestamptz   NOT NULL DEFAULT now(),
  updated_at          timestamptz   NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_marketplace_orders_external
  ON public.marketplace_orders (owner_id, source_app, external_order_id);

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_owner_stage
  ON public.marketplace_orders (owner_id, stage);

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_owner_rep
  ON public.marketplace_orders (owner_id, rep_id);

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_customer
  ON public.marketplace_orders (customer_id);

ALTER TABLE public.marketplace_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketplace_orders_manager_all ON public.marketplace_orders;
CREATE POLICY marketplace_orders_manager_all
  ON public.marketplace_orders
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());

DROP POLICY IF EXISTS marketplace_orders_rep_select ON public.marketplace_orders;
CREATE POLICY marketplace_orders_rep_select
  ON public.marketplace_orders
  FOR SELECT
  USING (
    owner_id = public.current_owner_id()
    AND rep_id = public.get_current_rep_id()
  );

REVOKE ALL ON public.marketplace_orders FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_orders TO authenticated, service_role;

COMMENT ON TABLE public.marketplace_orders IS
  'Cartona/MaxAB orders moving through preparing -> loading -> delivery -> outcome -> in_custody -> posted.';

-- ─── 2. marketplace_order_lines ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.marketplace_order_lines (
  id                uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          uuid          NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id          uuid          NOT NULL REFERENCES public.marketplace_orders(id) ON DELETE CASCADE,
  product_id        uuid          NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  ordered_qty       numeric(14,4) NOT NULL CHECK (ordered_qty > 0),
  delivered_qty     numeric(14,4) NOT NULL DEFAULT 0
                                  CHECK (delivered_qty >= 0 AND delivered_qty <= ordered_qty),
  unit_price        numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  sold_unit_type    text          NOT NULL DEFAULT 'unit' CHECK (sold_unit_type IN ('unit', 'package')),
  unit_label        text,
  conversion_factor numeric(14,4) NOT NULL DEFAULT 1 CHECK (conversion_factor > 0),
  line_total        numeric(14,2) GENERATED ALWAYS AS (ROUND(ordered_qty * unit_price, 2)) STORED,
  delivered_total   numeric(14,2) GENERATED ALWAYS AS (ROUND(delivered_qty * unit_price, 2)) STORED,
  created_at        timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (order_id, product_id, sold_unit_type)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_order_lines_order
  ON public.marketplace_order_lines (order_id);

CREATE INDEX IF NOT EXISTS idx_marketplace_order_lines_product
  ON public.marketplace_order_lines (owner_id, product_id);

ALTER TABLE public.marketplace_order_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketplace_order_lines_manager_all ON public.marketplace_order_lines;
CREATE POLICY marketplace_order_lines_manager_all
  ON public.marketplace_order_lines
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());

DROP POLICY IF EXISTS marketplace_order_lines_rep_select ON public.marketplace_order_lines;
CREATE POLICY marketplace_order_lines_rep_select
  ON public.marketplace_order_lines
  FOR SELECT
  USING (
    owner_id = public.current_owner_id()
    AND EXISTS (
      SELECT 1 FROM public.marketplace_orders o
      WHERE o.id = marketplace_order_lines.order_id
        AND o.rep_id = public.get_current_rep_id()
    )
  );

REVOKE ALL ON public.marketplace_order_lines FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_order_lines TO authenticated, service_role;

COMMENT ON TABLE public.marketplace_order_lines IS
  'Ordered vs delivered quantity per marketplace order line. line_total is gross ordered value, delivered_total is what was accepted on the route.';

-- ─── 3. rep_custody_entries ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.rep_custody_entries (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid          NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rep_id      uuid          NOT NULL REFERENCES public.reps(id) ON DELETE RESTRICT,
  order_id    uuid          REFERENCES public.marketplace_orders(id) ON DELETE CASCADE,
  entry_type  text          NOT NULL CHECK (entry_type IN ('cash_collected', 'deposit', 'adjustment')),
  amount      numeric(14,2) NOT NULL CHECK (amount > 0),
  entry_date  date          NOT NULL DEFAULT CURRENT_DATE,
  notes       text          NOT NULL DEFAULT '',
  created_by  uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  timestamptz   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rep_custody_entries_owner_rep
  ON public.rep_custody_entries (owner_id, rep_id, entry_date);

CREATE INDEX IF NOT EXISTS idx_rep_custody_entries_order
  ON public.rep_custody_entries (order_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rep_custody_entries_order_type
  ON public.rep_custody_entries (order_id, entry_type)
  WHERE order_id IS NOT NULL AND entry_type IN ('cash_collected', 'deposit');

ALTER TABLE public.rep_custody_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rep_custody_entries_manager_all ON public.rep_custody_entries;
CREATE POLICY rep_custody_entries_manager_all
  ON public.rep_custody_entries
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());

DROP POLICY IF EXISTS rep_custody_entries_rep_select ON public.rep_custody_entries;
CREATE POLICY rep_custody_entries_rep_select
  ON public.rep_custody_entries
  FOR SELECT
  USING (
    owner_id = public.current_owner_id()
    AND rep_id = public.get_current_rep_id()
  );

REVOKE ALL ON public.rep_custody_entries FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rep_custody_entries TO authenticated, service_role;

COMMENT ON TABLE public.rep_custody_entries IS
  'Cash-in-custody ledger per rep. cash_collected when the driver hands over money, deposit when the accountant posts it.';

-- ─── 4. Extend stock_movements.movement_type ─────────────────────────────────
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.stock_movements'::regclass
      AND contype = 'c'
      AND conname LIKE '%movement_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.stock_movements DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('in', 'out', 'adjustment', 'route_dispatch', 'route_return'));

-- ─── 5. Transition RPC: preparing -> loading ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.assign_orders_to_loading(
  p_order_ids uuid[],
  p_rep_id    uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_count    integer;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلب';
  END IF;

  IF p_rep_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.reps r
    WHERE r.id = p_rep_id AND r.owner_id = v_owner_id AND r.is_active
  ) THEN
    RAISE EXCEPTION 'المندوب غير موجود أو غير مفعّل';
  END IF;

  PERFORM 1
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
  ORDER BY id
  FOR UPDATE;

  SELECT COUNT(*) INTO v_count
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

  IF v_count <> (SELECT COUNT(DISTINCT x) FROM unnest(p_order_ids) AS x) THEN
    RAISE EXCEPTION 'بعض الطلبات غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id AND stage <> 'preparing'
  ) THEN
    RAISE EXCEPTION 'لا يمكن تحميل طلبات ليست في مرحلة التجهيز';
  END IF;

  UPDATE public.marketplace_orders
  SET stage       = 'loading',
      rep_id      = COALESCE(p_rep_id, rep_id),
      assigned_at = now(),
      updated_at  = now()
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.assign_orders_to_loading(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_orders_to_loading(uuid[], uuid) TO authenticated, service_role;

-- ─── 6. Transition RPC: loading -> delivery (dispatch stock) ─────────────────
CREATE OR REPLACE FUNCTION public.start_orders_delivery(p_order_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id  uuid := public.get_manager_id();
  v_allow_neg boolean;
  v_order     record;
  v_line      record;
  v_base_qty  numeric(14,4);
  v_avg_cost  numeric(14,2);
  v_count     integer := 0;
BEGIN
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلب';
  END IF;

  IF NOT public.is_manager() THEN
    IF NOT public.is_sales_rep() OR EXISTS (
      SELECT 1 FROM public.marketplace_orders
      WHERE id = ANY(p_order_ids)
        AND owner_id = v_owner_id
        AND (rep_id IS DISTINCT FROM public.get_current_rep_id())
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg
  FROM public.app_settings WHERE owner_id = v_owner_id;
  v_allow_neg := COALESCE(v_allow_neg, false);

  PERFORM 1
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
  ORDER BY id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id AND stage <> 'loading'
  ) THEN
    RAISE EXCEPTION 'لا يمكن بدء تسليم طلبات ليست في مرحلة التحميل';
  END IF;

  PERFORM p.id
  FROM public.products p
  WHERE p.owner_id = v_owner_id
    AND p.id IN (
      SELECT l.product_id
      FROM public.marketplace_order_lines l
      WHERE l.order_id = ANY(p_order_ids)
    )
  ORDER BY p.id
  FOR UPDATE;

  FOR v_order IN
    SELECT * FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
    ORDER BY id
  LOOP
    FOR v_line IN
      SELECT * FROM public.marketplace_order_lines
      WHERE order_id = v_order.id AND owner_id = v_owner_id
      ORDER BY id
    LOOP
      v_base_qty := ROUND(v_line.ordered_qty * v_line.conversion_factor, 4);
      v_avg_cost := public.product_avg_cost(v_owner_id, v_line.product_id);

      IF NOT v_allow_neg
         AND NOT EXISTS (
           SELECT 1 FROM public.stock_movements sm
           WHERE sm.reference_type = 'marketplace_order'
             AND sm.reference_id = v_order.id
             AND sm.product_id = v_line.product_id
             AND sm.movement_type = 'route_dispatch'
         )
         AND public.product_on_hand(v_owner_id, v_line.product_id) < v_base_qty
      THEN
        RAISE EXCEPTION 'الكمية المتاحة من "%" أقل من المطلوب لتحميل الطلب',
          COALESCE((SELECT name_ar FROM public.products WHERE id = v_line.product_id), v_line.product_id::text);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.stock_movements sm
        WHERE sm.reference_type = 'marketplace_order'
          AND sm.reference_id = v_order.id
          AND sm.product_id = v_line.product_id
          AND sm.movement_type = 'route_dispatch'
      ) THEN
        INSERT INTO public.stock_movements
          (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
           reference_type, reference_id, notes, created_by)
        VALUES (
          v_owner_id, v_line.product_id, 'route_dispatch', -v_base_qty,
          v_line.unit_price, v_avg_cost,
          'marketplace_order', v_order.id,
          'تحميل سيارة — ' || v_order.source_app || ' / ' || v_order.external_order_id,
          auth.uid()
        );
      END IF;
    END LOOP;

    UPDATE public.marketplace_orders
    SET stage = 'delivery', shipped_at = now(), updated_at = now()
    WHERE id = v_order.id AND owner_id = v_owner_id;
  END LOOP;

  SELECT COUNT(*) INTO v_count
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.start_orders_delivery(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_orders_delivery(uuid[]) TO authenticated, service_role;

-- ─── 7. Transition RPC: delivery -> outcome -> in_custody ────────────────────
-- Stage-aware:
--   delivery -> outcome : saves delivered quantities, prorated discount and the
--                          payment split, and returns undelivered stock.
--   outcome  -> in_custody : records driver cash in rep_custody_entries and
--                          moves the order to the accountant queue.
CREATE OR REPLACE FUNCTION public.record_delivery_outcome_to_custody(
  p_order_id     uuid,
  p_lines        jsonb DEFAULT '[]'::jsonb,
  p_driver_cash  numeric DEFAULT 0,
  p_app_settled  numeric DEFAULT 0
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id        uuid := public.get_manager_id();
  v_order           public.marketplace_orders%ROWTYPE;
  v_line            record;
  v_map             jsonb := '{}'::jsonb;
  v_el              jsonb;
  v_new_qty         numeric(14,4);
  v_old_qty         numeric(14,4);
  v_ordered_total   numeric(14,2) := 0;
  v_delivered_gross numeric(14,2) := 0;
  v_discount        numeric(14,2) := 0;
  v_net             numeric(14,2) := 0;
  v_driver          numeric(14,2) := ROUND(COALESCE(p_driver_cash, 0), 2);
  v_app             numeric(14,2) := ROUND(COALESCE(p_app_settled, 0), 2);
  v_credit          numeric(14,2);
  v_base_old        numeric(14,4);
  v_base_new        numeric(14,4);
  v_returned_base   numeric(14,4);
  v_already_base    numeric(14,4);
  v_delta           numeric(14,4);
  v_avg_cost        numeric(14,2);
BEGIN
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT * INTO v_order
  FROM public.marketplace_orders
  WHERE id = p_order_id AND owner_id = v_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'الطلب غير موجود';
  END IF;

  IF NOT public.is_manager()
     AND (NOT public.is_sales_rep() OR v_order.rep_id IS DISTINCT FROM public.get_current_rep_id()) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF v_order.stage = 'outcome' THEN
    IF v_driver > 0 AND NOT EXISTS (
      SELECT 1 FROM public.rep_custody_entries
      WHERE order_id = v_order.id AND entry_type = 'cash_collected'
    ) THEN
      IF v_order.rep_id IS NULL THEN
        RAISE EXCEPTION 'لا يمكن تسجيل عهدة نقدية بدون مندوب';
      END IF;
      INSERT INTO public.rep_custody_entries
        (owner_id, rep_id, order_id, entry_type, amount, entry_date, notes, created_by)
      VALUES (
        v_owner_id, v_order.rep_id, v_order.id, 'cash_collected',
        v_driver, COALESCE(v_order.outcome_at::date, CURRENT_DATE),
        'نقدية محصلة من طلب ' || v_order.source_app || ' / ' || v_order.external_order_id,
        auth.uid()
      );
    END IF;

    UPDATE public.marketplace_orders
    SET stage = 'in_custody', custody_at = now(), updated_at = now()
    WHERE id = v_order.id;

    RETURN 'in_custody';
  END IF;

  IF v_order.stage <> 'delivery' THEN
    RAISE EXCEPTION 'لا يمكن تسجيل نتيجة لطلب في مرحلة %', v_order.stage;
  END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'يجب إدخال الكميات المسلّمة لكل صنف';
  END IF;

  FOR v_el IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    IF (v_el->>'line_id') IS NULL OR (v_el->>'delivered_qty') IS NULL THEN
      RAISE EXCEPTION 'بيانات الكميات المسلّمة غير مكتملة';
    END IF;
    v_map := v_map || jsonb_build_object(v_el->>'line_id', (v_el->>'delivered_qty')::numeric);
  END LOOP;

  FOR v_line IN
    SELECT * FROM public.marketplace_order_lines
    WHERE order_id = v_order.id AND owner_id = v_owner_id
    ORDER BY id
  LOOP
    IF NOT (v_map ? v_line.id::text) THEN
      RAISE EXCEPTION 'الكمية المسلّمة للصنف "%" غير محددة',
        COALESCE((SELECT name_ar FROM public.products WHERE id = v_line.product_id), v_line.product_id::text);
    END IF;
  END LOOP;

  FOR v_line IN
    SELECT * FROM public.marketplace_order_lines
    WHERE order_id = v_order.id AND owner_id = v_owner_id
    ORDER BY id
  LOOP
    v_new_qty := ROUND((v_map->>v_line.id::text)::numeric, 4);
    v_old_qty := v_line.delivered_qty;

    IF v_new_qty < 0 OR v_new_qty > v_line.ordered_qty THEN
      RAISE EXCEPTION 'الكمية المسلّمة للصنف "%" يجب أن تكون بين صفر و %',
        COALESCE((SELECT name_ar FROM public.products WHERE id = v_line.product_id), v_line.product_id::text),
        v_line.ordered_qty;
    END IF;

    v_ordered_total   := v_ordered_total + ROUND(v_line.ordered_qty * v_line.unit_price, 2);
    v_delivered_gross := v_delivered_gross + ROUND(v_new_qty * v_line.unit_price, 2);

    -- Keep the stock ledger consistent on re-edits: reconcile the cumulative
    -- route_return quantity for this product with the new undelivered quantity.
    v_base_old := ROUND((v_line.ordered_qty - v_old_qty) * v_line.conversion_factor, 4);
    v_base_new := ROUND((v_line.ordered_qty - v_new_qty) * v_line.conversion_factor, 4);

    SELECT COALESCE(SUM(qty), 0) INTO v_already_base
    FROM public.stock_movements
    WHERE reference_type = 'marketplace_order'
      AND reference_id = v_order.id
      AND product_id = v_line.product_id
      AND movement_type = 'route_return';

    v_returned_base := v_base_new;
    v_delta := ROUND(v_returned_base - v_already_base, 4);

    IF ABS(v_delta) > 0.0001 THEN
      v_avg_cost := public.product_avg_cost(v_owner_id, v_line.product_id);
      INSERT INTO public.stock_movements
        (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
         reference_type, reference_id, notes, created_by)
      VALUES (
        v_owner_id, v_line.product_id, 'route_return', v_delta,
        v_line.unit_price, v_avg_cost,
        'marketplace_order', v_order.id,
        'مرتجع من سيارة — ' || v_order.source_app || ' / ' || v_order.external_order_id,
        auth.uid()
      );
    END IF;

    UPDATE public.marketplace_order_lines
    SET delivered_qty = v_new_qty
    WHERE id = v_line.id;
  END LOOP;

  v_discount := CASE
    WHEN v_ordered_total > 0
      THEN ROUND(v_order.discount_amount * v_delivered_gross / v_ordered_total, 2)
    ELSE 0
  END;
  v_net    := GREATEST(0, ROUND(v_delivered_gross - v_discount, 2));
  v_credit := ROUND(v_net - v_driver - v_app, 2);

  IF v_driver < 0 OR v_app < 0 THEN
    RAISE EXCEPTION 'مبالغ التحصيل لا يمكن أن تكون سالبة';
  END IF;

  IF v_credit < -0.01 THEN
    RAISE EXCEPTION 'مجموع النقدية والتسوية (%) أكبر من صافي قيمة الطلب (%)',
      ROUND(v_driver + v_app, 2), v_net;
  END IF;

  IF v_credit < 0 THEN
    v_credit := 0;
  END IF;

  IF v_order.invoice_type = 'cash' AND v_credit > 0.01 THEN
    RAISE EXCEPTION 'الطلب النقدي يجب أن يكتمل تحصيله بالكامل (متبقي %)', v_credit;
  END IF;

  UPDATE public.marketplace_orders
  SET total_amount       = v_net,
      discount_amount    = v_discount,
      driver_cash_amount = v_driver,
      app_settled_amount = v_app,
      credit_amount      = v_credit,
      outcome_at         = now(),
      stage              = 'outcome',
      updated_at         = now()
  WHERE id = v_order.id;

  RETURN 'outcome';
END;
$function$;

REVOKE ALL ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric) TO authenticated, service_role;

-- ─── 8. Transition RPC: in_custody -> posted (create invoices) ───────────────
CREATE OR REPLACE FUNCTION public.accountant_post_custody_orders(p_order_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id     uuid := public.get_manager_id();
  v_order        public.marketplace_orders%ROWTYPE;
  v_line         record;
  v_primary_id   uuid;
  v_no           text;
  v_ext          text;
  v_net          numeric(14,2);
  v_due          date;
  v_count        integer := 0;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلب';
  END IF;

  PERFORM 1
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
  ORDER BY id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id AND stage <> 'in_custody'
  ) THEN
    RAISE EXCEPTION 'لا يمكن ترحيل طلبات ليست في العهدة';
  END IF;

  FOR v_order IN
    SELECT * FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
    ORDER BY id
  LOOP
    IF v_order.customer_id IS NULL THEN
      RAISE EXCEPTION 'الطلب % ليس له عميل', v_order.external_order_id;
    END IF;

    v_net := GREATEST(0, COALESCE(v_order.total_amount, 0));
    v_due := COALESCE(v_order.due_date, (COALESCE(v_order.outcome_at, now())::date + 15));
    v_no  := UPPER(v_order.source_app) || '-' || v_order.external_order_id;
    v_ext := v_order.external_order_id;
    v_primary_id := NULL;

    IF v_order.invoice_type = 'credit' THEN
      INSERT INTO public.credit_invoices
        (owner_id, date, invoice_no, customer_id, rep_id, item, due_date,
         source_app, external_order_id, discount_amount, amount, paid, status)
      VALUES (
        v_owner_id,
        COALESCE(v_order.outcome_at, now())::date,
        v_no,
        v_order.customer_id,
        v_order.rep_id,
        'طلبات ' || CASE WHEN v_order.source_app = 'cartona' THEN 'كرتونة' ELSE 'مكسب' END,
        v_due,
        v_order.source_app,
        v_ext,
        v_order.discount_amount,
        v_net,
        LEAST(v_net, v_order.driver_cash_amount + v_order.app_settled_amount),
        'confirmed'
      )
      RETURNING id INTO v_primary_id;
    ELSE
      -- One cash invoice per order keeps sales totals single-counted. The
      -- driver/app split stays on marketplace_orders and in the notes.
      INSERT INTO public.cash_invoices
        (owner_id, date, invoice_no, customer_id, rep_id, item, notes,
         source_app, external_order_id, discount_amount, amount, status)
      VALUES (
        v_owner_id,
        COALESCE(v_order.outcome_at, now())::date,
        v_no,
        v_order.customer_id,
        CASE WHEN v_order.driver_cash_amount > 0 THEN v_order.rep_id ELSE NULL END,
        'طلبات ' || CASE WHEN v_order.source_app = 'cartona' THEN 'كرتونة' ELSE 'مكسب' END,
        format('تحصيل: نقدية مندوب %s — تسوية تطبيق %s — ',
               v_order.driver_cash_amount, v_order.app_settled_amount)
          || v_order.source_app || ' / ' || v_order.external_order_id,
        v_order.source_app,
        v_ext,
        v_order.discount_amount,
        v_net,
        'confirmed'
      )
      RETURNING id INTO v_primary_id;
    END IF;

    -- Invoice lines are detail only (stock already moved on dispatch/return).
    IF v_primary_id IS NOT NULL THEN
      FOR v_line IN
        SELECT l.*, p.name_ar, p.unit, p.package_unit
        FROM public.marketplace_order_lines l
        JOIN public.products p ON p.id = l.product_id
        WHERE l.order_id = v_order.id AND l.owner_id = v_owner_id
          AND l.delivered_qty > 0
        ORDER BY l.id
      LOOP
        INSERT INTO public.invoice_lines
          (owner_id, invoice_type, invoice_id, product_id, qty, unit_price, unit,
           sold_unit_type, unit_label, conversion_factor, base_qty)
        VALUES (
          v_owner_id,
          CASE WHEN v_order.invoice_type = 'credit' THEN 'credit' ELSE 'cash' END,
          v_primary_id,
          v_line.product_id,
          v_line.delivered_qty,
          v_line.unit_price,
          COALESCE(NULLIF(btrim(v_line.unit_label), ''),
                   CASE WHEN v_line.sold_unit_type = 'package' THEN v_line.package_unit ELSE v_line.unit END),
          v_line.sold_unit_type,
          COALESCE(NULLIF(btrim(v_line.unit_label), ''),
                   CASE WHEN v_line.sold_unit_type = 'package' THEN v_line.package_unit ELSE v_line.unit END),
          v_line.conversion_factor,
          ROUND(v_line.delivered_qty * v_line.conversion_factor, 4)
        );
      END LOOP;
    END IF;

    IF v_order.driver_cash_amount > 0 AND v_order.rep_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.rep_custody_entries
        WHERE order_id = v_order.id AND entry_type = 'cash_collected'
      ) THEN
        INSERT INTO public.rep_custody_entries
          (owner_id, rep_id, order_id, entry_type, amount, entry_date, notes, created_by)
        VALUES (
          v_owner_id, v_order.rep_id, v_order.id, 'cash_collected',
          v_order.driver_cash_amount, CURRENT_DATE,
          'نقدية محصلة من طلب ' || v_order.source_app || ' / ' || v_order.external_order_id,
          auth.uid()
        );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.rep_custody_entries
        WHERE order_id = v_order.id AND entry_type = 'deposit'
      ) THEN
        INSERT INTO public.rep_custody_entries
          (owner_id, rep_id, order_id, entry_type, amount, entry_date, notes, created_by)
        VALUES (
          v_owner_id, v_order.rep_id, v_order.id, 'deposit',
          v_order.driver_cash_amount, CURRENT_DATE,
          'توريد عهدة عند الترحيل — ' || v_order.source_app || ' / ' || v_order.external_order_id,
          auth.uid()
        );
      END IF;
    END IF;

    UPDATE public.marketplace_orders
    SET stage = 'posted', posted_at = now(), updated_at = now()
    WHERE id = v_order.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.accountant_post_custody_orders(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accountant_post_custody_orders(uuid[]) TO authenticated, service_role;

-- ─── 9. PostgREST schema cache ───────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';

COMMIT;
