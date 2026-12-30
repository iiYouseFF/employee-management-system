-- 0071_platform_sales_settings.sql
-- ─────────────────────────────────────────────────────────────────────────────
-- Adds persistent, tenant-scoped configuration for Platform Sales (مبيعات المنصات)
-- and per-rep delivery controls (مناديب التوصيل):
--
--   1. public.platform_sales_settings (1 row per owner_id):
--      - default_platform ('all' | 'cartona' | 'maxab')
--      - enabled_platforms (non-empty subset of ['cartona', 'maxab'])
--      - default_credit_due_days (0..365, default 15)
--      - default_cash_prefix / default_credit_prefix
--      - delivery_routes (reusable zone/route list)
--      - require_driver_before_delivery (block start_orders_delivery in UI when true)
--      - require_call_before_confirm (warn/confirm before confirming uncalled orders)
--      - default_delivery_rep_id (optional default driver FK -> reps.id)
--      - updated_at, created_by
--
--   2. public.platform_delivery_rep_settings (1:1 per (owner_id, rep_id)):
--      - is_delivery_enabled (controls inclusion in platform delivery/driver dropdowns)
--      - default_platform ('all' | 'cartona' | 'maxab')
--      - vehicle_plate, default_route
--      - custody_limit numeric(14,2) nullable (overrides global high_custody_threshold)
--      - max_daily_orders integer nullable (soft capacity warning)
--      - sort_order integer default 0
--      - notes, updated_at, created_by
--
-- Additive and idempotent. Does not edit any applied migration and does not
-- touch reps, employees, orders, invoices, or existing RLS policies.
--
-- Rollback notes (manual; not auto-applied):
--   DROP TABLE IF EXISTS public.platform_delivery_rep_settings;
--   DROP TABLE IF EXISTS public.platform_sales_settings;
--   DROP FUNCTION IF EXISTS public.fn_touch_platform_settings_updated_at();
-- ─────────────────────────────────────────────────────────────────────────────

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_touch_platform_settings_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_touch_platform_settings_updated_at() FROM PUBLIC, anon;

-- ─── 1. Platform Sales Settings (1 row per tenant) ───────────────────────────

CREATE TABLE IF NOT EXISTS public.platform_sales_settings (
  id                             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                       uuid        NOT NULL UNIQUE DEFAULT public.current_owner_id()
                                             REFERENCES auth.users(id) ON DELETE CASCADE,
  default_platform               text        NOT NULL DEFAULT 'all'
                                             CHECK (default_platform IN ('all', 'cartona', 'maxab')),
  enabled_platforms              text[]      NOT NULL DEFAULT ARRAY['cartona', 'maxab']::text[]
                                             CHECK (
                                               cardinality(enabled_platforms) >= 1
                                               AND enabled_platforms <@ ARRAY['cartona', 'maxab']::text[]
                                             ),
  default_credit_due_days        integer     NOT NULL DEFAULT 15
                                             CHECK (default_credit_due_days BETWEEN 0 AND 365),
  default_cash_prefix            text        NOT NULL DEFAULT 'PLATFORM-',
  default_credit_prefix          text        NOT NULL DEFAULT 'PLATFORM-A-',
  delivery_routes                text[]      NOT NULL DEFAULT '{}'::text[],
  require_driver_before_delivery boolean     NOT NULL DEFAULT false,
  require_call_before_confirm    boolean     NOT NULL DEFAULT false,
  default_delivery_rep_id        uuid        REFERENCES public.reps(id) ON DELETE SET NULL,
  created_by                     uuid        DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at                     timestamptz NOT NULL DEFAULT now(),
  updated_at                     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_sales_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_sales_settings_manager_all ON public.platform_sales_settings;
CREATE POLICY platform_sales_settings_manager_all
  ON public.platform_sales_settings
  FOR ALL
  TO authenticated
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());

