import { useState } from 'react'
import { formatMoney, getTodayISO, parseMoneyInput } from '@/shared/lib/format'
import { useAuth } from '@/features/auth/useAuth'
import { useReps } from '@/features/reps/useReps'
import { useAddPayment, useCreditInvoices, useCustomers } from '@/features/sales/useInvoices'
import { CUSTOMER_PAYMENT_METHODS } from '@/shared/lib/paymentMethods'
import FormModal from '@/shared/ui/FormModal'

export interface PayableCreditInvoice {
  id: string
  invoice_no?: string | null
  customer_id?: string | null
  rep_id?: string | null
  remaining?: number | string | null
}

interface PayCreditInvoiceButtonProps {
  invoice: PayableCreditInvoice
  showToast: (message: string) => void
  className?: string
}

type PayFormValues = Record<string, unknown>

/** Row action that records a customer payment linked to a specific credit invoice. */
export default function PayCreditInvoiceButton({
  invoice,
  showToast,
  className = '',
}: PayCreditInvoiceButtonProps) {
  const [open, setOpen] = useState(false)
  const { can } = useAuth()
  const { data: customers = [] } = useCustomers()
  const { data: reps = [] } = useReps()
  const { data: creditInvoices = [] } = useCreditInvoices()
  const addPayment = useAddPayment()

  const remaining = parseMoneyInput(invoice.remaining)
  const customerName =
    (customers as Array<{ id: string; name: string }>).find(
      (customer) => customer.id === invoice.customer_id
    )?.name || '-'

  if (!can('record_payment') || remaining <= 0) return null

  /** Re-read the cached view so validation uses the latest remaining, not the row snapshot. */
  const currentRemaining = () => {
    const latest = (creditInvoices as Array<{ id: string; remaining?: unknown }>).find(
      (row) => row.id === invoice.id
    )
    return latest ? parseMoneyInput(String(latest.remaining ?? '')) : remaining
  }

  const handleSubmit = async (values: PayFormValues) => {
    await addPayment.mutateAsync({
      date: String(values.date || getTodayISO()),
      customer_id: invoice.customer_id || null,
      rep_id: values.rep_id ? String(values.rep_id) : null,
      credit_invoice_id: invoice.id,
      amount: parseMoneyInput(String(values.amount ?? '')),
      method: String(values.method || 'نقدي'),
    })
    showToast('تم تسجيل الدفعة بنجاح')
    setOpen(false)
  }

  return (
    <>
      <button
        type="button"
        title="تسجيل دفعة لهذه الفاتورة"
        aria-label={`دفع الفاتورة ${invoice.invoice_no || ''}`}
        onClick={(event) => {
          event.stopPropagation()
          setOpen(true)
        }}
        className={`app-btn app-btn-sm app-btn-secondary px-2 text-xs font-bold text-emerald-700 border-emerald-200 hover:bg-emerald-50 ${className}`}
      >
        دفع
      </button>

      {open && (
        /* The row/card is clickable — keep modal interactions from bubbling to it. */
        <div onClick={(event) => event.stopPropagation()}>
          <FormModal
            title={`تسجيل دفعة — فاتورة ${invoice.invoice_no || ''}`}
            subtitle="تُضاف الدفعة إلى كشف العميل وتظهر في تبويب المدفوعات تلقائياً."
            initialValues={{
              date: getTodayISO(),
              rep_id: invoice.rep_id || '',
              amount: remaining.toFixed(2),
              method: 'نقدي',
            }}
            onClose={() => setOpen(false)}
            onSubmit={handleSubmit}
            busy={addPayment.isPending}
            validate={(values) => {
              const amount = parseMoneyInput(String(values.amount ?? ''))
              const due = currentRemaining()
              if (amount <= 0) {
                return 'يجب أن يكون المبلغ أكبر من صفر'
              }
              if (amount > due) {
                return `لا يمكن أن يتجاوز المبلغ المتبقي للفاتورة (${formatMoney(due)})`
              }
              return null
            }}
            renderExtras={() => (
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-900">العميل</span>
                  <span className="font-semibold text-slate-700">{customerName}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-900">المتبقي على الفاتورة</span>
                  <span className="num font-extrabold text-[13px] text-emerald-900" dir="ltr">
                    {formatMoney(remaining)}
                  </span>
                </div>
              </div>
            )}
            fields={[
              { name: 'date', label: 'تاريخ الدفع والتحصيل', type: 'date', required: true },
              {
                name: 'rep_id',
                label: 'المندوب المحصل',
                type: 'select',
                placeholder: 'بدون مندوب',
                options: reps.map((rep) => ({ value: rep.id, label: rep.name })),
              },
              {
                name: 'amount',
                label: 'المبلغ المحصل (ج.م)',
                type: 'number',
                required: true,
                min: 0,
                step: '0.01',
                dir: 'ltr',
              },
              {
                name: 'method',
                label: 'طريقة التحصيل والدفع',
                type: 'select',
                options: CUSTOMER_PAYMENT_METHODS.map((method) => ({ value: method, label: method })),
              },
            ]}
          />
        </div>
      )}
    </>
  )
}
