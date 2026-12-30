import * as XLSX from 'xlsx'
import { normalizeSearchText, normalizePhoneDigits } from '@/shared/ui/searchableSelectUtils'
import { getTodayISO } from '@/shared/lib/format'

// ─── Types ───────────────────────────────────────────────────────────────────
export type SourceApp = 'cartona' | 'maxab' | 'other'
export type InvoiceType = 'cash' | 'credit'
export type SoldUnitType = 'unit' | 'package'

export type RawRow = Record<string, string | number | boolean | null | undefined>

export interface ColumnMapping {
  orderId?: string
  customerName?: string
  phone?: string
  address?: string
  productName?: string
  quantity?: string
  unitPrice?: string
  date?: string
  notes?: string
  dueDate?: string
  downPayment?: string
  discountAmount?: string
}

export interface ParsedLine {
  externalName: string
  normalizedExternalName: string
  qty: number
  unitPrice: number
  soldUnitType: SoldUnitType
}

export type PaymentHint = 'cash' | 'credit' | 'unknown'

export interface ParsedOrder {
  externalOrderId: string
  customerName: string
  phone: string
  address: string
  date: string
  lines: ParsedLine[]
  /** Header discount amount from source file (0 when absent). */
  discountAmount?: number
  /** Customer balance from source file when provided. */
  customerBalance?: number
  /** Detected payment/invoice type hint (cash/credit/unknown). */
  paymentHint?: PaymentHint
  /** Free-form notes/comments from the source file. */
  notes?: string
  /** Due/installment date from the source file (ISO YYYY-MM-DD when parseable). */
  dueDate?: string
  /** Down payment / installment amount paid upfront (credit invoices). */
  downPayment?: number
}

export interface ParseResult {
  orders: ParsedOrder[]
  /** Raw sheet rows, kept so a manual column remap can rebuild orders without re-reading the file. */
  rows: RawRow[]
  headers: string[]
  mapping: ColumnMapping
  needsManualMapping: boolean
  /** Stable per-file prefix for synthetic order ids when the file has no order-id column. */
  fallbackPrefix: string
}

// ─── Header detection ──────────────────────────────────────────────────────────
// Deliberately specific: bare generic words like "order", "name" or "number"
// used to steal neighbouring columns (Order Date -> order id, Product Name ->
// customer, Order Number -> phone). Only exact hits and whole-word sequences
// count, and each header is assigned at most once.
const HEADER_CANDIDATES: Record<keyof ColumnMapping, string[]> = {
  orderId: ['رقم الطلب', 'رقم الاوردر', 'رقم اوردر', 'order id', 'orderid', 'order no', 'order number', 'invoice no', 'invoice number'],
  customerName: ['اسم العميل', 'اسم المحل', 'العميل', 'المحل', 'customer name', 'client name', 'client'],
  phone: ['رقم الهاتف', 'رقم التليفون', 'التليفون', 'الهاتف', 'هاتف', 'phone number', 'phone', 'mobile', 'mobile number'],
  address: ['العنوان', 'عنوان', 'address', 'location'],
  productName: ['اسم المنتج', 'اسم الصنف', 'المنتج', 'الصنف', 'product name', 'item name', 'item description', 'product'],
  quantity: ['الكمية', 'كمية', 'العدد', 'quantity', 'qty', 'count', 'ordered qty'],
  unitPrice: ['سعر الوحدة', 'سعر الوحده', 'السعر', 'سعر', 'unit price', 'unitprice', 'price', 'unit cost'],
  date: ['التاريخ', 'تاريخ', 'order date', 'invoice date', 'date', 'day'],
  notes: ['ملاحظات', 'ملاحظة', 'ملاحظه', 'تعليق', 'البيان', 'بيان', 'notes', 'note', 'comment', 'comments', 'remark', 'remarks', 'description'],
  dueDate: ['تاريخ الاستحقاق', 'تاريخ القسط', 'موعد السداد', 'موعد الاستحقاق', 'due date', 'due_date', 'installment date', 'payment due'],
  downPayment: ['دفعة مقدمة', 'الدفعة المقدمة', 'مقدم', 'دفعة اولى', 'دفعة أولى', 'down payment', 'down_payment', 'advance', 'advance payment', 'deposit'],
  discountAmount: ['قيمة الخصم', 'قيمه الخصم', 'الخصم', 'خصم', 'discount', 'discount amount'],
}

