import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import Modal from '@/shared/ui/Modal'
import SearchableSelect from '@/shared/ui/SearchableSelect'
import { toSearchableOptions, normalizePhoneDigits, normalizeSearchText } from '@/shared/ui/searchableSelectUtils'
import { formatMoney, addDays, getTodayISO, toPiastres } from '@/shared/lib/format'
import { getTenantId } from '@/shared/lib/tenant'
import { supabase } from '@/shared/lib/supabase'
import { useImportedExternalOrderKeys, useUpsertCustomer } from '@/features/sales/useInvoices'
import { useSaveCashInvoice, useSaveCreditInvoice, type InvoiceLine } from '@/features/inventory/useInventory'
import type { Product } from '@/features/products/useProducts'
import {
  buildAliasUpsert,
  matchCustomer,
  matchProduct,
  mergeMarketplaceOrderLines,
  type CustomerLike,
  type InvoiceType,
  type SoldUnitType,
  type SourceApp,
} from '@/features/sales/marketplaceImport'
import {
  useDeliveryRepOptions,
  type RepBasic,
} from '@/features/sales/usePlatformSettings'

const EMPTY_ORDER_KEYS: ReadonlySet<string> = new Set<string>()

type ExtractedItem = {
  external_name?: string
  unit_hint?: string
  qty?: number | string
  unit_price?: number | string
}

type ExtractedOrder = {
  external_order_id?: string
  order_date?: string
  customer_name?: string
  customer_phone?: string
  customer_address?: string
  discount_amount?: number | string
  down_payment?: number | string
  payment_hint?: string
  invoice_type?: string
  notes?: string
  comment?: string
  due_date?: string
  items?: ExtractedItem[]
}

type LineResolution = {
  externalName: string
  productId: string
  soldUnitType: SoldUnitType
  qty: number
  unitPrice: number
  matchType: 'exact' | 'suggested' | 'manual' | 'none'
}

type OrderResolution = {
  key: string
  externalOrderId: string
  customerName: string
  phone: string
  address: string
  date: string
  customerId: string
  autoCreateCustomer: boolean
  repId: string
  discountAmount: number
  notes: string
  dueDate: string
  downPayment: number
  invoiceType: InvoiceType
  include: boolean
  duplicate: boolean
  lines: LineResolution[]
}

type AliasRow = {
  source_app: string
  normalized_external_name: string
  product_id: string
  sold_unit_type: SoldUnitType
}

interface PreparedFile {
  id: string
  name: string
  mimeType: string
  base64Data: string
  previewUrl?: string
  sizeLabel: string
  sizeBytes: number
}

const MAX_IMAGE_DIMENSION = 1400
const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_FILES = 6
const MAX_TOTAL_BYTES = 5 * 1024 * 1024

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function fileId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('تعذّر قراءة الملف'))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('تعذّر تحميل الصورة'))
    img.src = src
  })
}

async function compressImageFile(file: File): Promise<PreparedFile> {
  const dataUrl = await readAsDataUrl(file)
  const img = await loadImage(dataUrl)
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(img.width, img.height))
  const width = Math.max(1, Math.round(img.width * scale))
  const height = Math.max(1, Math.round(img.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('تعذّر معالجة الصورة')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(img, 0, 0, width, height)

  const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
  const quality = mimeType === 'image/jpeg' ? 0.82 : undefined
  const outDataUrl = canvas.toDataURL(mimeType, quality)
  const base64Data = outDataUrl.split(',')[1] || ''
  const approxBytes = Math.ceil((base64Data.length * 3) / 4)
  if (approxBytes > MAX_FILE_BYTES) {
    throw new Error(`الصورة "${file.name}" كبيرة حتى بعد الضغط. جرّب قصّها أو رفع جزء أقل.`)
  }
  return {
    id: fileId(),
    name: file.name || `pasted-${Date.now()}.jpg`,
    mimeType,
    base64Data,
    previewUrl: outDataUrl,
    sizeLabel: bytesLabel(approxBytes),
    sizeBytes: approxBytes,
  }
}

async function preparePdfFile(file: File): Promise<PreparedFile> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`ملف PDF "${file.name}" أكبر من الحد المسموح (${bytesLabel(MAX_FILE_BYTES)}). قسّم الملف أو ارفعه كصور مضغوطة.`)
  }
  const dataUrl = await readAsDataUrl(file)
  const base64Data = dataUrl.split(',')[1] || ''
  return {
    id: fileId(),
    name: file.name,
    mimeType: 'application/pdf',
    base64Data,
    sizeLabel: bytesLabel(file.size),
    sizeBytes: file.size,
  }
}

async function prepareFile(file: File): Promise<PreparedFile> {
  const type = (file.type || '').toLowerCase()
  if (type === 'application/pdf') return preparePdfFile(file)
  if (type.startsWith('image/')) return compressImageFile(file)
  throw new Error(`نوع الملف غير مدعوم: ${file.name}`)
}

