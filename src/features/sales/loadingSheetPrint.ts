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
  sequenceNo?: number
  sourceApp: string
  externalOrderId: string
  orderDate?: string
  customerName: string
  customerPhone?: string
  customerAddress?: string
  repName?: string
  invoiceType: string
  discountAmount: number
  total: number
  notes?: string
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
  .loading-invoice-page {
    page-break-after: always;
    break-after: page;
  }
  .loading-invoice-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  @media print {
    .loading-invoice-page {
      page-break-after: always;
      break-after: page;
    }
    .loading-invoice-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
  }
  .loading-seq-badge {
    display: inline-block;
    min-width: 28px;
    padding: 2px 8px;
    margin-inline-end: 6px;
    border-radius: 6px;
    background: #1a4971;
    color: #ffffff;
    font-size: 12px;
    font-weight: 800;
    text-align: center;
    vertical-align: middle;
  }
  .loading-customer-box {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 10px;
    margin: 0 0 8px;
    padding: 6px 8px;
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    font-size: 10.5px;
    break-inside: avoid;
  }
  .loading-customer-box .full { grid-column: 1 / -1; }
  .loading-customer-label { color: #475569; font-weight: 700; }
  .loading-customer-value { color: #0f172a; font-weight: 800; }
  .loading-table th, .loading-table td { padding: 3px 5px; font-size: 10px; }
  .loading-table tr { break-inside: avoid; page-break-inside: avoid; }
  .loading-table .num { white-space: nowrap; }
  .loading-totals { break-inside: avoid; page-break-inside: avoid; }
  .loading-note {
    margin: 8px 0 0;
    padding: 5px 8px;
    background: #fffbeb;
    border: 1px solid #fde68a;
    border-radius: 6px;
    font-size: 10px;
    color: #78350f;
    break-inside: avoid;
  }
  .pdf-signatures {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    margin-top: 14px;
    padding-top: 6px;
    font-size: 10px;
    font-weight: 700;
    break-inside: avoid;
    page-break-inside: avoid;
  }
`

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function buildSingleInvoicePage(
  order: LoadingSheetOrder,
  index: number,
  totalCount: number,
  companyName: string,
  sheetDate: string,
  fallbackRepName: string,
  dir: Direction
): string {
  const sequenceNo = order.sequenceNo && order.sequenceNo > 0 ? order.sequenceNo : index + 1
  const linesGross = round2(
    order.lines.reduce((sum, line) => sum + (Number(line.total) || (Number(line.qty) || 0) * (Number(line.unitPrice) || 0)), 0)
  )
  const discountAmount = Math.max(0, Number(order.discountAmount) || 0)
  const netTotal = Number(order.total) || Math.max(0, round2(linesGross - discountAmount))
  const grossTotal = linesGross > 0 ? linesGross : round2(netTotal + discountAmount)
  const phone = (order.customerPhone || '').trim()
  const address = (order.customerAddress || '').trim()
  const orderRep = (order.repName || '').trim()
  const repLabel = (orderRep && orderRep !== '-' ? orderRep : (fallbackRepName || '').trim()) || '-'
  const paymentLabel = order.invoiceType === 'cash' ? 'نقدي' : 'آجل'

  const lineRows = order.lines.length
    ? order.lines
        .map(
          (line, lineIdx) => `
          <tr>
            <td class="num">${esc(formatNumber(lineIdx + 1))}</td>
            <td>${esc(line.productName)}</td>
            <td class="num">${esc(formatNumber(line.qty))} ${esc(line.unitLabel)}</td>
            <td class="num">${esc(formatMoney(line.unitPrice, { withCurrency: false }))}</td>
            <td class="num">${esc(formatMoney(line.total, { withCurrency: false }))}</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="5" class="pdf-empty">لا توجد أصناف مسجّلة على هذه الفاتورة</td></tr>`

  const bodyHtml = `
    <div class="loading-customer-box">
      <div>
        <span class="loading-customer-label">العميل: </span>
        <span class="loading-customer-value">${esc(order.customerName || 'غير مسجل')}</span>
      </div>
      <div>
        <span class="loading-customer-label">الهاتف: </span>
        <span class="loading-customer-value" dir="ltr">${esc(phone || 'غير مسجل')}</span>
      </div>
      <div class="full">
        <span class="loading-customer-label">العنوان: </span>
        <span class="loading-customer-value">${esc(address || 'غير مسجل')}</span>
      </div>
    </div>
    <section class="pdf-section">
      <h3 class="pdf-section-title">أصناف الفاتورة (${esc(formatNumber(order.lines.length))})</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table loading-table">
          <thead>
            <tr>
              <th style="width:6%">#</th>
              <th style="width:42%">الصنف</th>
              <th style="width:18%" class="num">الكمية</th>
              <th style="width:16%" class="num">السعر</th>
              <th style="width:18%" class="num">الإجمالي</th>
            </tr>
          </thead>
          <tbody>
            ${lineRows}
          </tbody>
          <tfoot class="loading-totals">
            <tr class="row-total">
              <td colspan="3">الإجمالي قبل الخصم</td>
              <td colspan="2" class="num">${esc(formatMoney(grossTotal))}</td>
            </tr>
            <tr class="row-total">
              <td colspan="3">الخصم</td>
              <td colspan="2" class="num">${esc(discountAmount > 0 ? `- ${formatMoney(discountAmount)}` : formatMoney(0))}</td>
            </tr>
            <tr class="row-total">
              <td colspan="3">الصافي المستحق</td>
              <td colspan="2" class="num">${esc(formatMoney(netTotal))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    ${order.notes ? `<div class="loading-note"><strong>ملاحظات:</strong> ${esc(order.notes)}</div>` : ''}
    <div class="pdf-signatures">
      <span>تسليم المخزن: ......................</span>
      <span>استلام مندوب التوصيل: ......................</span>
      <span>توقيع العميل: ......................</span>
    </div>`

  const pageHtml = buildUnifiedReportTemplate({
    companyName,
    docBadge: `إذن تحميل — فاتورة #${sequenceNo} من ${totalCount}`,
    entityTitle: `<span class="loading-seq-badge">#${esc(formatNumber(sequenceNo))}</span>${esc(platformName(order.sourceApp))} — ${esc(order.externalOrderId)}`,
    entitySubtitle: `مندوب التوصيل: ${repLabel} — الدفع: ${paymentLabel}`,
    meta: [
      { label: 'تاريخ الفاتورة', value: order.orderDate || sheetDate },
      { label: 'تاريخ التحميل', value: sheetDate },
      { label: 'الترتيب', value: `#${sequenceNo}` },
    ],
    bodyHtml,
    footerStamp: `إذن تحميل — صفحة ${sequenceNo} من ${totalCount}`,
    dir,
  })

  // Note: buildUnifiedReportTemplate escapes entityTitle; replace the escaped badge span cleanly.
  const escapedBadge = `&lt;span class=&quot;loading-seq-badge&quot;&gt;#${esc(formatNumber(sequenceNo))}&lt;/span&gt;`
  const renderedBadge = `<span class="loading-seq-badge">#${esc(formatNumber(sequenceNo))}</span>`
  return `<div class="pdf-print-page loading-invoice-page">${pageHtml.replace(escapedBadge, renderedBadge)}</div>`
}

