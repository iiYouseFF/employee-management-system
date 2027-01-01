-- 0073_merge_duplicate_employees.sql
-- Merge 5 duplicate employee pairs (one unlinked HR row + one rep-linked row
-- per person) into a single canonical employee record (the rep-linked row),
-- then add a guardrail partial unique index on normalized phone.
--
-- Context (production audit, pswyzpadnicjwdqgwwtd, 2026-12-30):
--   5 duplicate pairs (24 rows for 19 people). Adding a rep in the UI created a
--   second employees row (base_salary=0) via trg_sync_rep_to_employee (0069)
--   because RepModal/useReps had no "link existing employee" option.
--   Across all 5 pairs there are ZERO attendance status/has_sahra conflicts on
--   overlapping days (only 2026-12-31 overlaps, all present/no sahra).
--   December 2026 payroll (2026-12-31, expense b3e23e55, total 49,095.33,
--   24 rows) already created a 0.00 payout row per duplicate rep-linked row;
--   employee_payroll_payouts.employee_id and employee_loans.employee_id are
--   ON DELETE RESTRICT, so duplicates cannot be deleted before FK/payout cleanup.
--
-- Decisions (owner-confirmed in review track, 2026-12-30):
--   - One employee record per person. A person may be both delivery rep and
--     sales rep (same linked reps row; delivery = platform_delivery_rep_settings
--     .is_delivery_enabled; sales = rep/login/permissions).
--   - Keep names "ادهم مجدى" (HR spelling) and "عبدالله محمد" (rep-linked).
--   - حبيشه = سائق ومندوب توصيل ( dept التشغيل ); محمد احمد دبشه =
--     عامل مخزن ومندوب توصيل ( dept المخزن ); both delivery-enabled.
--   - Keep HR job_title for ادهم مجدى / عبدالله محمد / عمرو احمد.
--
-- What this migration does (single transaction):
--   1. Copy chosen HR metadata onto each canonical (rep-linked) employee row.
--   2. Re-point employee_loans, employee_adjustments, and all
--      marketplace_*.*_employee_id FK references from duplicate -> canonical.
--   3. Reconcile Dec-2026 payroll payouts per pair: keep the non-zero payout on
--      the canonical row and remove the duplicate 0.00 payout row (net total
--      unchanged; the 49,095.33 expense is untouched).
--   4. Move non-overlapping attendance_logs to canonical (ON CONFLICT
--      (employee_id, work_date) DO NOTHING), then delete duplicate attendance.
--   5. Delete the 5 orphaned unlinked duplicate employee rows (24 -> 19).
--   6. Verification assertions (roll back whole transaction on any failure).
--   7. Ensure delivery capability for حبيشه and محمد احمد دبشه (idempotent).
--   8. Data hygiene: clean bad phone for محمد شريف (phone stored as name).
--   9. Add partial unique index on normalized active phone digits.
--
-- Additive/idempotent. Never edits an applied migration. No table drops.
-- RLS unchanged. No service-role key in frontend.
--
-- Rollback notes (manual, in a NEW migration; never edit this file):
--   DROP INDEX IF EXISTS public.idx_employees_owner_phone_digits_active;
--   -- The merged/deleted duplicate employee rows cannot be reconstructed by SQL;
--   -- restore from backup if the merge must be undone. Delivery-settings upserts
--   -- can be reversed with UPDATE ... SET is_delivery_enabled = false WHERE rep_id IN (...).

BEGIN;

DO $$
DECLARE
  v_pairs constant uuid[][] := ARRAY[
    -- [canonical_rep_linked_employee_id, duplicate_unlinked_employee_id]
    ARRAY['18968e6a-733d-4d34-bb02-dba6c5337a02'::uuid, '293a4926-937d-4c16-9cac-53a1bb678e50'::uuid], -- ادهم مجدى
    ARRAY['29cb7447-cdd7-4278-a8f8-b12f69e3bbb1'::uuid, '9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c'::uuid], -- حبيشه
    ARRAY['c744c31f-cb41-4bff-9f36-da0d6600e63e'::uuid, '0662c1c5-fd34-4fa5-961d-1ced44220829'::uuid], -- محمد احمد دبشه
    ARRAY['dc9fd08b-cd42-48bd-a02b-f112fdb0eec6'::uuid, '6bdbf2fd-9fc5-4c8c-b237-5880ed666709'::uuid], -- عبدالله محمد / عبده الله
    ARRAY['7f109439-7089-4007-bcef-02cc8310a551'::uuid, '1e48af3c-cf56-4527-9944-87672828d166'::uuid]  -- عمرو احمد
  ];
  v_pair uuid[];
  v_canonical uuid;
  v_dup uuid;
  v_dec_total_before numeric(14,2);
  v_dec_total_after numeric(14,2);
  v_rows int;
  v_emp_count int;
  v_dup_remaining int;