const normalizeHeader = (value: string) => normalizeSearchText(value).replace(/\s+/g, ' ').trim()

const headerWords = (value: string): string[] =>
  normalizeHeader(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** True when every `needle` word appears consecutively in `haystack`. */
const containsWordSequence = (haystack: string[], needle: string[]): boolean => {
  if (needle.length === 0 || needle.length > haystack.length) return false
  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    if (needle.every((word, offset) => haystack[start + offset] === word)) return true
  }
  return false
}

/**
 * Detect the column mapping from a header row.
 * Pass 1 takes exact normalized header names; pass 2 accepts whole-word
 * sequences (e.g. "order date"), longest candidate first. A header is never
 * assigned to two fields. Missing keys mean "not found".
 */
export function detectMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {}
  const rows = headers.map((raw) => ({ raw, words: headerWords(raw) }))
  const used = new Set<string>()
  const keys = Object.keys(HEADER_CANDIDATES) as (keyof ColumnMapping)[]

  for (const key of keys) {
    const candidates = HEADER_CANDIDATES[key].map((candidate) => headerWords(candidate).join(' '))
    const hit = rows.find(
      (row) => !used.has(row.raw) && candidates.includes(row.words.join(' '))
    )
    if (hit) {
      mapping[key] = hit.raw
      used.add(hit.raw)
    }
  }

  for (const key of keys) {
    if (mapping[key]) continue
    const candidates = HEADER_CANDIDATES[key]
      .map((candidate) => headerWords(candidate))
      .filter((words) => words.length > 0)
      .sort((a, b) => b.length - a.length)
    const hit = rows.find(
      (row) =>
        !used.has(row.raw) &&
        candidates.some((candidate) => containsWordSequence(row.words, candidate))
    )
    if (hit) {
      mapping[key] = hit.raw
      used.add(hit.raw)
    }
  }

  return mapping
}

// ─── Value helpers ─────────────────────────────────────────────────────────────
/**
 * Parse a marketplace numeric cell. Handles negatives (parentheses or a leading
 * minus), thousands separators, and both `1,234.56` and `1.234,56` decimal
 * conventions. Returns 0 when the cell has no usable number.
 */
export function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  const raw = String(value ?? '').trim()
  if (!raw) return 0

  const negative = /^\(.*\)$/.test(raw) || raw.trimStart().startsWith('-')
  const digits = raw
    .replace(/[()\s\u00A0]/g, '')
    .replace(/[^\d.,-]/g, '')
    .replace(/-/g, '')
  if (!digits) return 0

  const lastComma = digits.lastIndexOf(',')
  const lastDot = digits.lastIndexOf('.')
  let normalized = digits
  if (lastComma !== -1 && lastDot !== -1) {
    // The right-most separator is the decimal one; the other is thousands.
    const decimalSep = lastComma > lastDot ? ',' : '.'
    const thousandsSep = decimalSep === ',' ? '.' : ','
    normalized = digits.split(thousandsSep).join('').replace(decimalSep, '.')
  } else if (lastComma !== -1) {
    const parts = digits.split(',')
    normalized =
      parts.length === 2 && parts[1].length !== 3
        ? `${parts[0]}.${parts[1]}`
        : digits.replace(/,/g, '')
  }

  const parsed = Number.parseFloat(normalized)
  if (!Number.isFinite(parsed)) return 0
  return negative ? -parsed : parsed
}

/** Format a Date using its local calendar parts (not UTC). */
const toLocalISO = (date: Date): string => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Normalize a date cell to an ISO `YYYY-MM-DD` string when possible. */
export function normalizeDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return toLocalISO(value)
  }
  const raw = String(value ?? '').trim()
  if (!raw) return getTodayISO()
  // Excel serial date (e.g. 45000).
  if (/^\d{5}$/.test(raw)) {
    const parsed = XLSX.SSF.parse_date_code(Number(raw))
    if (parsed) {
      const mm = String(parsed.m).padStart(2, '0')
      const dd = String(parsed.d).padStart(2, '0')
      return `${parsed.y}-${mm}-${dd}`
    }
  }
  const iso = raw.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  }
  const dmy = raw.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/)
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
  }
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) return toLocalISO(parsed)
  return getTodayISO()
}

const cell = (row: RawRow, column?: string): string => {
  if (!column) return ''
  const value = row[column]
  return value === null || value === undefined ? '' : String(value).trim()
}

