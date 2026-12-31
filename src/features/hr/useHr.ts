import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { fromPiastres, toPiastres } from '@/shared/lib/format'
import type {
  AdjustmentKind,
  AttendanceLogRow,
  AttendanceStatus,
  EmployeeAdjustmentRow,
  EmployeeLoanRow,
  EmployeePayrollPayoutRow,
  EmployeeRow,
  EmploymentType,
  LoanStatus,
  MonthlyPayrollRow,
} from './hr.types'

const EMPLOYEES_KEY = ['hr', 'employees'] as const
const ATTENDANCE_KEY = (date: string) => ['hr', 'attendance', date] as const
const EMP_ATTENDANCE_KEY = (employeeId: string, fromDate?: string, toDate?: string) =>
  ['hr', 'employee-attendance', employeeId, fromDate ?? '', toDate ?? ''] as const
const LOANS_KEY = ['hr', 'loans'] as const
const EMP_LOANS_KEY = (employeeId: string) => ['hr', 'employee-loans', employeeId] as const
const ADJUSTMENTS_KEY = ['hr', 'adjustments'] as const
const EMP_ADJUSTMENTS_KEY = (employeeId: string) => ['hr', 'employee-adjustments', employeeId] as const
const PAYOUTS_KEY = ['hr', 'payouts'] as const
const EMP_PAYOUTS_KEY = (employeeId: string) => ['hr', 'employee-payouts', employeeId] as const
const PAYROLL_KEY = (year: number, month: number) => ['hr', 'payroll', year, month] as const

export function useEmployees() {
  return useQuery({
    queryKey: EMPLOYEES_KEY,
    queryFn: async (): Promise<EmployeeRow[]> => {
      const { data, error } = await supabase
        .from('employees')
        .select('*')
        .order('full_name', { ascending: true })
      if (error) throw error
      return (data ?? []) as EmployeeRow[]
    },
  })
}

export interface SaveEmployeeInput {
  id?: string
  full_name: string
  phone?: string | null
  job_title: string
  department?: string | null
  employment_type?: EmploymentType
  hire_date?: string | null
  termination_date?: string | null
  national_id?: string | null
  address?: string | null
  emergency_contact_name?: string | null
  emergency_contact_phone?: string | null
  payment_method?: string
  notes?: string | null
  base_salary: number
  shift_start?: string
  shift_end?: string
  is_active: boolean
}

export function useSaveEmployee() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: SaveEmployeeInput) => {
      const payload = {
        full_name: input.full_name.trim(),
        phone: input.phone?.trim() || null,
        job_title: input.job_title.trim() || 'موظف',
        department: input.department?.trim() || null,
        employment_type: input.employment_type || 'full_time',
        hire_date: input.hire_date || null,
        termination_date: input.termination_date || null,
        national_id: input.national_id?.trim() || null,
        address: input.address?.trim() || null,
        emergency_contact_name: input.emergency_contact_name?.trim() || null,
        emergency_contact_phone: input.emergency_contact_phone?.trim() || null,
        payment_method: input.payment_method?.trim() || 'نقدي',
        notes: input.notes?.trim() || null,
        base_salary: fromPiastres(toPiastres(input.base_salary)),
        shift_start: input.shift_start ? (input.shift_start.length === 5 ? `${input.shift_start}:00` : input.shift_start) : '09:00:00',
        shift_end: input.shift_end ? (input.shift_end.length === 5 ? `${input.shift_end}:00` : input.shift_end) : '17:00:00',
        is_active: input.is_active,
      }
      if (input.id) {
        const { error } = await supabase.from('employees').update(payload).eq('id', input.id)
        if (error) throw error
      } else {
        const { error } = await supabase.from('employees').insert(payload)
        if (error) throw error
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: EMPLOYEES_KEY })
      void qc.invalidateQueries({ queryKey: ['hr', 'payroll'] })
    },
  })
}

export function useAttendanceLogs(workDate: string) {
  return useQuery({
    queryKey: ATTENDANCE_KEY(workDate),
    queryFn: async (): Promise<AttendanceLogRow[]> => {
      const { data, error } = await supabase
        .from('attendance_logs')
        .select('*')
        .eq('work_date', workDate)
      if (error) throw error
      return (data ?? []) as AttendanceLogRow[]
    },
  })
}

export function useEmployeeAttendanceHistory(
  employeeId: string | null,
  fromDate?: string,
  toDate?: string,
) {
  return useQuery({
    queryKey: EMP_ATTENDANCE_KEY(employeeId ?? '', fromDate, toDate),
    enabled: Boolean(employeeId),
    queryFn: async (): Promise<AttendanceLogRow[]> => {
      if (!employeeId) return []
      let query = supabase
        .from('attendance_logs')
        .select('*')
        .eq('employee_id', employeeId)
        .order('work_date', { ascending: false })
      if (fromDate) query = query.gte('work_date', fromDate)
      if (toDate) query = query.lte('work_date', toDate)
      const { data, error } = await query
      if (error) throw error
      return (data ?? []) as AttendanceLogRow[]
    },
  })
}

