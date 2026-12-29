import { formatMoney, formatNumber } from '@/shared/lib/format'
import { printHtml, type PaperSize } from '@/shared/lib/pdfShare'
import { buildUnifiedReportTemplate } from '@/features/reporting/pdfGenerators'
import { platformLabel } from '@/features/sales/platforms'
import type { MarketplaceOrder } from '@/features/sales/useOrderLifecycle'

type Direction = 'rtl' | 'ltr'

export interface ReturnSettlementInput {
  companyName: string
  date: string
  repName?: string
  orders: MarketplaceOrder[]
  productNameById: Map<string, string>
  dir?: Direction
}

function esc(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const SHEET_CSS = `
  .return-table th, .return-table td { padding: 3px 4px; font-size: 10px; }
  .return-table .num { white-space: nowrap; }
  .return-order-row td { background: #eef4fb; font-weight: 800; }
  .return-signatures {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    margin-top: 10px;
    font-size: 10px;
    font-weight: 700;
    break-inside: avoid;
  }
`

export function buildReturnSettlementHtml(input: ReturnSettlementInput): string {
  const dir = input.dir ?? 'rtl'
  const orders = input.orders || []
  const bodyRows = orders.length
    ? orders
        .map((order) => {
          const header = `
            <tr class="return-order-row">
              <td colspan="2">${esc(platformLabel(order.source_app))} — ${esc(order.external_order_id)}</td>
              <td class="num">صافي: ${esc(formatMoney(Number(order.delivered_total_amount) || Number(order.total_amount) || 0, { withCurrency: false }))}</td>
              <td class="num">نقدية: ${esc(formatMoney(order.driver_cash_amount || 0, { withCurrency: false }))}</td>
              <td class="num">تطبيق: ${esc(formatMoney(order.app_settled_amount || 0, { withCurrency: false }))}</td>
              <td class="num">آجل: ${esc(formatMoney(order.credit_amount || 0, { withCurrency: false }))}</td>
            </tr>`
          const lines = order.lines
            .filter((line) => (Number(line.ordered_qty) || 0) > (Number(line.delivered_qty) || 0))
            .map((line) => {
              const ordered = Number(line.ordered_qty) || 0
              const delivered = Number(line.delivered_qty) || 0
              const returned = Math.max(0, ordered - delivered)
              return `
                <tr>
                  <td></td>
                  <td>${esc(input.productNameById.get(line.product_id) || 'صنف')}</td>
                  <td class="num">${esc(formatNumber(ordered))}</td>
                  <td class="num">${esc(formatNumber(delivered))}</td>
                  <td class="num">${esc(formatNumber(returned))}</td>
                  <td class="num">${esc(formatMoney(returned * (Number(line.unit_price) || 0), { withCurrency: false }))}</td>
                </tr>`
            })
            .join('')
          return header + (lines || '<tr><td colspan="6">لا توجد مرتجعات لهذا الطلب</td></tr>')
        })
        .join('')
    : '<tr><td colspan="6" class="pdf-empty">لا توجد طلبات لعرض التسوية</td></tr>'

  const totals = orders.reduce(
    (acc, order) => ({
      net: acc.net + (Number(order.delivered_total_amount) || Number(order.total_amount) || 0),
      cash: acc.cash + (Number(order.driver_cash_amount) || 0),
      app: acc.app + (Number(order.app_settled_amount) || 0),
      credit: acc.credit + (Number(order.credit_amount) || 0),
    }),
    { net: 0, cash: 0, app: 0, credit: 0 }
  )

  const bodyHtml = `
    <style>${SHEET_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">تسوية المرتجعات والتحصيل</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table return-table">
          <thead>
            <tr>
              <th style="width:6%"></th>
              <th style="width:34%">الطلب / الصنف المرتجع</th>
              <th style="width:14%" class="num">مطلوب</th>
              <th style="width:14%" class="num">مسلّم</th>
              <th style="width:14%" class="num">مرتجع</th>
              <th style="width:18%" class="num">القيمة</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
          <tfoot>
            <tr class="row-total">
              <td colspan="2">الإجمالي (${esc(formatNumber(orders.length))} طلب)</td>
              <td colspan="4" class="num">
                الصافي ${esc(formatMoney(totals.net, { withCurrency: false }))}
                — نقدية ${esc(formatMoney(totals.cash, { withCurrency: false }))}
                — تطبيق ${esc(formatMoney(totals.app, { withCurrency: false }))}
                — آجل ${esc(formatMoney(totals.credit, { withCurrency: false }))}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    <div class="return-signatures">
      <span>تسليم المندوب: ................................</span>
      <span>استلام المخزن: ................................</span>
    </div>`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'كشف تسوية المرتجعات',
    entityTitle: `المندوب: ${input.repName || '-'}`,
    entitySubtitle: `عدد الطلبات: ${orders.length}`,
    meta: [{ label: 'التاريخ', value: input.date }],
    bodyHtml,
    footerStamp: 'كشف تسوية مرتجعات السيارة صادر من النظام',
    dir,
  })
}

export async function printReturnSettlement(input: ReturnSettlementInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildReturnSettlementHtml(input), 'كشف تسوية المرتجعات', input.dir ?? 'rtl', paperSize)
}
