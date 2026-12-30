-- 0070_skip_low_stock_on_start_delivery.sql
-- ─────────────────────────────────────────────────────────────────────────────
-- When starting delivery (بدء التسليم) on loading-stage marketplace orders,
-- if a product has insufficient available stock (ATP < ordered base qty) and
-- app_settings.allow_negative_stock is false, skip creating the route_dispatch
-- stock movement for that product instead of raising an exception, so the
-- remaining products and orders proceed to the delivery stage without error.
--
-- Companion safety guard in record_delivery_outcome_to_custody:
--   Cap cumulative route_return base qty per (order, product) to the actual
--   dispatched base qty (sum of -route_dispatch movements). A product skipped
--   at start_orders_delivery has 0 dispatched qty and therefore will not create
--   a phantom positive route_return movement if later marked undelivered.
--
-- Additive and idempotent (CREATE OR REPLACE FUNCTION only). Exact same
-- signatures and ACLs as 0068_seven_stage_wave_trip_handover_workflow.sql.
-- No applied migration is edited; no existing rows are modified.
--
-- Rollback notes:
--   In a new migration, re-create the 0068 bodies of
--   public.start_orders_delivery(uuid[], uuid, uuid) and
--   public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric, uuid)
--   from supabase/migrations/0068_seven_stage_wave_trip_handover_workflow.sql.
-- ─────────────────────────────────────────────────────────────────────────────

BEGIN;

