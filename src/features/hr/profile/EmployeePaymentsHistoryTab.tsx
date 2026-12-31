import { useMemo, useState } from 'react'
import { MoneyText } from '@/shared/ui/MoneyText'
import PaymentMethodBadge from '@/shared/ui/PaymentMethodBadge'
import { MobileCard, MobileCardRow, MobileCardsGrid } from '@/shared/ui/MobileCards'
import WhatsAppShareButton from '@/shared/ui/WhatsAppShareButton'
import { usePrintPrompt } from '@/shared/ui/PrintSizePrompt'
import { formatNumber, fromPiastres, toPiastres } from '@/shared/lib/format'
import { useSettings } from '@/features/settings/useSettings'
import { useAuth } from '@/features/auth/useAuth'
import { printSalarySlip, shareSalarySlipWhatsApp } from '@/features/reporting/pdfGenerators'
import type { AdjustmentKind, EmployeeLoanRow, EmployeePayrollPayoutRow, EmployeeRow } from '../hr.types'
import LoanEditModal from '../LoanEditModal'
import {
  useEmployeeAdjustmentsByEmployee,
  useEmployeeLoansByEmployee,
  useEmployeePayouts,
} from '../useHr'

interface EmployeePaymentsHistoryTabProps {
  employee: EmployeeRow
  showToast: (message: string) => void
  onAddLoan: () => void
  onAddAdjustment: () => void
}

const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
]

