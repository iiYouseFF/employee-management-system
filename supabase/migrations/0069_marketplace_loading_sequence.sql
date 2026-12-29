-- 0069_marketplace_loading_sequence.sql
-- Persist drag-and-drop sequence ordering for marketplace orders in the
-- 'loading' stage so manual loading / delivery order survives page refresh
-- and matches the exact sheet order printed in إذن التحميل.
--
-- Additive & idempotent:
--   - ADD COLUMN IF NOT EXISTS loading_sequence integer (nullable, > 0)
--   - Partial index on (owner_id, loading_sequence) WHERE stage = 'loading'
--   - CREATE OR REPLACE FUNCTION public.reorder_loading_orders(uuid[])
--     enforcing public.is_manager() and tenant isolation.
--   - No existing tables dropped; no existing data rewritten.
--
-- Rollback notes (manual, in a NEW migration; never edit this file):
--   DROP FUNCTION IF EXISTS public.reorder_loading_orders(uuid[]);
--   DROP INDEX IF EXISTS public.idx_marketplace_orders_loading_seq;
--   ALTER TABLE public.marketplace_orders DROP COLUMN IF EXISTS loading_sequence;

BEGIN;

ALTER TABLE public.marketplace_orders
  ADD COLUMN IF NOT EXISTS loading_sequence integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'marketplace_orders_loading_sequence_check'
      AND conrelid = 'public.marketplace_orders'::regclass
  ) THEN
    ALTER TABLE public.marketplace_orders
      ADD CONSTRAINT marketplace_orders_loading_sequence_check
      CHECK (loading_sequence IS NULL OR loading_sequence > 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_loading_seq
  ON public.marketplace_orders (owner_id, loading_sequence ASC NULLS LAST, assigned_at ASC NULLS LAST)
  WHERE stage = 'loading';

COMMENT ON COLUMN public.marketplace_orders.loading_sequence IS
  '1-based manual loading/print sequence for orders in the loading stage.';

CREATE OR REPLACE FUNCTION public.reorder_loading_orders(
  p_order_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id uuid := public.get_manager_id();
  v_distinct_count integer;
  v_found_count integer;
  v_updated integer;
BEGIN
  IF v_owner_id IS NULL OR NOT public.is_manager() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلبات لإعادة الترتيب';
  END IF;

  SELECT COUNT(DISTINCT x) INTO v_distinct_count
  FROM unnest(p_order_ids) AS x
  WHERE x IS NOT NULL;

  IF v_distinct_count = 0 THEN
    RAISE EXCEPTION 'لم يتم تحديد أي طلبات صالحة';
  END IF;

  -- Lock in deterministic ID order to prevent deadlocks under concurrent updates.
  PERFORM 1
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids)
    AND owner_id = v_owner_id
  ORDER BY id
  FOR UPDATE;

  SELECT COUNT(*) INTO v_found_count
  FROM public.marketplace_orders
  WHERE id = ANY(p_order_ids)
    AND owner_id = v_owner_id;

  IF v_found_count <> v_distinct_count THEN
    RAISE EXCEPTION 'بعض الطلبات غير موجودة أو لا تتبع هذه المؤسسة';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.marketplace_orders
    WHERE id = ANY(p_order_ids)
      AND owner_id = v_owner_id
      AND stage <> 'loading'
  ) THEN
    RAISE EXCEPTION 'لا يمكن إعادة ترتيب طلبات ليست في مرحلة التحميل';
  END IF;

  WITH ordered AS (
    SELECT id, MIN(ord)::integer AS seq
    FROM unnest(p_order_ids) WITH ORDINALITY AS t(id, ord)
    WHERE id IS NOT NULL
    GROUP BY id
  ),
  ranked AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY seq)::integer AS new_seq
    FROM ordered
  )
  UPDATE public.marketplace_orders mo
  SET loading_sequence = ranked.new_seq,
      last_actor_id = auth.uid(),
      updated_at = now()
  FROM ranked
  WHERE mo.id = ranked.id
    AND mo.owner_id = v_owner_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.reorder_loading_orders(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_loading_orders(uuid[]) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
