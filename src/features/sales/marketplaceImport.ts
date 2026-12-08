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
}

export interface ParsedLine {
  externalName: string
  normalizedExternalName: string
  qty: number
  unitPrice: number
  soldUnitType: SoldUnitType
}

export interface ParsedOrder {
  externalOrderId: string
  customerName: string
  phone: string
  address: string
  date: string
  lines: ParsedLine[]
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

export async function parseMarketplaceFile(file: File): Promise<ParseResult> {
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) throw new Error('الملف لا يحتوي على أي ورقة بيانات')
  const sheet = workbook.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json<RawRow>(sheet, { defval: '' })
  if (rows.length === 0) throw new Error('الملف فارغ أو لا يحتوي على صفوف بيانات')

  const headers = Object.keys(rows[0])
  const mapping = detectMapping(headers)
  const needsManualMapping = !mapping.productName || !mapping.quantity || !mapping.unitPrice
  // Synthetic ids must differ between files, otherwise every later upload is
  // flagged as a duplicate (and credit invoices collide on invoice_no).
  const fallbackPrefix = `XLS-${hashString(`${file.name}:${file.size}:${JSON.stringify(rows[0])}`)}`
  const orders = buildOrders(rows, mapping, fallbackPrefix)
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

    const line: ParsedLine = {
      externalName: productName,
      normalizedExternalName: normalizeSearchText(productName),
      qty,
      unitPrice,
      soldUnitType: 'package',
    }

    const existing = grouped.get(externalOrderId)
    if (existing) {
      existing.lines.push(line)
    } else {
      grouped.set(externalOrderId, {
        externalOrderId,
        customerName,
        phone,
        address,
        date,
        lines: [line],
      })
    }
  })

  return Array.from(grouped.values())
}

// ─── Customer matching ─────────────────────────────────────────────────────────
export interface CustomerLike {
  id: string
  name: string
  phone?: string | null
}

export type CustomerMatch =
  | { type: 'existing'; customer: CustomerLike }
  | { type: 'new' }

export function matchCustomer(order: ParsedOrder, customers: readonly CustomerLike[]): CustomerMatch {
  const phone = normalizePhoneDigits(order.phone)
  if (phone) {
    const byPhone = customers.find((c) => normalizePhoneDigits(c.phone ?? '') === phone)
    if (byPhone) return { type: 'existing', customer: byPhone }
  }
  const name = normalizeSearchText(order.customerName)
  if (name) {
    const byName = customers.find((c) => normalizeSearchText(c.name) === name)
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