const KIND_LABELS: Record<AdjustmentKind, { label: string; cls: string }> = {
  bonus: { label: 'مكافأة', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  deduction: { label: 'خصم', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  overtime: { label: 'إضافي (قديم)', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  loan_repayment: { label: 'قسط سُلفة', cls: 'bg-violet-50 text-violet-800 border-violet-200' },
}

export default function EmployeePaymentsHistoryTab({
  employee,
  showToast,
  onAddLoan,
  onAddAdjustment,
}: EmployeePaymentsHistoryTabProps) {
  const [kindFilter, setKindFilter] = useState<'all' | AdjustmentKind>('all')
  const [sharingId, setSharingId] = useState<string | null>(null)
  const [editingLoan, setEditingLoan] = useState<EmployeeLoanRow | null>(null)
  const [printSizePrompt, promptForSize] = usePrintPrompt()

  const { data: payouts = [], isLoading: payoutsLoading, isError: payoutsError } = useEmployeePayouts(employee.id)
  const { data: loans = [], isLoading: loansLoading, isError: loansError } = useEmployeeLoansByEmployee(employee.id)
  const { data: adjustments = [], isLoading: adjLoading, isError: adjError } = useEmployeeAdjustmentsByEmployee(employee.id)
  const { data: settings } = useSettings()
  const { can } = useAuth()
  const canPrint = can('export_print')

  const companyName = settings?.title || 'المؤسسة المصرية لتوزيع المواد الغذائية'

  const totalPaidAllTime = useMemo(
    () => fromPiastres(payouts.reduce((s, p) => s + toPiastres(p.net_paid), 0)),
    [payouts],
  )
  const activeLoanBalance = useMemo(
    () =>
      fromPiastres(
        loans
          .filter((l) => l.status === 'active')
          .reduce((s, l) => s + toPiastres(l.remaining_amount), 0),
      ),
    [loans],
  )

  const filteredAdj = useMemo(
    () => (kindFilter === 'all' ? adjustments : adjustments.filter((a) => a.kind === kindFilter)),
    [adjustments, kindFilter],
  )

  const buildSlipInput = (p: EmployeePayrollPayoutRow) => ({
    companyName,
    year: p.pay_year,
    month: p.pay_month,
    employeeName: employee.full_name,
    jobTitle: employee.job_title,
    phone: employee.phone,
    presentDays: p.present_days,
    absentDays: p.absent_days,
    lateDays: p.late_days,
    totalOvertimeHours: p.sahra_count,
    sahraCount: p.sahra_count,
    baseSalary: p.base_salary,
    overtimeTotal: p.overtime_total,
    bonusesTotal: p.bonuses_total,
    deductionsTotal: p.deductions_total,
    suggestedLoanDeduction: p.loan_deduction,
    activeLoanBalance,
    netSalary: p.net_paid,
  })

  const handlePrintSlip = async (p: EmployeePayrollPayoutRow) => {
    const paperSize = await promptForSize()
    if (!paperSize) return
    const printed = await printSalarySlip(buildSlipInput(p), paperSize)
    if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
  }

  const handleShareSlip = async (p: EmployeePayrollPayoutRow) => {
    setSharingId(p.id)
    try {
      const res = await shareSalarySlipWhatsApp(buildSlipInput(p))
      if (!res.sharedViaNative) showToast('تم تنزيل قسيمة الراتب — أرفقها في واتساب')
    } catch {
      showToast('تعذر تجهيز قسيمة الراتب للمشاركة')
    } finally {
      setSharingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* Quick actions bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            <span className="text-slate-500 font-semibold">إجمالي الرواتب المصروفة: </span>
            <MoneyText amount={totalPaidAllTime} className="font-extrabold text-emerald-700 text-sm" />
          </div>
          <div>
            <span className="text-slate-500 font-semibold">رصيد السُلف المتبقي: </span>
            <MoneyText amount={activeLoanBalance} className="font-extrabold text-amber-700 text-sm" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddLoan}
            className="app-btn app-btn-sm border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
          >
            + صرف سُلفة
          </button>
          <button
            type="button"
            onClick={onAddAdjustment}
            className="app-btn app-btn-sm app-btn-primary"
          >
            + مكافأة / خصم
          </button>
        </div>
      </div>

      {/* 1. Monthly Payroll Payouts */}
      <section className="space-y-2.5">
        <h3 className="text-sm font-extrabold text-slate-900">
          سجل صرف الرواتب الشهري ({formatNumber(payouts.length)})
        </h3>

        {payoutsLoading && (
          <div className="py-6 text-center text-xs text-slate-500">جاري تحميل سجل الرواتب المصروفة...</div>
        )}
        {!payoutsLoading && payoutsError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            تعذر تحميل سجل صرف الرواتب.
          </div>
        )}
        {!payoutsLoading && !payoutsError && payouts.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
            لم يتم اعتماد وصرف أي رواتب لهذا الموظف بعد.
          </div>
        )}
        {!payoutsLoading && !payoutsError && payouts.length > 0 && (
          <>
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="app-table w-full text-xs">
                <thead>
                  <tr>
                    <th>الشهر</th>
                    <th>تاريخ الصرف</th>
                    <th>الطريقة</th>
                    <th>ح / غ / سهرة</th>
                    <th>الأساسي</th>
                    <th>مكافآت</th>
                    <th>خصومات</th>
                    <th>قسط سُلفة</th>
                    <th>الصافي المصروف</th>
                    {canPrint && <th>قسيمة</th>}
                  </tr>
                </thead>
                <tbody>
                  {payouts.map((p) => (
                    <tr key={p.id}>
                      <td className="font-bold text-slate-900 whitespace-nowrap">
                        {ARABIC_MONTHS[p.pay_month - 1] || p.pay_month} {p.pay_year}
                      </td>
                      <td className="font-num tabular-nums">{p.payment_date}</td>
                      <td><PaymentMethodBadge method={p.payment_method} /></td>
                      <td className="font-num tabular-nums whitespace-nowrap">
                        <span className="text-emerald-700 font-bold">{formatNumber(p.present_days)}</span>
                        {' / '}
                        <span className="text-rose-700 font-bold">{formatNumber(p.absent_days)}</span>
                        {' / '}
                        <span className="text-indigo-700 font-bold">{formatNumber(p.sahra_count)}</span>
                      </td>
                      <td><MoneyText amount={p.base_salary} /></td>
                      <td className="text-emerald-700"><MoneyText amount={p.bonuses_total} /></td>
                      <td className="text-rose-700"><MoneyText amount={p.deductions_total} /></td>
                      <td className="text-amber-700"><MoneyText amount={p.loan_deduction} /></td>
                      <td className="font-extrabold text-slate-900"><MoneyText amount={p.net_paid} /></td>
                      {canPrint && (
                        <td>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handlePrintSlip(p)}
                              className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            >
                              طباعة
                            </button>
                            <WhatsAppShareButton
                              loading={sharingId === p.id}
                              onClick={() => void handleShareSlip(p)}
                              label="واتساب"
                            />
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden">
              <MobileCardsGrid>
                {payouts.map((p) => (
                  <MobileCard key={p.id}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-sm text-slate-900">
                        {ARABIC_MONTHS[p.pay_month - 1] || p.pay_month} {p.pay_year}
                      </span>
                      <PaymentMethodBadge method={p.payment_method} />
                    </div>
                    <MobileCardRow label="تاريخ الصرف" value={p.payment_date} />
                    <MobileCardRow
                      label="حضور / غياب / سهرات"
                      value={`${formatNumber(p.present_days)} / ${formatNumber(p.absent_days)} / ${formatNumber(p.sahra_count)}`}
                    />
                    <MobileCardRow label="الأساسي" value={<MoneyText amount={p.base_salary} />} />
                    <MobileCardRow label="مكافآت / خصومات" value={<span className="flex gap-2"><MoneyText amount={p.bonuses_total} className="text-emerald-700" /><MoneyText amount={p.deductions_total} className="text-rose-700" /></span>} />
                    <MobileCardRow label="قسط سُلفة" value={<MoneyText amount={p.loan_deduction} className="text-amber-700" />} />
                    <MobileCardRow label="الصافي المصروف" value={<MoneyText amount={p.net_paid} className="font-extrabold text-slate-900" />} />
                    {canPrint && (
                      <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => void handlePrintSlip(p)}
                          className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 flex-1"
                        >
                          طباعة القسيمة
                        </button>
                        <WhatsAppShareButton
                          loading={sharingId === p.id}
                          onClick={() => void handleShareSlip(p)}
                          label="واتساب"
                        />
                      </div>
                    )}
                  </MobileCard>
                ))}
              </MobileCardsGrid>
            </div>
          </>
        )}
      </section>

      {/* 2. Loans History */}
      <section className="space-y-2.5">
        <h3 className="text-sm font-extrabold text-slate-900">
          سجل السُلف ({formatNumber(loans.length)})
        </h3>

        {loansLoading && <div className="py-6 text-center text-xs text-slate-500">جاري تحميل السُلف...</div>}
        {!loansLoading && loansError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            تعذر تحميل سجل السُلف.
          </div>
        )}
        {!loansLoading && !loansError && loans.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
            لا توجد سُلف مسجلة لهذا الموظف.
          </div>
        )}
        {!loansLoading && !loansError && loans.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {loans.map((loan) => {
              const totalP = toPiastres(loan.total_amount)
              const remP = toPiastres(loan.remaining_amount)
              const paidP = Math.max(0, totalP - remP)
              const pct = totalP > 0 ? Math.min(100, Math.round((paidP / totalP) * 100)) : 0
              return (
                <div key={loan.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700 font-num tabular-nums">{loan.loan_date}</span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                          loan.status === 'settled'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-amber-200 bg-amber-50 text-amber-800'
                        }`}
                      >
                        {loan.status === 'settled' ? 'مسددة' : 'نشطة'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingLoan(loan)}
                        className="app-btn app-btn-sm border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      >
                        تعديل
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500">الإجمالي</div>
                      <MoneyText amount={loan.total_amount} className="font-bold text-slate-900" />
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">القسط</div>
                      <MoneyText amount={loan.monthly_installment} className="font-bold text-slate-700" />
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">المتبقي</div>
                      <MoneyText amount={loan.remaining_amount} className="font-extrabold text-amber-700" />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${loan.status === 'settled' ? 'bg-emerald-500' : 'bg-amber-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>المسدد {formatNumber(pct)}%</span>
                      {loan.notes && <span className="truncate max-w-[180px]">{loan.notes}</span>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* 3. Adjustments Ledger */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-900">
            سجل المكافآت والخصومات وأقساط السُلف ({formatNumber(filteredAdj.length)})
          </h3>
          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as 'all' | AdjustmentKind)}
            className="app-select w-auto py-1 text-xs"
          >
            <option value="all">كل الحركات</option>
            <option value="bonus">مكافآت</option>
            <option value="deduction">خصومات</option>
            <option value="loan_repayment">أقساط سُلف</option>
          </select>
        </div>

        {adjLoading && <div className="py-6 text-center text-xs text-slate-500">جاري تحميل الحركات...</div>}
        {!adjLoading && adjError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            تعذر تحميل سجل الحركات.
          </div>
        )}
        {!adjLoading && !adjError && filteredAdj.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
            لا توجد حركات مالية مطابقة.
          </div>
        )}
        {!adjLoading && !adjError && filteredAdj.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="app-table w-full text-xs">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>النوع</th>
                  <th>المبلغ</th>
                  <th>السبب / البيان</th>
                </tr>
              </thead>
              <tbody>
                {filteredAdj.map((adj) => {
                  const meta = KIND_LABELS[adj.kind]
                  return (
                    <tr key={adj.id}>
                      <td className="font-num tabular-nums">{adj.tx_date}</td>
                      <td>
                        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${meta.cls}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="font-bold"><MoneyText amount={adj.amount} /></td>
                      <td className="text-slate-600">{adj.reason || '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editingLoan && (
        <LoanEditModal
          loan={editingLoan}
          employeeName={employee.full_name}
          onClose={() => setEditingLoan(null)}
          showToast={showToast}
        />
      )}

      {printSizePrompt}
    </div>
  )
}
