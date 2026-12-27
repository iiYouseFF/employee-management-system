-- 0059_employee_profiles_and_payouts.sql
-- Adds extended employee profile fields, count-based سهرات (has_sahra) on
-- attendance_logs (replacing hour-based overtime tracking in payroll v2),
-- per-employee payroll payout history (employee_payroll_payouts),
-- monthly_payroll_summary_v2, and atomic settle_monthly_payroll RPC.
--
-- Additive and idempotent: safe to re-run; preserves all existing rows.
--
-- Rollback notes:
--   DROP FUNCTION IF EXISTS public.settle_monthly_payroll(int, int, date, text, text);
--   DROP FUNCTION IF EXISTS public.monthly_payroll_summary_v2(int, int);
--   DROP TRIGGER IF EXISTS trg_audit_employee_payroll_payouts ON public.employee_payroll_payouts;
--   DROP TABLE IF EXISTS public.employee_payroll_payouts;
--   DROP INDEX IF EXISTS public.idx_employee_adj_emp_date;
--   DROP INDEX IF EXISTS public.idx_attendance_owner_sahra;
--   DROP INDEX IF EXISTS public.idx_attendance_emp_date;
--   ALTER TABLE public.attendance_logs DROP COLUMN IF EXISTS has_sahra;
--   ALTER TABLE public.employees DROP CONSTRAINT IF EXISTS employees_dates_check;
--   ALTER TABLE public.employees
--     DROP COLUMN IF EXISTS notes,
--     DROP COLUMN IF EXISTS payment_method,
--     DROP COLUMN IF EXISTS emergency_contact_phone,
--     DROP COLUMN IF EXISTS emergency_contact_name,
--     DROP COLUMN IF EXISTS address,
--     DROP COLUMN IF EXISTS national_id,
--     DROP COLUMN IF EXISTS employment_type,
--     DROP COLUMN IF EXISTS department,
--     DROP COLUMN IF EXISTS termination_date,
--     DROP COLUMN IF EXISTS hire_date;

