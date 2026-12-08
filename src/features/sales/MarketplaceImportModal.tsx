import { useCallback, useMemo, useRef, useState, useEffect } from 'react'
import Modal from '@/shared/ui/Modal'
import SearchableSelect from '@/shared/ui/SearchableSelect'
import { toSearchableOptions, normalizePhoneDigits, normalizeSearchText } from '@/shared/ui/searchableSelectUtils'
import { formatMoney, addDays, toPiastres } from '@/shared/lib/format'
import { getTenantId } from '@/shared/lib/tenant'
import { supabase } from '@/shared/lib/supabase'
import {
  useImportedExternalOrderKeys,
  useUpsertCustomer,
} from '@/features/sales/useInvoices'
import {
  useSaveCashInvoice,
  useSaveCreditInvoice,
  useProductStock,
  type InvoiceLine,
} from '@/features/inventory/useInventory'
import type { Product } from '@/features/products/useProducts'
import {
  parseMarketplaceFile,
  buildOrders,
  matchCustomer,
  matchProduct,
  buildAliasUpsert,
  type SourceApp,
  type InvoiceType,
  type SoldUnitType,
  type ColumnMapping,
  type ParsedOrder,
  type CustomerLike,
} from '@/features/sales/marketplaceImport'

const EMPTY_ORDER_KEYS: ReadonlySet<string> = new Set<string>()

/** Stable cache key so one batch never creates the same customer twice. */
const customerKey = (name: string, phone?: string | null): string => {
  const digits = normalizePhoneDigits(phone ?? '')
  return digits ? `phone:${digits}` : `name:${normalizeSearchText(name)}`
}