function normalizeOrderDate(value: string | undefined): string {
  const raw = (value || '').trim()
  if (!raw) return getTodayISO()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  if (dmy) {
    const [, d, m, y] = dmy
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear()
    const m = String(parsed.getMonth() + 1).padStart(2, '0')
    const d = String(parsed.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return getTodayISO()
}

function toFiniteNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : 0
}

function guessSoldUnitType(unitHint: string | undefined): SoldUnitType {
  const hint = normalizeSearchText(unitHint ?? '')
  if (!hint) return 'package'
  const packageTokens = ['باكته', 'بكتة', 'باكتة', 'كرتونة', 'كرتونه', 'كيس', 'شنطة', 'عبوة', 'علبة', 'صندوق', 'pack', 'package', 'carton', 'box', 'case']
  const unitTokens = ['قطعة', 'قطعه', 'حبة', 'حبه', 'piece', 'unit', 'pcs', 'pc', 'each']
  if (unitTokens.some((t) => hint.includes(normalizeSearchText(t)))) return 'unit'
  if (packageTokens.some((t) => hint.includes(normalizeSearchText(t)))) return 'package'
  return 'package'
}

function customerKey(name: string, phone?: string | null): string {
  const digits = normalizePhoneDigits(phone ?? '')
  return digits ? `phone:${digits}` : `name:${normalizeSearchText(name)}`
}

export default function OrderDocumentImportModal({
  customers,
  products,
  reps,
  defaultRepId,
  initialPlatform = 'cartona',
  initialType = 'cash',
  allowDirectPost = false,
  onClose,
  onSaved,
}: {
  customers: CustomerLike[]
  products: Product[]
  reps: RepBasic[]
  defaultRepId?: string
  initialPlatform?: SourceApp
  initialType?: InvoiceType
  /** Manager-only: post directly as final invoices instead of lifecycle orders. */
  allowDirectPost?: boolean
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [platform, setPlatform] = useState<SourceApp>(initialPlatform)
  const [invoiceType, setInvoiceType] = useState<InvoiceType>(initialType)
  const [directPost, setDirectPost] = useState(false)
  const [files, setFiles] = useState<PreparedFile[]>([])
  const [parseError, setParseError] = useState('')
  const [parsing, setParsing] = useState(false)
  const [orders, setOrders] = useState<OrderResolution[]>([])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [posting, setPosting] = useState(false)
  const [bulkRepId, setBulkRepId] = useState('')
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [result, setResult] = useState<{ saved: number; failed: number; errors: { externalOrderId: string; message: string }[] } | null>(null)
  const [aliasError, setAliasError] = useState('')
  const [aliasLoaded, setAliasLoaded] = useState(false)
  const [aliasVersion, setAliasVersion] = useState(0)

  const inputRef = useRef<HTMLInputElement>(null)
  const aliasRowsRef = useRef<AliasRow[]>([])
  const aliasPromiseRef = useRef<Promise<void>>(Promise.resolve())

  const saveCash = useSaveCashInvoice()
  const saveCredit = useSaveCreditInvoice()
  const upsertCustomer = useUpsertCustomer()
  const queryClient = useQueryClient()
  const {
    deliveryReps,
    deliveryRepIds,
    defaultDeliveryRepId,
    isLoading: deliveryRepsLoading,
    isError: deliveryRepsError,
  } = useDeliveryRepOptions(
    reps,
    platform === 'other' ? 'all' : platform,
    defaultRepId
  )
  const repSelectDisabled = deliveryRepsLoading || deliveryRepsError
  // Keep the current default available to async handlers that outlive the render
  // they started in (e.g. AI extraction awaiting a network call).
  const defaultDeliveryRepIdRef = useRef(defaultDeliveryRepId)
  useEffect(() => {
    defaultDeliveryRepIdRef.current = defaultDeliveryRepId
  }, [defaultDeliveryRepId])
  // Track which order keys the user explicitly chose/cleared a rep for
  const userTouchedRepKeysRef = useRef<Set<string>>(new Set())
  const markRepTouched = (orderKey: string) => {
    userTouchedRepKeysRef.current.add(orderKey)
  }

  // Reconcile order.repId against the now-loaded delivery rep options
  useEffect(() => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.repId && !deliveryRepIds.has(o.repId) && !userTouchedRepKeysRef.current.has(o.key)) {
          return { ...o, repId: '' }
        }
        return o
      })
    )
    if (defaultDeliveryRepId) {
      const def = defaultDeliveryRepId
      setOrders((prev) =>
        prev.map((o) => {
          if (!o.repId && !userTouchedRepKeysRef.current.has(o.key)) {
            return { ...o, repId: def }
          }
          return o
        })
      )
    }
  }, [deliveryRepIds, defaultDeliveryRepId])

  const {
    data: existingOrderKeys = EMPTY_ORDER_KEYS,
    isLoading: keysLoading,
    isError: keysError,
  } = useImportedExternalOrderKeys()

  const productById = useMemo(() => {
    const map = new Map<string, Product>()
    for (const p of products) map.set(p.id, p)
    return map
  }, [products])

  const productOptions = useMemo(() => toSearchableOptions(products), [products])
  const deliveryRepOptions = useMemo(() => toSearchableOptions(deliveryReps), [deliveryReps])

  const addFiles = useCallback(async (incoming: File[]) => {
    setParseError('')
    const currentTotal = files.reduce((sum, f) => sum + f.sizeBytes, 0)
    let runningTotal = currentTotal
    const prepared: PreparedFile[] = []
    for (const file of incoming) {
      if (files.length + prepared.length >= MAX_FILES) {
        setParseError(`الحد الأقصى ${MAX_FILES} ملفات في كل دفعة. ارفع الدفعة على مراحل.`)
        break
      }
      try {
        const next = await prepareFile(file)
        runningTotal += next.sizeBytes
        if (runningTotal > MAX_TOTAL_BYTES) {
          setParseError('إجمالي حجم الملفات كبير. ارفع صورًا أقل/أوضح أو قسّم الطلبات إلى دفعات (2-4 صور).')
          break
        }
        prepared.push(next)
      } catch (e) {
        setParseError((e as Error).message || 'تعذّر تجهيز الملف')
      }
    }
    if (prepared.length > 0) {
      setFiles((prev) => [...prev, ...prepared].slice(0, MAX_FILES))
    }
  }, [files])

  useEffect(() => {
    let cancelled = false
    aliasPromiseRef.current = (async () => {
      try {
        const { data, error } = await supabase
          .from('product_external_aliases')
          .select('source_app, normalized_external_name, product_id, sold_unit_type')
        if (error) throw error
        if (!cancelled && data) aliasRowsRef.current = data as AliasRow[]
      } catch {
        if (!cancelled) setAliasError('تعذّر تحميل الأصناف المعلّمة سابقاً — يمكنك ربط الأصناف يدوياً.')
      } finally {
        if (!cancelled) setAliasLoaded(true)
      }
    })()
    return () => { cancelled = true }
  }, [aliasVersion])

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items || [])
      const imageItems = items.filter((item) => item.type.startsWith('image/'))
      if (imageItems.length === 0) return
      e.preventDefault()
      const pastedFiles = imageItems
        .map((item) => item.getAsFile())
        .filter((f): f is File => f !== null)
      if (pastedFiles.length > 0) void addFiles(pastedFiles)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addFiles])

  const removeFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id))
  }

  const patchLine = (orderKey: string, lineIdx: number, patch: Partial<LineResolution>) => {
    setOrders((prev) => prev.map((o) => (o.key !== orderKey ? o : { ...o, lines: o.lines.map((l, i) => (i === lineIdx ? { ...l, ...patch } : l)) })))
  }

  const persistAlias = async (app: SourceApp, externalName: string, productId: string, soldUnitType: SoldUnitType) => {
    try {
      const ownerId = await getTenantId()
      const payload = buildAliasUpsert(ownerId, app, externalName, productId, soldUnitType)
      const { error } = await supabase
        .from('product_external_aliases')
        .upsert(payload, { onConflict: 'owner_id,source_app,normalized_external_name' })
      if (error) return
      setAliasVersion((v) => v + 1)
    } catch {
      /* best effort */
    }
  }

  const selectProduct = (orderKey: string, lineIdx: number, productId: string) => {
    patchLine(orderKey, lineIdx, { productId, matchType: 'manual' })
  }

  const patchOrder = (orderKey: string, patch: Partial<OrderResolution>) => {
    setOrders((prev) => prev.map((o) => (o.key === orderKey ? { ...o, ...patch } : o)))
    // Only an explicit rep change should protect this order from reconciliation.
    if ('repId' in patch) markRepTouched(orderKey)
  }

  const applyRepToAllOrders = (repId: string) => {
    setBulkRepId(repId)
    for (const o of orders) {
      if (!isDuplicateNow(o)) markRepTouched(o.key)
    }
    setOrders((prev) => prev.map((o) => (isDuplicateNow(o) ? o : { ...o, repId })))
  }

  const orderSubtotal = useCallback(
    (order: OrderResolution) =>
      order.lines.reduce((sum, l) => sum + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0),
    []
  )

  const orderValuesValid = useCallback(
    (order: OrderResolution) =>
      order.lines.length > 0 &&
      order.lines.every((line) => Number(line.qty) > 0 && Number(line.unitPrice) > 0) &&
      toPiastres(order.discountAmount) >= 0 &&
      toPiastres(order.discountAmount) <= toPiastres(orderSubtotal(order)),
    [orderSubtotal]
  )

  const isDuplicateNow = useCallback(
    (o: OrderResolution) => o.duplicate || existingOrderKeys.has(`${platform}:${o.externalOrderId}`),
    [existingOrderKeys, platform]
  )

  const hasValidDeliveryRep = useCallback(
    (o: OrderResolution) => !!o.repId && deliveryRepIds.has(o.repId),
    [deliveryRepIds]
  )

  const resolveOrders = (extracted: ExtractedOrder[]) => {
    // Use the ref so async flows (AI extraction awaiting network) see the latest default.
    const fallbackRep = defaultDeliveryRepIdRef.current || ''
    const stamp = Date.now().toString(36).toUpperCase()
    const resolved: OrderResolution[] = extracted.map((order, idx) => {
      const externalOrderId = (order.external_order_id || '').trim() || `IMG-${stamp}-${idx + 1}`
      const phone = normalizePhoneDigits(order.customer_phone || '')
      const customerName = (order.customer_name || '').trim()
      const customerMatch = matchCustomer(
        { externalOrderId, customerName, phone, address: '', date: '', lines: [] },
        customers,
        platform
      )
      const duplicate = existingOrderKeys.has(`${platform}:${externalOrderId}`)
      const lines: LineResolution[] = []
      for (const item of order.items || []) {
        const externalName = String(item.external_name || '').trim()
        if (!externalName) continue
        const qty = Math.max(0, toFiniteNumber(item.qty))
        const unitPrice = Math.max(0, toFiniteNumber(item.unit_price))
        const suggestedUnit = guessSoldUnitType(item.unit_hint)
        const m = matchProduct(externalName, platform, aliasRowsRef.current, products)
        if (m.type === 'exact') {
          lines.push({ externalName, productId: m.productId, soldUnitType: m.soldUnitType, qty, unitPrice, matchType: 'exact' })
        } else if (m.type === 'suggested') {
          lines.push({ externalName, productId: m.productId, soldUnitType: suggestedUnit, qty, unitPrice, matchType: 'suggested' })
        } else {
          lines.push({ externalName, productId: '', soldUnitType: suggestedUnit, qty, unitPrice, matchType: 'none' })
        }
      }

      const needsConfirmation = lines.some((l) => l.matchType !== 'exact') || lines.length === 0
      const parsedDiscount = Math.max(0, toFiniteNumber(order.discount_amount))
      const parsedDownPayment = Math.max(0, toFiniteNumber(order.down_payment))
      const hintRaw = String(order.payment_hint || order.invoice_type || '').toLowerCase()
      const inferredType: InvoiceType = hintRaw.includes('cash') || hintRaw.includes('نقد') ? 'cash' : hintRaw.includes('credit') || hintRaw.includes('اجل') ? 'credit' : invoiceType
      return {
        key: `${externalOrderId}-${idx}`,
        externalOrderId,
        customerName,
        phone,
        address: (order.customer_address || '').trim(),
        date: normalizeOrderDate(order.order_date),
        customerId: customerMatch.type === 'existing' ? customerMatch.customer.id : '',
        autoCreateCustomer: customerMatch.type === 'new' && !!(customerName || phone),
        repId: fallbackRep,
        discountAmount: parsedDiscount,
        notes: String(order.notes || order.comment || '').trim(),
        dueDate: String(order.due_date || '').trim(),
        downPayment: parsedDownPayment,
        invoiceType: inferredType,
        include: !duplicate && !needsConfirmation && lines.length > 0,
        duplicate,
        lines,
      }
    })
    setOrders(resolved)
  }

  const extractOrders = async () => {
    if (files.length === 0 || parsing) return
    setParsing(true)
    setParseError('')
    try {
      await aliasPromiseRef.current
      const { data, error } = await supabase.functions.invoke('parse-order-document', {
        body: {
          source_app: platform,
          files: files.map((f) => ({ mime_type: f.mimeType, base64_data: f.base64Data, name: f.name })),
        },
      })
      if (error) {
        let message = (error as { message?: string }).message || 'فشل استخراج الطلبات'
        const context = (error as { context?: Response }).context
        if (context && typeof context.json === 'function') {
          try {
            const body = await context.clone().json() as { error?: string; message?: string }
            if (body?.error) message = body.error
            else if (body?.message) message = body.message
          } catch {
            /* keep original message */
          }
        }
        throw new Error(message)
      }
      const payload = (data ?? {}) as { orders?: ExtractedOrder[]; error?: string }
      if (payload.error) throw new Error(payload.error)
      const extracted = Array.isArray(payload.orders) ? payload.orders : []
      if (extracted.length === 0) {
        setParseError('لم يتم العثور على طلبات في الملفات المرفوعة. جرّب صورة أوضح أو PDF مختلف.')
        setOrders([])
        return
      }
      resolveOrders(extracted)
      setStep(2)
    } catch (e) {
      const message = (e as Error).message || 'فشل استخراج الطلبات'
      setParseError(message)
    } finally {
      setParsing(false)
    }
  }

  const summary = (() => {
    let ready = 0
    let needsMapping = 0
    let invalid = 0
    let duplicate = 0
    for (const o of orders) {
      if (isDuplicateNow(o)) { duplicate += 1; continue }
      const allMapped = o.lines.length > 0 && o.lines.every((l) => l.productId)
      const customerReady = !!o.customerId || (o.autoCreateCustomer && !!(o.customerName || o.phone))
      const valuesValid = orderValuesValid(o)
      if (!allMapped) needsMapping += 1
      else if (!valuesValid) invalid += 1
      if (o.include && allMapped && valuesValid && customerReady && hasValidDeliveryRep(o)) ready += 1
    }
    return { total: orders.length, ready, needsMapping, invalid, duplicate }
  })()

  const readyOrders = orders.filter((o) =>
    !isDuplicateNow(o) &&
    o.include &&
    o.lines.length > 0 &&
    o.lines.every((l) => l.productId) &&
    orderValuesValid(o) &&
    (o.customerId || (o.autoCreateCustomer && !!(o.customerName || o.phone))) &&
    hasValidDeliveryRep(o)
  )

  const orderTotal = (o: OrderResolution) =>
    Math.max(0, o.lines.reduce((sum, l) => sum + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0) - Math.max(0, Number(o.discountAmount) || 0))

  const lineUnitLabel = (product: Product | undefined, soldUnitType: SoldUnitType): string => {
    if (!product) return ''
    if (soldUnitType === 'package') return product.package_unit || product.unit || ''
    return product.unit || ''
  }
  const lineConversion = (product: Product | undefined, soldUnitType: SoldUnitType): number => {
    if (!product || soldUnitType !== 'package') return 1
    return Number(product.units_per_package) || 1
  }

  const postBatch = async () => {
    // Never post while delivery-rep settings are loading/errored (prevents non-delivery rep prefill).
    if (posting || keysLoading || keysError || deliveryRepsLoading || deliveryRepsError || readyOrders.length === 0) return
    await queryClient.refetchQueries({ queryKey: ['imported-external-order-keys'] })
    const freshKeys = queryClient.getQueryData<Set<string>>(['imported-external-order-keys']) || existingOrderKeys
    const nowDuplicate = readyOrders.filter((o) => freshKeys.has(`${platform}:${o.externalOrderId}`))
    if (nowDuplicate.length > 0) {
      setResult({
        saved: 0,
        failed: nowDuplicate.length,
        errors: nowDuplicate.map((o) => ({ externalOrderId: o.externalOrderId, message: 'طلب مكرر — تم استيراده سابقاً' })),
      })
      setStep(3)
      return
    }
    setPosting(true)
    setResult(null)
    setProgress({ done: 0, total: readyOrders.length })
    let saved = 0
    let failed = 0
    const errors: { externalOrderId: string; message: string }[] = []
    const customerCache = new Map<string, string>()
    for (const c of customers) {
      if (c.platform === platform) customerCache.set(customerKey(c.name, c.phone), c.id)
    }

    for (let i = 0; i < readyOrders.length; i += 1) {
      const order = readyOrders[i]
      let createdCustomerId = ''
      let createdCustomerKey = ''
      try {
        let customerId = order.customerId
        if (!customerId && order.autoCreateCustomer) {
          const key = customerKey(order.customerName, order.phone)
          const cacheable = key !== 'name:'
          const cached = cacheable ? customerCache.get(key) : undefined
          if (cached) {
            customerId = cached
          } else {
            const created = await upsertCustomer.mutateAsync({
              name: order.customerName || 'عميل جديد',
              phone: order.phone || '',
              address: order.address || null,
              representative_id: null,
              platform,
            })
            customerId = (created as { id: string }).id
            createdCustomerId = customerId
            if (cacheable) {
              customerCache.set(key, customerId)
              createdCustomerKey = key
            }
          }
        }
        if (!customerId) throw new Error('العميل غير محدد')

        const lines: InvoiceLine[] = order.lines.map((l) => {
          const product = productById.get(l.productId)
          return {
            product_id: l.productId,
            qty: l.qty,
            unit_price: l.unitPrice,
            unit: lineUnitLabel(product, l.soldUnitType),
            unit_label: lineUnitLabel(product, l.soldUnitType),
            sold_unit_type: l.soldUnitType,
            conversion_factor: lineConversion(product, l.soldUnitType),
          }
        })

        const invoiceNo = `${platform.toUpperCase()}-${order.externalOrderId}`
        const importedNotes = String(order.notes || '').trim()
        const postAsInvoice = directPost && allowDirectPost
        const notePrefix = postAsInvoice
          ? `استيراد ${platform === 'cartona' ? 'كرتونة' : 'مكسب'} (مستند)`
          : `استيراد ${platform === 'cartona' ? 'كرتونة' : 'مكسب'} (مستند — دورة الطلبات)`
        const notes = [notePrefix, importedNotes].filter(Boolean).join(' — ')

        if (postAsInvoice) {
          const baseInvoice: Record<string, unknown> = {
            date: order.date,
            invoice_no: invoiceNo,
            customer_id: customerId,
            rep_id: order.repId,
            item: '',
            notes,
            status: 'confirmed',
            source_app: platform,
            external_order_id: order.externalOrderId,
            discount_amount: Math.max(0, Number(order.discountAmount) || 0),
          }
          if (order.invoiceType === 'cash') {
            await saveCash.mutateAsync({ invoice: baseInvoice, lines })
          } else {
            const dueDate = order.dueDate || addDays(order.date, 15)
            const paid = Math.max(0, Number(order.downPayment) || 0)
            await saveCredit.mutateAsync({ invoice: { ...baseInvoice, due_date: dueDate, paid }, lines })
          }
        } else {
          const ownerId = await getTenantId()
          const discountAmount = Math.max(0, Number(order.discountAmount) || 0)
          const { lines: orderLines } = mergeMarketplaceOrderLines(
            lines.map((line) => ({
              product_id: line.product_id,
              ordered_qty: Number(line.qty) || 0,
              unit_price: Number(line.unit_price) || 0,
              sold_unit_type: line.sold_unit_type === 'package' ? 'package' : 'unit',
              unit_label: line.unit_label || null,
              conversion_factor: line.conversion_factor || 1,
            }))
          )
          const gross = orderLines.reduce((sum, line) => sum + line.ordered_qty * line.unit_price, 0)
          const netAmount = Math.max(0, Math.round((gross - discountAmount) * 100) / 100)
          const downPayment = Math.min(netAmount, Math.max(0, Number(order.downPayment) || 0))

          const { data: inserted, error: orderError } = await supabase
            .from('marketplace_orders')
            .insert({
              owner_id: ownerId,
              source_app: platform,
              external_order_id: order.externalOrderId,
              customer_id: customerId,
              rep_id: order.repId || null,
              order_date: order.date || getTodayISO(),
              invoice_type: order.invoiceType,
              stage: 'confirming',
              total_amount: netAmount,
              discount_amount: discountAmount,
              app_settled_amount: downPayment,
              due_date: order.invoiceType === 'credit' ? (order.dueDate || addDays(order.date || getTodayISO(), 15)) : null,
              notes,
            })
            .select('id')
            .single()
          if (orderError) throw orderError

          const orderId = (inserted as { id: string }).id
          const { error: linesError } = await supabase
            .from('marketplace_order_lines')
            .insert(orderLines.map((line) => ({
              ...line,
              owner_id: ownerId,
              order_id: orderId,
              delivered_qty: 0,
            })))
          if (linesError) {
            const { error: cleanupError } = await supabase
              .from('marketplace_orders')
              .delete()
              .eq('id', orderId)
            if (cleanupError) {
              console.warn('فشل تنظيف رأس الطلب بعد فشل حفظ الأصناف:', cleanupError.message)
            }
            throw linesError
          }
        }
        saved += 1
        for (const resolutionLine of order.lines) {
          if (resolutionLine.productId && resolutionLine.matchType !== 'exact') {
            await persistAlias(platform, resolutionLine.externalName, resolutionLine.productId, resolutionLine.soldUnitType)
          }
        }
      } catch (e) {
        failed += 1
        errors.push({ externalOrderId: order.externalOrderId, message: (e as Error).message || 'خطأ غير معروف' })
        if (createdCustomerId) {
          if (createdCustomerKey) customerCache.delete(createdCustomerKey)
          try { await supabase.from('customers').delete().eq('id', createdCustomerId) } catch { /* best effort */ }
        }
      }
      setProgress({ done: i + 1, total: readyOrders.length })
    }

    setPosting(false)
    setResult({ saved, failed, errors })
    setStep(3)
    if (saved > 0) {
      // Refresh the lifecycle board and the duplicate-key set immediately so
      // newly posted orders appear and a same-session re-upload is flagged.
      void queryClient.invalidateQueries({ queryKey: ['marketplace-orders'] })
      void queryClient.invalidateQueries({ queryKey: ['imported-external-order-keys'] })
      onSaved(directPost && allowDirectPost
        ? `تم استيراد ${saved} فاتورة${failed ? ` — فشل ${failed}` : ''}`
        : `تم إرسال ${saved} طلب إلى مرحلة التأكيد${failed ? ` — فشل ${failed}` : ''}`)
    }
  }

  const title = 'استيراد بالصورة / PDF (كرتونة ومكسب)'

  if (step === 3 && result) {
    return (
      <Modal title={title} onClose={onClose} footer={<button type="button" onClick={onClose} className="app-btn app-btn-primary px-5 text-xs font-bold">إغلاق</button>}>
        <div className="space-y-4 text-center">
          <div className="text-5xl">{result.failed === 0 ? '✅' : '⚠️'}</div>
          <p className="text-sm font-bold text-slate-800">
            تم حفظ <span className="text-emerald-700">{result.saved}</span> فاتورة
            {result.failed > 0 && <> وفشل <span className="text-rose-600">{result.failed}</span></>}
          </p>
          {result.errors.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-start">
              <p className="mb-2 text-xs font-bold text-rose-700">الطلبات التي فشل حفظها:</p>
              <ul className="space-y-1 text-xs text-rose-700">
                {result.errors.map((err, idx) => (
                  <li key={`${err.externalOrderId}-${idx}`} dir="ltr" className="font-mono">
                    #{err.externalOrderId}: <span className="font-sans" dir="rtl">{err.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-slate-500">
            {directPost && allowDirectPost
              ? 'الفواتير المحفوظة مسجلة الآن في قائمة الفواتير ولن تُستورد مرة أخرى.'
              : 'الطلبات المحفوظة موجودة الآن في مرحلة التأكيد داخل دورة الطلبات ولن تُستورد مرة أخرى.'}
          </p>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      title={title}
      onClose={posting || parsing ? () => {} : onClose}
      wide
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500">
            {step === 2 && (
              <span>جاهز: <span className="font-bold text-emerald-700">{summary.ready}</span> / {summary.total} · مكرر: {summary.duplicate} · يحتاج ربط: {summary.needsMapping} · غير صالح: {summary.invalid}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onClose} disabled={posting || parsing} className="app-btn app-btn-ghost px-4 text-xs">إلغاء</button>
            {step === 2 && (
              <button type="button" onClick={() => setStep(1)} disabled={posting} className="app-btn app-btn-ghost px-4 text-xs">رجوع</button>
            )}
            {step === 2 && (
              <button type="button" onClick={postBatch} disabled={posting || keysLoading || keysError || deliveryRepsLoading || deliveryRepsError || readyOrders.length === 0} className="app-btn app-btn-primary px-5 text-xs font-bold">
                {posting
                  ? `جاري حفظ ${progress.done} / ${progress.total}...`
                  : keysLoading
                    ? 'جاري فحص الطلبات المستوردة...'
                    : keysError
                      ? 'تعذّر فحص الطلبات المستوردة'
                      : deliveryRepsLoading
                        ? 'جاري تحميل مندوبي التوصيل...'
                        : deliveryRepsError
                          ? 'تعذّر تحميل مندوبي التوصيل'
                          : directPost && allowDirectPost
                            ? `ترحيل مباشر كفواتير (${readyOrders.length})`
                            : `إرسال لدورة الطلبات (${readyOrders.length})`}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="mb-5 flex items-center gap-2 text-xs font-bold text-slate-500">
        <span className={step >= 1 ? 'text-[var(--primary)]' : ''}>1. رفع المستندات</span>
        <span>→</span>
        <span className={step >= 2 ? 'text-[var(--primary)]' : ''}>2. مراجعة واستخراج</span>
        <span>→</span>
        <span>3. الحفظ</span>
      </div>

      {step === 1 && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">المنصة</label>
              <div className="flex gap-2">
                {([['cartona', 'كرتونة'], ['maxab', 'مكسب']] as [SourceApp, string][]).map(([id, label]) => (
                  <button key={id} type="button" onClick={() => setPlatform(id)} className={`app-btn px-4 text-xs font-bold ${platform === id ? 'app-btn-primary' : 'app-btn-ghost'}`}>{label}</button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">نوع الفاتورة الافتراضي</label>
              <div className="flex gap-2">
                {([['cash', 'فاتورة نقدي'], ['credit', 'فاتورة آجل']] as [InvoiceType, string][]).map(([id, label]) => (
                  <button key={id} type="button" onClick={() => setInvoiceType(id)} className={`app-btn px-4 text-xs font-bold ${invoiceType === id ? 'app-btn-primary' : 'app-btn-ghost'}`}>{label}</button>
                ))}
              </div>
            </div>
          </div>

          {allowDirectPost && (
            <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs">
              <input
                type="checkbox"
                checked={directPost}
                onChange={(e) => setDirectPost(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--primary)]"
              />
              <span>
                <span className="block font-bold text-amber-900">ترحيل مباشر كفاتورة نهائية (بدون دورة الطلبات)</span>
                <span className="text-amber-800">الوضع الافتراضي يرسل الطلب إلى مرحلة التأكيد داخل دورة الطلبات. فعّل هذا الخيار فقط عند استيراد مستند قديم مُسلَّم بالفعل.</span>
              </span>
            </label>
          )}

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const dropped = Array.from(e.dataTransfer.files || []); if (dropped.length) void addFiles(dropped) }}
            className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-6 text-center space-y-3"
          >
            <div className="text-4xl">🖼️</div>
            <p className="text-sm font-bold text-slate-700">اسحب صور الطلبات أو ملفات PDF هنا</p>
            <p className="text-xs text-slate-500">يدعم PNG / JPG / WEBP / PDF — ويمكنك أيضاً لصق صورة بالحافظة (Ctrl+V). يتم ضغط الصور تلقائياً قبل الإرسال.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => inputRef.current?.click()} className="app-btn app-btn-primary px-5 text-xs font-bold">اختيار ملفات</button>
              <span className="self-center text-xs text-slate-400">أو الصق صورة مباشرة</span>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => { const picked = Array.from(e.target.files || []); if (picked.length) void addFiles(picked); e.currentTarget.value = '' }}
            />
          </div>

          {files.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700">الملفات الجاهزة ({files.length})</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {files.map((file) => (
                  <div key={file.id} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-2">
                    {file.previewUrl ? (
                      <img src={file.previewUrl} alt={file.name} className="h-14 w-14 rounded-lg object-cover border border-slate-200" />
                    ) : (
                      <div className="h-14 w-14 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-bold text-slate-500">PDF</div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-bold text-slate-700" dir="ltr">{file.name}</div>
                      <div className="text-[11px] text-slate-400" dir="ltr">{file.sizeLabel}</div>
                    </div>
                    <button type="button" onClick={() => removeFile(file.id)} className="app-btn app-btn-ghost px-2 text-xs text-rose-600">حذف</button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {parseError && <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 font-medium">{parseError}</div>}

          <div className="flex items-center justify-end">
            <button type="button" onClick={extractOrders} disabled={parsing || files.length === 0} className="app-btn app-btn-primary px-5 text-xs font-bold">
              {parsing ? 'جاري استخراج الطلبات بالذكاء الاصطناعي...' : `استخراج الطلبات (${files.length})`}
            </button>
          </div>
          <p className="text-[11px] text-slate-500">يتم الإرسال إلى دالة Supabase Edge الآمنة (Gemini) — لن يتم حفظ المستند نفسه، فقط بيانات الطلب المستخرجة للمراجعة.</p>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
            {[
              ['إجمالي الطلبات', summary.total, 'text-slate-900'],
              ['جاهز للاعتماد', summary.ready, 'text-emerald-700'],
              ['يحتاج ربط صنف', summary.needsMapping, 'text-amber-700'],
              ['بيانات غير صالحة', summary.invalid, 'text-rose-600'],
              ['مكرر سابقاً', summary.duplicate, 'text-slate-400'],
            ].map(([label, value, cls]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
                <div className="text-[11px] font-bold text-slate-500">{label}</div>
                <div className={`num text-lg font-extrabold ${cls}`}>{value}</div>
              </div>
            ))}
          </div>

          {deliveryRepsError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs font-bold text-rose-800">
              تعذّر تحميل مندوبي التوصيل — أعد المحاولة لاحقاً قبل حفظ الطلبات.
            </div>
          )}

          {orders.some((o) => !isDuplicateNow(o) && !hasValidDeliveryRep(o)) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5">
              <span className="text-xs font-bold text-amber-900">
                توجد طلبات بدون مندوب توصيل — اختر مندوب التوصيل لتطبيقه على جميع الطلبات غير المكررة:
              </span>
              <div className="w-full sm:w-64">
                <SearchableSelect
                  options={deliveryRepOptions}
                  value={bulkRepId}
                  onChange={applyRepToAllOrders}
                  disabled={repSelectDisabled}
                  placeholder="تعيين مندوب توصيل للجميع..."
                  searchPlaceholder="ابحث عن مندوب توصيل..."
                />
              </div>
            </div>
          )}

          {!aliasLoaded && <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-600">جاري تحميل الأصناف المعلّمة سابقاً...</div>}
          {aliasError && <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs font-bold text-amber-800">{aliasError}</div>}
          {parseError && <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 font-medium">{parseError}</div>}

          {orders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center">
              <p className="text-sm font-bold text-slate-700">لم يتم استخراج طلبات</p>
              <p className="mt-1 text-xs text-slate-500">ارجع وأعد رفع صورة أوضح أو ملف PDF مختلف.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {orders.map((order) => {
                const dup = isDuplicateNow(order)
                const isOpen = expanded[order.key] ?? (order.lines.some((l) => !l.productId) || dup)
                const total = orderTotal(order)
                return (
                  <div key={order.key} className="rounded-xl border border-slate-200 bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 cursor-pointer hover:bg-slate-50" onClick={() => setExpanded((p) => ({ ...p, [order.key]: !isOpen }))}>
                      <div className="flex items-center gap-2 min-w-0">
                        <input type="checkbox" checked={order.include && !dup} disabled={dup} onClick={(e) => e.stopPropagation()} onChange={(e) => patchOrder(order.key, { include: e.target.checked })} className="h-4 w-4 accent-[var(--primary)] cursor-pointer" aria-label={`تحديد الطلب ${order.externalOrderId}`} />
                        <span className="font-mono text-xs font-bold text-[var(--primary)]" dir="ltr">#{order.externalOrderId}</span>
                        <span className="text-xs font-semibold text-slate-700 truncate max-w-[160px]">{order.customerName || '—'}</span>
                        {order.autoCreateCustomer && <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-bold">عميل جديد</span>}
                        {dup && <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">مكرر سابقاً</span>}
                        {!dup && order.lines.length === 0 && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200 text-[10px] font-bold">بدون أصناف</span>}
                        {!order.lines.every((l) => l.productId) && !dup && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200 text-[10px] font-bold">يحتاج ربط صنف</span>}
                        {!dup && order.lines.length > 0 && order.lines.every((l) => l.productId) && !orderValuesValid(order) && <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold">بيانات غير صالحة</span>}
                        {!dup && !hasValidDeliveryRep(order) && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">بدون مندوب توصيل</span>}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[11px] text-slate-400 font-mono" dir="ltr">{order.date}</span>
                        <span className="num text-sm font-extrabold text-emerald-700 tabular-nums" dir="ltr">{formatMoney(total)}</span>
                        <span className="text-slate-400 text-xs">{isOpen ? '▲' : '▼'}</span>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="border-t border-slate-100 px-3 py-3 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">العميل</label>
                            {order.autoCreateCustomer && !order.customerId ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs text-slate-700">{order.customerName || 'عميل جديد'} {order.phone ? <span dir="ltr" className="text-slate-400">({order.phone})</span> : null}</span>
                                <button type="button" className="text-[11px] font-bold text-[var(--primary)] underline" onClick={() => patchOrder(order.key, { autoCreateCustomer: false })}>اختيار يدوي</button>
                              </div>
                            ) : (
                              <SearchableSelect
                                options={toSearchableOptions(customers)}
                                value={order.customerId}
                                onChange={(id) => patchOrder(order.key, { customerId: id, autoCreateCustomer: false })}
                                placeholder="اختر العميل بالاسم أو الهاتف..."
                                searchPlaceholder="ابحث عن عميل..."
                              />
                            )}
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">مندوب التوصيل</label>
                            <SearchableSelect options={deliveryRepOptions} value={order.repId} onChange={(id) => patchOrder(order.key, { repId: id })} disabled={repSelectDisabled} placeholder="اختر مندوب التوصيل" searchPlaceholder="ابحث عن مندوب توصيل..." />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">الخصم (ج.م)</label>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={order.discountAmount}
                              onChange={(e) => patchOrder(order.key, { discountAmount: Math.max(0, parseFloat(e.target.value) || 0) })}
                              className="app-input text-xs font-mono"
                              dir="ltr"
                              placeholder="0.00"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">نوع الفاتورة</label>
                            <select
                              className="app-input text-xs"
                              value={order.invoiceType}
                              onChange={(e) => {
                                const nextType = e.target.value as InvoiceType
                                patchOrder(order.key, {
                                  invoiceType: nextType,
                                  dueDate: nextType === 'cash' ? '' : (order.dueDate || addDays(order.date || getTodayISO(), 15)),
                                })
                              }}
                            >
                              <option value="cash">نقدي</option>
                              <option value="credit">آجل</option>
                            </select>
                          </div>
                          <div className={order.invoiceType === 'cash' ? 'opacity-50' : ''}>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">تاريخ الاستحقاق / القسط</label>
                            <input type="date" value={order.dueDate} disabled={order.invoiceType === 'cash'} onChange={(e) => patchOrder(order.key, { dueDate: e.target.value })} className="app-input text-xs" dir="ltr" />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">دفعة مقدمة (ج.م)</label>
                            <input type="number" min={0} step="0.01" value={order.downPayment} onChange={(e) => patchOrder(order.key, { downPayment: Math.max(0, parseFloat(e.target.value) || 0) })} className="app-input text-xs font-mono" dir="ltr" placeholder="0.00" />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات الفاتورة</label>
                            <input type="text" value={order.notes} onChange={(e) => patchOrder(order.key, { notes: e.target.value })} className="app-input text-xs" placeholder="ملاحظات / بيان..." />
                          </div>
                        </div>

                        <div className="space-y-2">
                          {order.lines.map((line, idx) => {
                            const product = productById.get(line.productId)
                            return (
                              <div key={`${order.key}-${idx}`} className="rounded-lg bg-slate-50 border border-slate-100 p-2.5">
                                <div className="flex flex-wrap items-center gap-2 mb-2">
                                  <span className="text-xs text-slate-600 truncate">من المستند: {line.externalName}</span>
                                  {line.matchType === 'exact' && <span className="text-[10px] font-bold text-emerald-600">مطابقة تلقائية</span>}
                                  {line.matchType === 'suggested' && <span className="text-[10px] font-bold text-blue-600">مقترح — أكّد الاختيار</span>}
                                  {line.matchType === 'none' && <span className="text-[10px] font-bold text-amber-600">يحتاج ربط</span>}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                                  <div className="sm:col-span-5">
                                    <SearchableSelect options={productOptions} value={line.productId} onChange={(id) => selectProduct(order.key, idx, id)} placeholder="اختر الصنف الداخلي..." searchPlaceholder="ابحث باسم المنتج أو الكود..." />
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1">الكمية</label>
                                    <input type="number" min="0" step="0.01" className="app-input num text-sm" dir="ltr" value={line.qty} onChange={(e) => patchLine(order.key, idx, { qty: Number(e.target.value) })} />
                                  </div>
                                  <div className="sm:col-span-2">
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1">السعر</label>
                                    <input type="number" min="0" step="0.01" className="app-input num text-sm" dir="ltr" value={line.unitPrice} onChange={(e) => patchLine(order.key, idx, { unitPrice: Number(e.target.value) })} />
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1">نوع البيع</label>
                                    <div className="flex gap-1">
                                      {([['package', 'باكتة'], ['unit', 'قطعة']] as [SoldUnitType, string][]).map(([id, label]) => (
                                        <button key={id} type="button" onClick={() => patchLine(order.key, idx, { soldUnitType: id })} className={`flex-1 rounded-lg border px-2 py-2 text-[11px] font-bold ${line.soldUnitType === id ? 'bg-[var(--primary)] text-white border-[var(--primary)]' : 'bg-white text-slate-600 border-slate-200'}`}>
                                          {label}
                                        </button>
                                      ))}
                                    </div>
                                    {product && <div className="mt-1 text-[10px] text-slate-400">{line.soldUnitType === 'package' ? (product.package_unit || 'باكتة') : (product.unit || 'وحدة')}</div>}
                                  </div>
                                </div>
                              </div>
                            )
                          })}
                          {order.lines.length === 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">لم يتم استخراج أصناف لهذا الطلب — يمكنك تجاهله أو إعادة الاستخراج بصورة أوضح.</div>}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