// ─── File parsing ──────────────────────────────────────────────────────────────
/** FNV-1a hash, used only to build a stable per-file synthetic-id prefix. */
function hashString(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function normalizeCellText(value: unknown): string {
  return normalizeSearchText(String(value ?? '')).replace(/\s+/g, ' ').trim()
}

function rowCells(row: unknown): string[] {
  return (Array.isArray(row) ? row : []).map((v) => (v === null || v === undefined ? '' : String(v).trim()))
}

function isSectionLabel(value: string): boolean {
  const n = normalizeCellText(value)
  return n === 'طلبيه' || n === 'تفاصيل الطلبيه' || n === 'مدفوعات الطلبيه' || n === 'order' || n === 'order details' || n === 'order payments'
}

function detectCartonaReceipt(matrix: unknown[][]): { headers: string[]; rows: RawRow[]; mapping: ColumnMapping } | null {
  let detailsHeaderIndex = -1
  for (let i = 0; i < matrix.length; i++) {
    const cells = rowCells(matrix[i])
    const nonEmpty = cells.filter((c) => c !== '')
    if (nonEmpty.length === 0) continue
    const joined = normalizeCellText(nonEmpty.join(' '))
    const first = normalizeCellText(nonEmpty[0])
    if (first === 'تفاصيل الطلبيه' || joined === 'order details') {
      for (let j = i + 1; j < Math.min(matrix.length, i + 5); j++) {
        const hdr = rowCells(matrix[j]).filter((c) => c !== '')
        if (hdr.length >= 3) { detailsHeaderIndex = j; break }
      }
      break
    }
    // Only treat as Cartona receipt detail header when there is content before it (multi-section file).
    if (i > 0) {
      const hasProduct = nonEmpty.some((c) => {
        const n = normalizeCellText(c)
        return n === 'المنتج' || n === 'product' || n === 'اسم المنتج'
      })
      const hasQty = nonEmpty.some((c) => ['الكمية', 'quantity', 'qty', 'العدد'].includes(normalizeCellText(c)))
      const hasPrice = nonEmpty.some((c) => {
        const n = normalizeCellText(c)
        return n.includes('سعر') || n.includes('price')
      })
      const hasMetaBefore = matrix.slice(0, i).some((r) => rowCells(r).some((c) => {
        const n = normalizeCellText(c)
        return n === 'الرقم الكودي' || n === 'التاجر' || n === 'طلبيه' || n === 'order'
      }))
      if (hasProduct && hasQty && hasPrice && hasMetaBefore) {
        detailsHeaderIndex = i
        break
      }
    }
  }
  if (detailsHeaderIndex === -1) return null

  const detailHeaders = rowCells(matrix[detailsHeaderIndex])
  let lastHeader = detailHeaders.length - 1
  while (lastHeader >= 0 && detailHeaders[lastHeader] === '') lastHeader--
  const headers = detailHeaders.slice(0, lastHeader + 1)
  if (headers.filter((h) => h !== '').length < 3) return null

  const meta: Record<string, string> = {}
  for (let i = 0; i < detailsHeaderIndex; i++) {
    const cells = rowCells(matrix[i])
    const nonEmpty = cells.filter((c) => c !== '')
    if (nonEmpty.length < 2) continue
    const looksLikeMetaHeader = nonEmpty.some((c) => {
      const n = normalizeCellText(c)
      return n === 'الرقم الكودي' || n === 'التاجر' || n === 'رقم الهاتف للمستخدم' || n === 'عنوان الفرع' || n === 'انشا في' || n === 'يوم التوصيل المقترح من التاجر' || n === 'order id' || n === 'customer name'
    })
    if (looksLikeMetaHeader) {
      const values = rowCells(matrix[i + 1] || [])
      nonEmpty.forEach((key) => {
        const originalIndex = cells.indexOf(key)
        const value = values[originalIndex] ?? ''
        if (String(value).trim() !== '') meta[normalizeCellText(key)] = String(value).trim()
      })
    }
  }

  const orderId = meta['الرقم الكودي'] || meta['رقم الطلب'] || meta['order id'] || ''
  const customerName = meta['التاجر'] || meta['اسم العميل'] || meta['customer name'] || ''
  const phone = meta['رقم الهاتف للمستخدم'] || meta['رقم الهاتف'] || meta['phone'] || meta['mobile'] || ''
  const address = meta['عنوان الفرع'] || meta['العنوان'] || meta['address'] || ''
  const date = meta['يوم التوصيل المقترح من التاجر'] || meta['انشا في'] || meta['تاريخ'] || meta['date'] || ''

  // Optional header fields: discount and customer balance (shown in the review UI).
  const discountRaw =
    meta['قيمه الخصم'] || meta['الخصم'] || meta['قيمه خصم'] || meta['discount'] || meta['discount amount'] || ''
  const balanceRaw =
    meta['رصيد العميل'] || meta['الرصيد'] || meta['رصيد سابق'] || meta['المديونيه'] ||
    meta['customer balance'] || meta['balance'] || meta['outstanding'] || ''
  const notesRaw =
    meta['ملاحظات'] || meta['ملاحظة'] || meta['ملاحظه'] || meta['تعليق'] || meta['البيان'] || meta['بيان'] ||
    meta['notes'] || meta['note'] || meta['comment'] || meta['remarks'] || meta['description'] || ''
  const dueDateRaw =
    meta['تاريخ الاستحقاق'] || meta['تاريخ القسط'] || meta['موعد السداد'] || meta['موعد الاستحقاق'] ||
    meta['due date'] || meta['installment date'] || meta['payment due'] || ''
  const downPaymentRaw =
    meta['دفعة مقدمة'] || meta['الدفعة المقدمة'] || meta['مقدم'] || meta['دفعة اولى'] || meta['دفعة أولى'] ||
    meta['down payment'] || meta['advance'] || meta['deposit'] || ''

  // Payment method lives in the "مدفوعات الطلبيه" section between metadata and details.
  let paymentHint: PaymentHint | '' = ''
  for (let i = 0; i < detailsHeaderIndex; i++) {
    const cells = rowCells(matrix[i])
    const sectionName = normalizeCellText(cells.find((c) => c !== '') || '')
    if (sectionName !== 'مدفوعات الطلبيه' && sectionName !== 'order payments') continue
    const headerRow = rowCells(matrix[i + 1] || [])
    const valueRow = rowCells(matrix[i + 2] || [])
    const methodIndex = headerRow.findIndex((h) => {
      const n = normalizeCellText(h)
      return n === 'طريقه الدفع' || n === 'payment method'
    })
    const methodValue = normalizeCellText(methodIndex >= 0 ? valueRow[methodIndex] ?? '' : valueRow[0] ?? '')
    if (methodValue) {
      if (methodValue.includes('نقد') || methodValue.includes('cash') || methodValue.includes('paid')) paymentHint = 'cash'
      else if (methodValue.includes('اجل') || methodValue.includes('credit') || methodValue.includes('deferred')) paymentHint = 'credit'
    }
    break
  }

  const rows: RawRow[] = []
  for (let i = detailsHeaderIndex + 1; i < matrix.length; i++) {
    const cells = rowCells(matrix[i])
    const nonEmpty = cells.filter((c) => c !== '')
    if (nonEmpty.length === 0) continue
    const firstNorm = normalizeCellText(nonEmpty[0])
    if (isSectionLabel(nonEmpty[0]) || firstNorm === 'طريقه الدفع' || firstNorm === 'payment method') break
    const joinedNorm = nonEmpty.map((c) => normalizeCellText(c))
    if (joinedNorm.includes('المنتج') && (joinedNorm.includes('الكمية') || joinedNorm.includes('quantity'))) continue

    const rec: RawRow = {}
    headers.forEach((h, idx) => { if (h) rec[h] = cells[idx] ?? '' })
    rec['__order_id'] = orderId
    rec['__customer_name'] = customerName
    rec['__phone'] = phone
    rec['__address'] = address
    rec['__date'] = date
    if (discountRaw) rec['__discount_amount'] = discountRaw
    if (balanceRaw) rec['__customer_balance'] = balanceRaw
    if (paymentHint) rec['__payment_hint'] = paymentHint
    if (notesRaw) rec['__notes'] = notesRaw
    if (dueDateRaw) rec['__due_date'] = dueDateRaw
    if (downPaymentRaw) rec['__down_payment'] = downPaymentRaw
    const unitVal = String(rec['الوحدة'] ?? '').trim()
    if (unitVal) rec['__unit_hint'] = unitVal
    rows.push(rec)
  }

  if (rows.length === 0) return null

  const mapping: ColumnMapping = {
    orderId: '__order_id',
    customerName: '__customer_name',
    phone: '__phone',
    address: '__address',
    date: '__date',
    productName: headers.find((h) => {
      const n = normalizeCellText(h)
      return n === 'المنتج' || n === 'product' || n === 'اسم المنتج'
    }) || headers.find((h) => h !== '' && normalizeCellText(h).includes('منتج')),
    quantity: headers.find((h) => ['الكميه', 'quantity', 'qty', 'العدد'].includes(normalizeCellText(h))),
    unitPrice: headers.find((h) => {
      const n = normalizeCellText(h)
      return n.includes('سعر') && (n.includes('بعد') || n.includes('وحد') || n.includes('unit') || n.includes('price'))
    }) || headers.find((h) => normalizeCellText(h).includes('price')) || headers.find((h) => normalizeCellText(h) === 'السعر'),
  }

  return { headers: ['__order_id', '__customer_name', '__phone', '__address', '__date', ...headers.filter(Boolean)], rows, mapping }
}

/** Attach discount / balance / payment hints / notes / installments from plain CSV headers (non-Cartona files). */
export function attachHeaderMetadata(orders: ParsedOrder[], rows: RawRow[], mapping: ColumnMapping): void {
  if (orders.length === 0 || rows.length === 0) return
  const headers = Object.keys(rows[0])
  const findHeader = (candidates: string[]) =>
    headers.find((h) => {
      const n = normalizeCellText(h)
      return candidates.some((c) => n === c || n.includes(c))
    })
  const discountHeader = mapping.discountAmount || findHeader(['قيمه الخصم', 'الخصم', 'خصم', 'discount amount', 'discount'])
  const balanceHeader = findHeader(['رصيد العميل', 'الرصيد', 'رصيد سابق', 'المديونيه', 'customer balance', 'balance', 'outstanding'])
  const paymentHeader = findHeader(['طريقه الدفع', 'نوع الدفع', 'payment method', 'payment type'])
  const notesHeader = mapping.notes || findHeader(['ملاحظات', 'ملاحظة', 'ملاحظه', 'تعليق', 'البيان', 'بيان', 'notes', 'note', 'comment', 'comments', 'remark', 'remarks', 'description'])
  const dueDateHeader = mapping.dueDate || findHeader(['تاريخ الاستحقاق', 'تاريخ القسط', 'موعد السداد', 'موعد الاستحقاق', 'due date', 'installment date', 'payment due'])
  const downPaymentHeader = mapping.downPayment || findHeader(['دفعة مقدمة', 'الدفعة المقدمة', 'مقدم', 'دفعة اولى', 'دفعة أولى', 'down payment', 'advance', 'advance payment', 'deposit'])

  const byId = new Map(orders.map((o) => [o.externalOrderId, o]))
  for (const row of rows) {
    const orderId = cell(row, mapping.orderId)
    const order = orderId ? byId.get(orderId) : undefined
    if (!order) continue
    if (discountHeader && !(Number(order.discountAmount) > 0)) {
      const discount = toNumber(cell(row, discountHeader))
      if (discount > 0) order.discountAmount = discount
    }
    if (balanceHeader && order.customerBalance === undefined) {
      const raw = cell(row, balanceHeader)
      if (raw !== '') {
        const balance = toNumber(raw)
        if (Number.isFinite(balance)) order.customerBalance = balance
      }
    }
    if (paymentHeader && (!order.paymentHint || order.paymentHint === 'unknown')) {
      const value = normalizeCellText(cell(row, paymentHeader))
      if (value.includes('نقد') || value.includes('cash')) order.paymentHint = 'cash'
      else if (value.includes('اجل') || value.includes('credit') || value.includes('deferred')) order.paymentHint = 'credit'
    }
    if (notesHeader && !order.notes) {
      const note = cell(row, notesHeader).trim()
      if (note) order.notes = note
    }
    if (dueDateHeader && !order.dueDate) {
      const raw = cell(row, dueDateHeader)
      if (raw) {
        const looksLikeDate = /(\d{1,4}[-/]\d{1,2}[-/]\d{1,4})/.test(String(raw)) || /^\d{5}$/.test(String(raw).trim())
        if (looksLikeDate) order.dueDate = normalizeDate(raw)
      }
    }
    if (downPaymentHeader && !(Number(order.downPayment) > 0)) {
      const dp = toNumber(cell(row, downPaymentHeader))
      if (dp > 0) order.downPayment = dp
    }
  }
}

export async function parseMarketplaceFile(file: File): Promise<ParseResult> {
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) throw new Error('الملف لا يحتوي على ورقة بيانات')
  const sheet = workbook.Sheets[sheetName]

  // Cartona receipt (multi-section) detection using raw matrix.
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' }) as unknown[][]
  const cartona = detectCartonaReceipt(matrix)
  if (cartona) {
    const needsManualMapping = !cartona.mapping.productName || !cartona.mapping.quantity || !cartona.mapping.unitPrice
    const fallbackPrefix = `XLS-${hashString(`${file.name}:${file.size}:${JSON.stringify(cartona.rows[0] ?? {})}`)}`
    const orders = buildOrders(cartona.rows, cartona.mapping, fallbackPrefix)
    if (orders.length > 0) {
      return { orders, rows: cartona.rows, headers: cartona.headers, mapping: cartona.mapping, needsManualMapping, fallbackPrefix }
    }
  }

  const rows = XLSX.utils.sheet_to_json<RawRow>(sheet, { defval: '' })
  if (rows.length === 0) throw new Error('الملف فارغ أو لا يحتوي على صفوف بيانات')

  const headers = Object.keys(rows[0])
  const mapping = detectMapping(headers)
  const needsManualMapping = !mapping.productName || !mapping.quantity || !mapping.unitPrice
  // Synthetic ids must differ between files, otherwise every later upload is
  // flagged as a duplicate (and credit invoices collide on invoice_no).
  const fallbackPrefix = `XLS-${hashString(`${file.name}:${file.size}:${JSON.stringify(rows[0])}`)}`
  const orders = buildOrders(rows, mapping, fallbackPrefix)
  if (orders.length === 0) throw new Error('تعذر قراءة الطلبات من الملف. تأكد من الأعمدة أو استخدم استيراد بالصورة/PDF.')
  attachHeaderMetadata(orders, rows, mapping)
  return { orders, rows, headers, mapping, needsManualMapping, fallbackPrefix }
}

