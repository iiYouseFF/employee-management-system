import { useRef, useState } from 'react'
import Modal from '@/shared/ui/Modal'
import { usePrintPrompt } from '@/shared/ui/PrintSizePrompt'
import { formatMoney, formatNumber } from '@/shared/lib/format'
import { useAuth } from '@/features/auth/useAuth'
import type { Product } from '@/features/products/useProducts'
import { platformLabel } from '@/features/sales/platforms'
import type { MarketplaceOrderCustomerInfo } from '@/features/sales/MarketplaceOrderDetailsModal'
import {
  printMarketplaceOrdersInvoices,
  type MarketplaceOrderInvoiceContext,
} from '@/features/sales/marketplaceOrderInvoicePrint'
import type { MarketplaceOrder } from '@/features/sales/useOrderLifecycle'

interface PostDispatchInvoicePrintPromptProps {
  orders: MarketplaceOrder[]
  companyName: string
  customerById: Map<string, MarketplaceOrderCustomerInfo>
  productById: Map<string, Product>
  repName: (id: string | null) => string
  onClose: () => void
}

export default function PostDispatchInvoicePrintPrompt({
  orders,
  companyName,
  customerById,
  productById,
  repName,
  onClose,
}: PostDispatchInvoicePrintPromptProps) {
  const { can } = useAuth()
  const canExportPrint = can('export_print')
  const printingRef = useRef(false)
  const [printingKey, setPrintingKey] = useState<string | null>(null)
  const [printError, setPrintError] = useState('')
  const [printSizePrompt, promptForSize] = usePrintPrompt()

  const dir: 'rtl' | 'ltr' =
    typeof document !== 'undefined' && document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl'

  const context: MarketplaceOrderInvoiceContext = {
    companyName,
    dir,
    customerById,
    productById,
    repName,
  }

  const handlePrint = async (targetOrders: MarketplaceOrder[], key: string, closeAfter: boolean) => {
    if (!canExportPrint || targetOrders.length === 0 || printingRef.current) return
    printingRef.current = true
    setPrintingKey(key)
    setPrintError('')
    try {
      const paperSize = await promptForSize()
      if (!paperSize) return
      const printed = await printMarketplaceOrdersInvoices(targetOrders, context, paperSize)
      if (!printed) {
        throw new Error('تعذر فتح نافذة الطباعة. تحقق من السماح بالنوافذ المنبثقة.')
      }
      if (closeAfter) onClose()
    } catch (e) {
      setPrintError(e instanceof Error ? e.message : 'تعذر طباعة الفاتورة.')
    } finally {
      printingRef.current = false
      setPrintingKey(null)
    }
  }

  const isSingle = orders.length === 1
  const subtitle = isSingle
    ? `تم تحويل الطلب رقم ${orders[0].external_order_id} إلى الشحن وخصم كمياته من المخزون.`
    : `تم تحويل ${formatNumber(orders.length)} طلبات إلى الشحن وخصم كمياتها من المخزون.`

  return (
    <>
      <Modal
        title="تم بدء التسليم"
        subtitle={subtitle}
        onClose={onClose}
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <button type="button" onClick={onClose} className="app-btn app-btn-ghost px-4 text-xs">
              إغلاق
            </button>
            {canExportPrint && (
              <button
                type="button"
                onClick={() => void handlePrint(orders, '__all__', true)}
                disabled={printingKey !== null}
                className="app-btn app-btn-primary px-4 text-xs font-bold disabled:opacity-50"
              >
                {printingKey === '__all__'
                  ? 'جاري الطباعة...'
                  : isSingle
                    ? 'طباعة الفاتورة النهائية'
                    : `طباعة الفواتير النهائية (${formatNumber(orders.length)})`}
              </button>
            )}
          </div>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="font-medium text-slate-700">
            {isSingle
              ? 'هل تريد طباعة الفاتورة النهائية برقم الطلب الآن؟'
              : 'هل تريد طباعة الفواتير النهائية بأرقام الطلبات الآن؟ يمكنك طباعة الكل معاً أو طباعة كل فاتورة على حدة.'}
          </p>

          {!canExportPrint && (
            <p className="text-xs text-slate-500">
              ليس لديك صلاحية الطباعة، يمكنك إغلاق هذه النافذة.
            </p>
          )}

          <div className="max-h-60 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            {orders.map((order) => {
              const customer = order.customer_id ? customerById.get(order.customer_id)?.name || 'غير مسجل' : 'غير مسجل'
              const isCash = order.invoice_type === 'cash'
              return (
                <div
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                        {platformLabel(order.source_app)}
                      </span>
                      <span className="font-mono text-xs font-extrabold text-[#1a4971]" dir="ltr">
                        #{order.external_order_id}
                      </span>
                      <span
                        className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${
                          isCash
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-sky-200 bg-sky-50 text-sky-700'
                        }`}
                      >
                        {isCash ? 'نقدي' : 'آجل'}
                      </span>
                    </div>
                    <div className="truncate text-xs font-semibold text-slate-700">{customer}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="num text-xs font-extrabold text-slate-900" dir="ltr">
                      {formatMoney(order.total_amount)}
                    </span>
                    {canExportPrint && !isSingle && (
                      <button
                        type="button"
                        onClick={() => void handlePrint([order], order.id, false)}
                        disabled={printingKey !== null}
                        className="app-btn app-btn-secondary app-btn-sm text-[11px] disabled:opacity-50"
                      >
                        {printingKey === order.id ? 'جاري...' : 'طباعة'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {printError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              {printError}
            </div>
          )}
        </div>
      </Modal>
      {printSizePrompt}
    </>
  )
}
