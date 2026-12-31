import { formatNumber, fromPiastres, toPiastres } from '@/shared/lib/format'
import { buildUnifiedReportTemplate } from '@/features/reporting/pdfGenerators'
import { printHtml, type PaperSize } from '@/shared/lib/pdfShare'

type Direction = 'rtl' | 'ltr'
type Cell = string | number | null | undefined

const money = (value: Cell) => `${formatNumber(Number(value ?? 0))} ج.م`

function esc(value: Cell): string {
  if (value === null || value === undefined) return ''
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function infoRows(rows: Array<[string, Cell]>): string {
  return `
    <section class="pdf-section">
      <h3 class="pdf-section-title">بيانات المستند</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table">
          <tbody>${rows
            .map(([label, value]) => `<tr><td>${esc(label)}</td><td class="num">${esc(value ?? '-')}</td></tr>`)
            .join('')}</tbody>
        </table>
      </div>
    </section>`
}

function signatureBlock(): string {
  return `
    <div class="pdf-signatures">
      <span>استلام: ................................</span>
      <span>اعتماد: ................................</span>
    </div>`
}

const DOCUMENT_CSS = `
  .pdf-signatures {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin-top: 8px;
    font-size: 10px;
    font-weight: 700;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .wide-table { table-layout: fixed; }
  .wide-table th, .wide-table td { padding: 3px 4px; font-size: 10px; overflow-wrap: anywhere; }
  .wide-table .num { white-space: nowrap; }
  .payroll-table th, .payroll-table td { padding: 1px 2px; font-size: 8px; line-height: 1.2; white-space: normal; }
  .payroll-table .num { white-space: normal; }
  .payroll-table th:nth-child(1) { width: 14%; }
`

export interface CustomerPaymentReceiptInput {
  companyName: string
  date: string
  customerName: string
  repName?: Cell
  invoiceNo?: Cell
  amount: number
  method: string
  dir?: Direction
}

export function buildCustomerPaymentReceiptHtml(input: CustomerPaymentReceiptInput): string {
  const dir = input.dir ?? 'rtl'
  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'إيصال تحصيل',
    entityTitle: `استلام من: ${input.customerName}`,
    entitySubtitle: input.invoiceNo ? `مرتبط بالفاتورة: ${input.invoiceNo}` : undefined,
    meta: [{ label: 'التاريخ', value: input.date }],
    bodyHtml: `
      <style>${DOCUMENT_CSS}</style>
      ${infoRows([
        ['العميل', input.customerName],
        ['المندوب', input.repName || '-'],
        ['رقم الفاتورة', input.invoiceNo || '-'],
        ['طريقة الدفع', input.method],
        ['المبلغ المحصل', money(input.amount)],
      ])}
      ${signatureBlock()}`,
    footerStamp: 'إيصال تحصيل صادر من النظام',
    dir,
  })
}

export async function printCustomerPaymentReceipt(input: CustomerPaymentReceiptInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(
    buildCustomerPaymentReceiptHtml(input),
    `إيصال تحصيل - ${input.customerName}`,
    input.dir ?? 'rtl',
    paperSize
  )
}

export interface SupplierPaymentReceiptInput {
  companyName: string
  date: string
  supplierName: string
  amount: number
  method: string
  reference?: Cell
  notes?: Cell
  dir?: Direction
}

export function buildSupplierPaymentReceiptHtml(input: SupplierPaymentReceiptInput): string {
  const dir = input.dir ?? 'rtl'
  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'إيصال دفع مورد',
    entityTitle: `دفع إلى: ${input.supplierName}`,
    meta: [{ label: 'التاريخ', value: input.date }],
    bodyHtml: `
      <style>${DOCUMENT_CSS}</style>
      ${infoRows([
        ['المورد', input.supplierName],
        ['طريقة الدفع', input.method],
        ['المرجع', input.reference || '-'],
        ['المبلغ المدفوع', money(input.amount)],
        ['ملاحظات', input.notes || '-'],
      ])}
      ${signatureBlock()}`,
    footerStamp: 'إيصال دفع مورد صادر من النظام',
    dir,
  })
}

export async function printSupplierPaymentReceipt(input: SupplierPaymentReceiptInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(
    buildSupplierPaymentReceiptHtml(input),
    `إيصال دفع مورد - ${input.supplierName}`,
    input.dir ?? 'rtl',
    paperSize
  )
}