/** Rebuild orders from raw rows using a (possibly user-corrected) mapping. */
export function buildOrders(
  rows: RawRow[],
  mapping: ColumnMapping,
  fallbackPrefix = 'ROW'
): ParsedOrder[] {
  const grouped = new Map<string, ParsedOrder>()
  let synthesized = 0

  rows.forEach((row) => {
    const productName = cell(row, mapping.productName)
    const qty = toNumber(cell(row, mapping.quantity))
    if (!productName && qty <= 0) return

    const externalOrderId = cell(row, mapping.orderId) || `${fallbackPrefix}-${++synthesized}`
    const customerName = cell(row, mapping.customerName)
    const phone = cell(row, mapping.phone)
    const address = cell(row, mapping.address)
    const date = normalizeDate(cell(row, mapping.date))
    const unitPrice = toNumber(cell(row, mapping.unitPrice))

    const unitHint = String((row as RawRow)['__unit_hint'] ?? (row as RawRow)['الوحدة'] ?? (row as RawRow)['unit'] ?? '').trim()
    const unitNorm = normalizeCellText(unitHint)
    const soldUnitType: SoldUnitType =
      unitNorm === 'قطعة' || unitNorm === 'قطعه' || unitNorm === 'piece' || unitNorm === 'pcs' || unitNorm === 'unit'
        ? 'unit'
        : 'package'

    const line: ParsedLine = {
      externalName: productName,
      normalizedExternalName: normalizeSearchText(productName),
      qty,
      unitPrice,
      soldUnitType,
    }

    const existing = grouped.get(externalOrderId)
    if (existing) {
      existing.lines.push(line)
    } else {
      const notes = cell(row, mapping.notes)
      const dueDateRaw = cell(row, mapping.dueDate)
      const downPaymentRaw = cell(row, mapping.downPayment)
      const discountFromCol = toNumber(cell(row, mapping.discountAmount))
      const downPayment = toNumber(downPaymentRaw)
      const looksLikeDate = /(\d{1,4}[-/]\d{1,2}[-/]\d{1,4})/.test(dueDateRaw) || /^\d{5}$/.test(dueDateRaw.trim())
      grouped.set(externalOrderId, {
        externalOrderId,
        customerName,
        phone,
        address,
        date,
        lines: [line],
        ...(notes ? { notes } : {}),
        ...(looksLikeDate ? { dueDate: normalizeDate(dueDateRaw) } : {}),
        ...(downPayment > 0 ? { downPayment } : {}),
        ...(discountFromCol > 0 ? { discountAmount: discountFromCol } : {}),
      })
    }
  })

  // Attach header metadata (discount/balance/payment hint/notes/installments) when present on any row.
  const byId = new Map<string, ParsedOrder>()
  for (const o of grouped.values()) byId.set(o.externalOrderId, o)
  rows.forEach((row) => {
    const externalOrderId = cell(row, mapping.orderId)
    if (!externalOrderId) return
    const o = byId.get(externalOrderId)
    if (!o) return
    const discountRaw = (row as RawRow)['__discount_amount']
    const balanceRaw = (row as RawRow)['__customer_balance']
    const hintRaw = (row as RawRow)['__payment_hint']
    const notesRaw = (row as RawRow)['__notes']
    const dueDateRaw = (row as RawRow)['__due_date']
    const downPaymentRaw = (row as RawRow)['__down_payment']
    const discount = toNumber(String(discountRaw ?? ''))
    if (discount > 0 && !(Number(o.discountAmount) > 0)) o.discountAmount = discount
    if (balanceRaw !== undefined && balanceRaw !== '' && o.customerBalance === undefined) {
      const bal = toNumber(String(balanceRaw))
      if (Number.isFinite(bal)) o.customerBalance = bal
    }
    if ((hintRaw === 'cash' || hintRaw === 'credit') && (!o.paymentHint || o.paymentHint === 'unknown')) {
      o.paymentHint = hintRaw
    }
    if (notesRaw && !o.notes) o.notes = String(notesRaw).trim()
    if (dueDateRaw && !o.dueDate) {
      const raw = String(dueDateRaw)
      const looksLikeDate = /(\d{1,4}[-/]\d{1,2}[-/]\d{1,4})/.test(raw) || /^\d{5}$/.test(raw.trim())
      if (looksLikeDate) o.dueDate = normalizeDate(raw)
    }
    if (downPaymentRaw !== undefined && downPaymentRaw !== '' && !(Number(o.downPayment) > 0)) {
      const dp = toNumber(String(downPaymentRaw))
      if (dp > 0) o.downPayment = dp
    }
  })

  return Array.from(grouped.values())
}

