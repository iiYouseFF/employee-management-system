-- 0065_six_stage_lifecycle_rpc_hardening.sql
-- Repo parity note: originally authored as 0062 and already applied remotely on
-- 2026-12-12 as `six_stage_lifecycle_rpc_hardening`. Renumbered to 0065
-- because 0059-0061 are now HR migrations. Additive/idempotent; no remote apply
-- needed. Internal references to 0054/0059-0062 below use the original numbering.
-- ─────────────────────────────────────────────────────────────────────────────
-- Final reviewer follow-up to 0059–0061 (six-stage delivery/custody lifecycle).
-- PASS WITH NOTES verdict; this migration fixes the scoped majors/minors:
--   M1  route_return stored the weighted SELLING price as unit_cost on
--       positive-qty movements, inflating product_avg_cost/stock valuation
--       (worst for packages). Returns now store unit_cost = product_avg_cost
--       (the sales-return precedent). The dispatch weighted price is also
--       corrected to total line value / total base qty (per-base dimension).
--       (Redefining the global avg-cost functions to 'in' movements only, and
--       KPI COGS for route movements, are deliberately NOT in this migration:
--       they change valuation/reporting for all products and need their own
--       approved migration — see docs/KNOWN_ISSUES.md follow-ups.)
--   M4  The outcome branch of record_delivery_outcome_to_custody ignored
--       p_lines, so a delivery-save retry after a lost response silently
--       became the custody handover. The outcome branch now requires empty
--       p_lines (the handover call already sends '[]').
--   m   start_orders_delivery / accountant_post_custody_orders silently
--       succeeded on partial id sets — both now enforce the same
--       distinct-count check as assign_orders_to_loading (0059).
--   m   Dispatch availability uses product_atp (reservations-aware) instead
--       of product_on_hand, matching the invoice RPCs.
--   m   Cash posting dropped rep attribution when driver cash was 0; rep_id
--       is now always the order's rep (the split stays in notes).
--   M3  Duplicate invoice indexes already exist from 0054
--       (idx_cash/credit_invoices_external_order on owner+source+external);
--       verified live with zero duplicate groups in prod, so no DDL needed.
--
-- Everything here is additive and idempotent (CREATE OR REPLACE only).
-- No applied migration is edited; no data is rewritten.
--
-- Rollback notes:
--   Re-create the original 0061 bodies of start_orders_delivery /
--   record_delivery_outcome_to_custody and the 0060 body of
--   accountant_post_custody_orders from
--   supabase/migrations/0064_six_stage_lifecycle_stock_aggregation.sql and
--   supabase/migrations/0063_six_stage_lifecycle_delivered_totals.sql.
-- ─────────────────────────────────────────────────────────────────────────────

BEGIN;

