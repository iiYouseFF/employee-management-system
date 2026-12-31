import {
  buildInvoicePdfHtml,
  printInvoice,
  type InvoicePdfInput,
  type InvoicePdfLine,
} from '@/features/reporting/pdfGenerators'
import { formatMoney, fromPiastres, toPiastres } from '@/shared/lib/format'
import { PRINT_PAGE_BREAK_CSS, printHtml, type PaperSize } from '@/shared/lib/pdfShare'
import type { Product } from '@/features/products/useProducts'
import { platformLabel } from '@/features/sales/platforms'
import type { MarketplaceOrderCustomerInfo } from '@/features/sales/MarketplaceOrderDetailsModal'
import type { MarketplaceOrder } from '@/features/sales/useOrderLifecycle'

export interface MarketplaceOrderInvoiceContext {
  companyName: string
  dir: 'rtl' | 'ltr'
  customerById: Map<string, MarketplaceOrderCustomerInfo>
  productById: Map<string, Product>
  repName: (id: string | null) => string
}

/**
 * Maps a platform marketplace order to the standard final-invoice PDF input
 * using `external_order_id` directly as `invoice_no` (the Order number).
 */
export function buildMarketplaceOrderInvoiceInput(
  order: MarketplaceOrder,
  context: MarketplaceOrderInvoiceContext
): InvoicePdfInput {
  const isCredit = order.invoice_type === 'credit'
  const invoiceType: 'cash' | 'credit' = isCredit ? 'credit' : 'cash'
  const customer = order.customer_id ? context.customerById.get(order.customer_id) : undefined
  const resolvedRep = order.rep_id ? context.repName(order.rep_id) : ''

  let grossPiastres = 0
  const lines: InvoicePdfLine[] = order.lines.map((line) => {
    const product = context.productById.get(line.product_id)
    const qty = Number(line.ordered_qty) || 0
    const unitPricePiastres = toPiastres(line.unit_price)
    const unitPrice = fromPiastres(unitPricePiastres)
    const lineTotalPiastres = Math.round(qty * unitPricePiastres)
    grossPiastres += lineTotalPiastres

    const soldUnitType: 'unit' | 'package' = line.sold_unit_type === 'package' ? 'package' : 'unit'
    const fallbackUnit =
      soldUnitType === 'package'
        ? product?.package_unit || product?.unit || null
        : product?.unit || null
    const unitLabel = line.unit_label?.trim() || fallbackUnit

    return {
      qty,
      unit_price: unitPrice,
      line_total: fromPiastres(lineTotalPiastres),
      unit: fallbackUnit,
      unit_label: unitLabel,
      sold_unit_type: soldUnitType,
      conversion_factor: Number(line.conversion_factor) || 1,
      product: product
        ? {
            name_ar: product.name_ar || null,
            name_en: product.name_en || null,
            sku: product.sku || null,
            unit: product.unit || null,
          }
        : null,
    }
  })

  const discountPiastres = Math.max(0, toPiastres(order.discount_amount))
  const storedNetPiastres = toPiastres(order.total_amount)
  const netPiastres =
    storedNetPiastres > 0 ? storedNetPiastres : Math.max(0, grossPiastres - discountPiastres)
  const subtotalPiastres = grossPiastres > 0 ? grossPiastres : netPiastres + discountPiastres

  const rawAppSettledPiastres = Math.min(netPiastres, Math.max(0, toPiastres(order.app_settled_amount)))
  const appSettledPiastres = isCredit ? rawAppSettledPiastres : 0
  const remainingPiastres = isCredit ? Math.max(0, netPiastres - appSettledPiastres) : 0

  const noteParts = [
    `منصة: ${platformLabel(order.source_app)}`,
    `رقم الطلب: ${order.external_order_id}`,
    !isCredit && rawAppSettledPiastres > 0
      ? `تسوية تطبيق مدفوعة مسبقاً: ${formatMoney(fromPiastres(rawAppSettledPiastres))}`
      : '',
    (order.call_note || '').trim(),
    (order.notes || '').trim(),
  ].filter(Boolean)

  return {
    invoiceType,
    invoice_no: order.external_order_id,
    date: order.order_date,
    due_date: isCredit ? order.due_date || null : null,
    customer_name: customer?.name || 'غير مسجل',
    customer_phone: customer?.phone?.trim() || null,
    customer_address: customer?.address?.trim() || null,
    rep_name: resolvedRep && resolvedRep !== '-' ? resolvedRep : null,
    amount: fromPiastres(netPiastres),
    discount_amount: fromPiastres(discountPiastres),
    subtotal_amount: fromPiastres(subtotalPiastres),
    down_payment: fromPiastres(appSettledPiastres),
    recorded_payments: 0,
    pooled_payments: 0,
    total_paid: fromPiastres(appSettledPiastres),
    remaining: fromPiastres(remainingPiastres),
    notes: noteParts.join(' — ') || null,
    item: `طلبات ${platformLabel(order.source_app)}`,
    lines,
    payments: [],
    companyName: context.companyName,
    dir: context.dir,
  }
}

/**
 * Prints the final invoice(s) for one or more dispatched platform orders.
 * Single orders use `printInvoice`; batches render one invoice per page.
 */
export async function printMarketplaceOrdersInvoices(
  orders: MarketplaceOrder[],
  context: MarketplaceOrderInvoiceContext,
  paperSize?: PaperSize
): Promise<boolean> {
  if (orders.length === 0) return false
  if (orders.length === 1) {
    return printInvoice(buildMarketplaceOrderInvoiceInput(orders[0], context), paperSize)
  }

  const html = `${orders
    .map(
      (order) =>
        `<section class="pdf-print-page">${buildInvoicePdfHtml(buildMarketplaceOrderInvoiceInput(order, context))}</section>`
    )
    .join('')}<style>${PRINT_PAGE_BREAK_CSS}</style>`

  return printHtml(html, `فواتير الشحن (${orders.length})`, context.dir, paperSize)
}
