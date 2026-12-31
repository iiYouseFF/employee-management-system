import { useMemo, useState } from 'react'
import Modal from '@/shared/ui/Modal'
import { MoneyText } from '@/shared/ui/MoneyText'
import { fromPiastres, toPiastres } from '@/shared/lib/format'
import type { EmployeeLoanRow } from './hr.types'
import { useUpdateLoan } from './useHr'

interface LoanEditModalProps {
  loan: EmployeeLoanRow
  employeeName: string
  onClose: () => void
  showToast: (message: string) => void
}

export default function LoanEditModal({
  loan,
  employeeName,
  onClose,
  showToast,
}: LoanEditModalProps) {
  const updateLoan = useUpdateLoan()

  const initialPaidPiastres = useMemo(
    () => Math.max(0, toPiastres(loan.total_amount) - toPiastres(loan.remaining_amount)),
    [loan.total_amount, loan.remaining_amount],
  )

  const [loanDate, setLoanDate] = useState(loan.loan_date)
  const [totalAmount, setTotalAmount] = useState(String(loan.total_amount))
  const [monthlyInstallment, setMonthlyInstallment] = useState(String(loan.monthly_installment))
  const [remainingAmount, setRemainingAmount] = useState(String(loan.remaining_amount))
  const [notes, setNotes] = useState(loan.notes ?? '')
  const [remainingTouched, setRemainingTouched] = useState(false)

  const totalP = Number.isFinite(Number(totalAmount)) ? toPiastres(Number(totalAmount)) : 0
  const remP = Number.isFinite(Number(remainingAmount)) ? toPiastres(Number(remainingAmount)) : 0
  const paidPreview = fromPiastres(Math.max(0, totalP - remP))
  const nextStatus = remP <= 0 ? 'settled' : 'active'

  const handleTotalChange = (value: string) => {
    setTotalAmount(value)
    if (!remainingTouched) {
      const parsed = Number(value)
      if (value !== '' && Number.isFinite(parsed) && parsed >= 0) {
        const nextRemP = Math.max(0, toPiastres(parsed) - initialPaidPiastres)
        setRemainingAmount(String(fromPiastres(nextRemP)))
      }
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const total = Number(totalAmount)
    const inst = Number(monthlyInstallment)
    const rem = Number(remainingAmount)
    const nextTotalP = toPiastres(total)
    const nextInstP = toPiastres(inst)
    const nextRemP = toPiastres(rem)

    if (!loanDate || !Number.isFinite(total) || nextTotalP <= 0 || !Number.isFinite(inst) || nextInstP <= 0) {
      showToast('يرجى إدخال بيانات السُلفة بشكل صحيح')
      return
    }
    if (remainingAmount.trim() === '' || !Number.isFinite(rem) || nextRemP < 0) {
      showToast('المبلغ المتبقي يجب أن يكون صفراً أو أكبر')
      return
    }
    if (nextRemP > nextTotalP) {
      showToast('المبلغ المتبقي لا يمكن أن يتجاوز إجمالي السُلفة')
      return
    }

    try {
      await updateLoan.mutateAsync({
        id: loan.id,
        employee_id: loan.employee_id,
        loan_date: loanDate,
        total_amount: total,
        monthly_installment: inst,
        remaining_amount: rem,
        notes,
      })
      showToast('تم تحديث بيانات السُلفة بنجاح')
      onClose()
    } catch {
      showToast('تعذر تحديث بيانات السُلفة')
    }
  }

  return (
    <Modal title={`تعديل سُلفة — ${employeeName}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">التاريخ</label>
            <input
              type="date"
              required
              value={loanDate}
              onChange={(e) => setLoanDate(e.target.value)}
              className="app-input w-full text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">القسط الشهري</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={monthlyInstallment}
              onChange={(e) => setMonthlyInstallment(e.target.value)}
              className="app-input w-full text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">إجمالي السُلفة</label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={totalAmount}
              onChange={(e) => handleTotalChange(e.target.value)}
              className="app-input w-full text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">المبلغ المتبقي</label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={remainingAmount}
              onChange={(e) => {
                setRemainingTouched(true)
                setRemainingAmount(e.target.value)
              }}
              className="app-input w-full text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          <div>
            <span className="text-slate-500 font-semibold">المبلغ المسدد: </span>
            <MoneyText amount={paidPreview} className="font-bold text-slate-900" />
          </div>
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold ${
              nextStatus === 'settled'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            {nextStatus === 'settled' ? 'مسددة' : 'نشطة'}
          </span>
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-slate-700">ملاحظات</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="app-input w-full text-xs"
          />
        </div>

        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800">
          ملاحظة: تعديل بيانات السُلفة لا يعدّل تلقائياً أي مصروف تم تسجيله مسبقاً في سجل المصروفات.
        </p>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="app-btn app-btn-ghost">
            إلغاء
          </button>
          <button type="submit" disabled={updateLoan.isPending} className="app-btn app-btn-primary">
            {updateLoan.isPending ? 'جاري الحفظ...' : 'حفظ التعديلات'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