-- ---------------------------------------------------------------------------
-- 1. Extend public.employees with detailed profile fields
-- ---------------------------------------------------------------------------
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS hire_date date,
  ADD COLUMN IF NOT EXISTS termination_date date,
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS employment_type text NOT NULL DEFAULT 'full_time',
  ADD COLUMN IF NOT EXISTS national_id text,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS emergency_contact_name text,
  ADD COLUMN IF NOT EXISTS emergency_contact_phone text,
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'نقدي',
  ADD COLUMN IF NOT EXISTS notes text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employees_employment_type_check'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT employees_employment_type_check
      CHECK (employment_type IN ('full_time', 'part_time', 'contractor', 'daily'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employees_dates_check'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT employees_dates_check
      CHECK (termination_date IS NULL OR hire_date IS NULL OR termination_date >= hire_date);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Extend public.attendance_logs with count-based سهرات flag (has_sahra)
-- ---------------------------------------------------------------------------
ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS has_sahra boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_attendance_emp_date
  ON public.attendance_logs (employee_id, work_date DESC);

CREATE INDEX IF NOT EXISTS idx_attendance_owner_sahra
  ON public.attendance_logs (owner_id, work_date)
  WHERE has_sahra = true;

CREATE INDEX IF NOT EXISTS idx_employee_adj_emp_date
  ON public.employee_adjustments (employee_id, tx_date DESC);

-- ---------------------------------------------------------------------------
-- 3. public.employee_payroll_payouts (Per-employee payment history)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_payroll_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT public.current_owner_id() REFERENCES auth.users(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  pay_year int NOT NULL CHECK (pay_year BETWEEN 2020 AND 2100),
  pay_month int NOT NULL CHECK (pay_month BETWEEN 1 AND 12),
  payment_date date NOT NULL DEFAULT current_date,
  payment_method text NOT NULL DEFAULT 'نقدي',
  present_days int NOT NULL DEFAULT 0 CHECK (present_days >= 0),
  absent_days int NOT NULL DEFAULT 0 CHECK (absent_days >= 0),
  late_days int NOT NULL DEFAULT 0 CHECK (late_days >= 0),
  excused_days int NOT NULL DEFAULT 0 CHECK (excused_days >= 0),
  sahra_count int NOT NULL DEFAULT 0 CHECK (sahra_count >= 0),
  overtime_hours numeric(10,2) NOT NULL DEFAULT 0.00 CHECK (overtime_hours >= 0),
  late_minutes int NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  base_salary numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (base_salary >= 0),
  overtime_total numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (overtime_total >= 0),
  bonuses_total numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (bonuses_total >= 0),
  deductions_total numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (deductions_total >= 0),
  loan_deduction numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (loan_deduction >= 0),
  net_paid numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (net_paid >= 0),
  expense_id uuid REFERENCES public.expenses(id) ON DELETE SET NULL,
  notes text,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, employee_id, pay_year, pay_month)
);

CREATE INDEX IF NOT EXISTS idx_emp_payouts_owner_emp
  ON public.employee_payroll_payouts (owner_id, employee_id, payment_date DESC);

CREATE INDEX IF NOT EXISTS idx_emp_payouts_owner_period
  ON public.employee_payroll_payouts (owner_id, pay_year, pay_month);

-- RLS
ALTER TABLE public.employee_payroll_payouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS employee_payroll_payouts_manager_all ON public.employee_payroll_payouts;
CREATE POLICY employee_payroll_payouts_manager_all ON public.employee_payroll_payouts
  FOR ALL TO authenticated
  USING (public.is_manager() AND owner_id = public.current_owner_id())
  WITH CHECK (public.is_manager() AND owner_id = public.current_owner_id());

DROP POLICY IF EXISTS employee_payroll_payouts_rep_select_own ON public.employee_payroll_payouts;
CREATE POLICY employee_payroll_payouts_rep_select_own ON public.employee_payroll_payouts
  FOR SELECT TO authenticated
  USING (
    owner_id = public.current_owner_id()
    AND employee_id IN (
      SELECT e.id FROM public.employees e
      JOIN public.reps r ON r.id = e.rep_id
      WHERE r.user_id = auth.uid()
    )
  );

-- Audit trigger
DROP TRIGGER IF EXISTS trg_audit_employee_payroll_payouts ON public.employee_payroll_payouts;
CREATE TRIGGER trg_audit_employee_payroll_payouts
  AFTER INSERT OR UPDATE OR DELETE ON public.employee_payroll_payouts
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_trigger();

-- ---------------------------------------------------------------------------
-- 4. Monthly Payroll Summary v2 (Daily attendance + count-based سهرات + paid status)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.monthly_payroll_summary_v2(p_year int, p_month int)
RETURNS TABLE (
  employee_id uuid,
  full_name text,
  job_title text,
  phone text,
  department text,
  payment_method text,
  present_days bigint,
  absent_days bigint,
  late_days bigint,
  excused_days bigint,
  sahra_count bigint,
  total_late_minutes bigint,
  base_salary numeric,
  overtime_total numeric,
  bonuses_total numeric,
  deductions_total numeric,
  active_loan_balance numeric,
  suggested_loan_deduction numeric,
  net_salary numeric,
  is_paid boolean,
  paid_date date,
  paid_amount numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id uuid;
  v_start date;
  v_end date;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'forbidden: managers only';
  END IF;

  v_owner_id := public.current_owner_id();
  v_start := make_date(p_year, p_month, 1);
  v_end := (v_start + interval '1 month' - interval '1 day')::date;

  RETURN QUERY
  WITH att AS (
    SELECT
      a.employee_id,
      COUNT(*) FILTER (WHERE a.status IN ('present', 'late')) AS present_days,
      COUNT(*) FILTER (WHERE a.status = 'absent') AS absent_days,
      COUNT(*) FILTER (WHERE a.status = 'late') AS late_days,
      COUNT(*) FILTER (WHERE a.status = 'excused') AS excused_days,
      COUNT(*) FILTER (WHERE a.has_sahra = true) AS sahra_count,
      COALESCE(SUM(a.late_minutes), 0)::bigint AS total_late_minutes
    FROM public.attendance_logs a
    WHERE a.owner_id = v_owner_id
      AND a.work_date BETWEEN v_start AND v_end
    GROUP BY a.employee_id
  ),
  adj AS (
    SELECT
      j.employee_id,
      COALESCE(SUM(j.amount) FILTER (WHERE j.kind = 'overtime'), 0)::numeric(14,2) AS adj_overtime_total,
      COALESCE(SUM(j.amount) FILTER (WHERE j.kind = 'bonus'), 0)::numeric(14,2) AS bonuses_total,
      COALESCE(SUM(j.amount) FILTER (WHERE j.kind = 'deduction'), 0)::numeric(14,2) AS deductions_total
    FROM public.employee_adjustments j
    WHERE j.owner_id = v_owner_id
      AND j.tx_date BETWEEN v_start AND v_end
    GROUP BY j.employee_id
  ),
  loans AS (
    SELECT
      l.employee_id,
      COALESCE(SUM(l.remaining_amount), 0)::numeric(14,2) AS active_loan_balance,
      COALESCE(SUM(LEAST(l.remaining_amount, l.monthly_installment)), 0)::numeric(14,2) AS suggested_loan_deduction
    FROM public.employee_loans l
    WHERE l.owner_id = v_owner_id
      AND l.status = 'active'
      AND l.remaining_amount > 0
    GROUP BY l.employee_id
  ),
  payouts AS (
    SELECT
      p.employee_id,
      p.payment_date,
      p.net_paid
    FROM public.employee_payroll_payouts p
    WHERE p.owner_id = v_owner_id
      AND p.pay_year = p_year
      AND p.pay_month = p_month
  )
  SELECT
    e.id AS employee_id,
    e.full_name,
    e.job_title,
    e.phone,
    e.department,
    e.payment_method,
    COALESCE(att.present_days, 0)::bigint AS present_days,
    COALESCE(att.absent_days, 0)::bigint AS absent_days,
    COALESCE(att.late_days, 0)::bigint AS late_days,
    COALESCE(att.excused_days, 0)::bigint AS excused_days,
    COALESCE(att.sahra_count, 0)::bigint AS sahra_count,
    COALESCE(att.total_late_minutes, 0)::bigint AS total_late_minutes,
    e.base_salary,
    COALESCE(adj.adj_overtime_total, 0)::numeric(14,2) AS overtime_total,
    COALESCE(adj.bonuses_total, 0)::numeric(14,2) AS bonuses_total,
    COALESCE(adj.deductions_total, 0)::numeric(14,2) AS deductions_total,
    COALESCE(loans.active_loan_balance, 0)::numeric(14,2) AS active_loan_balance,
    COALESCE(loans.suggested_loan_deduction, 0)::numeric(14,2) AS suggested_loan_deduction,
    (
      e.base_salary
      + COALESCE(adj.adj_overtime_total, 0)
      + COALESCE(adj.bonuses_total, 0)
      - COALESCE(adj.deductions_total, 0)
      - COALESCE(loans.suggested_loan_deduction, 0)
    )::numeric(14,2) AS net_salary,
    (payouts.employee_id IS NOT NULL) AS is_paid,
    payouts.payment_date AS paid_date,
    payouts.net_paid AS paid_amount
  FROM public.employees e
  LEFT JOIN att ON att.employee_id = e.id
  LEFT JOIN adj ON adj.employee_id = e.id
  LEFT JOIN loans ON loans.employee_id = e.id
  LEFT JOIN payouts ON payouts.employee_id = e.id
  WHERE e.owner_id = v_owner_id
    AND (e.is_active = true OR payouts.employee_id IS NOT NULL)
  ORDER BY e.full_name;
END;
$$;

REVOKE ALL ON FUNCTION public.monthly_payroll_summary_v2(int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.monthly_payroll_summary_v2(int, int) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Atomic Monthly Payroll Settlement RPC
--    Settles only unpaid active employees for (p_year, p_month) to avoid
--    duplicate payouts while still allowing late-added employees to be paid.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settle_monthly_payroll(
  p_year int,
  p_month int,
  p_tx_date date DEFAULT current_date,
  p_payment_method text DEFAULT 'نقدي',
  p_notes text DEFAULT NULL
)
RETURNS TABLE (
  settled_count int,
  total_net_paid numeric,
  expense_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id uuid;
  v_actor_id uuid;
  v_method text;
  v_tx_date date;
  v_row record;
  v_loan record;
  v_to_deduct numeric(14,2);
  v_pay numeric(14,2);
  v_next_rem numeric(14,2);
  v_emp_loan_deducted numeric(14,2);
  v_emp_net numeric(14,2);
  v_count int := 0;
  v_total_net numeric(14,2) := 0.00;
  v_expense_id uuid := NULL;
  v_payout_ids uuid[] := '{}';
  v_payout_id uuid;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'forbidden: managers only';
  END IF;

  v_owner_id := public.current_owner_id();
  v_actor_id := auth.uid();
  v_method := COALESCE(NULLIF(trim(p_payment_method), ''), 'نقدي');
  v_tx_date := COALESCE(p_tx_date, current_date);

  -- Iterate active employees not yet settled for this month
  FOR v_row IN
    SELECT *
    FROM public.monthly_payroll_summary_v2(p_year, p_month) s
    WHERE s.is_paid = false
  LOOP
    v_to_deduct := COALESCE(v_row.suggested_loan_deduction, 0);
    v_emp_loan_deducted := 0.00;

    IF v_to_deduct > 0 THEN
      FOR v_loan IN
        SELECT l.id, l.remaining_amount, l.monthly_installment
        FROM public.employee_loans l
        WHERE l.owner_id = v_owner_id
          AND l.employee_id = v_row.employee_id
          AND l.status = 'active'
          AND l.remaining_amount > 0
        ORDER BY l.loan_date ASC, l.created_at ASC
        FOR UPDATE
      LOOP
        EXIT WHEN v_to_deduct <= 0;

        v_pay := LEAST(v_to_deduct, v_loan.remaining_amount, v_loan.monthly_installment);
        CONTINUE WHEN v_pay <= 0;

        v_next_rem := GREATEST(0, v_loan.remaining_amount - v_pay);

        UPDATE public.employee_loans
        SET
          remaining_amount = v_next_rem,
          status = CASE WHEN v_next_rem <= 0 THEN 'settled' ELSE 'active' END
        WHERE id = v_loan.id;

        INSERT INTO public.employee_adjustments (
          owner_id, employee_id, tx_date, kind, amount, reason, loan_id, created_by
        ) VALUES (
          v_owner_id,
          v_row.employee_id,
          v_tx_date,
          'loan_repayment',
          v_pay,
          'قسط سُلفة مسير رواتب ' || p_month::text || '/' || p_year::text,
          v_loan.id,
          v_actor_id
        );

        v_emp_loan_deducted := v_emp_loan_deducted + v_pay;
        v_to_deduct := v_to_deduct - v_pay;
      END LOOP;
    END IF;

    v_emp_net := GREATEST(
      0,
      v_row.base_salary
        + v_row.overtime_total
        + v_row.bonuses_total
        - v_row.deductions_total
        - v_emp_loan_deducted
    );

    INSERT INTO public.employee_payroll_payouts (
      owner_id,
      employee_id,
      pay_year,
      pay_month,
      payment_date,
      payment_method,
      present_days,
      absent_days,
      late_days,
      excused_days,
      sahra_count,
      overtime_hours,
      late_minutes,
      base_salary,
      overtime_total,
      bonuses_total,
      deductions_total,
      loan_deduction,
      net_paid,
      notes,
      created_by
    ) VALUES (
      v_owner_id,
      v_row.employee_id,
      p_year,
      p_month,
      v_tx_date,
      v_method,
      v_row.present_days::int,
      v_row.absent_days::int,
      v_row.late_days::int,
      v_row.excused_days::int,
      v_row.sahra_count::int,
      0.00,
      v_row.total_late_minutes::int,
      v_row.base_salary,
      v_row.overtime_total,
      v_row.bonuses_total,
      v_row.deductions_total,
      v_emp_loan_deducted,
      v_emp_net,
      NULLIF(trim(COALESCE(p_notes, '')), ''),
      v_actor_id
    )
    RETURNING id INTO v_payout_id;

    v_payout_ids := array_append(v_payout_ids, v_payout_id);
    v_count := v_count + 1;
    v_total_net := v_total_net + v_emp_net;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'payroll already settled for %/%', p_month, p_year;
  END IF;

  IF v_total_net > 0 THEN
    INSERT INTO public.expenses (owner_id, date, category, amount, description)
    VALUES (
      v_owner_id,
      v_tx_date,
      'رواتب وأجور',
      v_total_net,
      'صرف رواتب شهر ' || p_month::text || '/' || p_year::text || ' (' || v_count::text || ' موظف)'
    )
    RETURNING id INTO v_expense_id;

    UPDATE public.employee_payroll_payouts
    SET expense_id = v_expense_id
    WHERE id = ANY(v_payout_ids);
  END IF;

  RETURN QUERY SELECT v_count, v_total_net, v_expense_id;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_monthly_payroll(int, int, date, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_monthly_payroll(int, int, date, text, text) TO authenticated;
