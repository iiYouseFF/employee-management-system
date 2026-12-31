-- 0072_payroll_attendance_based_salary.sql
-- Updates monthly_payroll_summary_v2 and settle_monthly_payroll so net salary
-- is calculated from attendance days and active loans (سُلف):
--   attendance_earned = ROUND((base_salary / 30.0) * present_days, 2)
--   net_salary        = attendance_earned + overtime_total + bonuses_total
--                       - deductions_total - suggested_loan_deduction
--
-- present_days continues to include logged 'present'/'late' days plus unlogged
-- Fridays within active employment bounds up to current_date (from 0061).
-- suggested_loan_deduction continues to sum LEAST(remaining_amount, monthly_installment)
-- across active loans with remaining_amount > 0.
--
-- Additive and idempotent: preserves function signatures, return shapes, RLS,
-- audit behavior, and all existing data/payout history.
--
-- Rollback notes:
--   Re-create public.monthly_payroll_summary_v2(int, int) from
--   0061_count_fridays_as_attendance.sql and public.settle_monthly_payroll(int, int, date, text, text)
--   from 0059_employee_profiles_and_payouts.sql, keeping REVOKE ALL FROM PUBLIC, anon.

-- ---------------------------------------------------------------------------
-- 1. public.monthly_payroll_summary_v2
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
  auto_fridays AS (
    SELECT
      e.id AS employee_id,
      COUNT(d.dt)::bigint AS friday_days
    FROM public.employees e
    CROSS JOIN LATERAL generate_series(
      GREATEST(v_start, COALESCE(e.hire_date, v_start)),
      LEAST(v_end, COALESCE(e.termination_date, v_end), current_date),
      interval '1 day'
    ) AS d(dt)
    WHERE e.owner_id = v_owner_id
      AND EXTRACT(DOW FROM d.dt) = 5
      AND NOT EXISTS (
        SELECT 1
        FROM public.attendance_logs a
        WHERE a.owner_id = v_owner_id
          AND a.employee_id = e.id
          AND a.work_date = d.dt::date
      )
    GROUP BY e.id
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
    (COALESCE(att.present_days, 0) + COALESCE(af.friday_days, 0))::bigint AS present_days,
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
      ROUND((e.base_salary / 30.0) * (COALESCE(att.present_days, 0) + COALESCE(af.friday_days, 0)), 2)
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
  LEFT JOIN auto_fridays af ON af.employee_id = e.id
  LEFT JOIN adj ON adj.employee_id = e.id
  LEFT JOIN loans ON loans.employee_id = e.id
  LEFT JOIN payouts ON payouts.employee_id = e.id
  WHERE e.owner_id = v_owner_id
    AND (e.is_active = true OR payouts.employee_id IS NOT NULL)
  ORDER BY e.full_name;
END;
$$;

REVOKE ALL ON FUNCTION public.monthly_payroll_summary_v2(int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.monthly_payroll_summary_v2(int, int) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. public.settle_monthly_payroll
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
      ROUND((v_row.base_salary / 30.0) * v_row.present_days, 2)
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

REVOKE ALL ON FUNCTION public.settle_monthly_payroll(int, int, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_monthly_payroll(int, int, date, text, text) TO authenticated, service_role;
