import { formatNumber } from '@/shared/lib/format'
import { printHtml, type PaperSize } from '@/shared/lib/pdfShare'
import { buildUnifiedReportTemplate } from '@/features/reporting/pdfGenerators'
import { formatPrepRef } from '@/features/sales/useOrderLifecycle'

type Direction = 'rtl' | 'ltr'

export interface PickWaveSheetLine {
  productName: string
  qty: number
  unitLabel: string
  externalOrderId: string
  customerName: string
}

export interface PickWaveSheetInput {
  companyName: string
  waveNo: string
  date: string
  repName?: string
  lines: PickWaveSheetLine[]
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
  .prep-table th, .prep-table td { padding: 3px 4px; font-size: 10px; }
  .prep-table .num { white-space: nowrap; }
  .prep-signatures {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    margin-top: 10px;
    font-size: 10px;
    font-weight: 700;
    break-inside: avoid;
  }
`

export function buildPickWaveSheetHtml(input: PickWaveSheetInput): string {
  const dir = input.dir ?? 'rtl'
  const lines = input.lines || []
  const totalLines = lines.length
  const totalQty = lines.reduce((sum, line) => sum + (Number(line.qty) || 0), 0)
  const prepRef = input.waveNo && input.waveNo !== '-' ? formatPrepRef(input.waveNo) : '-'
  const aggregated = new Map<string, { productName: string; unitLabel: string; qty: number }>()
  for (const line of lines) {
    const key = `${line.productName}|${line.unitLabel}`
    const current = aggregated.get(key) || { productName: line.productName, unitLabel: line.unitLabel, qty: 0 }
    current.qty += Number(line.qty) || 0
    aggregated.set(key, current)
  }

  const detailRows = lines.length
    ? lines
        .map((line, index) => `
          <tr>
            <td class="num">${esc(formatNumber(index + 1))}</td>
            <td>${esc(line.productName)}</td>
            <td dir="ltr">${esc(line.externalOrderId)}</td>
            <td>${esc(line.customerName)}</td>
            <td class="num">${esc(formatNumber(line.qty))} ${esc(line.unitLabel)}</td>
          </tr>`)
        .join('')
    : `<tr><td colspan="5" class="pdf-empty">لا توجد أصناف في إذن التحضير</td></tr>`

  const summaryRows = Array.from(aggregated.values())
    .map((item) => `
      <tr>
        <td>${esc(item.productName)}</td>
        <td class="num">${esc(formatNumber(item.qty))} ${esc(item.unitLabel)}</td>
        <td></td>
      </tr>`)
    .join('')

  const bodyHtml = `
    <style>${SHEET_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">إجمالي التحضير حسب الصنف</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table prep-table">
          <thead>
            <tr>
              <th>الصنف</th>
              <th style="width:28%" class="num">إجمالي الكمية</th>
              <th style="width:18%">تأكيد التحضير</th>
            </tr>
          </thead>
          <tbody>${summaryRows || '<tr><td colspan="3" class="pdf-empty">—</td></tr>'}</tbody>
        </table>
      </div>
    </section>
    <section class="pdf-section">
      <h3 class="pdf-section-title">تفاصيل الطلبات</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table prep-table">
          <thead>
            <tr>
              <th style="width:6%">#</th>
              <th style="width:30%">الصنف</th>
              <th style="width:20%">رقم الطلب</th>
              <th style="width:22%">العميل</th>
              <th style="width:22%" class="num">الكمية</th>
            </tr>
          </thead>
          <tbody>${detailRows}</tbody>
          <tfoot>
            <tr class="row-total">
              <td colspan="5">عدد البنود: ${esc(formatNumber(totalLines))} — إجمالي الوحدات: ${esc(formatNumber(totalQty))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    <div class="prep-signatures">
      <span>مندوب التحضير: ................................</span>
      <span>مراجعة المخزن: ................................</span>
    </div>`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'إذن تحضير',
    entityTitle: `رقم الإذن: ${prepRef}`,
    entitySubtitle: `المندوب: ${input.repName || '-'}`,
    meta: [
      { label: 'التاريخ', value: input.date },
    ],
    bodyHtml,
    footerStamp: 'إذن تحضير صادر من النظام — يُستخدم قبل تحميل السيارة',
    dir,
  })
}

export async function printPickWaveSheet(input: PickWaveSheetInput, paperSize?: PaperSize): Promise<boolean> {
  const prepRef = input.waveNo && input.waveNo !== '-' ? formatPrepRef(input.waveNo) : ''
  return printHtml(buildPickWaveSheetHtml(input), `إذن تحضير ${prepRef}`.trim(), input.dir ?? 'rtl', paperSize)
}
