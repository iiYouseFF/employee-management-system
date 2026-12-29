import { formatMoney, formatNumber } from '@/shared/lib/format'
import { printHtml, type PaperSize } from '@/shared/lib/pdfShare'
import { buildUnifiedReportTemplate } from '@/features/reporting/pdfGenerators'

type Direction = 'rtl' | 'ltr'

export interface SafeHandoverInput {
  companyName: string
  handoverNo: string
  date: string
  repName: string
  totalCash: number
  orders: {
    externalOrderId: string
    sourceApp: string
    driverCash: number
    appSettled: number
  }[]
  notes?: string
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
  .safe-table th, .safe-table td { padding: 3px 4px; font-size: 10px; }
  .safe-table .num { white-space: nowrap; }
  .safe-signatures {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    margin-top: 10px;
    font-size: 10px;
    font-weight: 700;
    break-inside: avoid;
  }
`

export function buildSafeHandoverHtml(input: SafeHandoverInput): string {
  const dir = input.dir ?? 'rtl'
  const orders = input.orders || []
  const totalCash = orders.length > 0
    ? orders.reduce((sum, order) => sum + (Number(order.driverCash) || 0), 0)
    : (Number(input.totalCash) || 0)

  const rows = orders.length
    ? orders
        .map((order, index) => `
          <tr>
            <td class="num">${esc(formatNumber(index + 1))}</td>
            <td>${esc(order.sourceApp === 'cartona' ? 'كرتونة' : 'مكسب')}</td>
            <td class="num" dir="ltr">${esc(order.externalOrderId)}</td>
            <td class="num">${esc(formatMoney(order.driverCash || 0, { withCurrency: false }))}</td>
            <td class="num">${esc(formatMoney(order.appSettled || 0, { withCurrency: false }))}</td>
          </tr>`)
        .join('')
    : '<tr><td colspan="5" class="pdf-empty">لا توجد طلبات في هذا التسليم</td></tr>'

  const bodyHtml = `
    <style>${SHEET_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">تفاصيل النقدية المسلّمة للخزنة</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table safe-table">
          <thead>
            <tr>
              <th style="width:6%">#</th>
              <th style="width:18%">المنصة</th>
              <th style="width:30%">رقم الطلب</th>
              <th style="width:23%" class="num">نقدية المندوب</th>
              <th style="width:23%" class="num">تسوية التطبيق</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
          <tfoot>
            <tr class="row-total">
              <td colspan="3">إجمالي النقدية المستلمة (${esc(formatNumber(orders.length))} طلب)</td>
              <td colspan="2" class="num">${esc(formatMoney(totalCash))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    ${input.notes ? `<p class="pdf-note">ملاحظات: ${esc(input.notes)}</p>` : ''}
    <div class="safe-signatures">
      <span>تسليم المندوب: ................................</span>
      <span>استلام أمين الخزنة: ................................</span>
    </div>`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'إذن تسليم نقدية للخزنة',
    entityTitle: `المندوب: ${input.repName || '-'}`,
    entitySubtitle: `رقم الإذن: ${input.handoverNo || '-'}`,
    meta: [{ label: 'تاريخ التسليم', value: input.date }],
    bodyHtml,
    footerStamp: 'إذن تسليم عهدة نقدية صادر من النظام',
    dir,
  })
}

export async function printSafeHandover(input: SafeHandoverInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildSafeHandoverHtml(input), `تسليم خزنة ${input.handoverNo || ''}`, input.dir ?? 'rtl', paperSize)
}