export interface UpsertAttendanceInput {
  employee_id: string
  work_date: string
  status: AttendanceStatus
  check_in_time: string | null
  check_out_time: string | null
  has_sahra: boolean
  late_minutes: number
  notes?: string | null
}

export function useUpsertAttendance(workDate?: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (rows: UpsertAttendanceInput[]) => {
      if (!rows.length) return
      const payload = rows.map((r) => ({
        employee_id: r.employee_id,
        work_date: r.work_date,
        status: r.status,
        check_in_time: r.check_in_time || null,
        check_out_time: r.check_out_time || null,
        has_sahra: Boolean(r.has_sahra),
        overtime_hours: 0,
        late_minutes: Math.max(0, Math.round(Number(r.late_minutes || 0))),
        notes: r.notes?.trim() || null,
      }))
      const { error } = await supabase
        .from('attendance_logs')
        .upsert(payload, { onConflict: 'employee_id,work_date' })
      if (error) throw error
    },
    onSuccess: (_data, rows) => {
      if (workDate) {
        void qc.invalidateQueries({ queryKey: ATTENDANCE_KEY(workDate) })
      } else {
        void qc.invalidateQueries({ queryKey: ['hr', 'attendance'] })
      }
      for (const r of rows) {
        void qc.invalidateQueries({ queryKey: ['hr', 'employee-attendance', r.employee_id] })
      }
      void qc.invalidateQueries({ queryKey: ['hr', 'payroll'] })
    },
  })
}

export function useDeleteAttendanceLog() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string; employeeId: string; workDate: string }) => {
      const { error } = await supabase.from('attendance_logs').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ATTENDANCE_KEY(vars.workDate) })
      void qc.invalidateQueries({ queryKey: ['hr', 'employee-attendance', vars.employeeId] })
      void qc.invalidateQueries({ queryKey: ['hr', 'payroll'] })
    },
  })
}

export function useEmployeeLoans() {
  return useQuery({
    queryKey: LOANS_KEY,
    queryFn: async (): Promise<EmployeeLoanRow[]> => {
      const { data, error } = await supabase
        .from('employee_loans')
        .select('*')
        .order('loan_date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as EmployeeLoanRow[]
    },
  })
}

export function useEmployeeLoansByEmployee(employeeId: string | null) {
  return useQuery({
    queryKey: EMP_LOANS_KEY(employeeId ?? ''),
    enabled: Boolean(employeeId),
    queryFn: async (): Promise<EmployeeLoanRow[]> => {
      if (!employeeId) return []
      const { data, error } = await supabase
        .from('employee_loans')
        .select('*')
        .eq('employee_id', employeeId)
        .order('loan_date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as EmployeeLoanRow[]
    },
  })
}

export interface CreateLoanInput {
  employee_id: string
  employee_name: string
  loan_date: string
  total_amount: number
  monthly_installment: number
  notes?: string | null
  record_expense?: boolean
}

export function useCreateLoan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: CreateLoanInput) => {
      const total = fromPiastres(toPiastres(input.total_amount))
      const installment = fromPiastres(toPiastres(input.monthly_installment))
      const { error } = await supabase.from('employee_loans').insert({
        employee_id: input.employee_id,
        loan_date: input.loan_date,
        total_amount: total,
        monthly_installment: installment,
        remaining_amount: total,
        status: 'active',
        notes: input.notes?.trim() || null,
      })
      if (error) throw error

      if (input.record_expense) {
        const { error: expErr } = await supabase.from('expenses').insert({
          date: input.loan_date,
          category: 'سُلف موظفين',
          amount: total,
          description: `صرف سُلفة للموظف: ${input.employee_name}${input.notes ? ` — ${input.notes}` : ''}`,
        })
        if (expErr) throw expErr
      }
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: LOANS_KEY })
      void qc.invalidateQueries({ queryKey: EMP_LOANS_KEY(vars.employee_id) })
      void qc.invalidateQueries({ queryKey: ['hr', 'payroll'] })
      void qc.invalidateQueries({ queryKey: ['expenses'] })
    },
  })
}

export interface UpdateLoanInput {
  id: string
  employee_id: string
  loan_date: string
  total_amount: number
  monthly_installment: number
  remaining_amount: number
  notes?: string | null
}

export function useUpdateLoan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: UpdateLoanInput) => {
      if (
        !Number.isFinite(input.total_amount) ||
        !Number.isFinite(input.monthly_installment) ||
        !Number.isFinite(input.remaining_amount)
      ) {
        throw new Error('Invalid loan amounts')
      }
      const totalP = toPiastres(input.total_amount)
      const installmentP = toPiastres(input.monthly_installment)
      const remainingP = toPiastres(input.remaining_amount)
      if (totalP <= 0 || installmentP <= 0 || remainingP < 0 || remainingP > totalP) {
        throw new Error('Invalid loan amounts')
      }
      const status: LoanStatus = remainingP <= 0 ? 'settled' : 'active'
      const { data, error } = await supabase
        .from('employee_loans')
        .update({
          loan_date: input.loan_date,
          total_amount: fromPiastres(totalP),
          monthly_installment: fromPiastres(installmentP),
          remaining_amount: fromPiastres(remainingP),
          status,
          notes: input.notes?.trim() || null,
        })
        .eq('id', input.id)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) throw new Error('Loan not found or update blocked')
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: LOANS_KEY })
      void qc.invalidateQueries({ queryKey: EMP_LOANS_KEY(vars.employee_id) })
      void qc.invalidateQueries({ queryKey: ['hr', 'payroll'] })
    },
  })
}

