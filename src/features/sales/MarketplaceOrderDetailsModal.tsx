import { useMemo } from 'react'
import Modal from '@/shared/ui/Modal'
import { formatMoney, formatNumber } from '@/shared/lib/format'
import type { Product } from '@/features/products/useProducts'
import { platformLabel } from '@/features/sales/platforms'
import {
  ORDER_STAGE_LABELS,
  orderDisplayTotal,
  type MarketplaceOrder,
  type OrderStageWithCancelled,
} from '@/features/sales/useOrderLifecycle'

export interface MarketplaceOrderCustomerInfo {
  id: string
  name: string
  phone?: string | null
  address?: string | null
}

const STAGE_BADGE_CLASS: Record<OrderStageWithCancelled, string> = {
  confirming: 'bg-amber-50 text-amber-800 border-amber-200',
  preparing: 'bg-slate-100 text-slate-700 border-slate-200',
  loading: 'bg-sky-50 text-sky-800 border-sky-200',
  delivery: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  outcome: 'bg-orange-50 text-orange-800 border-orange-200',
  in_custody: 'bg-violet-50 text-violet-800 border-violet-200',
  posted: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-rose-50 text-rose-800 border-rose-200',
}

const CALL_STATUS_LABELS: Record<string, string> = {
  pending: 'لم يتم الاتصال',
  answered: 'تم الرد',
  no_answer: 'لا رد',
  scheduled: 'موعد لاحق',
}

function displayDate(value?: string | null): string {
  if (!value) return '-'
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleDateString('ar-EG')
}

function displayDateTime(value?: string | null): string {
  if (!value) return '-'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return String(value)
  return `${parsed.toLocaleDateString('ar-EG')} — ${parsed.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`
}