CREATE OR REPLACE FUNCTION public.start_orders_delivery(
  p_order_ids uuid[],
  p_trip_id uuid DEFAULT NULL,
  p_employee_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_employee_id uuid;
  v_allow_neg boolean;
  v_order record;
  v_prod record;
  v_base_qty numeric(14,4);
  v_avg_cost numeric(14,2);
  v_count integer := 0;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلب';
  END IF;

  IF p_trip_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.marketplace_delivery_trips t
    WHERE t.id = p_trip_id AND t.owner_id = v_owner_id
  ) THEN
    RAISE EXCEPTION 'الرحلة غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg
  FROM public.app_settings WHERE owner_id = v_owner_id;
  v_allow_neg := COALESCE(v_allow_neg, false);

  PERFORM 1 FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
  ORDER BY id FOR UPDATE;

  SELECT COUNT(*) INTO v_count FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

  IF v_count <> (SELECT COUNT(DISTINCT x) FROM unnest(p_order_ids) AS x) THEN
    RAISE EXCEPTION 'بعض الطلبات غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id AND stage <> 'loading'
  ) THEN
    RAISE EXCEPTION 'لا يمكن بدء تسليم طلبات ليست في مرحلة التحميل';
  END IF;

  PERFORM p.id FROM public.products p
  WHERE p.owner_id = v_owner_id
    AND p.id IN (
      SELECT l.product_id FROM public.marketplace_order_lines l
      WHERE l.order_id = ANY(p_order_ids)
    )
  ORDER BY p.id FOR UPDATE;

  FOR v_order IN
    SELECT * FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
    ORDER BY id
  LOOP
    FOR v_prod IN
      SELECT l.product_id,
             SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)) AS total_base_qty,
             CASE
               WHEN SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)) > 0
                 THEN ROUND(
                   SUM(l.ordered_qty * l.unit_price)
                   / SUM(ROUND(l.ordered_qty * l.conversion_factor, 4)), 2)
               ELSE 0
             END AS weighted_unit_price
      FROM public.marketplace_order_lines l
      WHERE l.order_id = v_order.id AND l.owner_id = v_owner_id
      GROUP BY l.product_id
      ORDER BY l.product_id
    LOOP
      v_base_qty := v_prod.total_base_qty;

      IF EXISTS (
        SELECT 1 FROM public.stock_movements sm
        WHERE sm.reference_type = 'marketplace_order'
          AND sm.reference_id = v_order.id
          AND sm.product_id = v_prod.product_id
          AND sm.movement_type = 'route_dispatch'
      ) THEN
        CONTINUE;
      END IF;

      -- Skip products with zero/insufficient available stock instead of blocking delivery.
      IF NOT v_allow_neg AND public.product_atp(v_owner_id, v_prod.product_id) < v_base_qty THEN
        CONTINUE;
      END IF;

      v_avg_cost := public.product_avg_cost(v_owner_id, v_prod.product_id);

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
    END LOOP;

    UPDATE public.marketplace_orders
    SET stage = 'delivery',
        shipped_at = now(),
        delivery_trip_id = COALESCE(p_trip_id, delivery_trip_id),
        last_actor_id = auth.uid(),
        last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
        updated_at = now()
    WHERE id = v_order.id AND owner_id = v_owner_id;
  END LOOP;

  IF p_trip_id IS NOT NULL THEN
    UPDATE public.marketplace_delivery_trips
    SET status = 'in_delivery', started_at = COALESCE(started_at, now()), updated_at = now()
    WHERE id = p_trip_id AND owner_id = v_owner_id;
  END IF;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_delivery_outcome_to_custody(
  p_order_id uuid,
  p_lines jsonb DEFAULT '[]'::jsonb,
  p_driver_cash numeric DEFAULT 0,
  p_app_settled numeric DEFAULT 0,
  p_employee_id uuid DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id        uuid := public.get_manager_id();
  v_employee_id     uuid;
  v_order           public.marketplace_orders%ROWTYPE;
  v_line            record;
  v_prod            record;
  v_map             jsonb := '{}'::jsonb;
  v_el              jsonb;
  v_new_qty         numeric(14,4);
  v_ordered_total   numeric(14,2) := 0;
  v_delivered_gross numeric(14,2) := 0;
  v_discount        numeric(14,2) := 0;
  v_net             numeric(14,2) := 0;
  v_driver          numeric(14,2) := ROUND(COALESCE(p_driver_cash, 0), 2);
  v_app             numeric(14,2) := ROUND(COALESCE(p_app_settled, 0), 2);
  v_credit          numeric(14,2);
  v_dispatched_base numeric(14,4);
  v_target_return   numeric(14,4);
  v_already_base    numeric(14,4);
  v_delta           numeric(14,4);
  v_avg_cost        numeric(14,2);
  v_custody         numeric(14,2);
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  SELECT * INTO v_order
  FROM public.marketplace_orders
  WHERE id = p_order_id AND owner_id = v_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;

  IF v_order.stage = 'outcome' THEN
    IF p_lines IS NOT NULL AND jsonb_typeof(p_lines) = 'array' AND jsonb_array_length(p_lines) > 0 THEN
      RAISE EXCEPTION 'تم تسجيل نتيجة هذا الطلب مسبقاً';
    END IF;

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
    SET stage = 'in_custody',
        custody_at = now(),
        last_actor_id = auth.uid(),
        last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
        updated_at = now()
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

  FOR v_prod IN
    SELECT l.product_id,
           SUM(ROUND((l.ordered_qty - l.delivered_qty) * l.conversion_factor, 4)) AS target_return_base
    FROM public.marketplace_order_lines l
    WHERE l.order_id = v_order.id AND l.owner_id = v_owner_id
    GROUP BY l.product_id
    ORDER BY l.product_id
  LOOP
    -- Cap returns to actual dispatched quantity so skipped low-stock products
    -- never generate phantom positive stock movements.
    SELECT COALESCE(-SUM(qty), 0) INTO v_dispatched_base
    FROM public.stock_movements
    WHERE owner_id = v_owner_id
      AND reference_type = 'marketplace_order'
      AND reference_id = v_order.id
      AND product_id = v_prod.product_id
      AND movement_type = 'route_dispatch';

    v_target_return := LEAST(v_prod.target_return_base, GREATEST(0, v_dispatched_base));

    SELECT COALESCE(SUM(qty), 0) INTO v_already_base
    FROM public.stock_movements
    WHERE owner_id = v_owner_id
      AND reference_type = 'marketplace_order'
      AND reference_id = v_order.id
      AND product_id = v_prod.product_id
      AND movement_type = 'route_return';

    v_delta := ROUND(v_target_return - v_already_base, 4);

    IF ABS(v_delta) > 0.0001 THEN
      v_avg_cost := public.product_avg_cost(v_owner_id, v_prod.product_id);
      INSERT INTO public.stock_movements
        (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
         reference_type, reference_id, notes, created_by)
      VALUES (
        v_owner_id, v_prod.product_id, 'route_return', v_delta,
        v_avg_cost, v_avg_cost,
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

  IF v_credit < 0 THEN v_credit := 0; END IF;

  IF v_order.invoice_type = 'cash' AND v_credit > 0.01 THEN
    RAISE EXCEPTION 'الطلب النقدي يجب أن يكتمل تحصيله بالكامل (متبقي %)', v_credit;
  END IF;

  UPDATE public.marketplace_orders
  SET delivered_total_amount    = v_net,
      delivered_discount_amount = v_discount,
      driver_cash_amount        = v_driver,
      app_settled_amount        = v_app,
      credit_amount             = v_credit,
      outcome_at                = now(),
      stage                     = 'outcome',
      last_actor_id             = auth.uid(),
      last_actor_employee_id    = COALESCE(v_employee_id, last_actor_employee_id),
      updated_at                = now()
  WHERE id = v_order.id;

  RETURN 'outcome';
END;
$function$;

REVOKE ALL ON FUNCTION public.start_orders_delivery(uuid[], uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_orders_delivery(uuid[], uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric, uuid) TO authenticated, service_role;

COMMIT;