// ─── Customer matching ─────────────────────────────────────────────────────────
export interface CustomerLike {
  id: string
  name: string
  phone?: string | null
  platform?: string | null
}

export type CustomerMatch =
  | { type: 'existing'; customer: CustomerLike }
  | { type: 'new' }

export function matchCustomer(
  order: ParsedOrder,
  customers: readonly CustomerLike[],
  platform?: SourceApp
): CustomerMatch {
  const candidates = platform
    ? customers.filter((c) => c.platform === platform)
    : customers.filter((c) => !c.platform)
  const phone = normalizePhoneDigits(order.phone)
  if (phone) {
    const byPhone = candidates.find((c) => normalizePhoneDigits(c.phone ?? '') === phone)
    if (byPhone) return { type: 'existing', customer: byPhone }
  }
  const name = normalizeSearchText(order.customerName)
  if (name) {
    const byName = candidates.find((c) => normalizeSearchText(c.name) === name)
    if (byName) return { type: 'existing', customer: byName }
  }
  return { type: 'new' }
}

// ─── Product matching ──────────────────────────────────────────────────────────
export interface AliasLike {
  source_app: string
  normalized_external_name: string
  product_id: string
  sold_unit_type: SoldUnitType
}

export interface ProductLike {
  id: string
  name_ar: string
  name_en?: string | null
  sku?: string | null
}