function formatQty(value: number): string {
  return formatNumber(Math.round(value * 10000) / 10000)
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export default function MarketplaceOrderDetailsModal({
  order,
  customer,
  repName,
  productById,
  sequenceNo,
  onClose,
}: {
  order: MarketplaceOrder
  customer?: MarketplaceOrderCustomerInfo | null
  repName: string
  productById: Map<string, Product>
  sequenceNo?: number | null
  onClose: () => void
}) {
  const showDelivered =
    order.stage === 'outcome' ||
    order.stage === 'in_custody' ||
    order.stage === 'posted' ||
    order.lines.some((line) => Number(line.delivered_qty) > 0)

  const summary = useMemo(() => {
    let orderedGross = 0
    let deliveredGross = 0
    for (const line of order.lines) {
      const price = Number(line.unit_price) || 0
      const ordered = Number(line.ordered_qty) || 0
      const delivered = Number(line.delivered_qty) || 0
      orderedGross += round2(ordered * price)
      deliveredGross += round2(delivered * price)
    }
    const orderedDiscount = Number(order.discount_amount) || 0
    const deliveredDiscount = Number(order.delivered_discount_amount) || 0
    const useDelivered = showDelivered && (Number(order.delivered_total_amount) > 0 || deliveredGross > 0)
    const subtotal = useDelivered ? deliveredGross : orderedGross
    const discount = useDelivered ? deliveredDiscount : orderedDiscount
    const net = orderDisplayTotal(order)
    return {
      orderedGross: round2(orderedGross),
      deliveredGross: round2(deliveredGross),
      subtotal: round2(subtotal),
      discount: round2(discount),
      net: round2(net),
      useDelivered,
    }
  }, [order, showDelivered])

  const cleanPhone = (customer?.phone || '').trim()
  const cleanAddress = (customer?.address || '').trim()
  const callStatus = order.call_status || 'pending'

  const headerTitle = (
    <span className="flex flex-wrap items-center gap-2">
      <span className="rounded-lg bg-[#e0eefb] px-2.5 py-1 text-xs font-extrabold text-[#103352] ring-1 ring-inset ring-[#1a4971]/30">
        {platformLabel(order.source_app)}
      </span>
      <span className="font-mono text-sm font-extrabold tracking-tight text-slate-800" dir="ltr">
        #{order.external_order_id}
      </span>
      {sequenceNo && sequenceNo > 0 && (
        <span className="inline-flex items-center rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-mono font-extrabold text-white" dir="ltr">
          #{sequenceNo}
        </span>
      )}
      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-extrabold ${STAGE_BADGE_CLASS[order.stage]}`}>
        {ORDER_STAGE_LABELS[order.stage]}
      </span>
      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-extrabold ${
        order.invoice_type === 'cash'
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-sky-50 text-sky-700 border-sky-200'
      }`}>
        {order.invoice_type === 'cash' ? 'نقدي' : 'آجل'}
      </span>
    </span>
  )

  return (
    <Modal
      title={headerTitle}
      subtitle="تفاصيل الفاتورة والأصناف وبيانات العميل وملاحظات المتابعة."
      onClose={onClose}
      overlayClassName="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 md:p-6 animate-fade-in"
      panelClassName="bg-white border border-slate-200/80 shadow-2xl w-screen h-dvh rounded-none md:w-[95vw] md:max-w-[1000px] md:max-h-[90vh] md:h-auto md:rounded-2xl overflow-hidden animate-scale-in flex flex-col"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-bold text-slate-600">
            الصافي المستحق:{' '}
            <span className="font-mono text-sm font-extrabold text-slate-900" dir="ltr">
              {formatMoney(summary.net)}
            </span>
          </div>
          <button type="button" className="app-btn app-btn-secondary app-btn-sm" onClick={onClose}>
            إغلاق
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <section className="grid grid-cols-1 gap-3 rounded-2xl border border-[#cfe0f2] bg-[#f0f6fc] p-3.5 sm:grid-cols-2 lg:grid-cols-3">
          <InfoBox label="العميل" value={customer?.name || 'غير مسجل'} />
          <div className="rounded-xl border border-white/70 bg-white/80 px-3 py-2">
            <div className="text-[11px] font-bold text-slate-500">رقم الهاتف</div>
            {cleanPhone ? (
              <a
                href={`tel:${cleanPhone}`}
                dir="ltr"
                className="mt-0.5 inline-flex items-center gap-1.5 font-mono text-sm font-extrabold text-[#1a4971] underline decoration-[#1a4971]/30 underline-offset-2 hover:text-[#103352]"
              >
                <PhoneIcon />
                <span>{cleanPhone}</span>
              </a>
            ) : (
              <div className="mt-0.5 text-sm font-bold text-slate-400">غير مسجل</div>
            )}
          </div>
          <InfoBox label="عنوان العميل" value={cleanAddress || 'غير مسجل'} muted={!cleanAddress} />
          <InfoBox label="رقم الطلب / الفاتورة" value={order.external_order_id} mono dir="ltr" />
          <InfoBox label="تاريخ الطلب" value={displayDate(order.order_date)} />
          <InfoBox label="مندوب التوصيل" value={repName || 'غير معيّن'} muted={!repName || repName === '-'} />
          <InfoBox
            label="حالة الاتصال"
            value={CALL_STATUS_LABELS[callStatus] || callStatus}
          />
          {order.called_at && (
            <InfoBox label="آخر محاولة اتصال" value={displayDateTime(order.called_at)} />
          )}
          {order.due_date && order.invoice_type === 'credit' && (
            <InfoBox label="تاريخ الاستحقاق" value={displayDate(order.due_date)} />
          )}
          {order.stage === 'loading' && order.rescheduled_for && (
            <InfoBox label="تاريخ إعادة الجدولة" value={displayDate(order.rescheduled_for)} />
          )}
          {(order.reschedule_count || 0) > 1 && (
            <InfoBox label="مرات إعادة الجدولة" value={formatNumber(order.reschedule_count)} />
          )}
        </section>

        {(order.notes || order.call_note || order.cancel_reason || order.reschedule_reason) && (
          <section className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs">
            {order.call_note && (
              <div>
                <span className="font-extrabold text-slate-700">ملاحظة الاتصال: </span>
                <span className="font-semibold text-slate-800">{order.call_note}</span>
              </div>
            )}
            {order.notes && (
              <div>
                <span className="font-extrabold text-slate-700">ملاحظات الطلب: </span>
                <span className="font-semibold text-slate-800">{order.notes}</span>
              </div>
            )}
            {order.cancel_reason && (
              <div className="text-rose-700">
                <span className="font-extrabold">سبب الإلغاء: </span>
                <span className="font-semibold">{order.cancel_reason}</span>
              </div>
            )}
            {order.reschedule_reason && (
              <div className="text-amber-800">
                <span className="font-extrabold">سبب إعادة الجدولة: </span>
                <span className="font-semibold">{order.reschedule_reason}</span>
              </div>
            )}
          </section>
        )}

        <section className="overflow-hidden rounded-2xl border border-slate-200">
          <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-extrabold text-slate-800">
            الأصناف ({formatNumber(order.lines.length)})
          </div>
          <div className="overflow-x-auto">
            <table className="app-table">
              <thead>
                <tr>
                  <th className="w-10 text-center">#</th>
                  <th className="text-start">الصنف</th>
                  <th className="w-24 text-center">المطلوب</th>
                  {showDelivered && <th className="w-24 text-center">المسلّم</th>}
                  <th className="w-24 text-center">الوحدة</th>
                  <th className="w-28 text-end">سعر الوحدة</th>
                  <th className="w-24 text-end">الخصم</th>
                  <th className="w-32 text-end">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {order.lines.length === 0 ? (
                  <tr>
                    <td colSpan={showDelivered ? 8 : 7} className="py-6 text-center text-xs font-semibold text-slate-500">
                      لا توجد أصناف مسجّلة على هذا الطلب.
                    </td>
                  </tr>
                ) : (
                  order.lines.map((line, index) => {
                    const product = productById.get(line.product_id)
                    const unitLabel = line.unit_label
                      || (line.sold_unit_type === 'package'
                        ? product?.package_unit || product?.unit || ''
                        : product?.unit || '')
                    const orderedQty = Number(line.ordered_qty) || 0
                    const deliveredQty = Number(line.delivered_qty) || 0
                    const unitPrice = Number(line.unit_price) || 0
                    const effectiveQty = summary.useDelivered ? deliveredQty : orderedQty
                    const lineGross = round2(effectiveQty * unitPrice)
                    return (
                      <tr key={line.id || index}>
                        <td className="text-center font-mono text-xs text-slate-400">{index + 1}</td>
                        <td>
                          <div className="font-semibold text-slate-800">
                            {product?.name_ar || product?.name_en || 'صنف غير معروف'}
                          </div>
                          {product?.sku && (
                            <div className="font-mono text-[10px] text-slate-400" dir="ltr">
                              SKU: {product.sku}
                            </div>
                          )}
                        </td>
                        <td className="text-center font-mono text-xs font-bold tabular-nums">{formatQty(orderedQty)}</td>
                        {showDelivered && (
                          <td className={`text-center font-mono text-xs font-bold tabular-nums ${
                            deliveredQty < orderedQty ? 'text-amber-700' : 'text-emerald-700'
                          }`}>
                            {formatQty(deliveredQty)}
                          </td>
                        )}
                        <td className="text-center text-xs text-slate-600">{unitLabel || '-'}</td>
                        <td className="text-end font-mono text-xs tabular-nums" dir="ltr">
                          {formatMoney(unitPrice, { withCurrency: false })}
                        </td>
                        <td className="text-end font-mono text-xs text-slate-400 tabular-nums">—</td>
                        <td className="text-end font-mono text-xs font-extrabold tabular-nums text-slate-900" dir="ltr">
                          {formatMoney(lineGross, { withCurrency: false })}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
              <tfoot className="bg-[#e0eefb]">
                <tr className="bg-slate-50 font-bold text-slate-700">
                  <td colSpan={showDelivered ? 7 : 6} className="text-end">
                    الإجمالي قبل الخصم
                  </td>
                  <td className="text-end font-mono font-bold tabular-nums" dir="ltr">
                    {formatMoney(summary.subtotal)}
                  </td>
                </tr>
                <tr className="bg-amber-50/70 font-bold text-amber-800">
                  <td colSpan={showDelivered ? 7 : 6} className="text-end">
                    {summary.useDelivered ? 'الخصم النسبي' : 'إجمالي الخصم'}
                  </td>
                  <td className="text-end font-mono font-bold tabular-nums" dir="ltr">
                    {summary.discount > 0 ? `- ${formatMoney(summary.discount)}` : formatMoney(0)}
                  </td>
                </tr>
                <tr className="font-extrabold text-[#103352]">
                  <td colSpan={showDelivered ? 7 : 6} className="text-end">
                    الصافي المستحق
                  </td>
                  <td className="text-end font-mono text-base font-extrabold tabular-nums" dir="ltr">
                    {formatMoney(summary.net)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {(Number(order.driver_cash_amount) > 0 || Number(order.app_settled_amount) > 0 || Number(order.credit_amount) > 0) && (
          <section className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs font-bold sm:grid-cols-3">
            <div>
              <span className="block text-[11px] text-slate-500">نقدية مع المندوب</span>
              <span className="font-mono text-sm font-extrabold text-emerald-700" dir="ltr">
                {formatMoney(order.driver_cash_amount || 0)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-slate-500">تسوية المنصة / التطبيق</span>
              <span className="font-mono text-sm font-extrabold text-sky-700" dir="ltr">
                {formatMoney(order.app_settled_amount || 0)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-slate-500">المتبقي كآجل</span>
              <span className="font-mono text-sm font-extrabold text-amber-700" dir="ltr">
                {formatMoney(order.credit_amount || 0)}
              </span>
            </div>
          </section>
        )}
      </div>
    </Modal>
  )
}

function InfoBox({
  label,
  value,
  mono,
  dir,
  muted,
}: {
  label: string
  value: string
  mono?: boolean
  dir?: 'ltr' | 'rtl'
  muted?: boolean
}) {
  return (
    <div className="rounded-xl border border-white/70 bg-white/80 px-3 py-2">
      <div className="text-[11px] font-bold text-slate-500">{label}</div>
      <div
        className={`mt-0.5 text-sm font-extrabold break-words ${
          muted ? 'text-slate-400' : 'text-slate-800'
        } ${mono ? 'font-mono tabular-nums' : ''}`}
        dir={dir}
      >
        {value}
      </div>
    </div>
  )
}

function PhoneIcon() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92Z" />
    </svg>
  )
}