BEGIN
  -- Guard: only run the data merge when the known duplicate rows still exist.
  SELECT count(*) INTO v_dup_remaining
  FROM public.employees
  WHERE id IN (
    '293a4926-937d-4c16-9cac-53a1bb678e50'::uuid,
    '9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c'::uuid,
    '0662c1c5-fd34-4fa5-961d-1ced44220829'::uuid,
    '6bdbf2fd-9fc5-4c8c-b237-5880ed666709'::uuid,
    '1e48af3c-cf56-4527-9944-87672828d166'::uuid
  );

  IF v_dup_remaining = 0 THEN
    RAISE NOTICE '0073: duplicate employee rows already merged; skipping data merge.';
  ELSE
    -- Snapshot Dec-2026 payroll total (must remain identical).
    SELECT COALESCE(sum(net_paid), 0)::numeric(14,2)
      INTO v_dec_total_before
    FROM public.employee_payroll_payouts
    WHERE pay_year = 2026 AND pay_month = 12;

    -- -----------------------------------------------------------------------
    -- 1. Copy chosen HR metadata onto canonical (rep-linked) employee rows.
    --    Only fields/overrides agreed per pair are touched.
    -- -----------------------------------------------------------------------

    -- ادهم مجدى: keep HR name; take HR salary/hire date/job title.
    UPDATE public.employees e
    SET full_name = 'ادهم مجدى',
        base_salary = COALESCE(src.base_salary, e.base_salary),
        hire_date = COALESCE(src.hire_date, e.hire_date),
        job_title = COALESCE(NULLIF(btrim(src.job_title), ''), e.job_title),
        phone = COALESCE(NULLIF(btrim(e.phone), ''), NULLIF(btrim(src.phone), '')),
        department = COALESCE(e.department, src.department),
        notes = COALESCE(NULLIF(btrim(e.notes), ''), NULLIF(btrim(src.notes), ''))
    FROM public.employees src
    WHERE e.id = '18968e6a-733d-4d34-bb02-dba6c5337a02'::uuid
      AND src.id = '293a4926-937d-4c16-9cac-53a1bb678e50'::uuid;

    -- حبيشه: driver + delivery rep.
    UPDATE public.employees e
    SET full_name = COALESCE(NULLIF(btrim(src.full_name), ''), e.full_name),
        base_salary = COALESCE(src.base_salary, e.base_salary),
        hire_date = COALESCE(src.hire_date, e.hire_date),
        phone = COALESCE(NULLIF(btrim(src.phone), ''), NULLIF(btrim(e.phone), '')),
        job_title = 'سائق ومندوب توصيل',
        department = COALESCE(NULLIF(btrim(src.department), ''), 'التشغيل'),
        notes = COALESCE(NULLIF(btrim(e.notes), ''), NULLIF(btrim(src.notes), ''))
    FROM public.employees src
    WHERE e.id = '29cb7447-cdd7-4278-a8f8-b12f69e3bbb1'::uuid
      AND src.id = '9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c'::uuid;

    -- محمد احمد دبشه: warehouse worker + delivery rep.
    UPDATE public.employees e
    SET full_name = COALESCE(NULLIF(btrim(src.full_name), ''), e.full_name),
        base_salary = COALESCE(src.base_salary, e.base_salary),
        hire_date = COALESCE(src.hire_date, e.hire_date),
        phone = COALESCE(NULLIF(btrim(src.phone), ''), NULLIF(btrim(e.phone), '')),
        job_title = 'عامل مخزن ومندوب توصيل',
        department = COALESCE(NULLIF(btrim(src.department), ''), 'المخزن'),
        notes = COALESCE(NULLIF(btrim(e.notes), ''), NULLIF(btrim(src.notes), ''))
    FROM public.employees src
    WHERE e.id = 'c744c31f-cb41-4bff-9f36-da0d6600e63e'::uuid
      AND src.id = '0662c1c5-fd34-4fa5-961d-1ced44220829'::uuid;

    -- عبدالله محمد / عبده الله (Pair A): keep chosen name; take HR salary/phone/job.
    UPDATE public.employees e
    SET full_name = 'عبدالله محمد',
        base_salary = COALESCE(src.base_salary, e.base_salary),
        hire_date = COALESCE(src.hire_date, e.hire_date),
        phone = COALESCE(NULLIF(btrim(e.phone), ''), NULLIF(btrim(src.phone), '')),
        job_title = COALESCE(NULLIF(btrim(src.job_title), ''), e.job_title),
        department = COALESCE(e.department, src.department),
        notes = COALESCE(NULLIF(btrim(e.notes), ''), NULLIF(btrim(src.notes), ''))
    FROM public.employees src
    WHERE e.id = 'dc9fd08b-cd42-48bd-a02b-f112fdb0eec6'::uuid
      AND src.id = '6bdbf2fd-9fc5-4c8c-b237-5880ed666709'::uuid;

    -- عمرو احمد (Pair B): canonical already has base_salary=7000 and loans;
    -- copy phone/HR metadata, keep canonical salary and title if present.
    UPDATE public.employees e
    SET full_name = COALESCE(NULLIF(btrim(src.full_name), ''), e.full_name),
        base_salary = CASE WHEN COALESCE(e.base_salary, 0) > 0 THEN e.base_salary
                          ELSE COALESCE(src.base_salary, e.base_salary) END,
        hire_date = COALESCE(e.hire_date, src.hire_date),
        phone = COALESCE(NULLIF(btrim(e.phone), ''), NULLIF(btrim(src.phone), '')),
        job_title = COALESCE(NULLIF(btrim(e.job_title), ''), NULLIF(btrim(src.job_title), '')),
        department = COALESCE(e.department, src.department),
        notes = COALESCE(NULLIF(btrim(e.notes), ''), NULLIF(btrim(src.notes), ''))
    FROM public.employees src
    WHERE e.id = '7f109439-7089-4007-bcef-02cc8310a551'::uuid
      AND src.id = '1e48af3c-cf56-4527-9944-87672828d166'::uuid;

    -- -----------------------------------------------------------------------
    -- 2. Re-point FKs from duplicate -> canonical.
    -- -----------------------------------------------------------------------
    FOREACH v_pair SLICE 1 IN ARRAY v_pairs LOOP
      v_canonical := v_pair[1];
      v_dup := v_pair[2];

      IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = v_canonical) THEN
        RAISE EXCEPTION '0073: canonical employee % missing', v_canonical;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = v_dup) THEN
        CONTINUE; -- already merged (idempotent)
      END IF;

      UPDATE public.employee_loans
      SET employee_id = v_canonical
      WHERE employee_id = v_dup;

      UPDATE public.employee_adjustments
      SET employee_id = v_canonical
      WHERE employee_id = v_dup;

      -- Marketplace employee references (nullable FKs, ON DELETE SET NULL).
      UPDATE public.marketplace_pick_waves
      SET created_by_employee_id = v_canonical
      WHERE created_by_employee_id = v_dup;

      UPDATE public.marketplace_delivery_trips
      SET created_by_employee_id = v_canonical
      WHERE created_by_employee_id = v_dup;

      UPDATE public.marketplace_cash_handovers
      SET received_by_employee_id = v_canonical
      WHERE received_by_employee_id = v_dup;

      UPDATE public.marketplace_orders
      SET confirmed_by_employee_id = v_canonical
      WHERE confirmed_by_employee_id = v_dup;

      UPDATE public.marketplace_orders
      SET cancelled_by_employee_id = v_canonical
      WHERE cancelled_by_employee_id = v_dup;

      UPDATE public.marketplace_orders
      SET last_actor_employee_id = v_canonical
      WHERE last_actor_employee_id = v_dup;

      -- ---------------------------------------------------------------------
      -- 3. Reconcile Dec-2026 payouts: keep non-zero payout on canonical.
      --    Unique key: (owner_id, employee_id, pay_year, pay_month).
      -- ---------------------------------------------------------------------
      UPDATE public.employee_payroll_payouts c
      SET payment_date = COALESCE(d.payment_date, c.payment_date),
          payment_method = COALESCE(NULLIF(btrim(d.payment_method), ''), c.payment_method),
          present_days = d.present_days,
          absent_days = d.absent_days,
          late_days = d.late_days,
          excused_days = d.excused_days,
          sahra_count = d.sahra_count,
          overtime_hours = d.overtime_hours,
          late_minutes = d.late_minutes,
          base_salary = d.base_salary,
          overtime_total = d.overtime_total,
          bonuses_total = d.bonuses_total,
          deductions_total = d.deductions_total,
          loan_deduction = d.loan_deduction,
          net_paid = d.net_paid,
          notes = COALESCE(NULLIF(btrim(d.notes), ''), c.notes),
          expense_id = COALESCE(c.expense_id, d.expense_id),
          created_by = COALESCE(c.created_by, d.created_by)
      FROM public.employee_payroll_payouts d
      WHERE c.employee_id = v_canonical
        AND d.employee_id = v_dup
        AND c.pay_year = 2026 AND c.pay_month = 12
        AND d.pay_year = 2026 AND d.pay_month = 12
        AND c.owner_id = d.owner_id
        AND COALESCE(c.net_paid, 0) = 0
        AND COALESCE(d.net_paid, 0) <> 0;

      -- Remove duplicate payout rows that are now redundant (same month).
      DELETE FROM public.employee_payroll_payouts d
      USING public.employee_payroll_payouts c
      WHERE d.employee_id = v_dup
        AND c.employee_id = v_canonical
        AND d.pay_year = c.pay_year
        AND d.pay_month = c.pay_month
        AND d.owner_id = c.owner_id
        AND d.pay_year = 2026 AND d.pay_month = 12;

      -- Any remaining duplicate payout rows in other months (none expected):
      -- move only if canonical has no row for that month; otherwise keep canonical.
      UPDATE public.employee_payroll_payouts d
      SET employee_id = v_canonical
      WHERE d.employee_id = v_dup
        AND NOT EXISTS (
          SELECT 1 FROM public.employee_payroll_payouts c
          WHERE c.employee_id = v_canonical
            AND c.owner_id = d.owner_id
            AND c.pay_year = d.pay_year
            AND c.pay_month = d.pay_month
        );

      DELETE FROM public.employee_payroll_payouts
      WHERE employee_id = v_dup;

      -- ---------------------------------------------------------------------
      -- 4. Move non-overlapping attendance, then drop duplicate attendance.
      --    No status/sahra conflicts were observed on overlaps (audit),
      --    but ON CONFLICT DO NOTHING keeps this safe.
      -- ---------------------------------------------------------------------
      INSERT INTO public.attendance_logs (
        owner_id, employee_id, work_date, check_in_time, check_out_time,
        status, has_sahra, overtime_hours, late_minutes, notes, created_at
      )
      SELECT a.owner_id, v_canonical, a.work_date, a.check_in_time, a.check_out_time,
             a.status, a.has_sahra, a.overtime_hours, a.late_minutes, a.notes, a.created_at
      FROM public.attendance_logs a
      WHERE a.employee_id = v_dup
      ON CONFLICT (employee_id, work_date) DO NOTHING;

      DELETE FROM public.attendance_logs
      WHERE employee_id = v_dup;

      -- ---------------------------------------------------------------------
      -- 5. Delete the orphaned duplicate employee row.
      -- ---------------------------------------------------------------------
      DELETE FROM public.employees
      WHERE id = v_dup;

      RAISE NOTICE '0073: merged duplicate % -> canonical %', v_dup, v_canonical;
    END LOOP;

    -- -----------------------------------------------------------------------
    -- 6. Verification assertions (fail => rollback whole transaction).
    -- -----------------------------------------------------------------------
    SELECT count(*) INTO v_rows
    FROM public.employees
    WHERE id IN (
      '293a4926-937d-4c16-9cac-53a1bb678e50'::uuid,
      '9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c'::uuid,
      '0662c1c5-fd34-4fa5-961d-1ced44220829'::uuid,
      '6bdbf2fd-9fc5-4c8c-b237-5880ed666709'::uuid,
      '1e48af3c-cf56-4527-9944-87672828d166'::uuid
    );
    IF v_rows <> 0 THEN
      RAISE EXCEPTION '0073 verification failed: % duplicate employee rows remain', v_rows;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = '18968e6a-733d-4d34-bb02-dba6c5337a02'::uuid)
       OR NOT EXISTS (SELECT 1 FROM public.employees WHERE id = '29cb7447-cdd7-4278-a8f8-b12f69e3bbb1'::uuid)
       OR NOT EXISTS (SELECT 1 FROM public.employees WHERE id = 'c744c31f-cb41-4bff-9f36-da0d6600e63e'::uuid)
       OR NOT EXISTS (SELECT 1 FROM public.employees WHERE id = 'dc9fd08b-cd42-48bd-a02b-f112fdb0eec6'::uuid)
       OR NOT EXISTS (SELECT 1 FROM public.employees WHERE id = '7f109439-7089-4007-bcef-02cc8310a551'::uuid)
    THEN
      RAISE EXCEPTION '0073 verification failed: a canonical employee row is missing';
    END IF;

    SELECT count(*) INTO v_emp_count FROM public.employees;
    IF v_emp_count <> 19 THEN
      RAISE EXCEPTION '0073 verification failed: expected 19 employees, found %', v_emp_count;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.employee_loans WHERE employee_id IN (
        '293a4926-937d-4c16-9cac-53a1bb678e50','9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c',
        '0662c1c5-fd34-4fa5-961d-1ced44220829','6bdbf2fd-9fc5-4c8c-b237-5880ed666709',
        '1e48af3c-cf56-4527-9944-87672828d166')
    ) THEN RAISE EXCEPTION '0073 verification failed: orphan loan refs remain'; END IF;

    IF EXISTS (
      SELECT 1 FROM public.employee_payroll_payouts WHERE employee_id IN (
        '293a4926-937d-4c16-9cac-53a1bb678e50','9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c',
        '0662c1c5-fd34-4fa5-961d-1ced44220829','6bdbf2fd-9fc5-4c8c-b237-5880ed666709',
        '1e48af3c-cf56-4527-9944-87672828d166')
    ) THEN RAISE EXCEPTION '0073 verification failed: orphan payout refs remain'; END IF;

    IF EXISTS (
      SELECT 1 FROM public.attendance_logs WHERE employee_id IN (
        '293a4926-937d-4c16-9cac-53a1bb678e50','9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c',
        '0662c1c5-fd34-4fa5-961d-1ced44220829','6bdbf2fd-9fc5-4c8c-b237-5880ed666709',
        '1e48af3c-cf56-4527-9944-87672828d166')
    ) THEN RAISE EXCEPTION '0073 verification failed: orphan attendance refs remain'; END IF;

    -- Dec-2026 payroll net total must be unchanged.
    SELECT COALESCE(sum(net_paid), 0)::numeric(14,2)
      INTO v_dec_total_after
    FROM public.employee_payroll_payouts
    WHERE pay_year = 2026 AND pay_month = 12;

    IF v_dec_total_after IS DISTINCT FROM v_dec_total_before THEN
      RAISE EXCEPTION '0073 verification failed: Dec-2026 payroll total changed from % to %',
        v_dec_total_before, v_dec_total_after;
    END IF;

    RAISE NOTICE '0073: Dec-2026 payroll total preserved at %', v_dec_total_after;
  END IF;