export interface ExpenseVoucherInput {
  companyName: string
  date: string
  category: string
  amount: number
  description?: Cell
  dir?: Direction
}

export function buildExpenseVoucherHtml(input: ExpenseVoucherInput): string {
  const dir = input.dir ?? 'rtl'
  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'قسيمة مصروف',
    entityTitle: `نوع المصروف: ${input.category}`,
    meta: [{ label: 'التاريخ', value: input.date }],
    bodyHtml: `
      <style>${DOCUMENT_CSS}</style>
      ${infoRows([
        ['التاريخ', input.date],
        ['النوع', input.category],
        ['الوصف', input.description || '-'],
        ['المبلغ', money(input.amount)],
      ])}
      ${signatureBlock()}`,
    footerStamp: 'قسيمة مصروف صادرة من النظام',
    dir,
  })
}

export async function printExpenseVoucher(input: ExpenseVoucherInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildExpenseVoucherHtml(input), `قسيمة مصروف - ${input.category}`, input.dir ?? 'rtl', paperSize)
}

export interface PayrollRegisterRow {
  employeeName: string
  jobTitle?: Cell
  presentDays: number
  absentDays: number
  lateDays: number
  sahraCount: number
  baseSalary: number
  attendanceEarned?: number
  bonusesTotal: number
  deductionsTotal: number
  loanDeduction: number
  netSalary: number
}

export interface PayrollRegisterInput {
  companyName: string
  year: number
  month: number
  rows: PayrollRegisterRow[]
  dir?: Direction
}

export function buildPayrollRegisterHtml(input: PayrollRegisterInput): string {
  const dir = input.dir ?? 'rtl'
  const totals = input.rows.reduce(
    (sum, row) => ({
      presentDays: sum.presentDays + Number(row.presentDays || 0),
      absentDays: sum.absentDays + Number(row.absentDays || 0),
      lateDays: sum.lateDays + Number(row.lateDays || 0),
      sahraCount: sum.sahraCount + Number(row.sahraCount || 0),
      baseSalary: sum.baseSalary + Number(row.baseSalary || 0),
      attendanceEarned: sum.attendanceEarned + Number(row.attendanceEarned ?? row.baseSalary ?? 0),
      bonusesTotal: sum.bonusesTotal + Number(row.bonusesTotal || 0),
      deductionsTotal: sum.deductionsTotal + Number(row.deductionsTotal || 0),
      loanDeduction: sum.loanDeduction + Number(row.loanDeduction || 0),
      netSalary: sum.netSalary + Number(row.netSalary || 0),
    }),
    {
      presentDays: 0, absentDays: 0, lateDays: 0, sahraCount: 0,
      baseSalary: 0, attendanceEarned: 0, bonusesTotal: 0,
      deductionsTotal: 0, loanDeduction: 0, netSalary: 0,
    }
  )

  const bodyHtml = `
    <style>${DOCUMENT_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">مسير الرواتب</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table wide-table payroll-table">
          <thead>
            <tr>
              <th>الموظف</th>
              <th class="num">حضور</th>
              <th class="num">غياب</th>
              <th class="num">تأخير</th>
              <th class="num">سهرات</th>
              <th class="num">الأساسي</th>
              <th class="num">مستحق الحضور</th>
              <th class="num">مكافآت</th>
              <th class="num">خصومات</th>
              <th class="num">سُلفة</th>
              <th class="num">الصافي</th>
            </tr>
          </thead>
          <tbody>
            ${input.rows
              .map(
                (row) => `
              <tr>
                <td>${esc(row.employeeName)}${row.jobTitle ? `<div class="pdf-meta-item">${esc(row.jobTitle)}</div>` : ''}</td>
                <td class="num">${esc(formatNumber(row.presentDays))}</td>
                <td class="num">${esc(formatNumber(row.absentDays))}</td>
                <td class="num">${esc(formatNumber(row.lateDays))}</td>
                <td class="num">${esc(formatNumber(row.sahraCount))}</td>
                <td class="num">${esc(money(row.baseSalary))}</td>
                <td class="num">${esc(money(row.attendanceEarned ?? row.baseSalary))}</td>
                <td class="num">${esc(money(row.bonusesTotal))}</td>
                <td class="num">${esc(money(row.deductionsTotal))}</td>
                <td class="num">${esc(money(row.loanDeduction))}</td>
                <td class="num">${esc(money(row.netSalary))}</td>
              </tr>`
              )
              .join('')}
          </tbody>
          <tfoot>
            <tr class="row-total">
              <td>الإجمالي (${input.rows.length} موظف)</td>
              <td class="num">${esc(formatNumber(totals.presentDays))}</td>
              <td class="num">${esc(formatNumber(totals.absentDays))}</td>
              <td class="num">${esc(formatNumber(totals.lateDays))}</td>
              <td class="num">${esc(formatNumber(totals.sahraCount))}</td>
              <td class="num">${esc(money(totals.baseSalary))}</td>
              <td class="num">${esc(money(totals.attendanceEarned))}</td>
              <td class="num">${esc(money(totals.bonusesTotal))}</td>
              <td class="num">${esc(money(totals.deductionsTotal))}</td>
              <td class="num">${esc(money(totals.loanDeduction))}</td>
              <td class="num">${esc(money(totals.netSalary))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
    ${signatureBlock()}`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'مسير رواتب شهري',
    entityTitle: `رواتب شهر ${input.month}/${input.year}`,
    meta: [
      { label: 'عدد الموظفين', value: String(input.rows.length) },
      { label: 'إجمالي الصافي', value: money(totals.netSalary) },
    ],
    bodyHtml,
    footerStamp: 'مسير رواتب صادر من النظام',
    dir,
  })
}

