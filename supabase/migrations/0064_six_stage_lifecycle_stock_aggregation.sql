-- 0064_six_stage_lifecycle_stock_aggregation.sql
-- Repo parity note: originally authored as 0061 and already applied remotely on
-- 2026-12-12 as `six_stage_lifecycle_stock_aggregation`. Renumbered to 0064
-- because 0059-0061 are now HR migrations. Additive/idempotent; no remote apply
-- needed. Internal references to 0059/0060/0061 below use the original numbering.
-- ─────────────────────────────────────────────────────────────────────────────
-- Reviewer follow-up to 0059/0060 (six-stage delivery/custody lifecycle):
--   B2 (stock) marketplace_order_lines allows the same product on several
--       lines of one order (unique key is (order_id, product_id,
--       sold_unit_type) — e.g. piece + package). The 0059 stock logic was
--       per-line but keyed by product:
--         * start_orders_delivery inserted route_dispatch only when NO
--           dispatch existed for the product, so lines 2..n of the same
--           product were never deducted, and the availability check compared
--           on-hand against a single line instead of the order total;
--         * record_delivery_outcome_to_custody reconciled route_return per
--           line against the per-product cumulative sum, producing wrong
--           (even negative) deltas for the second line of a product.
--       Fix: aggregate base quantities per (order, product) before moving
--       stock — one route_dispatch for the summed ordered base qty, and one
--       cumulative route_return reconciliation against the summed
--       undelivered base qty. Single-line orders behave exactly as before;
--       the aggregated movement's unit_cost is the base-qty-weighted unit
--       price (identical to the line price for a single line).
--
-- No data backfill: at the time of writing the remote has zero
-- marketplace_orders rows, so no order was dispatched under the old logic.
--
-- Everything here is additive and idempotent. No applied migration is edited.
--
-- Rollback notes:
--   Re-create the original 0059 body of start_orders_delivery and the 0060 body of
--   record_delivery_outcome_to_custody from
--   supabase/migrations/0062_six_stage_delivery_custody_lifecycle.sql and
--   supabase/migrations/0063_six_stage_lifecycle_delivered_totals.sql.
--   Stock movements already written stay written; orders already passed
--   dispatch keep their (now correctly aggregated) movements.
-- ─────────────────────────────────────────────────────────────────────────────

BEGIN;

-- ─── 1. start_orders_delivery (aggregate per product) ─────────────────────────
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
  v_prod      record;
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
    -- Aggregate per product: the same product may appear on several lines
    -- (piece + package), and stock moves once per product in base units.
    FOR v_prod IN
      SELECT l.product_id,
             SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)) AS total_base_qty,
             CASE
               WHEN SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)) > 0
                 THEN ROUND(
                   SUM(ROUND(l.ordered_qty * l.conversion_factor, 4) * l.unit_price)
                   / SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)), 2)
               ELSE 0
             END AS weighted_unit_price
      FROM public.marketplace_order_lines l
      WHERE l.order_id = v_order.id AND l.owner_id = v_owner_id
      GROUP BY l.product_id
      ORDER BY l.product_id
    LOOP
      v_base_qty := v_prod.total_base_qty;
      v_avg_cost := public.product_avg_cost(v_owner_id, v_prod.product_id);

      IF NOT v_allow_neg
         AND NOT EXISTS (
           SELECT 1 FROM public.stock_movements sm
           WHERE sm.reference_type = 'marketplace_order'
             AND sm.reference_id = v_order.id
             AND sm.product_id = v_prod.product_id
             AND sm.movement_type = 'route_dispatch'
         )
         AND public.product_on_hand(v_owner_id, v_prod.product_id) < v_base_qty
      THEN
        RAISE EXCEPTION 'الكمية المتاحة من "%" أقل من المطلوب لتحميل الطلب',
          COALESCE((SELECT name_ar FROM public.products WHERE id = v_prod.product_id), v_prod.product_id::text);
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM public.stock_movements sm
        WHERE sm.reference_type = 'marketplace_order'
          AND sm.reference_id = v_order.id
          AND sm.product_id = v_prod.product_id
          AND sm.movement_type = 'route_dispatch'
      ) THEN
        INSERT INTO public.stock_movements
          (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
           reference_type, reference_id, notes, created_by)
        VALUES (
          v_owner_id, v_prod.product_id, 'route_dispatch', -v_base_qty,
          v_prod.weighted_unit_price, v_avg_cost,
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

-- ─── 2. record_delivery_outcome_to_custody (aggregate returns per product) ────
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
  v_prod            record;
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
  v_already_base    numeric(14,4);
  v_delta           numeric(14,4);
  v_avg_cost        numeric(14,2);
  v_custody         numeric(14,2);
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
    -- Handover amount is DB-authoritative: never trust p_driver_cash here.
    v_custody := ROUND(COALESCE(v_order.driver_cash_amount, 0), 2);

    IF v_custody > 0 AND NOT EXISTS (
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
        v_custody, COALESCE(v_order.outcome_at::date, CURRENT_DATE),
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

    UPDATE public.marketplace_order_lines
    SET delivered_qty = v_new_qty
    WHERE id = v_line.id;
  END LOOP;

  -- Return undelivered stock per PRODUCT (a product may span several lines):
  -- reconcile the cumulative route_return quantity for the product with the
  -- summed undelivered base quantity across all of its lines. Quantities
  -- above were already written, so the aggregation reads the new values.
  FOR v_prod IN
    SELECT l.product_id,
           SUM(ROUND((l.ordered_qty - l.delivered_qty) * l.conversion_factor, 4)) AS target_return_base,
           CASE
             WHEN SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)) > 0
               THEN ROUND(
                 SUM(ROUND(l.ordered_qty * l.conversion_factor, 4) * l.unit_price)
                 / SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)), 2)
             ELSE 0
           END AS weighted_unit_price
    FROM public.marketplace_order_lines l
    WHERE l.order_id = v_order.id AND l.owner_id = v_owner_id
    GROUP BY l.product_id
    ORDER BY l.product_id
  LOOP
    SELECT COALESCE(SUM(qty), 0) INTO v_already_base
    FROM public.stock_movements
    WHERE reference_type = 'marketplace_order'
      AND reference_id = v_order.id
      AND product_id = v_prod.product_id
      AND movement_type = 'route_return';

    v_delta := ROUND(v_prod.target_return_base - v_already_base, 4);

    IF ABS(v_delta) > 0.0001 THEN
      v_avg_cost := public.product_avg_cost(v_owner_id, v_prod.product_id);
      INSERT INTO public.stock_movements
        (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
         reference_type, reference_id, notes, created_by)
      VALUES (
        v_owner_id, v_prod.product_id, 'route_return', v_delta,
        v_prod.weighted_unit_price, v_avg_cost,
        'marketplace_order', v_order.id,
        'مرتجع من سيارة — ' || v_order.source_app || ' / ' || v_order.external_order_id,
        auth.uid()
      );
    END IF;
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

  -- total_amount / discount_amount stay the ORDERED values; only the
  -- delivered outcome is written to the delivered_* columns.
  UPDATE public.marketplace_orders
  SET delivered_total_amount    = v_net,
      delivered_discount_amount = v_discount,
      driver_cash_amount        = v_driver,
      app_settled_amount        = v_app,
      credit_amount             = v_credit,
      outcome_at                = now(),
      stage                     = 'outcome',
      updated_at                = now()
  WHERE id = v_order.id;

  RETURN 'outcome';
END;
$function$;

REVOKE ALL ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric) TO authenticated, service_role;

-- ─── 3. PostgREST schema cache ───────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';

COMMIT;