export function buildLoadingSheetHtml(input: LoadingSheetInput, includeStyles = true): string {
  const dir = input.dir ?? 'rtl'
  const orders = input.orders || []

  if (orders.length === 0) {
    const emptyBody = `<section class="pdf-section"><div class="pdf-empty">لا توجد طلبات محمّلة</div></section>`
    return buildUnifiedReportTemplate({
      companyName: input.companyName,
      docBadge: 'إذن التحميل',
      entityTitle: `مندوب التوصيل: ${input.repName || '-'}`,
      meta: [{ label: 'تاريخ التحميل', value: input.date }],
      bodyHtml: `${includeStyles ? `<style>${SHEET_CSS}</style>` : ''}${emptyBody}`,
      footerStamp: 'إذن التحميل صادر من النظام',
      dir,
    })
  }

  const pagesHtml = orders
    .map((order, index) =>
      buildSingleInvoicePage(order, index, orders.length, input.companyName, input.date, input.repName, dir)
    )
    .join('\n')

  return `${includeStyles ? `<style>${SHEET_CSS}</style>` : ''}${pagesHtml}`
}

export async function printLoadingSheet(input: LoadingSheetInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildLoadingSheetHtml(input), 'إذن التحميل', input.dir ?? 'rtl', paperSize)
}

/**
 * Prints one combined document containing a separate loading-permit batch per
 * delivery rep (car). Each rep's pages are numbered 1..N independently so the
 * printed order matches the per-rep sequence shown on the board.
 */
export async function printSplitLoadingSheets(
  inputs: LoadingSheetInput[],
  paperSize?: PaperSize
): Promise<boolean> {
  const nonEmpty = inputs.filter((input) => (input.orders || []).length > 0)
  if (nonEmpty.length === 0) return false
  const html = nonEmpty
    .map((input, index) => buildLoadingSheetHtml(input, index === 0))
    .join('\n')
  return printHtml(html, 'إذن التحميل', nonEmpty[0].dir ?? 'rtl', paperSize)
}
