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

export interface AllCustodyOrderRow {
  repId?: string | null
  repName: string
  sourceApp: string
  externalOrderId: string
  customerName: string
  driverCash: number
  appSettled: number
  credit: number
  handedOver: boolean
}

export interface AllCustodyReportInput {
  companyName: string
  date: string
  orders: AllCustodyOrderRow[]
  dir?: Direction
}

function toPiastres(value: number): number {
  return Math.round((Number(value) || 0) * 100)
}

function resolveRepLabel(value: string | null | undefined): string {
  const trimmed = (value || '').trim()
  return trimmed && trimmed !== '-' ? trimmed : 'بدون مندوب'
}

export function buildAllCustodyReportHtml(input: AllCustodyReportInput): string {
  const dir = input.dir ?? 'rtl'
  const orders = [...(input.orders || [])].sort((a, b) =>
    resolveRepLabel(a.repName).localeCompare(resolveRepLabel(b.repName), 'ar')
    || (a.externalOrderId || '').localeCompare(b.externalOrderId || '')
  )

  const byRep = new Map<string, {
    repName: string
    count: number
    driverCashP: number
    appSettledP: number
    creditP: number
  }>()

  let totalDriverCashP = 0
  let totalAppSettledP = 0
  let totalCreditP = 0

  for (const order of orders) {
    const repLabel = resolveRepLabel(order.repName)
    const repKey = order.repId || repLabel
    const driverCashP = toPiastres(order.driverCash)
    const appSettledP = toPiastres(order.appSettled)
    const creditP = toPiastres(order.credit)
    const current = byRep.get(repKey) || { repName: repLabel, count: 0, driverCashP: 0, appSettledP: 0, creditP: 0 }
    current.count += 1
    current.driverCashP += driverCashP
    current.appSettledP += appSettledP
    current.creditP += creditP
    byRep.set(repKey, current)
    totalDriverCashP += driverCashP
    totalAppSettledP += appSettledP
    totalCreditP += creditP
  }

  const grandTotalP = totalDriverCashP + totalAppSettledP + totalCreditP

  const summaryRows = byRep.size
    ? Array.from(byRep.values())
        .sort((a, b) => b.driverCashP - a.driverCashP || a.repName.localeCompare(b.repName, 'ar'))
        .map((row) => `
          <tr>
            <td>${esc(row.repName)}</td>
            <td class="num">${esc(formatNumber(row.count))}</td>
            <td class="num">${esc(formatMoney(row.driverCashP / 100, { withCurrency: false }))}</td>
            <td class="num">${esc(formatMoney(row.appSettledP / 100, { withCurrency: false }))}</td>
            <td class="num">${esc(formatMoney(row.creditP / 100, { withCurrency: false }))}</td>
            <td class="num">${esc(formatMoney((row.driverCashP + row.appSettledP + row.creditP) / 100, { withCurrency: false }))}</td>
          </tr>`)
        .join('')
    : '<tr><td colspan="6" class="pdf-empty">لا توجد عهد حالية</td></tr>'

  const detailRows = orders.length
    ? orders
        .map((order, index) => {
          const appLabel = order.sourceApp === 'cartona' ? 'كرتونة' : order.sourceApp === 'maxab' ? 'مكسب' : order.sourceApp
          return `
            <tr>
              <td class="num">${esc(formatNumber(index + 1))}</td>
              <td>${esc(resolveRepLabel(order.repName))}</td>
              <td>${esc(appLabel)}</td>
              <td class="num" dir="ltr">${esc(order.externalOrderId)}</td>
              <td>${esc(order.customerName || '-')}</td>
              <td class="num">${esc(formatMoney(order.driverCash || 0, { withCurrency: false }))}</td>
              <td class="num">${esc(formatMoney(order.appSettled || 0, { withCurrency: false }))}</td>
              <td class="num">${esc(formatMoney(order.credit || 0, { withCurrency: false }))}</td>
              <td>${order.handedOver ? 'تم التسليم' : 'بانتظار التسليم'}</td>
            </tr>`
        })
        .join('')
    : '<tr><td colspan="9" class="pdf-empty">لا توجد طلبات في العهدة</td></tr>'

  const bodyHtml = `
    <style>${SHEET_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">ملخص العهدة حسب المندوب</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table safe-table">
          <thead>
            <tr>
              <th>المندوب</th>
              <th style="width:12%" class="num">عدد الطلبات</th>
              <th style="width:17%" class="num">نقدية المندوب</th>
              <th style="width:17%" class="num">تسوية التطبيق</th>
              <th style="width:14%" class="num">آجل</th>
              <th style="width:18%" class="num">الإجمالي</th>
            </tr>
          </thead>
          <tbody>${summaryRows}</tbody>
          <tfoot>
            <tr class="row-total">
              <td>الإجمالي الكلي</td>
              <td class="num">${esc(formatNumber(orders.length))}</td>
              <td class="num">${esc(formatMoney(totalDriverCashP / 100, { withCurrency: false }))}</td>
              <td class="num">${esc(formatMoney(totalAppSettledP / 100, { withCurrency: false }))}</td>
              <td class="num">${esc(formatMoney(totalCreditP / 100, { withCurrency: false }))}</td>
              <td class="num">${esc(formatMoney(grandTotalP / 100))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    <section class="pdf-section">
      <h3 class="pdf-section-title">تفاصيل طلبات العهدة</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table safe-table">
          <thead>
            <tr>
              <th style="width:4%">#</th>
              <th style="width:14%">المندوب</th>
              <th style="width:8%">المنصة</th>
              <th style="width:14%">رقم الطلب</th>
              <th style="width:17%">العميل</th>
              <th style="width:11%" class="num">نقدية المندوب</th>
              <th style="width:11%" class="num">تسوية التطبيق</th>
              <th style="width:9%" class="num">آجل</th>
              <th style="width:12%">حالة الخزنة</th>
            </tr>
          </thead>
          <tbody>${detailRows}</tbody>
          <tfoot>
            <tr class="row-total">
              <td colspan="5">إجمالي طلبات العهدة (${esc(formatNumber(orders.length))} طلب)</td>
              <td class="num">${esc(formatMoney(totalDriverCashP / 100, { withCurrency: false }))}</td>
              <td class="num">${esc(formatMoney(totalAppSettledP / 100, { withCurrency: false }))}</td>
              <td class="num">${esc(formatMoney(totalCreditP / 100, { withCurrency: false }))}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    <div class="safe-signatures">
      <span>مسؤول العهدة: ................................</span>
      <span>أمين الخزنة: ................................</span>
    </div>`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'كشف كل العهدة',
    entityTitle: 'إجمالي عهد المناديب',
    entitySubtitle: `عدد المناديب: ${formatNumber(byRep.size)} — عدد الطلبات: ${formatNumber(orders.length)}`,
    meta: [{ label: 'التاريخ', value: input.date }],
    bodyHtml,
    footerStamp: 'كشف شامل للعهدة صادر من النظام',
    dir,
  })
}

export async function printAllCustodyReport(input: AllCustodyReportInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildAllCustodyReportHtml(input), 'كشف كل العهدة', input.dir ?? 'rtl', paperSize)
}
