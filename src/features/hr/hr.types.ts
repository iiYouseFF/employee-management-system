export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused'
export type LoanStatus = 'active' | 'settled'
export type AdjustmentKind = 'bonus' | 'deduction' | 'overtime' | 'loan_repayment'
export type EmploymentType = 'full_time' | 'part_time' | 'contractor' | 'daily'

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  full_time: 'دوام كامل',
  part_time: 'دوام جزئي',
  contractor: 'تعاقد',
  daily: 'يومية',
}

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: 'حاضر',
  late: 'متأخر',
  absent: 'غائب',
  excused: 'إجازة',
}

export interface EmployeeRow {
  id: string
  owner_id: string
  rep_id: string | null
  full_name: string
  phone: string | null
  job_title: string
  department: string | null
  employment_type: EmploymentType
  hire_date: string | null
  termination_date: string | null
  national_id: string | null
  address: string | null
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
  payment_method: string
  notes: string | null
  base_salary: number
  shift_start: string
  shift_end: string
  overtime_hourly_rate: number
  is_active: boolean
  created_at: string
}

export interface AttendanceLogRow {
  id: string
  owner_id: string
  employee_id: string
  work_date: string
  status: AttendanceStatus
  check_in_time: string | null
  check_out_time: string | null
  has_sahra: boolean
  overtime_hours: number
  late_minutes: number
  notes: string | null
  created_at: string
}

export interface EmployeeLoanRow {
  id: string
  owner_id: string
  employee_id: string
  loan_date: string
  total_amount: number
  monthly_installment: number
  remaining_amount: number
  status: LoanStatus
  notes: string | null
  created_by: string | null
  created_at: string
}

export interface EmployeeAdjustmentRow {
  id: string
  owner_id: string
  employee_id: string
  tx_date: string
  kind: AdjustmentKind
  amount: number
  hours: number | null
  reason: string | null
  loan_id: string | null
  created_by: string | null
  created_at: string
}

export interface EmployeePayrollPayoutRow {
  id: string
  owner_id: string
  employee_id: string
  pay_year: number
  pay_month: number
  payment_date: string
  payment_method: string
  present_days: number
  absent_days: number
  late_days: number
  excused_days: number
  sahra_count: number
  overtime_hours: number
  late_minutes: number
  base_salary: number
  overtime_total: number
  bonuses_total: number
  deductions_total: number
  loan_deduction: number
  net_paid: number
  expense_id: string | null
  notes: string | null
  created_by: string | null
  created_at: string
}

export interface MonthlyPayrollRow {
  employee_id: string
  full_name: string
  job_title: string
  phone: string | null
  department: string | null
  payment_method: string
  present_days: number
  absent_days: number
  late_days: number
  excused_days: number
  sahra_count: number
  total_late_minutes: number
  base_salary: number
  overtime_total: number
  bonuses_total: number
  deductions_total: number
  active_loan_balance: number
  suggested_loan_deduction: number
  net_salary: number
  is_paid: boolean
  paid_date: string | null
  paid_amount: number | null
}
