-- 0061_count_fridays_as_attendance.sql
-- Counts unlogged Fridays within each employee's active employment period
-- (up to current_date) as present attendance days in monthly_payroll_summary_v2.
-- Fridays already logged in attendance_logs are NOT double-counted.
--
-- Additive and idempotent: preserves all data, signatures, and grants.
--
-- Rollback notes:
--   Re-create public.monthly_payroll_summary_v2(int, int) from
--   0059_employee_profiles_and_payouts.sql (without the auto_fridays CTE)
--   and keep REVOKE ALL FROM PUBLIC, anon.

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