DROP POLICY IF EXISTS platform_sales_settings_rep_select ON public.platform_sales_settings;
CREATE POLICY platform_sales_settings_rep_select
  ON public.platform_sales_settings
  FOR SELECT
  TO authenticated
  USING (public.is_sales_rep() AND owner_id = public.current_owner_id());

REVOKE ALL ON public.platform_sales_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_sales_settings TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_touch_platform_sales_settings_updated_at ON public.platform_sales_settings;
CREATE TRIGGER trg_touch_platform_sales_settings_updated_at
  BEFORE UPDATE ON public.platform_sales_settings
  FOR EACH ROW EXECUTE FUNCTION public.fn_touch_platform_settings_updated_at();

DROP TRIGGER IF EXISTS trg_audit_platform_sales_settings ON public.platform_sales_settings;
CREATE TRIGGER trg_audit_platform_sales_settings
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_sales_settings
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

-- ─── 2. Per-Rep Delivery Settings (1:1 per owner + rep) ──────────────────────

CREATE TABLE IF NOT EXISTS public.platform_delivery_rep_settings (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            uuid          NOT NULL DEFAULT public.current_owner_id()
                                    REFERENCES auth.users(id) ON DELETE CASCADE,
  rep_id              uuid          NOT NULL REFERENCES public.reps(id) ON DELETE CASCADE,
  is_delivery_enabled boolean       NOT NULL DEFAULT true,
  default_platform    text          NOT NULL DEFAULT 'all'
                                    CHECK (default_platform IN ('all', 'cartona', 'maxab')),
  vehicle_plate       text          NOT NULL DEFAULT '',
  default_route       text          NOT NULL DEFAULT '',
  custody_limit       numeric(14,2) CHECK (custody_limit IS NULL OR custody_limit >= 0),
  max_daily_orders    integer       CHECK (max_daily_orders IS NULL OR max_daily_orders >= 0),
  sort_order          integer       NOT NULL DEFAULT 0,
  notes               text          NOT NULL DEFAULT '',
  created_by          uuid          DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz   NOT NULL DEFAULT now(),
  updated_at          timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (owner_id, rep_id)
);

CREATE INDEX IF NOT EXISTS idx_platform_delivery_rep_settings_owner_sort
  ON public.platform_delivery_rep_settings (owner_id, is_delivery_enabled, sort_order);

CREATE INDEX IF NOT EXISTS idx_platform_delivery_rep_settings_rep
  ON public.platform_delivery_rep_settings (rep_id);

ALTER TABLE public.platform_delivery_rep_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_delivery_rep_settings_manager_all ON public.platform_delivery_rep_settings;
CREATE POLICY platform_delivery_rep_settings_manager_all
  ON public.platform_delivery_rep_settings
  FOR ALL
  TO authenticated
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());

DROP POLICY IF EXISTS platform_delivery_rep_settings_rep_select ON public.platform_delivery_rep_settings;
CREATE POLICY platform_delivery_rep_settings_rep_select
  ON public.platform_delivery_rep_settings
  FOR SELECT
  TO authenticated
  USING (
    public.is_sales_rep()
    AND owner_id = public.current_owner_id()
    AND rep_id = public.get_current_rep_id()
  );

REVOKE ALL ON public.platform_delivery_rep_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_delivery_rep_settings TO authenticated, service_role;

DROP TRIGGER IF EXISTS trg_touch_platform_delivery_rep_settings_updated_at ON public.platform_delivery_rep_settings;
CREATE TRIGGER trg_touch_platform_delivery_rep_settings_updated_at
  BEFORE UPDATE ON public.platform_delivery_rep_settings
  FOR EACH ROW EXECUTE FUNCTION public.fn_touch_platform_settings_updated_at();

DROP TRIGGER IF EXISTS trg_audit_platform_delivery_rep_settings ON public.platform_delivery_rep_settings;
CREATE TRIGGER trg_audit_platform_delivery_rep_settings
  AFTER INSERT OR UPDATE OR DELETE ON public.platform_delivery_rep_settings
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

COMMIT;