export default function MarketplaceImportModal({
  customers,
  products,
  reps,
  defaultRepId,
  initialPlatform = 'cartona',
  initialType = 'cash',
  onClose,
  onSaved,
}: {
  customers: CustomerLike[]
  products: Product[]
  reps: { id: string; name: string }[]
  defaultRepId?: string
  initialPlatform?: SourceApp
  initialType?: InvoiceType
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [platform, setPlatform] = useState<SourceApp>(initialPlatform)
  const [invoiceType, setInvoiceType] = useState<InvoiceType>(initialType)
  const [fileName, setFileName] = useState('')
  const [parseError, setParseError] = useState('')
  const [parseWarnings, setParseWarnings] = useState<string[]>([])
  const [multiFileImport, setMultiFileImport] = useState(false)
  const [mapping, setMapping] = useState<ColumnMapping | null>(null)
  const [headers, setHeaders] = useState<string[]>([])
  const [rawRows, setRawRows] = useState<
    Record<string, string | number | boolean | null | undefined>[]
  >([])
  const [orders, setOrders] = useState<OrderResolution[]>([])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [posting, setPosting] = useState(false)
  const [parsing, setParsing] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [result, setResult] = useState<{
    saved: number
    failed: number
    errors: { externalOrderId: string; message: string }[]
  } | null>(null)
  const [fallbackPrefix, setFallbackPrefix] = useState('ROW')
  const [aliasLoaded, setAliasLoaded] = useState(false)
  const [aliasError, setAliasError] = useState('')
  const [aliasVersion, setAliasVersion] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const aliasPromiseRef = useRef<Promise<void>>(Promise.resolve())

  const saveCash = useSaveCashInvoice()
  const saveCredit = useSaveCreditInvoice()
  const upsertCustomer = useUpsertCustomer()

  const { data: existingOrderKeys = EMPTY_ORDER_KEYS } = useImportedExternalOrderKeys()

  const productById = useMemo(() => {
    const map = new Map<string, Product>()
    for (const p of products) map.set(p.id, p)
    return map
  }, [products])

  const productOptions = useMemo(() => toSearchableOptions(products), [products])

  const { data: stockRows = [] } = useProductStock()
  const stockByProductId = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of stockRows) map.set(row.product_id, Number(row.on_hand) || 0)
    return map
  }, [stockRows])

  const handleFiles = async (files: File[]) => {
    const selected = files.filter(Boolean)
    if (selected.length === 0 || parsing) return
    setParsing(true)
    setParseError('')
    setParseWarnings([])
    setMultiFileImport(false)
    setFileName(selected.length === 1 ? selected[0].name : `${selected.length} ملفات`)

    const mergedOrders: Array<ParsedOrder & { __sourceFile?: string }> = []
    const warnings: string[] = []
    let firstHeaders: string[] = []
    let firstRows: Record<string, string | number | boolean | null | undefined>[] = []
    let firstMapping: ColumnMapping | null = null
    let firstNeedsManualMapping = false
    let firstFallbackPrefix = 'ROW'
    let successfulFiles = 0

    try {
      for (const file of selected) {
        try {
          const parsed = await parseMarketplaceFile(file)
          successfulFiles += 1
          if (successfulFiles === 1) {
            firstHeaders = parsed.headers
            firstRows = parsed.rows
            firstMapping = parsed.mapping
            firstNeedsManualMapping = parsed.needsManualMapping
            firstFallbackPrefix = parsed.fallbackPrefix
          }
          mergedOrders.push(...parsed.orders.map((o) => ({ ...o, __sourceFile: file.name })))
        } catch (e) {
          warnings.push(`${file.name}: ${(e as Error).message || 'تعذر قراءة الملف'}`)
        }
      }

      // Wait for the learned-alias cache so exact matches are not missed.
      await aliasPromiseRef.current

      if (mergedOrders.length === 0) {
        setOrders([])
        setHeaders([])
        setRawRows([])
        setMapping(null)
        setParseError(warnings[0] || 'تعذر قراءة الملفات')
        setParseWarnings(warnings.slice(1))
        return
      }

      // Dedupe inside the same merged batch by (platform, externalOrderId).
      const seen = new Set<string>()
      const deduped: Array<ParsedOrder & { __sourceFile?: string }> = []
      for (const order of mergedOrders) {
        const key = `${platform}:${order.externalOrderId}`
        if (seen.has(key)) {
          warnings.push(`${order.__sourceFile || 'ملف'}: تم تجاهل الطلب ${order.externalOrderId} لأنه مكرر داخل نفس الدفعة`)
          continue
        }
        seen.add(key)
        deduped.push(order)
      }

      const isMulti = successfulFiles > 1
      setMultiFileImport(isMulti)
      setHeaders(isMulti ? [] : firstHeaders)
      setRawRows(isMulti ? [] : firstRows)
      setMapping(isMulti ? (firstNeedsManualMapping ? null : firstMapping) : firstMapping)
      setFallbackPrefix(firstFallbackPrefix)
      setParseWarnings(warnings)
      resolveOrders(deduped)
      setStep(2)
    } finally {
      setParsing(false)
    }
  }

  const resolveOrders = (parsed: ParsedOrder[]) => {
    const fallbackRep = defaultRepId || reps[0]?.id || ''
    const resolved: OrderResolution[] = parsed.map((order, idx) => {
      const customerMatch = matchCustomer(order, customers)
      const duplicate = existingOrderKeys.has(`${platform}:${order.externalOrderId}`)
      const lines: LineResolution[] = order.lines.map((line) => {
        const m = matchProduct(line.externalName, platform, aliasRowsRef.current, products)
        if (m.type === 'exact') {
          return { externalName: line.externalName, productId: m.productId, soldUnitType: m.soldUnitType, qty: line.qty, unitPrice: line.unitPrice, matchType: 'exact' }
        }
        if (m.type === 'suggested') {
          return { externalName: line.externalName, productId: m.productId, soldUnitType: 'package', qty: line.qty, unitPrice: line.unitPrice, matchType: 'suggested' }
        }
        return { externalName: line.externalName, productId: '', soldUnitType: 'package', qty: line.qty, unitPrice: line.unitPrice, matchType: 'none' }
      })
      // Suggested / unmapped lines need an explicit confirmation, otherwise a
      // wrong fuzzy match would post silently. Exact matches are pre-selected.
      const needsConfirmation = lines.some((l) => l.matchType !== 'exact')
      return {
        key: `${order.externalOrderId}-${idx}`,
        externalOrderId: order.externalOrderId,
        customerName: order.customerName,
        phone: order.phone,
        address: order.address,
        date: order.date,
        customerId: customerMatch.type === 'existing' ? customerMatch.customer.id : '',
        autoCreateCustomer: customerMatch.type === 'new',
        repId: fallbackRep,
        discountAmount: 0,
        include: !duplicate && !needsConfirmation,
        duplicate,
        lines,
      }
    })
    setOrders(resolved)
  }

  const applyMapping = (next: ColumnMapping) => {
    setMapping(next)
    const rebuilt = buildOrders(rawRows, next, fallbackPrefix)
    resolveOrders(rebuilt)
  }

  // ─── Alias learning cache (fetched once) ───────────────────────────────────────
  const aliasRowsRef = useRef<AliasRow[]>([])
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

  type AliasRow = {
    source_app: string
    normalized_external_name: string
    product_id: string
    sold_unit_type: SoldUnitType
  }

  // ─── Line / order mutations ───────────────────────────────────────────────────
  const patchLine = (orderKey: string, lineIdx: number, patch: Partial<LineResolution>) => {
    setOrders((prev) =>
      prev.map((o) => (o.key !== orderKey ? o : { ...o, lines: o.lines.map((l, i) => (i === lineIdx ? { ...l, ...patch } : l)) }))
    )
  }

  const selectProduct = (orderKey: string, lineIdx: number, productId: string) => {
    const order = orders.find((o) => o.key === orderKey)
    const line = order?.lines[lineIdx]
    patchLine(orderKey, lineIdx, { productId, matchType: 'manual' })
    if (order && line && productId) {
      void persistAlias(platform, line.externalName, productId, line.soldUnitType)
    }
  }

  const persistAlias = async (app: SourceApp, externalName: string, productId: string, soldUnitType: SoldUnitType) => {
    try {
      const ownerId = await getTenantId()
      const payload = buildAliasUpsert(ownerId, app, externalName, productId, soldUnitType)
      const { error } = await supabase
        .from('product_external_aliases')
        .upsert(payload, { onConflict: 'owner_id,source_app,normalized_external_name' })
      if (error) return
      // Refresh the in-session cache so a re-upload matches without a reload.
      setAliasVersion((version) => version + 1)
    } catch {
      /* Non-fatal: alias learning is best-effort. */
    }
  }

  const patchOrder = (orderKey: string, patch: Partial<OrderResolution>) => {
    setOrders((prev) => prev.map((o) => (o.key === orderKey ? { ...o, ...patch } : o)))
  }

  // ─── Derived summary ──────────────────────────────────────────────────────────
  const isOutOfStockLine = useCallback((line: LineResolution): boolean => {
    if (!line.productId) return false
    const onHand = stockByProductId.get(line.productId)
    return onHand !== undefined && onHand <= 0
  }, [stockByProductId])

  const postableLines = useCallback(
    (order: OrderResolution) => order.lines.filter((l) => l.productId && !isOutOfStockLine(l)),
    [isOutOfStockLine]
  )

  const orderSubtotal = useCallback(
    (order: OrderResolution) =>
      postableLines(order).reduce((sum, l) => sum + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0),
    [postableLines]
  )

  const orderValuesValid = useCallback((order: OrderResolution) => {
    const lines = postableLines(order)
    return (
      lines.length > 0 &&
      lines.every((line) => Number(line.qty) > 0 && Number(line.unitPrice) > 0) &&
      toPiastres(order.discountAmount) >= 0 &&
      toPiastres(order.discountAmount) <= toPiastres(orderSubtotal(order))
    )
  }, [postableLines, orderSubtotal])

  const summary = useMemo(() => {
    let ready = 0
    let needsMapping = 0
    let invalid = 0
    let duplicate = 0
    for (const o of orders) {
      if (o.duplicate) { duplicate += 1; continue }
      const postable = postableLines(o)
      const allPostableMapped = postable.length > 0 && postable.every((l) => l.productId)
      const hasUnmappedNonZero = o.lines.some((l) => !l.productId && !isOutOfStockLine(l))
      const customerReady = !!o.customerId || o.autoCreateCustomer
      const valuesValid = orderValuesValid(o)
      if (hasUnmappedNonZero || postable.length === 0) needsMapping += 1
      else if (!valuesValid) invalid += 1
      if (o.include && allPostableMapped && !hasUnmappedNonZero && valuesValid && customerReady && o.repId) ready += 1
    }
    return { total: orders.length, ready, needsMapping, invalid, duplicate }
  }, [orders, isOutOfStockLine, postableLines, orderValuesValid])

  const readyOrders = orders.filter((o) => {
    if (o.duplicate || !o.include || !o.repId) return false
    if (!(o.customerId || o.autoCreateCustomer)) return false
    const postable = postableLines(o)
    if (postable.length === 0) return false
    if (o.lines.some((l) => !l.productId && !isOutOfStockLine(l))) return false
    return orderValuesValid(o)
  })


  const orderTotal = (o: OrderResolution) =>
    Math.max(0, o.lines.reduce((sum, l) => sum + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0) - Math.max(0, Number(o.discountAmount) || 0))

  // ─── Step 3 → batch posting (partial failures are reported, not hidden) ──────
  const postBatch = async () => {
    if (posting || readyOrders.length === 0) return
    setPosting(true)
    setResult(null)
    setProgress({ done: 0, total: readyOrders.length })
    let saved = 0
    let failed = 0
    const errors: { externalOrderId: string; message: string }[] = []
    const customerCache = new Map<string, string>()
    for (const c of customers) customerCache.set(customerKey(c.name, c.phone), c.id)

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
              phone: order.phone,
              address: order.address || null,
              representative_id: order.repId || null,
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

        const lines: InvoiceLine[] = postableLines(order).map((l) => {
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
        if (lines.length === 0) throw new Error('كل أصناف هذا الطلب رصيدها الحالي 0')

        const invoiceNo = `${platform.toUpperCase()}-${order.externalOrderId}`
        const baseInvoice: Record<string, unknown> = {
          date: order.date,
          invoice_no: invoiceNo,
          customer_id: customerId,
          rep_id: order.repId,
          item: '',
          notes: `استيراد ${platform === 'cartona' ? 'كرتونة' : 'مكسب'}`,
          status: 'confirmed',
          source_app: platform,
          external_order_id: order.externalOrderId,
          discount_amount: Math.max(0, Number(order.discountAmount) || 0),
        }

        if (invoiceType === 'cash') {
          await saveCash.mutateAsync({ invoice: baseInvoice, lines })
        } else {
          await saveCredit.mutateAsync({ invoice: { ...baseInvoice, due_date: addDays(order.date, 15), paid: 0 }, lines })
        }
        saved += 1
      } catch (e) {
        failed += 1
        errors.push({
          externalOrderId: order.externalOrderId,
          message: (e as Error).message || 'خطأ غير معروف',
        })
        // Never leave an orphan customer behind when its invoice failed.
        if (createdCustomerId) {
          if (createdCustomerKey) customerCache.delete(createdCustomerKey)
          try {
            await supabase.from('customers').delete().eq('id', createdCustomerId)
          } catch {
            /* Best-effort cleanup. */
          }
        }
      }
      setProgress({ done: i + 1, total: readyOrders.length })
    }

    setPosting(false)
    setResult({ saved, failed, errors })
    setStep(3)
    if (saved > 0) onSaved(`تم استيراد ${saved} فاتورة${failed ? ` — فشل ${failed}` : ''}`)
  }

  const lineUnitLabel = (product: Product | undefined, soldUnitType: SoldUnitType): string => {
    if (!product) return ''
    if (soldUnitType === 'package') return product.package_unit || product.unit || ''
    return product.unit || ''
  }


  const lineConversion = (product: Product | undefined, soldUnitType: SoldUnitType): number => {
    if (!product || soldUnitType !== 'package') return 1
    return Number(product.units_per_package) || 1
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
    include: boolean
    duplicate: boolean
    lines: LineResolution[]
  }

  const title = 'استيراد طلبات (كرتونة / مكسب)'

  if (step === 3 && result) {
    return (
      <Modal title={title} onClose={onClose} footer={<button type="button" onClick={onClose} className="app-btn app-btn-primary px-5 text-xs font-bold">إغلاق</button>}>
        <div className="space-y-4 text-center">
          <div className="text-5xl">{result.failed === 0 ? '✅' : '⚠️'}</div>
          <p className="text-sm font-bold text-slate-800">
            تم حفظ <span className="num text-emerald-700">{result.saved}</span> فاتورة بنجاح
            {result.failed > 0 && <> — تعذّر حفظ <span className="num text-rose-600">{result.failed}</span></>}
          </p>
          <p className="text-xs text-slate-500">تم تحديث المخزون والأرصدة تلقائياً.</p>
          {result.errors.length > 0 && (
            <div className="max-h-56 space-y-1.5 overflow-auto rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-start">
              <p className="text-xs font-bold text-rose-800">سبب فشل كل طلب:</p>
              {result.errors.map((err, index) => (
                <p key={`${err.externalOrderId}-${index}`} className="text-[11px] text-rose-700">
                  <span className="font-mono" dir="ltr">#{err.externalOrderId}</span> — {err.message}
                </p>
              ))}
            </div>
          )}
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      title={title}
      subtitle="استورد ملف إكسل/CSV من كرتونة أو مكسب، راجع الربط، ثم اعتمد الفواتير دفعة واحدة."
      size="full"
      onClose={posting ? () => {} : onClose}
      footer={
        <div className="flex w-full flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="text-xs font-bold text-slate-600">
            {step === 2 && (
              <span>جاهز للاعتماد: <span className="num font-extrabold text-emerald-700">{readyOrders.length}</span></span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onClose} disabled={posting} className="app-btn app-btn-ghost px-4 text-xs">إلغاء</button>
            {step === 2 && (
              <button
                type="button"
                onClick={postBatch}
                disabled={posting || readyOrders.length === 0}
                className="app-btn app-btn-primary px-5 text-xs font-bold"
              >
                {posting ? `جاري حفظ ${progress.done} / ${progress.total}...` : `اعتماد وحفظ الفواتير المحددة (${readyOrders.length})`}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="mb-5 flex items-center gap-2 text-xs font-bold text-slate-500">
        <span className={step >= 1 ? 'text-[var(--primary)]' : ''}>1. المصدر والملف</span>
        <span>→</span>
        <span className={step >= 2 ? 'text-[var(--primary)]' : ''}>2. المراجعة والربط</span>
        <span>→</span>
        <span>3. الاعتماد</span>
      </div>

      {parseWarnings.length > 0 && step !== 1 && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs font-bold text-amber-800 space-y-1">
          <p>تم تجاهل بعض الملفات/الطلبات:</p>
          {parseWarnings.map((w, i) => <p key={i} className="font-semibold" dir="auto">{w}</p>)}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">المنصة</label>
              <div className="flex gap-2">
                {([
                  ['cartona', 'كرتونة'],
                  ['maxab', 'مكسب'],
                ] as [SourceApp, string][]).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPlatform(id)}
                    className={`app-btn px-4 text-xs font-bold ${platform === id ? 'app-btn-primary' : 'app-btn-ghost'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">نوع الفاتورة الافتراضي</label>
              <div className="flex gap-2">
                {([
                  ['cash', 'فاتورة نقدي'],
                  ['credit', 'فاتورة آجل'],
                ] as [InvoiceType, string][]).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setInvoiceType(id)}
                    className={`app-btn px-4 text-xs font-bold ${invoiceType === id ? 'app-btn-primary' : 'app-btn-ghost'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); if (parsing) return; const files = Array.from(e.dataTransfer.files ?? []); if (files.length > 0) void handleFiles(files) }}
            className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-8 text-center space-y-3"
          >
            <div className="text-4xl">📄</div>
            <p className="text-sm font-bold text-slate-700">اسحب ملف الإكسل/CSV هنا أو اختر ملفاً</p>
            <p className="text-xs text-slate-500">صيغ مدعومة: .xlsx و .xls و .csv — تتم القراءة داخل المتصفح بالكامل.</p>
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
            multiple
              className="hidden"
              onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length > 0) void handleFiles(files); e.currentTarget.value = '' }}
            />
            <button type="button" onClick={() => inputRef.current?.click()} className="app-btn app-btn-primary px-5 text-xs font-bold">اختيار ملف</button>
            {fileName && <p className="text-xs text-slate-500">الملف: {fileName}</p>}
            {parseError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 font-medium">{parseError}</div>
            )}
            {parseWarnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs font-bold text-amber-800 space-y-1">
                <p>تم تجاهل بعض الملفات:</p>
                {parseWarnings.map((w, i) => <p key={i} className="font-semibold" dir="auto">{w}</p>)}
              </div>
            )}
          </div>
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

          {!aliasLoaded && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-600">
              جاري تحميل الأصناف المعلّمة سابقاً...
            </div>
          )}
          {aliasError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-xs font-bold text-amber-800">
              {aliasError}
            </div>
          )}

          {multiFileImport && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 px-3 py-2 text-xs font-bold text-blue-800">
              تم دمج عدة ملفات في دفعة واحدة. إذا احتجت تعديل الأعمدة يدويًا، استورد الملف المقصود وحده.
            </div>
          )}
          {!multiFileImport && mapping && (!mapping.productName || !mapping.quantity || !mapping.unitPrice) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
              <p className="text-xs font-bold text-amber-800">تعذّر التعرّف على بعض الأعمدة تلقائياً — حدّدها يدوياً:</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {([
                  ['productName', 'اسم المنتج'],
                  ['quantity', 'الكمية'],
                  ['unitPrice', 'سعر الوحدة'],
                  ['orderId', 'رقم الطلب'],
                  ['customerName', 'اسم العميل'],
                  ['phone', 'الهاتف'],
                  ['date', 'التاريخ'],
                ] as [keyof ColumnMapping, string][]).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">{label}</label>
                    <select
                      className="app-input text-xs"
                      value={mapping?.[key] ?? ''}
                      onChange={(e) => applyMapping({ ...(mapping as ColumnMapping), [key]: e.target.value })}
                    >
                      <option value="">—</option>
                      {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {orders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center">
              <p className="text-sm font-bold text-slate-700">لم يتم العثور على طلبات في الملف</p>
              <p className="mt-1 text-xs text-slate-500">
                تأكد من اختيار أعمدة اسم المنتج والكمية والسعر، أو ارفع ملفاً آخر.
              </p>
            </div>
          ) : (
          <div className="space-y-2">
            {orders.map((order) => {
              const isOpen = expanded[order.key] ?? order.lines.some((l) => !l.productId)
              const total = orderTotal(order)
              return (
                <div key={order.key} className="rounded-xl border border-slate-200 bg-white">
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 cursor-pointer hover:bg-slate-50"
                    onClick={() => setExpanded((p) => ({ ...p, [order.key]: !isOpen }))}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={order.include && !order.duplicate}
                        disabled={order.duplicate}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => patchOrder(order.key, { include: e.target.checked })}
                        className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                        aria-label={`تحديد الطلب ${order.externalOrderId}`}
                      />
                      <span className="font-mono text-xs font-bold text-[var(--primary)]" dir="ltr">#{order.externalOrderId}</span>
                      <span className="text-xs font-semibold text-slate-700 truncate max-w-[160px]">{order.customerName || '—'}</span>
                      {order.autoCreateCustomer && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-bold">عميل جديد</span>
                      )}
                      {order.duplicate && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">مكرر سابقاً</span>
                      )}
                      {!order.lines.every((l) => l.productId) && !order.duplicate && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200 text-[10px] font-bold">يحتاج ربط صنف</span>
                      )}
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
                          {order.autoCreateCustomer ? (
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-slate-700">{order.customerName || 'عميل جديد'}</span>
                              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                <input
                                  type="checkbox"
                                  checked={order.autoCreateCustomer}
                                  onChange={(e) => patchOrder(order.key, { autoCreateCustomer: e.target.checked })}
                                  className="h-3.5 w-3.5 accent-[var(--primary)]"
                                />
                                إنشاء تلقائي
                              </label>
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
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">المندوب</label>
                          <SearchableSelect
                            options={toSearchableOptions(reps)}
                            value={order.repId}
                            onChange={(id) => patchOrder(order.key, { repId: id })}
                            placeholder="اختر المندوب"
                            searchPlaceholder="ابحث عن مندوب..."
                          />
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
                      </div>

                      <div className="space-y-2">
                        {order.lines.map((line, lineIdx) => {
                          const outOfStock = isOutOfStockLine(line)
                          return (
                            <div key={`${order.key}-${lineIdx}`} className={`rounded-lg border p-2.5 space-y-2 ${outOfStock ? 'border-rose-200 bg-rose-50/40 opacity-80' : 'border-slate-200 bg-slate-50/50'}`}>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs text-slate-600 truncate">من الملف: {line.externalName}</span>
                                <div className="flex items-center gap-2">
                                  {outOfStock && <span className="text-[10px] font-bold text-rose-600">رصيد المخزون 0 - سيتم تجاهله</span>}
                                  {!outOfStock && line.matchType === 'exact' && <span className="text-[10px] font-bold text-emerald-600">مطابق تلقائيًا</span>}
                                  {!outOfStock && line.matchType === 'suggested' && <span className="text-[10px] font-bold text-blue-600">مقترح — أكّد الاختيار</span>}
                                </div>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                                <div className="sm:col-span-5">
                                  <SearchableSelect
                                    options={productOptions}
                                    value={line.productId}
                                    onChange={(id) => selectProduct(order.key, lineIdx, id)}
                                    placeholder={line.matchType === 'none' ? 'اربط صنفاً...' : 'اختر الصنف'}
                                    searchPlaceholder="ابحث عن صنف..."
                                    renderOption={(option, isSelected) => {
                                      const p = productById.get(option.value)
                                      return (
                                        <span className="min-w-0">
                                          <span className={`block truncate text-xs ${isSelected ? 'font-bold' : 'font-medium'}`}>{option.label}</span>
                                          {p && <span className="block text-[10px] text-slate-400 mt-0.5">{p.sku || ''} {p.package_unit ? `· ${p.package_unit}` : ''}</span>}
                                        </span>
                                      )
                                    }}
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <div className="flex gap-1">
                                    {(['package', 'unit'] as SoldUnitType[]).map((u) => (
                                      <button
                                        key={u}
                                        type="button"
                                        onClick={() => {
                                          patchLine(order.key, lineIdx, { soldUnitType: u })
                                          if (line.productId) void persistAlias(platform, line.externalName, line.productId, u)
                                        }}
                                        className={`app-btn app-btn-ghost app-btn-sm px-3 py-1 text-xs text-slate-700 border border-slate-200 ${line.soldUnitType === u ? 'app-btn-primary text-white border-transparent' : ''}`}
                                      >
                                        {u === 'package' ? 'باكتة' : 'قطعة'}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>
                          )
                        })}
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