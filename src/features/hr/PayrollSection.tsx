import { useMemo, useState } from 'react'
import { MoneyText } from '@/shared/ui/MoneyText'
import { usePrintPrompt } from '@/shared/ui/PrintSizePrompt'
import WhatsAppShareButton from '@/shared/ui/WhatsAppShareButton'
import { formatNumber, getTodayISO, toPiastres, fromPiastres } from '@/shared/lib/format'
import { SUPPLIER_PAYMENT_METHODS } from '@/shared/lib/paymentMethods'
import { useSettings } from '@/features/settings/useSettings'
import { printSalarySlip, shareSalarySlipWhatsApp } from '@/features/reporting/pdfGenerators'
import { printPayrollRegister } from '@/features/reporting/printableDocuments'
import { useAuth } from '@/features/auth/useAuth'
import type { MonthlyPayrollRow } from './hr.types'
import { calcAttendanceEarned, calcDailyRate } from './hrAttendanceUtils'
import { useMonthlyPayroll, useSettlePayroll } from './useHr'

interface PayrollSectionProps {
  showToast: (message: string) => void
  onSelectEmployee: (employeeId: string) => void
}

const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
]

export default function PayrollSection({ showToast, onSelectEmployee }: PayrollSectionProps) {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [month, setMonth] = useState(() => new Date().getMonth() + 1)
  const [sharingId, setSharingId] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [txDate, setTxDate] = useState(() => getTodayISO())
  const [paymentMethod, setPaymentMethod] = useState<string>('نقدي')
  const [printSizePrompt, promptForSize] = usePrintPrompt()

  const { data: rows = [], isLoading, isError, refetch } = useMonthlyPayroll(year, month)
  const { data: settings } = useSettings()
  const { can } = useAuth()
  const canPrint = can('export_print')
  const settlePayroll = useSettlePayroll()

  const companyName = settings?.title || 'المؤسسة المصرية لتوزيع المواد الغذائية'

  const unpaidRows = useMemo(() => rows.filter((r) => !r.is_paid), [rows])
  const allPaid = rows.length > 0 && unpaidRows.length === 0

  const totalBase = useMemo(
    () => fromPiastres(rows.reduce((s, r) => s + toPiastres(r.base_salary), 0)),
    [rows],
  )
  const totalEarned = useMemo(
    () => fromPiastres(rows.reduce((s, r) => s + toPiastres(calcAttendanceEarned(r.base_salary, r.present_days)), 0)),
    [rows],
  )
  const totalLoans = useMemo(
    () => fromPiastres(rows.reduce((s, r) => s + toPiastres(r.suggested_loan_deduction), 0)),
    [rows],
  )
  const totalNet = useMemo(
    () => fromPiastres(rows.reduce((s, r) => s + Math.max(0, toPiastres(r.net_salary)), 0)),
    [rows],
  )
  const totalUnpaidNet = useMemo(
    () => fromPiastres(unpaidRows.reduce((s, r) => s + Math.max(0, toPiastres(r.net_salary)), 0)),
    [unpaidRows],
  )

  const slipPayload = (row: MonthlyPayrollRow) => ({
    companyName,
    year,
    month,
    employeeName: row.full_name,
    jobTitle: row.job_title,
    phone: row.phone,
    presentDays: row.present_days,
    absentDays: row.absent_days,
    lateDays: row.late_days,
    sahraCount: row.sahra_count,
    baseSalary: row.base_salary,
    attendanceEarned: calcAttendanceEarned(row.base_salary, row.present_days),
    overtimeTotal: row.overtime_total,
    bonusesTotal: row.bonuses_total,
    deductionsTotal: row.deductions_total,
    suggestedLoanDeduction: row.suggested_loan_deduction,
    activeLoanBalance: row.active_loan_balance,
    netSalary: row.net_salary,
  })

  const handlePrintSlip = async (row: MonthlyPayrollRow) => {
    const paperSize = await promptForSize()
    if (!paperSize) return
    const printed = await printSalarySlip(slipPayload(row), paperSize)
    if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
  }

  const handleShareSlip = async (row: MonthlyPayrollRow) => {
    setSharingId(row.employee_id)
    try {
      const res = await shareSalarySlipWhatsApp(slipPayload(row))
      if (!res.sharedViaNative) showToast('تم تنزيل قسيمة الراتب — أرفقها في واتساب')
    } catch {
      showToast('تعذر تجهيز قسيمة الراتب للمشاركة')
    } finally {
      setSharingId(null)
    }
  }

  const handlePrintRegister = async () => {
    const paperSize = await promptForSize()
    if (!paperSize) return
    const printed = await printPayrollRegister(
      {
        companyName,
        year,
        month,
        rows: rows.map((row) => ({
          employeeName: row.full_name,
          jobTitle: row.job_title,
          presentDays: Number(row.present_days || 0),
          absentDays: Number(row.absent_days || 0),
          lateDays: Number(row.late_days || 0),
          sahraCount: Number(row.sahra_count || 0),
          baseSalary: Number(row.base_salary || 0),
          attendanceEarned: calcAttendanceEarned(Number(row.base_salary || 0), Number(row.present_days || 0)),
          bonusesTotal: Number(row.bonuses_total || 0),
          deductionsTotal: Number(row.deductions_total || 0),
          loanDeduction: Number(row.suggested_loan_deduction || 0),
          netSalary: Number(row.net_salary || 0),
        })),
      },
      paperSize,
    )
    if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
  }

  const handleSettle = async () => {
    try {
      const res = await settlePayroll.mutateAsync({
        year,
        month,
        txDate,
        paymentMethod,
      })
      setConfirmOpen(false)
      showToast(`تم صرف رواتب ${res.settled_count} موظف لشهر ${month}/${year} وتسجيلها في سجل كل موظف والمصروفات`)
    } catch {
      showToast('تعذر اعتماد مسير الرواتب (ربما تم الصرف مسبقاً)')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="app-select w-auto py-1.5 text-xs font-bold"
          >
            {ARABIC_MONTHS.map((label, idx) => (
              <option key={idx + 1} value={idx + 1}>
                {label}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={2020}
            max={2100}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            className="app-input w-24 py-1.5 text-xs font-bold font-num"
          />
          <button type="button" onClick={() => void refetch()} className="app-btn app-btn-sm border border-slate-200 bg-white">
            تحديث
          </button>
          {canPrint && (
            <button
              type="button"
              onClick={() => void handlePrintRegister()}
              disabled={!rows.length}
              className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              طباعة المسير
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="text-xs font-bold text-slate-700">
            إجمالي المسير: <MoneyText amount={totalNet} className="text-sm font-extrabold text-emerald-700" />
          </div>
          {allPaid ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-extrabold text-emerald-800">
              ✓ تم صرف الشهر بالكامل
            </span>
          ) : (
            <button
              type="button"
              disabled={!unpaidRows.length || settlePayroll.isPending}
              onClick={() => setConfirmOpen(true)}
              className="app-btn app-btn-sm app-btn-primary"
            >
              اعتماد وصرف ({formatNumber(unpaidRows.length)})
            </button>
          )}
        </div>
      </div>

      {confirmOpen && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
          <p className="text-xs font-bold text-amber-900">
            سيتم خصم أقساط السُلف المستحقة وتسجيل دفعة لكل موظف غير مصروف له ({formatNumber(unpaidRows.length)} موظف) بإجمالي{' '}
            <MoneyText amount={totalUnpaidNet} /> كمصروف «رواتب وأجور».
          </p>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-bold text-amber-900">تاريخ الصرف</label>
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="app-input w-auto py-1 text-xs bg-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold text-amber-900">طريقة الصرف</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="app-select w-auto py-1 text-xs bg-white"
                >
                  {SUPPLIER_PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setConfirmOpen(false)} className="app-btn app-btn-sm app-btn-ghost">
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleSettle()}
                disabled={settlePayroll.isPending}
                className="app-btn app-btn-sm bg-amber-600 text-white hover:bg-amber-700"
              >
                {settlePayroll.isPending ? 'جاري الاعتماد...' : 'تأكيد الصرف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isLoading && <div className="py-10 text-center text-sm text-slate-500">جاري حساب مسير الرواتب...</div>}
      {isError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          تعذر تحميل مسير الرواتب. تأكد من تطبيق الترحيل الخاص بالرواتب (`monthly_payroll_summary_v2`).
        </div>
      )}

      {!isLoading && !isError && rows.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-500">
          لا توجد بيانات رواتب لهذا الشهر.
        </div>
      )}

      {!isLoading && !isError && rows.length > 0 && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-[11px] font-bold text-slate-500">إجمالي الرواتب الأساسية</div>
              <div className="text-base font-black text-slate-900"><MoneyText amount={totalBase} /></div>
            </div>
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3">
              <div className="text-[11px] font-bold text-sky-800">المستحق عن الحضور</div>
              <div className="text-base font-black text-sky-900"><MoneyText amount={totalEarned} /></div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <div className="text-[11px] font-bold text-amber-800">إجمالي أقساط السُلف</div>
              <div className="text-base font-black text-amber-900"><MoneyText amount={totalLoans} /></div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
              <div className="text-[11px] font-bold text-emerald-800">إجمالي صافي الرواتب</div>
              <div className="text-base font-black text-emerald-900"><MoneyText amount={totalNet} /></div>
            </div>
          </div>

          <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-600">
            طريقة الحساب: <span className="text-slate-900">(الراتب الأساسي ÷ 30) × أيام الحضور</span> (تشمل أيام الجمعة التلقائية) + المكافآت − الخصومات − قسط السُلفة.
          </p>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="app-table w-full text-xs">
              <thead>
                <tr>
                  <th>الموظف</th>
                  <th>حضور / غياب</th>
                  <th>السهرات</th>
                  <th>الراتب الأساسي</th>
                  <th>المستحق عن الحضور</th>
                  <th>المكافآت</th>
                  <th>الخصومات</th>
                  <th>قسط السُلفة</th>
                  <th>إجمالي الراتب (الصافي)</th>
                  <th>حالة الصرف</th>
                  <th>قسيمة الراتب</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const dailyRate = calcDailyRate(row.base_salary)
                  const attendanceEarned = calcAttendanceEarned(row.base_salary, row.present_days)
                  const displayedNet = row.is_paid && row.paid_amount != null ? row.paid_amount : row.net_salary
                  const isNegativeNet = !row.is_paid && toPiastres(row.net_salary) < 0
                  return (
                    <tr key={row.employee_id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => onSelectEmployee(row.employee_id)}
                          className="font-extrabold text-[#1a4971] hover:underline text-start"
                        >
                          {row.full_name}
                        </button>
                        <div className="text-[11px] text-slate-500">{row.job_title}</div>
                      </td>
                      <td className="font-num tabular-nums">
                        <span className="text-emerald-700 font-bold">{formatNumber(row.present_days)}</span>
                        {' / '}
                        <span className="text-rose-700 font-bold">{formatNumber(row.absent_days)}</span>
                      </td>
                      <td>
                        {Number(row.sahra_count) > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-800 font-num tabular-nums">
                            🌙 {formatNumber(row.sahra_count)} سهرة
                          </span>
                        ) : (
                          <span className="text-slate-300">0</span>
                        )}
                      </td>
                      <td>
                        <div><MoneyText amount={row.base_salary} /></div>
                        <div className="text-[10px] text-slate-400">
                          اليوم: <MoneyText amount={dailyRate} />
                        </div>
                      </td>
                      <td className="font-bold text-sky-800">
                        <MoneyText amount={attendanceEarned} />
                      </td>
                      <td className="text-emerald-700"><MoneyText amount={row.bonuses_total} /></td>
                      <td className="text-rose-700"><MoneyText amount={row.deductions_total} /></td>
                      <td className="text-amber-700"><MoneyText amount={row.suggested_loan_deduction} /></td>
                      <td className={`font-extrabold ${isNegativeNet ? 'text-rose-700' : 'text-slate-900'}`}>
                        <div><MoneyText amount={displayedNet} /></div>
                        {isNegativeNet && (
                          <div className="text-[10px] font-semibold text-rose-600">السُلفة أكبر من المستحق</div>
                        )}
                      </td>
                      <td>
                        {row.is_paid ? (
                          <span className="inline-flex flex-col rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                            <span>✓ تم الصرف</span>
                            {row.paid_date && <span className="text-[10px] font-num">{row.paid_date}</span>}
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                            معلّق
                          </span>
                        )}
                      </td>
                      <td>
                        {canPrint && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handlePrintSlip(row)}
                              className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            >
                              طباعة
                            </button>
                            <WhatsAppShareButton
                              loading={sharingId === row.employee_id}
                              onClick={() => void handleShareSlip(row)}
                              label="واتساب"
                            />
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {printSizePrompt}
    </div>
  )
}