-- ─── 1. start_orders_delivery (ATP check, per-base price, count guard) ────────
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

  SELECT COUNT(*) INTO v_count
  FROM public.marketplace_orders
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
      v_avg_cost := public.product_avg_cost(v_owner_id, v_prod.product_id);

      IF NOT v_allow_neg
         AND NOT EXISTS (
           SELECT 1 FROM public.stock_movements sm
           WHERE sm.reference_type = 'marketplace_order'
             AND sm.reference_id = v_order.id
             AND sm.product_id = v_prod.product_id
             AND sm.movement_type = 'route_dispatch'
         )
         AND public.product_atp(v_owner_id, v_prod.product_id) < v_base_qty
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

  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.start_orders_delivery(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_orders_delivery(uuid[]) TO authenticated, service_role;

-- ─── 2. record_delivery_outcome_to_custody (retry guard, return cost) ─────────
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
    -- A retry of the delivery save (lost response) must not silently become
    -- the custody handover: handover is the empty-lines call only.
    IF p_lines IS NOT NULL AND jsonb_typeof(p_lines) = 'array' AND jsonb_array_length(p_lines) > 0 THEN
      RAISE EXCEPTION 'تم تسجيل نتيجة هذا الطلب مسبقاً';
    END IF;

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
  -- unit_cost is the product avg cost (not a selling price): positive-qty
  -- movements feed product_avg_cost, and a selling price would inflate it.
  FOR v_prod IN
    SELECT l.product_id,
           SUM(ROUND((l.ordered_qty - l.delivered_qty) * l.conversion_factor, 4)) AS target_return_base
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

-- ─── 3. accountant_post_custody_orders (rep always, count guard) ──────────────
CREATE OR REPLACE FUNCTION public.accountant_post_custody_orders(p_order_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id         uuid := public.get_manager_id();
  v_order            public.marketplace_orders%ROWTYPE;
  v_line             record;
  v_primary_id       uuid;
  v_no               text;
  v_ext              text;
  v_net              numeric(14,2);
  v_invoice_discount numeric(14,2);
  v_ordered_gross    numeric(14,2);
  v_delivered_gross  numeric(14,2);
  v_due              date;
  v_count            integer := 0;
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

  SELECT COUNT(*) INTO v_count
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

  IF v_count <> (SELECT COUNT(DISTINCT x) FROM unnest(p_order_ids) AS x) THEN
    RAISE EXCEPTION 'بعض الطلبات غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id AND stage <> 'in_custody'
  ) THEN
    RAISE EXCEPTION 'لا يمكن ترحيل طلبات ليست في العهدة';
  END IF;

  v_count := 0;

  FOR v_order IN
    SELECT * FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
    ORDER BY id
  LOOP
    IF v_order.customer_id IS NULL THEN
      RAISE EXCEPTION 'الطلب % ليس له عميل', v_order.external_order_id;
    END IF;

    -- Invoice amount = delivered net. Fall back to the recorded split
    -- (driver + app + credit) for rows recorded before the delivered column.
    v_net := GREATEST(0, COALESCE(
      NULLIF(v_order.delivered_total_amount, 0),
      v_order.driver_cash_amount + v_order.app_settled_amount + v_order.credit_amount
    ));

    -- Invoice discount = prorated discount on what was delivered. Prefer the
    -- stored delivered discount; otherwise prorate the ordered discount.
    SELECT COALESCE(SUM(ROUND(l.ordered_qty * l.unit_price, 2)), 0),
           COALESCE(SUM(ROUND(l.delivered_qty * l.unit_price, 2)), 0)
      INTO v_ordered_gross, v_delivered_gross
    FROM public.marketplace_order_lines l
    WHERE l.order_id = v_order.id AND l.owner_id = v_owner_id;

    v_invoice_discount := CASE
      WHEN v_order.delivered_discount_amount > 0 THEN v_order.delivered_discount_amount
      WHEN v_ordered_gross > 0 THEN ROUND(v_order.discount_amount * v_delivered_gross / v_ordered_gross, 2)
      ELSE 0
    END;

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
        v_invoice_discount,
        v_net,
        LEAST(v_net, v_order.driver_cash_amount + v_order.app_settled_amount),
        'confirmed'
      )
      RETURNING id INTO v_primary_id;
    ELSE
      -- One cash invoice per order keeps sales totals single-counted. The
      -- driver/app split stays on marketplace_orders and in the notes; the
      -- rep attribution always follows the order's rep.
      INSERT INTO public.cash_invoices
        (owner_id, date, invoice_no, customer_id, rep_id, item, notes,
         source_app, external_order_id, discount_amount, amount, status)
      VALUES (
        v_owner_id,
        COALESCE(v_order.outcome_at, now())::date,
        v_no,
        v_order.customer_id,
        v_order.rep_id,
        'طلبات ' || CASE WHEN v_order.source_app = 'cartona' THEN 'كرتونة' ELSE 'مكسب' END,
        format('تحصيل: نقدية مندوب %s — تسوية تطبيق %s — ',
               v_order.driver_cash_amount, v_order.app_settled_amount)
          || v_order.source_app || ' / ' || v_order.external_order_id,
        v_order.source_app,
        v_ext,
        v_invoice_discount,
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

-- ─── 4. PostgREST schema cache ───────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';

COMMIT;