export function useEmployeeAdjustments() {
  return useQuery({
    queryKey: ADJUSTMENTS_KEY,
    queryFn: async (): Promise<EmployeeAdjustmentRow[]> => {
      const { data, error } = await supabase
        .from('employee_adjustments')
        .select('*')
        .order('tx_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(200)
      if (error) throw error
      return (data ?? []) as EmployeeAdjustmentRow[]
    },
  })
}

export function useEmployeeAdjustmentsByEmployee(employeeId: string | null) {
  return useQuery({
    queryKey: EMP_ADJUSTMENTS_KEY(employeeId ?? ''),
    enabled: Boolean(employeeId),
    queryFn: async (): Promise<EmployeeAdjustmentRow[]> => {
      if (!employeeId) return []
      const { data, error } = await supabase
        .from('employee_adjustments')
        .select('*')
        .eq('employee_id', employeeId)
        .order('tx_date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as EmployeeAdjustmentRow[]
    },
  })
}

export interface AddAdjustmentInput {
  employee_id: string
  tx_date: string
  kind: AdjustmentKind
  amount: number
  reason?: string | null
}

export function useAddAdjustment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: AddAdjustmentInput) => {
      const { error } = await supabase.from('employee_adjustments').insert({
        employee_id: input.employee_id,
        tx_date: input.tx_date,
        kind: input.kind,
        amount: fromPiastres(toPiastres(input.amount)),
        hours: null,
        reason: input.reason?.trim() || null,
      })
      if (error) throw error
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ADJUSTMENTS_KEY })
      void qc.invalidateQueries({ queryKey: EMP_ADJUSTMENTS_KEY(vars.employee_id) })
      void qc.invalidateQueries({ queryKey: ['hr', 'payroll'] })
    },
  })
}

export function useEmployeePayouts(employeeId: string | null) {
  return useQuery({
    queryKey: EMP_PAYOUTS_KEY(employeeId ?? ''),
    enabled: Boolean(employeeId),
    queryFn: async (): Promise<EmployeePayrollPayoutRow[]> => {
      if (!employeeId) return []
      const { data, error } = await supabase
        .from('employee_payroll_payouts')
        .select('*')
        .eq('employee_id', employeeId)
        .order('pay_year', { ascending: false })
        .order('pay_month', { ascending: false })
        .order('payment_date', { ascending: false })
      if (error) throw error
      return (data ?? []) as EmployeePayrollPayoutRow[]
    },
  })
}

export function useMonthlyPayroll(year: number, month: number) {
  return useQuery({
    queryKey: PAYROLL_KEY(year, month),
    queryFn: async (): Promise<MonthlyPayrollRow[]> => {
      const { data, error } = await supabase.rpc('monthly_payroll_summary_v2', {
        p_year: year,
        p_month: month,
      })
      if (error) throw error
      return (data ?? []) as MonthlyPayrollRow[]
    },
  })
}

export interface SettlePayrollInput {
  year: number
  month: number
  txDate: string
  paymentMethod: string
  notes?: string | null
}

export interface SettlePayrollResult {
  settled_count: number
  total_net_paid: number
  expense_id: string | null
}

export function useSettlePayroll() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ year, month, txDate, paymentMethod, notes }: SettlePayrollInput): Promise<SettlePayrollResult> => {
      const { data, error } = await supabase.rpc('settle_monthly_payroll', {
        p_year: year,
        p_month: month,
        p_tx_date: txDate,
        p_payment_method: paymentMethod || 'نقدي',
        p_notes: notes?.trim() || undefined,
      })
      if (error) throw error
      const row = Array.isArray(data) ? data[0] : data
      return {
        settled_count: Number(row?.settled_count ?? 0),
        total_net_paid: Number(row?.total_net_paid ?? 0),
        expense_id: (row?.expense_id as string | null) ?? null,
      }
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: LOANS_KEY })
      void qc.invalidateQueries({ queryKey: ['hr', 'employee-loans'] })
      void qc.invalidateQueries({ queryKey: ADJUSTMENTS_KEY })
      void qc.invalidateQueries({ queryKey: ['hr', 'employee-adjustments'] })
      void qc.invalidateQueries({ queryKey: PAYOUTS_KEY })
      void qc.invalidateQueries({ queryKey: ['hr', 'employee-payouts'] })
      void qc.invalidateQueries({ queryKey: PAYROLL_KEY(vars.year, vars.month) })
      void qc.invalidateQueries({ queryKey: ['expenses'] })
    },
  })
}
