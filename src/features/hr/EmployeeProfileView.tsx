import { useMemo, useState } from 'react'
import Modal from '@/shared/ui/Modal'
import { MoneyText } from '@/shared/ui/MoneyText'
import StatusPill from '@/shared/ui/StatusPill'
import { usePrintPrompt } from '@/shared/ui/PrintSizePrompt'
import { formatNumber, fromPiastres, getTodayISO, toPiastres } from '@/shared/lib/format'
import { useSettings } from '@/features/settings/useSettings'
import { useAuth } from '@/features/auth/useAuth'
import { printEmployeeProfileReport } from '@/features/reporting/printableDocuments'
import {
  ATTENDANCE_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  type AdjustmentKind,
  type EmployeeRow,
} from './hr.types'
import {
  useAddAdjustment,
  useCreateLoan,
  useEmployeeAdjustmentsByEmployee,
  useEmployeeAttendanceHistory,
  useEmployeeLoansByEmployee,
  useEmployeePayouts,
  useEmployees,
  useSaveEmployee,
  type SaveEmployeeInput,
} from './useHr'
import { countUnloggedFridays } from './hrAttendanceUtils'
import EmployeeFormModal from './EmployeeFormModal'
import EmployeeOverviewTab from './profile/EmployeeOverviewTab'
import EmployeeAttendanceHistoryTab from './profile/EmployeeAttendanceHistoryTab'
import EmployeePaymentsHistoryTab from './profile/EmployeePaymentsHistoryTab'

interface EmployeeProfileViewProps {
  employeeId: string
  onBack: () => void
  showToast: (message: string) => void
}

type ProfileTab = 'overview' | 'attendance' | 'payments'

const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
]

const ADJUSTMENT_KIND_LABELS: Record<AdjustmentKind, string> = {
  bonus: 'مكافأة',
  deduction: 'خصم',
  overtime: 'إضافي (قديم)',
  loan_repayment: 'قسط سُلفة',
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0))
    .join('')
}