END $$;

-- -------------------------------------------------------------------------
-- 7. Ensure delivery capability for حبيشه and محمد احمد دبشه (idempotent).
--    A person can be both sales rep and delivery rep: same reps row, delivery
--    capability is platform_delivery_rep_settings.is_delivery_enabled.
-- -------------------------------------------------------------------------
UPDATE public.platform_delivery_rep_settings d
SET is_delivery_enabled = true,
    updated_at = now()
WHERE d.rep_id IN (
    'ae7a5685-c657-4f1c-8f30-bbd5fcf3f7a7'::uuid, -- حبيشه (rep)
    '89ae8a61-6d72-4c3b-ac34-b89545962a10'::uuid  -- محمد احمد دبشه (rep)
)
  AND d.is_delivery_enabled IS DISTINCT FROM true;

INSERT INTO public.platform_delivery_rep_settings (
  owner_id, rep_id, is_delivery_enabled, sort_order, created_by
)
SELECT r.owner_id, r.id, true, 0, r.owner_id
FROM public.reps r
WHERE r.id IN (
  'ae7a5685-c657-4f1c-8f30-bbd5fcf3f7a7'::uuid,
  '89ae8a61-6d72-4c3b-ac34-b89545962a10'::uuid
)
  AND NOT EXISTS (
    SELECT 1 FROM public.platform_delivery_rep_settings d WHERE d.rep_id = r.id
  );

-- -------------------------------------------------------------------------
-- 8. Data hygiene: محمد شريف has phone value equal to his name (not a phone).
-- -------------------------------------------------------------------------
UPDATE public.employees
SET phone = NULL
WHERE full_name = 'محمد شريف'
  AND phone = 'محمد شريف';

-- -------------------------------------------------------------------------
-- 9. Guardrail: prevent two ACTIVE employees sharing the same normalized phone.
--    (Arabic name normalization remains a UI/RPC concern; phone is the safe
--    DB key.)
-- -------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_owner_phone_digits_active
  ON public.employees (owner_id, regexp_replace(phone, '\D', '', 'g'))
  WHERE is_active = true
    AND length(regexp_replace(coalesce(phone, ''), '\D', '', 'g')) >= 8;

COMMIT;
