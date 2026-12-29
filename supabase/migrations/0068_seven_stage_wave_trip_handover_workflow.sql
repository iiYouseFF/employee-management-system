-- 0068_seven_stage_wave_trip_handover_workflow.sql
-- Seven-stage marketplace delivery / custody workflow (manager-only) + audit
-- coverage + scoped cleanup of 5 duplicate unposted Cartona orders.
--
-- Lifecycle:
--   confirming -> preparing -> loading -> delivery -> outcome -> in_custody -> posted
--   (confirming | preparing | loading) -> cancelled
--
-- What changes:
--   1. marketplace_orders.stage CHECK extended with 'confirming' and 'cancelled';
--      new columns for pick wave, delivery trip, route, call/confirm/cancel,
--      cash handover, and actor tracking (auth user + employee id).
--   2. New tables (RLS: manager all, sales rep read-only own rows):
--        marketplace_pick_waves, marketplace_delivery_trips,
--        marketplace_cash_handovers.
--   3. Audit triggers (0019 fn_audit_log_trigger) on marketplace_orders,
--      rep_custody_entries, and the three new tables.
--   4. New/managed SECURITY DEFINER RPCs, ALL enforcing public.is_manager():
--        confirm_marketplace_order / confirm_marketplace_orders
--        cancel_marketplace_order, delete_marketplace_order,
--        record_marketplace_order_call, create_marketplace_pick_wave,
--        create_or_update_delivery_trip, create_manager_cash_handover,
--        assign_orders_to_loading (extended), start_orders_delivery (extended),
--        record_delivery_outcome_to_custody (manager-only),
--        accountant_post_custody_orders (extended).
--   5. Scoped idempotent removal of the 5 duplicate unposted Cartona
--      marketplace_orders that already have final confirmed cash invoices;
--      deletes their route stock movements so stock is not double-deducted.
--      Final cash invoices and their stock movements are untouched.
--
-- Additive & idempotent: CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS,
-- CREATE OR REPLACE FUNCTION, guarded constraint/trigger/policy swaps, and a
-- self-limiting DELETE guarded by EXISTS on the confirmed cash invoice.
-- No applied migration is edited.
--
-- Rollback notes (manual, in a NEW migration; never edit this file):
--   DROP TRIGGER IF EXISTS trg_audit_marketplace_orders ON public.marketplace_orders;
--   DROP TRIGGER IF EXISTS trg_audit_rep_custody_entries ON public.rep_custody_entries;
--   DROP TRIGGER IF EXISTS trg_audit_marketplace_pick_waves ON public.marketplace_pick_waves;
--   DROP TRIGGER IF EXISTS trg_audit_marketplace_delivery_trips ON public.marketplace_delivery_trips;
--   DROP TRIGGER IF EXISTS trg_audit_marketplace_cash_handovers ON public.marketplace_cash_handovers;
--   DROP FUNCTION IF EXISTS public.confirm_marketplace_order(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.confirm_marketplace_orders(uuid[], uuid);
--   DROP FUNCTION IF EXISTS public.cancel_marketplace_order(uuid, text, uuid);
--   DROP FUNCTION IF EXISTS public.delete_marketplace_order(uuid);
--   DROP FUNCTION IF EXISTS public.record_marketplace_order_call(uuid, text, text, uuid);
--   DROP FUNCTION IF EXISTS public.create_marketplace_pick_wave(text, date, text, uuid, uuid[], text, uuid);
--   DROP FUNCTION IF EXISTS public.create_or_update_delivery_trip(uuid, uuid, date, text, text, uuid, uuid[], text, text, uuid);
--   DROP FUNCTION IF EXISTS public.create_manager_cash_handover(uuid, uuid[], date, text, uuid);
--   DROP FUNCTION IF EXISTS public.validate_marketplace_employee(uuid, uuid);
--   Recreate the four existing lifecycle RPCs from 0065, and restore the
--   marketplace_orders.stage CHECK from 0062. Dropping the new tables cascades
--   the added FK columns only with an explicit DROP COLUMN.

BEGIN;

-- ─── 1. New workflow tables ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.marketplace_pick_waves (
  id                    uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id              uuid          NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  wave_no               text          NOT NULL,
  wave_date             date          NOT NULL DEFAULT CURRENT_DATE,
  source_app            text          NOT NULL CHECK (source_app IN ('cartona', 'maxab')),
  rep_id                uuid          REFERENCES public.reps(id) ON DELETE SET NULL,
  route_name            text          NOT NULL DEFAULT '',
  status                text          NOT NULL DEFAULT 'open'
                                      CHECK (status IN ('open', 'assigned', 'completed', 'cancelled')),
  notes                 text          NOT NULL DEFAULT '',
  created_by            uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_employee_id uuid         REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at            timestamptz   NOT NULL DEFAULT now(),
  updated_at            timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (owner_id, wave_no)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_pick_waves_owner_date
  ON public.marketplace_pick_waves (owner_id, wave_date DESC);

ALTER TABLE public.marketplace_pick_waves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS marketplace_pick_waves_manager_all ON public.marketplace_pick_waves;
CREATE POLICY marketplace_pick_waves_manager_all ON public.marketplace_pick_waves
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());
DROP POLICY IF EXISTS marketplace_pick_waves_rep_select ON public.marketplace_pick_waves;
CREATE POLICY marketplace_pick_waves_rep_select ON public.marketplace_pick_waves
  FOR SELECT USING (
    owner_id = public.current_owner_id()
    AND rep_id = public.get_current_rep_id()
  );
REVOKE ALL ON public.marketplace_pick_waves FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_pick_waves TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.marketplace_delivery_trips (
  id                    uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id              uuid          NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  trip_no               text          NOT NULL,
  trip_date             date          NOT NULL DEFAULT CURRENT_DATE,
  rep_id                uuid          NOT NULL REFERENCES public.reps(id) ON DELETE RESTRICT,
  wave_id               uuid          REFERENCES public.marketplace_pick_waves(id) ON DELETE SET NULL,
  route_name            text          NOT NULL DEFAULT '',
  vehicle_plate         text          NOT NULL DEFAULT '',
  status                text          NOT NULL DEFAULT 'loading'
                                      CHECK (status IN ('loading', 'in_delivery', 'completed', 'cancelled')),
  started_at            timestamptz,
  completed_at          timestamptz,
  notes                 text          NOT NULL DEFAULT '',
  created_by            uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_employee_id uuid         REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at            timestamptz   NOT NULL DEFAULT now(),
  updated_at            timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (owner_id, trip_no)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_delivery_trips_owner_date
  ON public.marketplace_delivery_trips (owner_id, trip_date DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_delivery_trips_rep
  ON public.marketplace_delivery_trips (owner_id, rep_id);

ALTER TABLE public.marketplace_delivery_trips ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS marketplace_delivery_trips_manager_all ON public.marketplace_delivery_trips;
CREATE POLICY marketplace_delivery_trips_manager_all ON public.marketplace_delivery_trips
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());
DROP POLICY IF EXISTS marketplace_delivery_trips_rep_select ON public.marketplace_delivery_trips;
CREATE POLICY marketplace_delivery_trips_rep_select ON public.marketplace_delivery_trips
  FOR SELECT USING (
    owner_id = public.current_owner_id()
    AND rep_id = public.get_current_rep_id()
  );
REVOKE ALL ON public.marketplace_delivery_trips FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_delivery_trips TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.marketplace_cash_handovers (
  id                      uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                uuid          NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  handover_no             text          NOT NULL,
  rep_id                  uuid          NOT NULL REFERENCES public.reps(id) ON DELETE RESTRICT,
  handover_date           date          NOT NULL DEFAULT CURRENT_DATE,
  total_cash              numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_cash >= 0),
  order_count             integer       NOT NULL DEFAULT 0 CHECK (order_count >= 0),
  order_ids               uuid[]        NOT NULL DEFAULT '{}'::uuid[],
  notes                   text          NOT NULL DEFAULT '',
  received_by             uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  received_by_employee_id uuid          REFERENCES public.employees(id) ON DELETE SET NULL,
  created_by              uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at              timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (owner_id, handover_no)
);

CREATE INDEX IF NOT EXISTS idx_marketplace_cash_handovers_owner_date
  ON public.marketplace_cash_handovers (owner_id, handover_date DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_cash_handovers_rep
  ON public.marketplace_cash_handovers (owner_id, rep_id);

ALTER TABLE public.marketplace_cash_handovers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS marketplace_cash_handovers_manager_all ON public.marketplace_cash_handovers;
CREATE POLICY marketplace_cash_handovers_manager_all ON public.marketplace_cash_handovers
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());
DROP POLICY IF EXISTS marketplace_cash_handovers_rep_select ON public.marketplace_cash_handovers;
CREATE POLICY marketplace_cash_handovers_rep_select ON public.marketplace_cash_handovers
  FOR SELECT USING (
    owner_id = public.current_owner_id()
    AND rep_id = public.get_current_rep_id()
  );
REVOKE ALL ON public.marketplace_cash_handovers FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.marketplace_cash_handovers TO authenticated, service_role;

-- ─── 2. Extend marketplace_orders ────────────────────────────────────────────

ALTER TABLE public.marketplace_orders
  ADD COLUMN IF NOT EXISTS pick_wave_id uuid REFERENCES public.marketplace_pick_waves(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_trip_id uuid REFERENCES public.marketplace_delivery_trips(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cash_handover_id uuid REFERENCES public.marketplace_cash_handovers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS route_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS call_status text NOT NULL DEFAULT 'pending'
              CHECK (call_status IN ('pending', 'answered', 'no_answer', 'scheduled')),
  ADD COLUMN IF NOT EXISTS call_note text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS called_at timestamptz,
  ADD COLUMN IF NOT EXISTS called_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS confirmed_by_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_by_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS handed_over_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_actor_employee_id uuid REFERENCES public.employees(id) ON DELETE SET NULL;

ALTER TABLE public.marketplace_orders DROP CONSTRAINT IF EXISTS marketplace_orders_stage_check;
ALTER TABLE public.marketplace_orders ADD CONSTRAINT marketplace_orders_stage_check
  CHECK (stage IN ('confirming', 'preparing', 'loading', 'delivery', 'outcome', 'in_custody', 'posted', 'cancelled'));

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_wave
  ON public.marketplace_orders (owner_id, pick_wave_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_trip
  ON public.marketplace_orders (owner_id, delivery_trip_id);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_handover
  ON public.marketplace_orders (owner_id, cash_handover_id);

COMMENT ON TABLE public.marketplace_orders IS
  'Cartona/MaxAB orders: confirming -> preparing -> loading -> delivery -> outcome -> in_custody -> posted (or cancelled).';

-- ─── 3. Audit coverage (0019 trigger) ────────────────────────────────────────

DROP TRIGGER IF EXISTS trg_audit_marketplace_orders ON public.marketplace_orders;
CREATE TRIGGER trg_audit_marketplace_orders
  AFTER INSERT OR UPDATE OR DELETE ON public.marketplace_orders
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

DROP TRIGGER IF EXISTS trg_audit_rep_custody_entries ON public.rep_custody_entries;
CREATE TRIGGER trg_audit_rep_custody_entries
  AFTER INSERT OR UPDATE OR DELETE ON public.rep_custody_entries
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

DROP TRIGGER IF EXISTS trg_audit_marketplace_pick_waves ON public.marketplace_pick_waves;
CREATE TRIGGER trg_audit_marketplace_pick_waves
  AFTER INSERT OR UPDATE OR DELETE ON public.marketplace_pick_waves
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

DROP TRIGGER IF EXISTS trg_audit_marketplace_delivery_trips ON public.marketplace_delivery_trips;
CREATE TRIGGER trg_audit_marketplace_delivery_trips
  AFTER INSERT OR UPDATE OR DELETE ON public.marketplace_delivery_trips
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

DROP TRIGGER IF EXISTS trg_audit_marketplace_cash_handovers ON public.marketplace_cash_handovers;
CREATE TRIGGER trg_audit_marketplace_cash_handovers
  AFTER INSERT OR UPDATE OR DELETE ON public.marketplace_cash_handovers
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

-- ─── 4. Shared actor validation helper ───────────────────────────────────────

CREATE OR REPLACE FUNCTION public.validate_marketplace_employee(
  p_owner_id uuid,
  p_employee_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_employee_id IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = p_employee_id AND e.owner_id = p_owner_id
  ) THEN
    RAISE EXCEPTION 'الموظف غير موجود أو لا يتبع هذه المؤسسة';
  END IF;
  RETURN p_employee_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.validate_marketplace_employee(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_marketplace_employee(uuid, uuid) TO authenticated, service_role;

-- ─── 5. Confirm / cancel / call / delete RPCs ────────────────────────────────

CREATE OR REPLACE FUNCTION public.confirm_marketplace_orders(
  p_order_ids uuid[],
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
  v_count integer;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلب';
  END IF;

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
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id AND stage <> 'confirming'
  ) THEN
    RAISE EXCEPTION 'لا يمكن تأكيد طلبات ليست في مرحلة التأكيد';
  END IF;

  UPDATE public.marketplace_orders
  SET stage = 'preparing',
      confirmed_at = now(),
      confirmed_by = auth.uid(),
      confirmed_by_employee_id = COALESCE(v_employee_id, confirmed_by_employee_id),
      last_actor_id = auth.uid(),
      last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
      updated_at = now()
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_marketplace_order(
  p_order_id uuid,
  p_employee_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.confirm_marketplace_orders(ARRAY[p_order_id], p_employee_id);
  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_marketplace_order(
  p_order_id uuid,
  p_reason text DEFAULT '',
  p_employee_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_stage text;
  v_employee_id uuid;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  SELECT stage INTO v_stage FROM public.marketplace_orders
  WHERE id = p_order_id AND owner_id = v_owner_id FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_stage NOT IN ('confirming', 'preparing', 'loading') THEN
    RAISE EXCEPTION 'لا يمكن إلغاء طلب في مرحلة % بعد بدء التسليم', v_stage;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.stock_movements
    WHERE reference_type = 'marketplace_order' AND reference_id = p_order_id
      AND movement_type IN ('route_dispatch', 'route_return')
  ) THEN
    RAISE EXCEPTION 'لا يمكن إلغاء طلب تم خصم كمياته من المخزون';
  END IF;

  UPDATE public.marketplace_orders
  SET stage = 'cancelled',
      cancelled_at = now(),
      cancelled_by = auth.uid(),
      cancelled_by_employee_id = COALESCE(v_employee_id, cancelled_by_employee_id),
      cancel_reason = COALESCE(NULLIF(btrim(p_reason), ''), cancel_reason),
      last_actor_id = auth.uid(),
      last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
      updated_at = now()
  WHERE id = p_order_id AND owner_id = v_owner_id;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_marketplace_order_call(
  p_order_id uuid,
  p_call_status text,
  p_call_note text DEFAULT '',
  p_employee_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_stage text;
  v_employee_id uuid;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_call_status NOT IN ('pending', 'answered', 'no_answer', 'scheduled') THEN
    RAISE EXCEPTION 'حالة الاتصال غير صالحة';
  END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  SELECT stage INTO v_stage FROM public.marketplace_orders
  WHERE id = p_order_id AND owner_id = v_owner_id FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_stage = 'posted' THEN RAISE EXCEPTION 'لا يمكن تعديل طلب مُرحّل'; END IF;

  UPDATE public.marketplace_orders
  SET call_status = p_call_status,
      call_note = COALESCE(NULLIF(btrim(p_call_note), ''), call_note),
      called_at = now(),
      called_by = auth.uid(),
      last_actor_id = auth.uid(),
      last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
      updated_at = now()
  WHERE id = p_order_id AND owner_id = v_owner_id;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_marketplace_order(
  p_order_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_stage text;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;

  SELECT stage INTO v_stage FROM public.marketplace_orders
  WHERE id = p_order_id AND owner_id = v_owner_id FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF v_stage = 'posted' THEN
    RAISE EXCEPTION 'لا يمكن حذف طلب مُرحّل — عكس الترحيل يتم من الفواتير';
  END IF;

  -- Restore stock if the order had already dispatched/returned route movements.
  DELETE FROM public.stock_movements
  WHERE reference_type = 'marketplace_order' AND reference_id = p_order_id
    AND owner_id = v_owner_id;

  DELETE FROM public.rep_custody_entries
  WHERE order_id = p_order_id AND owner_id = v_owner_id;

  DELETE FROM public.marketplace_orders
  WHERE id = p_order_id AND owner_id = v_owner_id;

  RETURN 1;
END;
$function$;

-- ─── 6. Pick wave / delivery trip / cash handover RPCs ───────────────────────

CREATE OR REPLACE FUNCTION public.create_marketplace_pick_wave(
  p_source_app text DEFAULT 'cartona',
  p_wave_date date DEFAULT CURRENT_DATE,
  p_route_name text DEFAULT '',
  p_rep_id uuid DEFAULT NULL,
  p_order_ids uuid[] DEFAULT NULL,
  p_notes text DEFAULT '',
  p_employee_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_employee_id uuid;
  v_wave_id uuid;
  v_wave_no text;
  v_count integer := 0;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_source_app NOT IN ('cartona', 'maxab') THEN RAISE EXCEPTION 'المنصة غير صالحة'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  IF p_rep_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.reps r
    WHERE r.id = p_rep_id AND r.owner_id = v_owner_id AND r.is_active
  ) THEN
    RAISE EXCEPTION 'المندوب غير موجود أو غير مفعّل';
  END IF;

  IF p_order_ids IS NOT NULL AND array_length(p_order_ids, 1) IS NOT NULL THEN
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
      WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
        AND (stage <> 'preparing' OR source_app <> p_source_app OR pick_wave_id IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'يجب أن تكون الطلبات في مرحلة التجهيز وبدون موجة تجميع سابقة';
    END IF;
  END IF;

  v_wave_no := 'W-' || to_char(p_wave_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.marketplace_pick_waves
    (owner_id, wave_no, wave_date, source_app, rep_id, route_name, notes,
     created_by, created_by_employee_id)
  VALUES
    (v_owner_id, v_wave_no, p_wave_date, p_source_app, p_rep_id,
     COALESCE(NULLIF(btrim(p_route_name), ''), ''), COALESCE(NULLIF(btrim(p_notes), ''), ''),
     auth.uid(), v_employee_id)
  RETURNING id INTO v_wave_id;

  IF v_count > 0 THEN
    UPDATE public.marketplace_orders
    SET pick_wave_id = v_wave_id,
        rep_id = COALESCE(p_rep_id, rep_id),
        route_name = CASE WHEN btrim(p_route_name) <> '' THEN btrim(p_route_name) ELSE route_name END,
        last_actor_id = auth.uid(),
        last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
        updated_at = now()
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

    UPDATE public.marketplace_pick_waves SET status = 'assigned', updated_at = now()
    WHERE id = v_wave_id;
  END IF;

  RETURN v_wave_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_or_update_delivery_trip(
  p_trip_id uuid DEFAULT NULL,
  p_rep_id uuid DEFAULT NULL,
  p_trip_date date DEFAULT CURRENT_DATE,
  p_route_name text DEFAULT '',
  p_vehicle_plate text DEFAULT '',
  p_wave_id uuid DEFAULT NULL,
  p_order_ids uuid[] DEFAULT NULL,
  p_status text DEFAULT 'loading',
  p_notes text DEFAULT '',
  p_employee_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_employee_id uuid;
  v_trip_id uuid;
  v_trip_no text;
  v_count integer := 0;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_status NOT IN ('loading', 'in_delivery', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'حالة الرحلة غير صالحة';
  END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  IF p_wave_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.marketplace_pick_waves w
    WHERE w.id = p_wave_id AND w.owner_id = v_owner_id
  ) THEN
    RAISE EXCEPTION 'موجة التجميع غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

  IF p_trip_id IS NOT NULL THEN
    PERFORM 1 FROM public.marketplace_delivery_trips
    WHERE id = p_trip_id AND owner_id = v_owner_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'الرحلة غير موجودة أو لا تتبع هذه المؤسسة'; END IF;

    IF p_rep_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.reps r
      WHERE r.id = p_rep_id AND r.owner_id = v_owner_id AND r.is_active
    ) THEN
      RAISE EXCEPTION 'المندوب غير موجود أو غير مفعّل';
    END IF;

    UPDATE public.marketplace_delivery_trips
    SET rep_id = COALESCE(p_rep_id, rep_id),
        wave_id = COALESCE(p_wave_id, wave_id),
        route_name = CASE WHEN btrim(p_route_name) <> '' THEN btrim(p_route_name) ELSE route_name END,
        vehicle_plate = CASE WHEN btrim(p_vehicle_plate) <> '' THEN btrim(p_vehicle_plate) ELSE vehicle_plate END,
        status = p_status,
        notes = CASE WHEN btrim(p_notes) <> '' THEN btrim(p_notes) ELSE notes END,
        completed_at = CASE WHEN p_status = 'completed' THEN COALESCE(completed_at, now()) ELSE completed_at END,
        updated_at = now()
    WHERE id = p_trip_id AND owner_id = v_owner_id;
    v_trip_id := p_trip_id;
  ELSE
    IF p_rep_id IS NULL THEN RAISE EXCEPTION 'يجب اختيار المندوب المسؤول عن الرحلة'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.reps r
      WHERE r.id = p_rep_id AND r.owner_id = v_owner_id AND r.is_active
    ) THEN
      RAISE EXCEPTION 'المندوب غير موجود أو غير مفعّل';
    END IF;

    v_trip_no := 'TR-' || to_char(p_trip_date, 'YYYYMMDD') || '-'
      || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

    INSERT INTO public.marketplace_delivery_trips
      (owner_id, trip_no, trip_date, rep_id, wave_id, route_name, vehicle_plate,
       status, notes, created_by, created_by_employee_id)
    VALUES
      (v_owner_id, v_trip_no, p_trip_date, p_rep_id, p_wave_id,
       COALESCE(NULLIF(btrim(p_route_name), ''), ''),
       COALESCE(NULLIF(btrim(p_vehicle_plate), ''), ''),
       p_status, COALESCE(NULLIF(btrim(p_notes), ''), ''),
       auth.uid(), v_employee_id)
    RETURNING id INTO v_trip_id;
  END IF;

  IF p_order_ids IS NOT NULL AND array_length(p_order_ids, 1) IS NOT NULL THEN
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
      RAISE EXCEPTION 'لا يمكن إسناد طلبات ليست في مرحلة التحميل لرحلة';
    END IF;

    UPDATE public.marketplace_orders
    SET delivery_trip_id = v_trip_id,
        rep_id = COALESCE(p_rep_id, rep_id),
        route_name = CASE WHEN btrim(p_route_name) <> '' THEN btrim(p_route_name) ELSE route_name END,
        last_actor_id = auth.uid(),
        last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
        updated_at = now()
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;
  END IF;

  RETURN v_trip_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_manager_cash_handover(
  p_rep_id uuid,
  p_order_ids uuid[] DEFAULT NULL,
  p_handover_date date DEFAULT CURRENT_DATE,
  p_notes text DEFAULT '',
  p_employee_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_employee_id uuid;
  v_ids uuid[];
  v_total numeric(14,2) := 0;
  v_handover_id uuid;
  v_handover_no text;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  IF NOT EXISTS (
    SELECT 1 FROM public.reps r
    WHERE r.id = p_rep_id AND r.owner_id = v_owner_id
  ) THEN
    RAISE EXCEPTION 'المندوب غير موجود أو لا يتبع هذه المؤسسة';
  END IF;

  IF p_order_ids IS NOT NULL AND array_length(p_order_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
    ORDER BY id FOR UPDATE;

    IF EXISTS (
      SELECT 1 FROM public.marketplace_orders
      WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
        AND (rep_id IS DISTINCT FROM p_rep_id OR stage <> 'in_custody' OR cash_handover_id IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'الطلبات المحددة غير جاهزة لتسليم النقدية لهذا المندوب';
    END IF;

    SELECT array_agg(id ORDER BY id), COALESCE(SUM(driver_cash_amount), 0)
    INTO v_ids, v_total
    FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;
  ELSE
    PERFORM 1 FROM public.marketplace_orders
    WHERE owner_id = v_owner_id AND rep_id = p_rep_id
      AND stage = 'in_custody' AND cash_handover_id IS NULL
    ORDER BY id FOR UPDATE;

    SELECT array_agg(id ORDER BY id), COALESCE(SUM(driver_cash_amount), 0)
    INTO v_ids, v_total
    FROM public.marketplace_orders
    WHERE owner_id = v_owner_id AND rep_id = p_rep_id
      AND stage = 'in_custody' AND cash_handover_id IS NULL;
  END IF;

  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لا توجد طلبات في العهدة لتسليم نقديتها';
  END IF;

  v_handover_no := 'CH-' || to_char(p_handover_date, 'YYYYMMDD') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.marketplace_cash_handovers
    (owner_id, handover_no, rep_id, handover_date, total_cash, order_count,
     order_ids, notes, received_by, received_by_employee_id, created_by)
  VALUES
    (v_owner_id, v_handover_no, p_rep_id, p_handover_date,
     ROUND(v_total, 2), array_length(v_ids, 1), v_ids,
     COALESCE(NULLIF(btrim(p_notes), ''), ''),
     auth.uid(), v_employee_id, auth.uid())
  RETURNING id INTO v_handover_id;

  UPDATE public.marketplace_orders
  SET cash_handover_id = v_handover_id,
      handed_over_at = now(),
      last_actor_id = auth.uid(),
      last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
      updated_at = now()
  WHERE id = ANY(v_ids) AND owner_id = v_owner_id;

  RETURN v_handover_id;
END;
$function$;

-- ─── 7. Updated existing lifecycle RPCs (manager-only) ───────────────────────

DROP FUNCTION IF EXISTS public.assign_orders_to_loading(uuid[], uuid);
CREATE OR REPLACE FUNCTION public.assign_orders_to_loading(
  p_order_ids uuid[],
  p_rep_id uuid DEFAULT NULL,
  p_wave_id uuid DEFAULT NULL,
  p_trip_id uuid DEFAULT NULL,
  p_route_name text DEFAULT '',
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
  v_count integer;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلب';
  END IF;

  IF p_rep_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.reps r
    WHERE r.id = p_rep_id AND r.owner_id = v_owner_id AND r.is_active
  ) THEN
    RAISE EXCEPTION 'المندوب غير موجود أو غير مفعّل';
  END IF;

  IF p_wave_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.marketplace_pick_waves w
    WHERE w.id = p_wave_id AND w.owner_id = v_owner_id
  ) THEN
    RAISE EXCEPTION 'موجة التجميع غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

  IF p_trip_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.marketplace_delivery_trips t
    WHERE t.id = p_trip_id AND t.owner_id = v_owner_id
  ) THEN
    RAISE EXCEPTION 'الرحلة غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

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
    WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id AND stage <> 'preparing'
  ) THEN
    RAISE EXCEPTION 'لا يمكن تحميل طلبات ليست في مرحلة التجهيز';
  END IF;

  UPDATE public.marketplace_orders
  SET stage = 'loading',
      rep_id = COALESCE(p_rep_id, rep_id),
      pick_wave_id = COALESCE(p_wave_id, pick_wave_id),
      delivery_trip_id = COALESCE(p_trip_id, delivery_trip_id),
      route_name = CASE WHEN btrim(p_route_name) <> '' THEN btrim(p_route_name) ELSE route_name END,
      assigned_at = now(),
      last_actor_id = auth.uid(),
      last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
      updated_at = now()
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id;

  RETURN v_count;
END;
$function$;

DROP FUNCTION IF EXISTS public.start_orders_delivery(uuid[]);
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

DROP FUNCTION IF EXISTS public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric);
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

DROP FUNCTION IF EXISTS public.accountant_post_custody_orders(uuid[]);
CREATE OR REPLACE FUNCTION public.accountant_post_custody_orders(
  p_order_ids uuid[],
  p_employee_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id         uuid := public.get_manager_id();
  v_employee_id      uuid;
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
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;
  v_employee_id := public.validate_marketplace_employee(v_owner_id, p_employee_id);

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلب';
  END IF;

  PERFORM 1 FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids) AND owner_id = v_owner_id
  ORDER BY id FOR UPDATE;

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

    v_net := GREATEST(0, COALESCE(
      NULLIF(v_order.delivered_total_amount, 0),
      v_order.driver_cash_amount + v_order.app_settled_amount + v_order.credit_amount
    ));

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
    SET stage = 'posted',
        posted_at = now(),
        cash_handover_id = COALESCE(
          v_order.cash_handover_id,
          (SELECT ch.id FROM public.marketplace_cash_handovers ch
           WHERE ch.owner_id = v_owner_id AND v_order.id = ANY(ch.order_ids)
           ORDER BY ch.created_at DESC LIMIT 1)
        ),
        handed_over_at = COALESCE(v_order.handed_over_at, now()),
        last_actor_id = auth.uid(),
        last_actor_employee_id = COALESCE(v_employee_id, last_actor_employee_id),
        updated_at = now()
    WHERE id = v_order.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- Grants for all new and recreated RPCs (manager guard enforced in-function).
REVOKE ALL ON FUNCTION public.confirm_marketplace_orders(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_marketplace_orders(uuid[], uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.confirm_marketplace_order(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_marketplace_order(uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.cancel_marketplace_order(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_marketplace_order(uuid, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.delete_marketplace_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_marketplace_order(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_marketplace_order_call(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_marketplace_order_call(uuid, text, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_marketplace_pick_wave(text, date, text, uuid, uuid[], text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_marketplace_pick_wave(text, date, text, uuid, uuid[], text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_or_update_delivery_trip(uuid, uuid, date, text, text, uuid, uuid[], text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_or_update_delivery_trip(uuid, uuid, date, text, text, uuid, uuid[], text, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_manager_cash_handover(uuid, uuid[], date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_manager_cash_handover(uuid, uuid[], date, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.assign_orders_to_loading(uuid[], uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_orders_to_loading(uuid[], uuid, uuid, uuid, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.start_orders_delivery(uuid[], uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_orders_delivery(uuid[], uuid, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_delivery_outcome_to_custody(uuid, jsonb, numeric, numeric, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.accountant_post_custody_orders(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accountant_post_custody_orders(uuid[], uuid) TO authenticated, service_role;

-- ─── 8. Scoped removal of the 5 duplicate unposted Cartona orders ────────────
-- Audit A (0067) found 5 Cartona orders with NO posted stage that each already
-- have a matching confirmed final cash invoice with its own 'out' stock
-- movements. One of them (474619607971) also has 19 route_dispatch movements
-- (-35 base qty) that double-deducted stock. Delete ONLY those duplicate
-- marketplace order headers, their lines (FK cascade), and their route stock
-- movements/custody entries. Final cash invoices are untouched.

DO $cleanup$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(mo.id ORDER BY mo.external_order_id)
  INTO v_ids
  FROM public.marketplace_orders mo
  WHERE mo.source_app = 'cartona'
    AND mo.external_order_id IN ('139222007971', '156794496971', '234911496971', '27941107971', '474619607971')
    AND mo.stage <> 'posted'
    AND EXISTS (
      SELECT 1 FROM public.cash_invoices ci
      WHERE ci.owner_id = mo.owner_id
        AND ci.source_app = 'cartona'
        AND ci.external_order_id = mo.external_order_id
        AND ci.status = 'confirmed'
    );

  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RAISE NOTICE '0068 cleanup: no duplicate stuck Cartona orders left';
    RETURN;
  END IF;

  DELETE FROM public.stock_movements
  WHERE reference_type = 'marketplace_order' AND reference_id = ANY(v_ids);

  DELETE FROM public.rep_custody_entries
  WHERE order_id = ANY(v_ids);

  DELETE FROM public.marketplace_orders
  WHERE id = ANY(v_ids);

  RAISE NOTICE '0068 cleanup: removed % duplicate unposted Cartona marketplace orders', array_length(v_ids, 1);
END
$cleanup$;

COMMIT;

NOTIFY pgrst, 'reload schema';