export default function EmployeeProfileView({
  employeeId,
  onBack,
  showToast,
}: EmployeeProfileViewProps) {
  const [tab, setTab] = useState<ProfileTab>('overview')
  const [editing, setEditing] = useState<SaveEmployeeInput | null>(null)
  const [loanModalOpen, setLoanModalOpen] = useState(false)
  const [adjModalOpen, setAdjModalOpen] = useState(false)
  const [printSizePrompt, promptForSize] = usePrintPrompt()

  // Loan form state
  const [loanDate, setLoanDate] = useState(() => getTodayISO())
  const [loanTotal, setLoanTotal] = useState('')
  const [loanInstallment, setLoanInstallment] = useState('')
  const [loanNotes, setLoanNotes] = useState('')
  const [loanRecordExpense, setLoanRecordExpense] = useState(true)

  // Adjustment form state (no overtime hours)
  const [adjDate, setAdjDate] = useState(() => getTodayISO())
  const [adjKind, setAdjKind] = useState<AdjustmentKind>('bonus')
  const [adjAmount, setAdjAmount] = useState('')
  const [adjReason, setAdjReason] = useState('')

  const { data: employees = [], isLoading: empLoading, isError: empError } = useEmployees()
  const { data: allAttendance = [] } = useEmployeeAttendanceHistory(employeeId)
  const { data: payouts = [] } = useEmployeePayouts(employeeId)
  const { data: loans = [] } = useEmployeeLoansByEmployee(employeeId)
  const { data: adjustments = [] } = useEmployeeAdjustmentsByEmployee(employeeId)
  const { data: settings } = useSettings()
  const { can } = useAuth()
  const canPrint = can('export_print')

  const saveEmployee = useSaveEmployee()
  const createLoan = useCreateLoan()
  const addAdjustment = useAddAdjustment()

  const employee = useMemo(
    () => employees.find((e) => e.id === employeeId) ?? null,
    [employees, employeeId],
  )

  const summary = useMemo(() => {
    let present = 0
    let absent = 0
    let late = 0
    let sahra = 0
    for (const a of allAttendance) {
      if (a.status === 'present') present += 1
      else if (a.status === 'late') {
        present += 1
        late += 1
      } else if (a.status === 'absent') absent += 1
      if (a.has_sahra) sahra += 1
    }
    const autoFridays = countUnloggedFridays(allAttendance, employee)
    present += autoFridays
    const totalPaid = fromPiastres(payouts.reduce((s, p) => s + toPiastres(p.net_paid), 0))
    const activeLoan = fromPiastres(
      loans
        .filter((l) => l.status === 'active')
        .reduce((s, l) => s + toPiastres(l.remaining_amount), 0),
    )
    return { present, autoFridays, absent, late, sahra, totalPaid, activeLoan }
  }, [allAttendance, employee, payouts, loans])

  const openEditModal = (emp: EmployeeRow) => {
    setEditing({
      id: emp.id,
      full_name: emp.full_name,
      phone: emp.phone || '',
      job_title: emp.job_title,
      department: emp.department || '',
      employment_type: emp.employment_type || 'full_time',
      hire_date: emp.hire_date || null,
      termination_date: emp.termination_date || null,
      national_id: emp.national_id || '',
      address: emp.address || '',
      emergency_contact_name: emp.emergency_contact_name || '',
      emergency_contact_phone: emp.emergency_contact_phone || '',
      payment_method: emp.payment_method || 'نقدي',
      notes: emp.notes || '',
      base_salary: emp.base_salary,
      shift_start: emp.shift_start ? emp.shift_start.slice(0, 5) : '09:00',
      shift_end: emp.shift_end ? emp.shift_end.slice(0, 5) : '17:00',
      is_active: emp.is_active,
    })
  }

  const handleSaveEmployee = async (values: SaveEmployeeInput) => {
    if (!values.full_name.trim()) {
      showToast('يرجى إدخال اسم الموظف')
      return
    }
    try {
      await saveEmployee.mutateAsync(values)
      showToast('تم تحديث بيانات الموظف بنجاح')
      setEditing(null)
    } catch {
      showToast('تعذر حفظ بيانات الموظف')
    }
  }

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!employee) return
    const total = Number(loanTotal)
    const inst = Number(loanInstallment)
    if (!(total > 0) || !(inst > 0)) {
      showToast('يرجى إدخال مبلغ السُلفة والقسط بشكل صحيح')
      return
    }
    try {
      await createLoan.mutateAsync({
        employee_id: employee.id,
        employee_name: employee.full_name,
        loan_date: loanDate,
        total_amount: total,
        monthly_installment: inst,
        notes: loanNotes,
        record_expense: loanRecordExpense,
      })
      showToast('تم تسجيل السُلفة بنجاح')
      setLoanModalOpen(false)
      setLoanTotal('')
      setLoanInstallment('')
      setLoanNotes('')
    } catch {
      showToast('تعذر حفظ السُلفة')
    }
  }

  const handleAddAdj = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!employee) return
    const amt = Number(adjAmount)
    if (!(amt > 0)) {
      showToast('يرجى إدخال مبلغ صحيح')
      return
    }
    try {
      await addAdjustment.mutateAsync({
        employee_id: employee.id,
        tx_date: adjDate,
        kind: adjKind,
        amount: amt,
        reason: adjReason,
      })
      showToast('تمت إضافة الحركة بنجاح')
      setAdjModalOpen(false)
      setAdjAmount('')
      setAdjReason('')
    } catch {
      showToast('تعذر حفظ الحركة')
    }
  }

  const handlePrintProfile = async () => {
    if (!employee) return
    const paperSize = await promptForSize()
    if (!paperSize) return
    const companyName = settings?.title || 'المؤسسة المصرية لتوزيع المواد الغذائية'
    const printed = await printEmployeeProfileReport(
      {
        companyName,
        employeeName: employee.full_name,
        jobTitle: employee.job_title,
        department: employee.department,
        employmentType: EMPLOYMENT_TYPE_LABELS[employee.employment_type] || 'دوام كامل',
        phone: employee.phone,
        nationalId: employee.national_id,
        address: employee.address,
        hireDate: employee.hire_date,
        baseSalary: employee.base_salary,
        paymentMethod: employee.payment_method,
        presentDays: summary.present,
        absentDays: summary.absent,
        lateDays: summary.late,
        sahraCount: summary.sahra,
        activeLoanBalance: summary.activeLoan,
        totalPaidAllTime: summary.totalPaid,
        payouts: payouts.map((p) => ({
          period: `${ARABIC_MONTHS[p.pay_month - 1] || p.pay_month} ${p.pay_year}`,
          paymentDate: p.payment_date,
          paymentMethod: p.payment_method,
          presentDays: p.present_days,
          absentDays: p.absent_days,
          lateDays: p.late_days,
          sahraCount: p.sahra_count,
          baseSalary: p.base_salary,
          overtimeTotal: p.overtime_total,
          bonusesTotal: p.bonuses_total,
          deductionsTotal: p.deductions_total,
          loanDeduction: p.loan_deduction,
          netPaid: p.net_paid,
          notes: p.notes,
        })),
        loans: loans.map((l) => {
          const paidP = Math.max(0, toPiastres(l.total_amount) - toPiastres(l.remaining_amount))
          return {
            loanDate: l.loan_date,
            totalAmount: l.total_amount,
            monthlyInstallment: l.monthly_installment,
            paidAmount: fromPiastres(paidP),
            remainingAmount: l.remaining_amount,
            status: l.status === 'settled' ? 'مسددة' : 'نشطة',
            notes: l.notes,
          }
        }),
        adjustments: adjustments.map((a) => ({
          txDate: a.tx_date,
          kind: a.kind,
          kindLabel: ADJUSTMENT_KIND_LABELS[a.kind],
          amount: a.amount,
          reason: a.reason,
        })),
        absences: allAttendance
          .filter((a) => a.status === 'absent' || a.status === 'late' || a.status === 'excused' || a.has_sahra)
          .slice(0, 60)
          .map((a) => ({
            date: a.work_date,
            status: ATTENDANCE_STATUS_LABELS[a.status],
            hasSahra: Boolean(a.has_sahra),
            notes: a.notes,
          })),
      },
      paperSize,
    )
    if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
  }

  if (empLoading) {
    return <div className="py-16 text-center text-sm text-slate-500">جاري تحميل ملف الموظف...</div>
  }

  if (empError || !employee) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="app-btn app-btn-sm app-btn-ghost">
          → رجوع للقائمة
        </button>
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-sm text-rose-800">
          {empError ? 'تعذر تحميل بيانات الموظف.' : 'الموظف غير موجود.'}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Top back bar & Profile Header */}
      <div className="rounded-2xl border border-slate-200 bg-gradient-to-l from-slate-50 to-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          >
            → رجوع إلى شؤون الموظفين
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {canPrint && (
              <button
                type="button"
                onClick={() => void handlePrintProfile()}
                className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                طباعة ملف الموظف
              </button>
            )}
            <button
              type="button"
              onClick={() => setLoanModalOpen(true)}
              className="app-btn app-btn-sm border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
            >
              + سُلفة
            </button>
            <button
              type="button"
              onClick={() => setAdjModalOpen(true)}
              className="app-btn app-btn-sm border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
            >
              + مكافأة / خصم
            </button>
            <button
              type="button"
              onClick={() => openEditModal(employee)}
              className="app-btn app-btn-sm app-btn-primary"
            >
              تعديل البيانات
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-start gap-4">
          <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-[#1a4971] to-[#2c6aa0] text-white flex items-center justify-center text-lg font-black shrink-0 shadow-sm">
            {initials(employee.full_name) || 'م'}
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-black text-slate-900">{employee.full_name}</h2>
              <StatusPill status={employee.is_active ? 'نشط' : 'غير نشط'} />
              {employee.rep_id && (
                <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-800">
                  مندوب مبيعات
                </span>
              )}
              {employee.department && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                  {employee.department}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span className="font-bold">{employee.job_title}</span>
              <span>{EMPLOYMENT_TYPE_LABELS[employee.employment_type] || 'دوام كامل'}</span>
              {employee.phone && (
                <a
                  href={`tel:${employee.phone}`}
                  dir="ltr"
                  className="font-num tabular-nums text-[#1a4971] hover:underline font-bold"
                >
                  {employee.phone}
                </a>
              )}
              {employee.hire_date && (
                <span className="font-num tabular-nums">
                  تعيين: {employee.hire_date}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* All-time KPI strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-bold text-slate-500">إجمالي الحضور</div>
            <div className="text-lg font-black text-emerald-700 font-num tabular-nums">
              {formatNumber(summary.present)} يوم
            </div>
            {summary.autoFridays > 0 && (
              <div className="text-[10px] font-semibold text-slate-500">
                منها {formatNumber(summary.autoFridays)} جمعة تلقائي
              </div>
            )}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-bold text-slate-500">إجمالي الغياب</div>
            <div className={`text-lg font-black font-num tabular-nums ${summary.absent > 0 ? 'text-rose-700' : 'text-slate-800'}`}>
              {formatNumber(summary.absent)} يوم
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-bold text-slate-500">مرات التأخير</div>
            <div className="text-lg font-black text-amber-700 font-num tabular-nums">
              {formatNumber(summary.late)}
            </div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3">
            <div className="text-[11px] font-bold text-indigo-700">إجمالي السهرات</div>
            <div className="text-lg font-black text-indigo-900 font-num tabular-nums">
              {formatNumber(summary.sahra)} سهرة
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-bold text-slate-500">رواتب مصروفة</div>
            <div className="text-base font-black text-emerald-700">
              <MoneyText amount={summary.totalPaid} />
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-bold text-slate-500">رصيد السُلف</div>
            <div className={`text-base font-black ${summary.activeLoan > 0 ? 'text-amber-700' : 'text-slate-800'}`}>
              <MoneyText amount={summary.activeLoan} />
            </div>
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {(
          [
            ['overview', 'البيانات الشخصية والوظيفية'],
            ['attendance', 'سجل الحضور والغياب والسهرات'],
            ['payments', 'سجل المدفوعات والرواتب والسُلف'],
          ] as [ProfileTab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-xl px-3.5 py-2 text-xs font-extrabold transition-colors ${
              tab === k
                ? 'bg-[#1a4971] text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <EmployeeOverviewTab employee={employee} onEdit={() => openEditModal(employee)} />
      )}
      {tab === 'attendance' && (
        <EmployeeAttendanceHistoryTab employee={employee} showToast={showToast} />
      )}
      {tab === 'payments' && (
        <EmployeePaymentsHistoryTab
          employee={employee}
          showToast={showToast}
          onAddLoan={() => setLoanModalOpen(true)}
          onAddAdjustment={() => setAdjModalOpen(true)}
        />
      )}

      {editing && (
        <EmployeeFormModal
          initial={editing}
          isPending={saveEmployee.isPending}
          onClose={() => setEditing(null)}
          onSubmit={handleSaveEmployee}
        />
      )}

      {loanModalOpen && (
        <Modal title={`صرف سُلفة — ${employee.full_name}`} onClose={() => setLoanModalOpen(false)}>
          <form onSubmit={handleCreateLoan} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">التاريخ</label>
                <input type="date" required value={loanDate} onChange={(e) => setLoanDate(e.target.value)} className="app-input w-full text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">إجمالي السُلفة</label>
                <input type="number" step="0.01" min="0.01" required value={loanTotal} onChange={(e) => setLoanTotal(e.target.value)} className="app-input w-full text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">القسط الشهري</label>
                <input type="number" step="0.01" min="0.01" required value={loanInstallment} onChange={(e) => setLoanInstallment(e.target.value)} className="app-input w-full text-xs" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">ملاحظات</label>
              <input type="text" value={loanNotes} onChange={(e) => setLoanNotes(e.target.value)} className="app-input w-full text-xs" />
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input type="checkbox" checked={loanRecordExpense} onChange={(e) => setLoanRecordExpense(e.target.checked)} />
              تسجيل مبلغ السُلفة كمصروف في سجل المصروفات
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setLoanModalOpen(false)} className="app-btn app-btn-ghost">إلغاء</button>
              <button type="submit" disabled={createLoan.isPending} className="app-btn app-btn-primary">
                {createLoan.isPending ? 'جاري الحفظ...' : 'حفظ السُلفة'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {adjModalOpen && (
        <Modal title={`إضافة مكافأة / خصم — ${employee.full_name}`} onClose={() => setAdjModalOpen(false)}>
          <form onSubmit={handleAddAdj} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">النوع</label>
                <select value={adjKind} onChange={(e) => setAdjKind(e.target.value as AdjustmentKind)} className="app-select w-full text-xs">
                  <option value="bonus">مكافأة</option>
                  <option value="deduction">خصم</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">التاريخ</label>
                <input type="date" required value={adjDate} onChange={(e) => setAdjDate(e.target.value)} className="app-input w-full text-xs" />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">المبلغ (ج.م)</label>
              <input type="number" step="0.01" min="0.01" required value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} className="app-input w-full text-xs" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">السبب / البيان</label>
              <input type="text" value={adjReason} onChange={(e) => setAdjReason(e.target.value)} className="app-input w-full text-xs" />
            </div>
            <p className="rounded-lg bg-indigo-50 border border-indigo-100 px-3 py-2 text-[11px] font-semibold text-indigo-800">
              ملاحظة: لتسجيل سهرة بدون سعر، استخدم تبويب «سجل الحضور والغياب والسهرات».
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAdjModalOpen(false)} className="app-btn app-btn-ghost">إلغاء</button>
              <button type="submit" disabled={addAdjustment.isPending} className="app-btn app-btn-primary">
                {addAdjustment.isPending ? 'جاري الحفظ...' : 'حفظ'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {printSizePrompt}
    </div>
  )
}