export type ProductMatch =
  | { type: 'exact'; productId: string; soldUnitType: SoldUnitType }
  | { type: 'suggested'; productId: string; score: number }
  | { type: 'none' }

const tokenize = (value: string) =>
  normalizeSearchText(value).split(/[\s\-_./\\]+/).filter((t) => t.length >= 2)

/** Whole-word token match, tolerant of the Arabic definite article (ال). */
const matchesWord = (token: string, words: ReadonlySet<string>): boolean => {
  if (words.has(token)) return true
  if (token.startsWith('ال') && token.length > 3 && words.has(token.slice(2))) return true
  return words.has(`ال${token}`)
}

/**
 * Three-tier product match:
 *   1. exact alias hit for (source_app, normalized name) → 100% auto-match.
 *   2. high-confidence token overlap against name_ar / name_en / sku → suggested.
 *   3. otherwise → needs manual mapping.
 */
export function matchProduct(
  externalName: string,
  sourceApp: SourceApp,
  aliases: readonly AliasLike[],
  products: readonly ProductLike[]
): ProductMatch {
  const normalized = normalizeSearchText(externalName)

  const exact = aliases.find(
    (a) => a.source_app === sourceApp && a.normalized_external_name === normalized
  )
  if (exact) return { type: 'exact', productId: exact.product_id, soldUnitType: exact.sold_unit_type }

  const tokens = tokenize(externalName)
  if (tokens.length === 0) return { type: 'none' }

  let best: { productId: string; score: number } | null = null
  for (const product of products) {
    const words = new Set(
      tokenize(`${product.name_ar} ${product.name_en ?? ''} ${product.sku ?? ''}`)
    )
    const matched = tokens.filter((t) => matchesWord(t, words)).length
    const score = matched / tokens.length
    if (matched > 0 && score >= 0.6 && (!best || score > best.score)) {
      best = { productId: product.id, score }
    }
  }

  return best ? { type: 'suggested', productId: best.productId, score: best.score } : { type: 'none' }
}

