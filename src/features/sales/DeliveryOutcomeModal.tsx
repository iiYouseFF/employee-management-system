import { useMemo, useState } from 'react'
import Modal from '@/shared/ui/Modal'
import { formatMoney } from '@/shared/lib/format'
import type { Product } from '@/features/products/useProducts'
import {
  useRecordDeliveryOutcome,
  type MarketplaceOrder,
} from '@/features/sales/useOrderLifecycle'

const toPiastresLocal = (value: number) => Math.round((Number.isFinite(value) ? value : 0) * 100)
const formatQty = (value: number) => String(Math.round(value * 10000) / 10000)

export default function DeliveryOutcomeModal({
  order,
  productById,
  onClose,
  onSaved,
}: {
  order: MarketplaceOrder
  productById: Map<string, Product>
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const recordOutcome = useRecordDeliveryOutcome()

  const [quantities, setQuantities] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    for (const line of order.lines) {
      const qty = Number(line.delivered_qty) > 0 ? Number(line.delivered_qty) : Number(line.ordered_qty)
      initial[line.id] = formatQty(qty)
    }
    return initial
  })
  const [driverCash, setDriverCash] = useState(String(Number(order.driver_cash_amount) || 0))
  const [appSettled, setAppSettled] = useState(String(Number(order.app_settled_amount) || 0))
  const [error, setError] = useState('')

  const totals = useMemo(() => {
    // Mirror the RPC: each line gross is rounded to piasters before summing,
    // so the modal validation and the database never drift by a cent.
    const round2 = (value: number) => Math.round(value * 100) / 100
    let orderedGross = 0
    let deliveredGross = 0
    for (const line of order.lines) {
      const ordered = Number(line.ordered_qty) || 0
      const delivered = Math.max(0, Math.min(ordered, Number(quantities[line.id]) || 0))
      const price = Number(line.unit_price) || 0
      orderedGross += round2(ordered * price)
      deliveredGross += round2(delivered * price)
    }
    const discount = orderedGross > 0
      ? Math.round(((Number(order.discount_amount) || 0) * deliveredGross / orderedGross) * 100) / 100
      : 0
    const net = Math.max(0, Math.round((deliveredGross - discount) * 100) / 100)
    const collected = Math.max(0, Number(driverCash) || 0) + Math.max(0, Number(appSettled) || 0)
    const remaining = Math.round((net - collected) * 100) / 100
    return { orderedGross, deliveredGross, discount, net, collected, remaining }
  }, [order, quantities, driverCash, appSettled])

  const lineName = (productId: string) => productById.get(productId)?.name_ar || 'صنف غير معروف'
  const lineUnit = (productId: string, soldUnitType: string, unitLabel: string | null) => {
    const product = productById.get(productId)
    if (unitLabel) return unitLabel
    if (soldUnitType === 'package') return product?.package_unit || product?.unit || ''
    return product?.unit || ''
  }

  // Keep the raw text while typing (so "1." stays "1."); clamp + reformat on
  // blur, and clamp again at submit. Totals already clamp when computing.
  const setDelivered = (lineId: string, raw: string) => {
    setQuantities((prev) => ({ ...prev, [lineId]: raw }))
  }

  const normalizeDelivered = (lineId: string, ordered: number, raw: string) => {
    const parsed = Number(raw)
    const normalized = Number.isFinite(parsed) ? Math.max(0, Math.min(ordered, parsed)) : 0
    setQuantities((prev) => ({ ...prev, [lineId]: raw === '' ? '' : formatQty(normalized) }))
  }

  const submit = () => {
    setError('')
    if (order.lines.length === 0) {
      setError('لا توجد أصناف في هذا الطلب')
      return
    }

    const lines = order.lines.map((line) => ({
      line_id: line.id,
      delivered_qty: Math.max(0, Math.min(Number(line.ordered_qty) || 0, Number(quantities[line.id]) || 0)),
    }))

    if (toPiastresLocal(totals.collected) > toPiastresLocal(totals.net)) {
      setError(`مجموع النقدية والتسوية (${formatMoney(totals.collected)}) أكبر من صافي الطلب (${formatMoney(totals.net)})`)
      return
    }

    if (order.invoice_type === 'cash' && Math.abs(totals.remaining) > 0.01) {
      setError(`الطلب النقدي يجب أن يُحصّل بالكامل. المتبقي ${formatMoney(totals.remaining)}`)
      return
    }

    recordOutcome.mutate(
      {
        orderId: order.id,
        lines,
        driverCash: Math.max(0, Number(driverCash) || 0),
        appSettled: Math.max(0, Number(appSettled) || 0),
      },
      {
        onSuccess: () => {
          onSaved('تم تسجيل نتيجة التسليم — الطلب جاهز لتسليم العهدة')
          onClose()
        },
        onError: (e) => setError((e as Error).message),
      }
    )
  }

  return (
    <Modal
      title={`نتيجة تسليم ${order.source_app === 'cartona' ? 'كرتونة' : 'مكسب'} — ${order.external_order_id}`}
      subtitle="سجّل الكميات المسلّمة فعلياً وتفاصيل التحصيل. الأصناف غير المسلّمة تُرجع للمخزن تلقائياً."
      onClose={onClose}
      wide
      footer={(
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-600">
            الصافي: <span className="num font-extrabold text-slate-900">{formatMoney(totals.net)}</span>
            {' — '}
            المتبقي كآجل: <span className={`num font-extrabold ${totals.remaining > 0.01 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {formatMoney(Math.max(0, totals.remaining))}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="app-btn app-btn-secondary" onClick={onClose} disabled={recordOutcome.isPending}>
              إلغاء
            </button>
            <button
              type="button"
              className="app-btn app-btn-primary"
              onClick={submit}
              disabled={recordOutcome.isPending}
            >
              {recordOutcome.isPending ? 'جاري الحفظ...' : 'حفظ النتيجة'}
            </button>
          </div>
        </div>
      )}
    >
      <div className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
            {error}
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="app-table">
            <thead>
              <tr>
                <th className="text-start">الصنف</th>
                <th className="text-center w-24">المطلوب</th>
                <th className="text-center w-32">المسلّم</th>
                <th className="text-center w-24">الوحدة</th>
                <th className="text-center w-28">السعر</th>
                <th className="text-center w-32">القيمة</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((line) => {
                const ordered = Number(line.ordered_qty) || 0
                const delivered = Math.max(0, Math.min(ordered, Number(quantities[line.id]) || 0))
                return (
                  <tr key={line.id}>
                    <td className="font-semibold text-slate-800 text-sm">{lineName(line.product_id)}</td>
                    <td className="text-center num text-xs font-bold text-slate-600">{formatQty(ordered)}</td>
                    <td className="text-center">
                      <input
                        type="number"
                        min={0}
                        max={ordered}
                        step="0.0001"
                        value={quantities[line.id] ?? ''}
                        onChange={(e) => setDelivered(line.id, e.target.value)}
                        onBlur={(e) => normalizeDelivered(line.id, ordered, e.target.value)}
                        className="app-input w-24 text-center font-num text-sm"
                        dir="ltr"
                        aria-label={`الكمية المسلّمة من ${lineName(line.product_id)}`}
                      />
                    </td>
                    <td className="text-center text-xs text-slate-600">
                      {lineUnit(line.product_id, line.sold_unit_type, line.unit_label) || '-'}
                    </td>
                    <td className="text-center num text-xs">
                      {formatMoney(line.unit_price, { withCurrency: false })}
                    </td>
                    <td className="text-center num text-xs font-extrabold text-slate-900">
                      {formatMoney(delivered * (Number(line.unit_price) || 0), { withCurrency: false })}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold text-slate-600">نقدية محصّلة مع المندوب (ج.م)</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={driverCash}
              onChange={(e) => setDriverCash(e.target.value)}
              className="app-input font-num text-sm"
              dir="ltr"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold text-slate-600">تسوية المنصة / التطبيق (ج.م)</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={appSettled}
              onChange={(e) => setAppSettled(e.target.value)}
              className="app-input font-num text-sm"
              dir="ltr"
            />
          </label>
        </div>

        <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-700 sm:grid-cols-3">
          <div>
            قبل الخصم: <span className="num text-slate-900">{formatMoney(totals.deliveredGross)}</span>
          </div>
          <div>
            الخصم النسبي: <span className="num text-amber-700">{formatMoney(totals.discount)}</span>
          </div>
          <div>
            المحصّل: <span className="num text-emerald-700">{formatMoney(totals.collected)}</span>
          </div>
        </div>

        <p className="text-[11px] font-semibold text-slate-500">
          الكميات المسلّمة تُخصم من مخزون السيارة فوراً، والباقي يرجع للمخزن. النقدية تُسجّل في عهدة المندوب بعد تأكيد الاستلام.
        </p>
      </div>
    </Modal>
  )
}