export async function printPayrollRegister(input: PayrollRegisterInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildPayrollRegisterHtml(input), `مسير رواتب ${input.month}/${input.year}`, input.dir ?? 'rtl', paperSize)
}

export interface PrintableColumn {
  label: string
  numeric?: boolean
}

export interface GenericDocumentInput {
  companyName: string
  title: string
  subtitle?: Cell
  columns: PrintableColumn[]
  rows: Cell[][]
  dir?: Direction
}

export function buildGenericDocumentHtml(input: GenericDocumentInput): string {
  const dir = input.dir ?? 'rtl'
  const bodyHtml = `
    <style>${DOCUMENT_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">${esc(input.title)}</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table wide-table">
          <thead>
            <tr>${input.columns
              .map((column) => `<th${column.numeric ? ' class="num"' : ''}>${esc(column.label)}</th>`)
              .join('')}</tr>
          </thead>
          <tbody>
            ${
              input.rows.length
                ? input.rows
                    .map(
                      (row) =>
                        `<tr>${input.columns
                          .map(
                            (column, index) =>
                              `<td${column.numeric ? ' class="num"' : ''}>${esc(row[index] ?? '-')}</td>`
                          )
                          .join('')}</tr>`
                    )
                    .join('')
                : `<tr><td colspan="${input.columns.length}" class="pdf-empty">لا توجد بيانات</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </section>`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: input.title,
    entityTitle: input.title,
    entitySubtitle: input.subtitle == null ? undefined : String(input.subtitle),
    meta: [{ label: 'عدد السجلات', value: String(input.rows.length) }],
    bodyHtml,
    footerStamp: 'مستند صادر من النظام',
    dir,
  })
}

export async function printGenericDocument(input: GenericDocumentInput, paperSize?: PaperSize): Promise<boolean> {
  return printHtml(buildGenericDocumentHtml(input), input.title, input.dir ?? 'rtl', paperSize)
}

export interface EmployeeProfileReportInput {
  companyName: string
  employeeName: string
  jobTitle: string
  department?: string | null
  employmentType?: string | null
  phone?: string | null
  nationalId?: string | null
  address?: string | null
  hireDate?: string | null
  baseSalary: number
  paymentMethod?: string | null
  presentDays: number
  absentDays: number
  lateDays: number
  sahraCount: number
  activeLoanBalance: number
  totalPaidAllTime: number
  payouts: Array<{
    period: string
    paymentDate: string
    paymentMethod: string
    presentDays: number
    absentDays: number
    lateDays?: number
    sahraCount: number
    baseSalary: number
    overtimeTotal?: number
    bonusesTotal: number
    deductionsTotal: number
    loanDeduction: number
    netPaid: number
    notes?: string | null
  }>
  loans: Array<{
    loanDate: string
    totalAmount: number
    monthlyInstallment: number
    paidAmount: number
    remainingAmount: number
    status: string
    notes?: string | null
  }>
  adjustments: Array<{
    txDate: string
    kind: 'bonus' | 'deduction' | 'overtime' | 'loan_repayment'
    kindLabel: string
    amount: number
    reason?: string | null
  }>
  absences: Array<{
    date: string
    status: string
    hasSahra: boolean
    notes?: string | null
  }>
  dir?: Direction
}

export function buildEmployeeProfileReportHtml(input: EmployeeProfileReportInput): string {
  const dir = input.dir ?? 'rtl'
  const sumPiastres = <T,>(items: T[], get: (item: T) => number) =>
    fromPiastres(items.reduce((s, item) => s + toPiastres(get(item)), 0))

  const hasOvertimePayout = input.payouts.some((p) => Number(p.overtimeTotal || 0) > 0)
  const payoutTotals = {
    baseSalary: sumPiastres(input.payouts, (p) => p.baseSalary),
    overtimeTotal: sumPiastres(input.payouts, (p) => p.overtimeTotal || 0),
    bonusesTotal: sumPiastres(input.payouts, (p) => p.bonusesTotal),
    deductionsTotal: sumPiastres(input.payouts, (p) => p.deductionsTotal),
    loanDeduction: sumPiastres(input.payouts, (p) => p.loanDeduction),
    netPaid: sumPiastres(input.payouts, (p) => p.netPaid),
  }

  const loanTotals = {
    totalAmount: sumPiastres(input.loans, (l) => l.totalAmount),
    paidAmount: sumPiastres(input.loans, (l) => l.paidAmount),
    remainingAmount: sumPiastres(input.loans, (l) => l.remainingAmount),
  }

  const adjTotals = {
    bonuses: sumPiastres(
      input.adjustments.filter((a) => a.kind === 'bonus'),
      (a) => a.amount
    ),
    deductions: sumPiastres(
      input.adjustments.filter((a) => a.kind === 'deduction'),
      (a) => a.amount
    ),
    loanRepayments: sumPiastres(
      input.adjustments.filter((a) => a.kind === 'loan_repayment'),
      (a) => a.amount
    ),
    overtime: sumPiastres(
      input.adjustments.filter((a) => a.kind === 'overtime'),
      (a) => a.amount
    ),
  }

  const payoutColCount = hasOvertimePayout ? 11 : 10

  const bodyHtml = `
    <style>${DOCUMENT_CSS}</style>
    <section class="pdf-section">
      <h3 class="pdf-section-title">بيانات الموظف وملخص الأداء والمالية</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table">
          <tbody>
            <tr><th>الوظيفة</th><td>${esc(input.jobTitle)}</td><th>القسم</th><td>${esc(input.department || '—')}</td></tr>
            <tr><th>نوع العمل</th><td>${esc(input.employmentType || '—')}</td><th>طريقة الصرف</th><td>${esc(input.paymentMethod || 'نقدي')}</td></tr>
            <tr><th>الهاتف</th><td class="num">${esc(input.phone || '—')}</td><th>الرقم القومي</th><td class="num">${esc(input.nationalId || '—')}</td></tr>
            <tr><th>تاريخ التعيين</th><td class="num">${esc(input.hireDate || '—')}</td><th>العنوان</th><td>${esc(input.address || '—')}</td></tr>
            <tr><th>الراتب الأساسي</th><td class="num">${esc(money(input.baseSalary))}</td><th>إجمالي الرواتب المصروفة</th><td class="num">${esc(money(input.totalPaidAllTime))}</td></tr>
            <tr><th>حضور / غياب / تأخير</th><td class="num">${esc(formatNumber(input.presentDays))} / ${esc(formatNumber(input.absentDays))} / ${esc(formatNumber(input.lateDays))}</td><th>عدد السهرات</th><td class="num">${esc(formatNumber(input.sahraCount))} سهرة</td></tr>
            <tr><th>إجمالي السُلف المنصرفة</th><td class="num">${esc(money(loanTotals.totalAmount))}</td><th>رصيد السُلف المتبقي</th><td class="num">${esc(money(input.activeLoanBalance))}</td></tr>
            <tr><th>إجمالي المكافآت</th><td class="num">${esc(money(adjTotals.bonuses))}</td><th>إجمالي الخصومات</th><td class="num">${esc(money(adjTotals.deductions))}</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="pdf-section" style="margin-top: 14px;">
      <h3 class="pdf-section-title">تفاصيل صرف الرواتب (${esc(formatNumber(input.payouts.length))})</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table wide-table payroll-table">
          <thead>
            <tr>
              <th>الشهر</th>
              <th>تاريخ الصرف</th>
              <th>الطريقة</th>
              <th class="num">ح/غ/سهرة</th>
              <th class="num">الأساسي</th>
              ${hasOvertimePayout ? '<th class="num">إضافي سابق</th>' : ''}
              <th class="num">مكافآت</th>
              <th class="num">خصومات</th>
              <th class="num">قسط سُلفة</th>
              <th class="num">الصافي المصروف</th>
              <th>ملاحظات</th>
            </tr>
          </thead>
          <tbody>
            ${
              input.payouts.length
                ? input.payouts
                    .map(
                      (p) => `
                  <tr>
                    <td>${esc(p.period)}</td>
                    <td class="num">${esc(p.paymentDate)}</td>
                    <td>${esc(p.paymentMethod)}</td>
                    <td class="num">${esc(formatNumber(p.presentDays))}/${esc(formatNumber(p.absentDays))}/${esc(formatNumber(p.sahraCount))}</td>
                    <td class="num">${esc(money(p.baseSalary))}</td>
                    ${hasOvertimePayout ? `<td class="num">${esc(money(p.overtimeTotal || 0))}</td>` : ''}
                    <td class="num">${esc(money(p.bonusesTotal))}</td>
                    <td class="num">${esc(money(p.deductionsTotal))}</td>
                    <td class="num">${esc(money(p.loanDeduction))}</td>
                    <td class="num">${esc(money(p.netPaid))}</td>
                    <td>${esc(p.notes || '—')}</td>
                  </tr>`
                    )
                    .join('')
                : `<tr><td colspan="${payoutColCount}" class="pdf-empty">لا توجد رواتب مصروفة بعد</td></tr>`
            }
          </tbody>
          ${
            input.payouts.length
              ? `<tfoot>
                  <tr class="row-total">
                    <td colspan="4">الإجمالي (${esc(formatNumber(input.payouts.length))} دفعة)</td>
                    <td class="num">${esc(money(payoutTotals.baseSalary))}</td>
                    ${hasOvertimePayout ? `<td class="num">${esc(money(payoutTotals.overtimeTotal))}</td>` : ''}
                    <td class="num">${esc(money(payoutTotals.bonusesTotal))}</td>
                    <td class="num">${esc(money(payoutTotals.deductionsTotal))}</td>
                    <td class="num">${esc(money(payoutTotals.loanDeduction))}</td>
                    <td class="num">${esc(money(payoutTotals.netPaid))}</td>
                    <td></td>
                  </tr>
                </tfoot>`
              : ''
          }
        </table>
      </div>
    </section>

    <section class="pdf-section" style="margin-top: 14px;">
      <h3 class="pdf-section-title">تفاصيل السُلف (${esc(formatNumber(input.loans.length))})</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table wide-table">
          <thead>
            <tr>
              <th>تاريخ السُلفة</th>
              <th class="num">إجمالي السُلفة</th>
              <th class="num">القسط الشهري</th>
              <th class="num">المسدد</th>
              <th class="num">المتبقي</th>
              <th>الحالة</th>
              <th>ملاحظات</th>
            </tr>
          </thead>
          <tbody>
            ${
              input.loans.length
                ? input.loans
                    .map(
                      (l) => `
                  <tr>
                    <td class="num">${esc(l.loanDate)}</td>
                    <td class="num">${esc(money(l.totalAmount))}</td>
                    <td class="num">${esc(money(l.monthlyInstallment))}</td>
                    <td class="num">${esc(money(l.paidAmount))}</td>
                    <td class="num">${esc(money(l.remainingAmount))}</td>
                    <td>${esc(l.status)}</td>
                    <td>${esc(l.notes || '—')}</td>
                  </tr>`
                    )
                    .join('')
                : '<tr><td colspan="7" class="pdf-empty">لا توجد سُلف مسجلة لهذا الموظف</td></tr>'
            }
          </tbody>
          ${
            input.loans.length
              ? `<tfoot>
                  <tr class="row-total">
                    <td>الإجمالي (${esc(formatNumber(input.loans.length))} سُلفة)</td>
                    <td class="num">${esc(money(loanTotals.totalAmount))}</td>
                    <td class="num">—</td>
                    <td class="num">${esc(money(loanTotals.paidAmount))}</td>
                    <td class="num">${esc(money(loanTotals.remainingAmount))}</td>
                    <td colspan="2"></td>
                  </tr>
                </tfoot>`
              : ''
          }
        </table>
      </div>
    </section>

    <section class="pdf-section" style="margin-top: 14px;">
      <h3 class="pdf-section-title">سجل المدفوعات والمكافآت والخصومات وأقساط السُلف (${esc(formatNumber(input.adjustments.length))})</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table wide-table">
          <thead>
            <tr>
              <th>التاريخ</th>
              <th>النوع</th>
              <th class="num">المبلغ</th>
              <th>السبب / البيان</th>
            </tr>
          </thead>
          <tbody>
            ${
              input.adjustments.length
                ? input.adjustments
                    .map(
                      (a) => `
                  <tr>
                    <td class="num">${esc(a.txDate)}</td>
                    <td>${esc(a.kindLabel)}</td>
                    <td class="num">${esc(money(a.amount))}</td>
                    <td>${esc(a.reason || '—')}</td>
                  </tr>`
                    )
                    .join('')
                : '<tr><td colspan="4" class="pdf-empty">لا توجد حركات مالية مسجلة</td></tr>'
            }
          </tbody>
          ${
            input.adjustments.length
              ? `<tfoot>
                  <tr class="row-total">
                    <td colspan="2">ملخص الحركات: مكافآت ${esc(money(adjTotals.bonuses))} • خصومات ${esc(money(adjTotals.deductions))}${adjTotals.overtime > 0 ? ` • إضافي سابق ${esc(money(adjTotals.overtime))}` : ''}</td>
                    <td class="num">أقساط سُلف: ${esc(money(adjTotals.loanRepayments))}</td>
                    <td></td>
                  </tr>
                </tfoot>`
              : ''
          }
        </table>
      </div>
    </section>

    <section class="pdf-section" style="margin-top: 14px;">
      <h3 class="pdf-section-title">سجل الغياب والتأخير والسهرات</h3>
      <div class="pdf-table-wrap">
        <table class="pdf-table wide-table">
          <thead>
            <tr><th>التاريخ</th><th>الحالة</th><th>سهرة</th><th>ملاحظات</th></tr>
          </thead>
          <tbody>
            ${
              input.absences.length
                ? input.absences
                    .map(
                      (a) => `
                  <tr>
                    <td class="num">${esc(a.date)}</td>
                    <td>${esc(a.status)}</td>
                    <td>${a.hasSahra ? 'سهرة' : '—'}</td>
                    <td>${esc(a.notes || '—')}</td>
                  </tr>`
                    )
                    .join('')
                : '<tr><td colspan="4" class="pdf-empty">لا توجد سجلات غياب أو سهرات</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </section>
    ${signatureBlock()}`

  return buildUnifiedReportTemplate({
    companyName: input.companyName,
    docBadge: 'ملف موظف وسجل مالي وتاريخي',
    entityTitle: `الموظف: ${input.employeeName}`,
    entitySubtitle: `الوظيفة: ${input.jobTitle}${input.department ? ` — القسم: ${input.department}` : ''}${input.paymentMethod ? ` — طريقة الصرف: ${input.paymentMethod}` : ''}`,
    meta: [{ label: 'تاريخ التقرير', value: new Date().toLocaleDateString('ar-EG') }],
    bodyHtml,
    footerStamp: 'ملف موظف صادر من النظام',
    dir,
  })
}

export async function printEmployeeProfileReport(
  input: EmployeeProfileReportInput,
  paperSize?: PaperSize
): Promise<boolean> {
  return printHtml(
    buildEmployeeProfileReportHtml(input),
    `ملف الموظف - ${input.employeeName}`,
    input.dir ?? 'rtl',
    paperSize
  )
}