// ─── Alias upsert payload ────────────────────────────────────────────────────────
export interface AliasUpsert {
  owner_id: string
  source_app: SourceApp
  external_name: string
  normalized_external_name: string
  product_id: string
  sold_unit_type: SoldUnitType
}


/** Pick default rep when preferred names match; otherwise fall back to the first active rep. */
export function pickDefaultRepId(
  reps: readonly { id: string; name: string }[],
  preferredNames: string[] = []
): string {
  const norm = (v: string) => normalizeSearchText(v)
  for (const wanted of preferredNames.map(norm)) {
    const found = reps.find((r) => {
      const n = norm(r.name)
      return n === wanted || n.includes(wanted) || wanted.includes(n)
    })
    if (found) return found.id
  }
  return reps[0]?.id || ''
}

export function buildAliasUpsert(
  ownerId: string,
  sourceApp: SourceApp,
  externalName: string,
  productId: string,
  soldUnitType: SoldUnitType
): AliasUpsert {
  return {
    owner_id: ownerId,
    source_app: sourceApp,
    external_name: externalName,
    normalized_external_name: normalizeSearchText(externalName),
    product_id: productId,
    sold_unit_type: soldUnitType,
  }
}

export type MarketplaceLineInsert = {
  product_id: string
  ordered_qty: number
  unit_price: number
  sold_unit_type: SoldUnitType
  unit_label: string | null
  conversion_factor: number
}

