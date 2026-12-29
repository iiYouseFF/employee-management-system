-- 0066_platform_customers_and_rep_cleanup.sql
-- Split platform (Cartona / MaxAB) customers from regular customers and remove
-- the pseudo-employee/rep rows «كرتونة», «مكسب» and «بدون».
--
-- What changes:
--   1. Additive `customers.platform` column (NULL = regular customer,
--      'cartona' | 'maxab' = platform customer) + supporting index.
--   2. Backfill `platform` for customers assigned to the «كرتونة» / «مكسب» reps,
--      and clear representative_id / representative_name on all customers
--      assigned to those three reps («بدون» customers stay regular/unassigned).
--   3. Clear rep_id on cash_invoices, credit_invoices and payments that still
--      reference the three deleted reps (FKs are ON DELETE RESTRICT). Invoices
--      keep their existing `source_app`, which remains the invoice-level split.
--   4. Delete the three employees rows (cascades their attendance_logs; their
--      loans and payroll payouts are checked to be empty) and the three reps rows
--      (they have no linked auth users or custody entries).
--   5. Set the «cartona» tab label in app_settings.tab_names to «مبيعات المنصات».
--
-- Idempotency: every DDL/DML step is guarded; re-running the body is a no-op
-- once the three reps/employees are gone.
--
-- Rollback notes:
--   - `ALTER TABLE public.customers DROP COLUMN IF EXISTS platform;` and
--     `DROP INDEX IF EXISTS public.idx_customers_owner_platform;` revert schema.
--   - The deleted reps, employees and cascaded attendance rows cannot be
--     restored from this migration; restore from a backup if needed. Cleared
--     invoice/payment rep_id values are not backfilled automatically.
--   - To revert the tab label, remove the «cartona» key from
--     app_settings.tab_names.

-- ─── 1. Platform column & index ──────────────────────────────────────────────

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS platform text
  CHECK (platform IS NULL OR platform IN ('cartona', 'maxab'));

CREATE INDEX IF NOT EXISTS idx_customers_owner_platform
  ON public.customers (owner_id, platform);

-- ─── 2. Tag & detach customers, clear restricted invoice/payment refs ────────

UPDATE public.customers AS c
   SET platform = CASE r.name
                    WHEN 'كرتونة' THEN 'cartona'
                    WHEN 'مكسب'   THEN 'maxab'
                  END,
       representative_id   = NULL,
       representative_name = NULL
  FROM public.reps AS r
 WHERE c.representative_id = r.id
   AND r.name IN ('كرتونة', 'مكسب')
   AND c.platform IS DISTINCT FROM CASE r.name
                                     WHEN 'كرتونة' THEN 'cartona'
                                     WHEN 'مكسب'   THEN 'maxab'
                                   END;

-- «بدون» customers become regular, unassigned customers (no platform mark).
UPDATE public.customers AS c
   SET representative_id   = NULL,
       representative_name = NULL
  FROM public.reps AS r
 WHERE c.representative_id = r.id
   AND r.name = 'بدون';

-- Clear stale denormalized rep names if any row carried one directly.
UPDATE public.customers
   SET representative_name = NULL
 WHERE representative_name IN ('كرتونة', 'مكسب', 'بدون');

UPDATE public.cash_invoices AS ci
   SET rep_id = NULL
  FROM public.reps AS r
 WHERE ci.rep_id = r.id
   AND r.name IN ('كرتونة', 'مكسب', 'بدون')
   AND ci.rep_id IS NOT NULL;

UPDATE public.credit_invoices AS ci
   SET rep_id = NULL
  FROM public.reps AS r
 WHERE ci.rep_id = r.id
   AND r.name IN ('كرتونة', 'مكسب', 'بدون')
   AND ci.rep_id IS NOT NULL;

UPDATE public.payments AS p
   SET rep_id = NULL
  FROM public.reps AS r
 WHERE p.rep_id = r.id
   AND r.name IN ('كرتونة', 'مكسب', 'بدون')
   AND p.rep_id IS NOT NULL;

-- ─── 3. Remove pseudo-employees and pseudo-reps ──────────────────────────────

-- Fails loudly if loans/payouts were added since inspection, protecting data.
DELETE FROM public.employees
 WHERE full_name IN ('كرتونة', 'مكسب', 'بدون');

DELETE FROM public.reps
 WHERE name IN ('كرتونة', 'مكسب', 'بدون');

-- ─── 4. Rename the Cartona tab label in stored settings ──────────────────────

UPDATE public.app_settings
   SET tab_names = COALESCE(tab_names, '{}'::jsonb) || '{"cartona": "مبيعات المنصات"}'::jsonb
 WHERE COALESCE(tab_names->>'cartona', '') IS DISTINCT FROM 'مبيعات المنصات';
