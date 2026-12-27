import { formatMoney, formatNumber } from '@/shared/lib/format'
import { printHtml, type PaperSize } from '@/shared/lib/pdfShare'
import { buildUnifiedReportTemplate } from '@/features/reporting/pdfGenerators'

type Direction = 'rtl' | 'ltr'

export interface LoadingSheetLine {
  productName: string
  qty: number
  unitLabel: string
  unitPrice: number
  total: number
}

export interface LoadingSheetOrder {
  sourceApp: string
  externalOrderId: string
  customerName: string
  invoiceType: string
  discountAmount: number
  total: number
  lines: LoadingSheetLine[]
}

export interface LoadingSheetInput {
  companyName: string
  date: string
  repName: string
  orders: LoadingSheetOrder[]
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

const platformName = (app: string) => (app === 'cartona' ? 'كرتونة' : app === 'maxab' ? 'مكسب' : app)

const SHEET_CSS = `
  .loading-table th, .loading-table td { padding: 3px 4px; font-size: 10px; }
  .loading-table .num { white-space: nowrap; }
  .loading-order-row td { background: #eef4fb; font-weight: 800; }
  .pdf-signatures {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin-top: 10px;
    font-size: 10px;
    font-weight: 700;
    break-inside: avoid;
  }
`

export function buildLoadingSheetHtml(input: LoadingSheetInput): string {
  const dir = input.dir ?? 'rtl'
  const orders = input.orders || []
  const itemCount = orders.reduce((sum, order) => sum + order.lines.length, 0)
  const grossTotal = orders.reduce((sum, order) => sum + order.total + order.discountAmount, 0)
  const discountTotal = orders.reduce((sum, order) => sum + order.discountAmount, 0)
  const netTotal = orders.reduce((sum, order) => sum + order.total, 0)

  const bodyRows = orders.length
    ? orders
        .map((order) => {
          const header = `
            <tr class="loading-order-row">
              <td colspan="2">
                ${esc(platformName(order.sourceApp))} — ${esc(order.externalOrderId)}
                <span class="pdf-meta-item">${esc(order.invoiceType === 'cash' ? 'نقدي' : 'آجل')}</span>
              </td>
              <td class="num">${esc(order.customerName)}</td>
              <td colspan="2"></td>
            </tr>`
          const lines = order.lines
            .map(
              (line) => `
              <tr>
                <td></td>
                <td>${esc(line.productName)}</td>
                <td></td>
                <td class="num">${esc(formatNumber(line.qty))} ${esc(line.unitLabel)}</td>
                <td class="num">${esc(formatMoney(line.total))}</td>
              </tr>`
            )
            .join('')
          return header + lines
        })
        .join('')
    : `<tr><td colspan="5" class="pdf-empty">لا توجد طلبات محمّلة</td></tr>`

  const bodyHtml = `
    <style>${SHEET_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">أصناف التحميل</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table loading-table">
          <thead>
            <tr>
              <th style="width:4%"></th>
              <th style="width:34%">الطلب / الصنف</th>
              <th style="width:20%">العميل</th>
              <th style="width:14%">الكمية</th>
              <th style="width:28%" class="num">القيمة</th>
            </tr>
          </thead>
          <tbody>
            ${bodyRows}
          </tbody>
          <tfoot>
            <tr class="row-total">
              <td colspan="3">الإجمالي قبل الخصم</td>
              <td colspan="2" class="num">${esc(formatMoney(grossTotal))}</td>
            </tr>
            <tr class="row-total">
              <td colspan="3">إجمالي الخصومات</td>
              <td colspan="2" class="num">${esc(formatMoney(discountTotal))}</td>
            </tr>
            <tr class="row-total">
              <td colspan="3">الصافي المستحق</td>
              <td colspan="2" class="num">${esc(formatMoney(netTotal))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    <div class="pdf-signatures">
      <span>تسليم المخزن: ................................</span>
      <span>استلام المندوب: ................................</span>
      <span>الإجمالي: ................................</span>
    </div>`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'إذن تحميل السيارة',
    entityTitle: `المندوب: ${input.repName || '-'}`,
    entitySubtitle: `عدد الطلبات: ${orders.length} — عدد الأصناف: ${itemCount}`,
    meta: [{ label: 'تاريخ التحميل', value: input.date }],
    bodyHtml,
    footerStamp: 'إذن تحميل السيارة صادر من النظام',
    dir,
  })
}

export async function printLoadingSheet(input: LoadingSheetInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildLoadingSheetHtml(input), 'إذن تحميل السيارة', input.dir ?? 'rtl', paperSize)
}