/**
 * Counts how many lines share an already-seen `(product_id, sold_unit_type)` key.
 */
export function countDuplicateMarketplaceLines(
  lines: readonly { productId: string; soldUnitType: SoldUnitType }[]
): number {
  const seen = new Set<string>()
  let duplicates = 0
  for (const line of lines) {
    if (!line.productId) continue
    const key = `${line.productId}:${line.soldUnitType}`
    if (seen.has(key)) duplicates += 1
    else seen.add(key)
  }
  return duplicates
}

/**
 * Consolidates lines that share `(product_id, sold_unit_type)` so inserts
 * satisfy `marketplace_order_lines_order_id_product_id_sold_unit_type_key`.
 * Quantities are summed (4 dp) and `unit_price` is the qty-weighted average (2 dp).
 */
export function mergeMarketplaceOrderLines(
  lines: readonly MarketplaceLineInsert[]
): { lines: MarketplaceLineInsert[]; mergedCount: number } {
  const grouped = new Map<string, MarketplaceLineInsert & { gross: number }>()
  let mergedCount = 0

  for (const line of lines) {
    const qty = Number(line.ordered_qty) || 0
    const unitPrice = Number(line.unit_price) || 0
    const key = `${line.product_id}:${line.sold_unit_type}`
    const existing = grouped.get(key)
    if (!existing) {
      grouped.set(key, {
        ...line,
        ordered_qty: Math.round(qty * 10000) / 10000,
        unit_price: Math.round(unitPrice * 100) / 100,
        gross: qty * unitPrice,
      })
    } else {
      mergedCount += 1
      existing.gross += qty * unitPrice
      existing.ordered_qty = Math.round((existing.ordered_qty + qty) * 10000) / 10000
      existing.unit_price =
        existing.ordered_qty > 0
          ? Math.round((existing.gross / existing.ordered_qty) * 100) / 100
          : 0
      if (!existing.unit_label && line.unit_label) {
        existing.unit_label = line.unit_label
      }
    }
  }

  return {
    lines: Array.from(grouped.values()).map(({ gross: _gross, ...rest }) => rest),
    mergedCount,
  }
}