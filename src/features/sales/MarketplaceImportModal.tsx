import { useCallback, useMemo, useRef, useState, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import Modal from '@/shared/ui/Modal'
import SearchableSelect from '@/shared/ui/SearchableSelect'
import { toSearchableOptions, normalizePhoneDigits, normalizeSearchText } from '@/shared/ui/searchableSelectUtils'
import { formatMoney, addDays, getTodayISO, toPiastres } from '@/shared/lib/format'
import { getTenantId } from '@/shared/lib/tenant'
import { supabase } from '@/shared/lib/supabase'
import {
  useImportedExternalOrderKeys,
  useUpsertCustomer,
} from '@/features/sales/useInvoices'
import {
  useDeliveryRepOptions,
  type RepBasic,
} from '@/features/sales/usePlatformSettings'
import {
  useProductStock,
} from '@/features/inventory/useInventory'
import type { Product } from '@/features/products/useProducts'
import {
  parseMarketplaceFile,
  buildOrders,
  attachHeaderMetadata,
  matchCustomer,
  matchProduct,
  buildAliasUpsert,
  countDuplicateMarketplaceLines,
  mergeMarketplaceOrderLines,
  type SourceApp,
  type InvoiceType,
  type SoldUnitType,
  type ColumnMapping,
  type ParsedOrder,
  type CustomerLike,
  type PaymentHint,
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
  reps: RepBasic[]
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
  const [bulkRepId, setBulkRepId] = useState(defaultRepId || '')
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

  const upsertCustomer = useUpsertCustomer()
  const queryClient = useQueryClient()

  const {
    data: existingOrderKeys = EMPTY_ORDER_KEYS,
    isLoading: keysLoading,
    isError: keysError,
  } = useImportedExternalOrderKeys()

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
  const deliveryRepOptions = useMemo(() => toSearchableOptions(deliveryReps), [deliveryReps])
  const repSelectDisabled = deliveryRepsLoading || deliveryRepsError
  // Keep the current default available to async handlers that outlive the render
  // they started in (e.g. file parsing / AI extraction awaiting a network call).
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
        // Clear any repId that is no longer a valid delivery rep (user choices are kept as-is).
        if (o.repId && !deliveryRepIds.has(o.repId) && !userTouchedRepKeysRef.current.has(o.key)) {
          return { ...o, repId: '' }
        }
        return o
      })
    )
    // Backfill empty repIds with the default (once) for orders the user hasn't touched.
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

  /** Pick cash/credit when the parsed file clearly says so (all known hints agree or majority). */
  const detectInvoiceType = (list: ParsedOrder[]): InvoiceType | null => {
    let cash = 0
    let credit = 0
    for (const order of list) {
      if (order.paymentHint === 'cash') cash += 1
      else if (order.paymentHint === 'credit') credit += 1
    }
    if (cash === credit) return null
    return cash > credit ? 'cash' : 'credit'
  }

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

      const detectedType = detectInvoiceType(deduped)
      if (detectedType) {
        setInvoiceType(detectedType)
        const label = detectedType === 'cash' ? 'نقدي (كاش)' : 'آجل'
        warnings.push(`تم اكتشاف نوع الفواتير من الملف: ${label}. يمكنك تغييره يدويًا قبل الحفظ.`)
      }
      const discountedCount = deduped.filter((o) => Number(o.discountAmount) > 0).length
      if (discountedCount > 0) {
        warnings.push(`يوجد ${discountedCount} طلب بها خصم — يُحفظ الخصم على الطلب ويُوزّع نسبيًا على الكميات المسلّمة`)
      }

      const isMulti = successfulFiles > 1
      setMultiFileImport(isMulti)
      setHeaders(isMulti ? [] : firstHeaders)
      setRawRows(isMulti ? [] : firstRows)
      setMapping(isMulti ? (firstNeedsManualMapping ? null : firstMapping) : firstMapping)
      setFallbackPrefix(firstFallbackPrefix)
      setParseWarnings(warnings)
      resolveOrders(deduped, detectedType ?? invoiceType)
      setStep(2)
    } finally {
      setParsing(false)
    }
  }

  const resolveOrders = (parsed: ParsedOrder[], fallbackType: InvoiceType = invoiceType) => {
    // Use the ref so async flows (parse/extract awaiting network) see the latest default.
    const fallbackRep = defaultDeliveryRepIdRef.current || ''
    const resolved: OrderResolution[] = parsed.map((order, idx) => {
      const customerMatch = matchCustomer(order, customers, platform)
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
      const inferredType: InvoiceType = order.paymentHint === 'cash' ? 'cash' : order.paymentHint === 'credit' ? 'credit' : fallbackType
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
        discountAmount: Math.max(0, Number(order.discountAmount) || 0),
        customerBalance: order.customerBalance,
        paymentHint: order.paymentHint,
        notes: String(order.notes || '').trim(),
        dueDate: String(order.dueDate || '').trim(),
        downPayment: Math.max(0, Number(order.downPayment) || 0),
        invoiceType: inferredType,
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
    attachHeaderMetadata(rebuilt, rawRows, next)
    resolveOrders(rebuilt, invoiceType)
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
    // Alias learning is deferred to a successful postBatch (see below) so a
    // tentative pick that is later cancelled never becomes a learned alias.
    patchLine(orderKey, lineIdx, { productId, matchType: 'manual' })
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

  // ─── Derived summary ──────────────────────────────────────────────────────────
  const isOutOfStockLine = useCallback((line: LineResolution): boolean => {
    if (!line.productId) return false
    const onHand = stockByProductId.get(line.productId)
    return onHand !== undefined && onHand <= 0
  }, [stockByProductId])

  const postableLines = useCallback(
    (order: OrderResolution) => order.lines.filter((l) => l.productId),
    []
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

  // Duplicate status is derived live from the key set (which may finish
  // loading after resolveOrders ran), not frozen from parse time.
  const isDuplicateNow = useCallback(
    (o: OrderResolution) => o.duplicate || existingOrderKeys.has(`${platform}:${o.externalOrderId}`),
    [existingOrderKeys, platform]
  )

  const hasValidDeliveryRep = useCallback(
    (o: OrderResolution) => !!o.repId && deliveryRepIds.has(o.repId),
    [deliveryRepIds]
  )

  const summary = (() => {
    let ready = 0
    let needsMapping = 0
    let invalid = 0
    let duplicate = 0
    for (const o of orders) {
      if (isDuplicateNow(o)) { duplicate += 1; continue }
      const postable = postableLines(o)
      const allPostableMapped = postable.length > 0 && postable.every((l) => l.productId)
      const hasUnmappedNonZero = o.lines.some((l) => !l.productId && !isOutOfStockLine(l))
      const customerReady = !!o.customerId || o.autoCreateCustomer
      const valuesValid = orderValuesValid(o)
      if (hasUnmappedNonZero || postable.length === 0) needsMapping += 1
      else if (!valuesValid) invalid += 1
      if (o.include && allPostableMapped && !hasUnmappedNonZero && valuesValid && customerReady && hasValidDeliveryRep(o)) ready += 1
    }
    return { total: orders.length, ready, needsMapping, invalid, duplicate }
  })()

  const readyOrders = orders.filter((o) => {
    if (isDuplicateNow(o) || !o.include || !hasValidDeliveryRep(o)) return false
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
    // Never post on an unverified duplicate set (keys loading/error = unknown),
    // nor while delivery-rep settings are loading/errored (prevents non-delivery rep prefill).
    if (posting || keysLoading || keysError || deliveryRepsLoading || deliveryRepsError || readyOrders.length === 0) return
    // Re-verify duplicates against a fresh key read before posting anything.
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
              phone: order.phone,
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

        const rawLines = postableLines(order).map((l) => {
          const product = productById.get(l.productId)
          return {
            product_id: l.productId,
            ordered_qty: Number(l.qty) || 0,
            unit_price: Number(l.unitPrice) || 0,
            sold_unit_type: l.soldUnitType,
            unit_label: lineUnitLabel(product, l.soldUnitType) || null,
            conversion_factor: lineConversion(product, l.soldUnitType),
          }
        })
        const { lines } = mergeMarketplaceOrderLines(rawLines)
        if (lines.length === 0) throw new Error('لا توجد أصناف صالحة في هذا الطلب')

        const ownerId = await getTenantId()
        const discountAmount = Math.max(0, Number(order.discountAmount) || 0)
        const gross = lines.reduce((sum, line) => sum + line.ordered_qty * line.unit_price, 0)
        const netAmount = Math.max(0, Math.round((gross - discountAmount) * 100) / 100)
        // A down payment already collected by the platform is carried as the
        // app-settled part of the split for BOTH cash and credit orders; the
        // driver's cash is entered at outcome.
        const downPayment = Math.min(netAmount, Math.max(0, Number(order.downPayment) || 0))
        const importedNotes = String(order.notes || '').trim()
        const notes = [`استيراد ${platform === 'cartona' ? 'كرتونة' : 'مكسب'}`, importedNotes].filter(Boolean).join(' — ')

        // The order starts in `confirming`; stock, invoices and custody are only
        // created by the lifecycle RPCs when the truck is loaded/posted.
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
          .insert(lines.map((line) => ({ ...line, owner_id: ownerId, order_id: orderId })))
        if (linesError) {
          // Never leave a header without lines behind.
          const { error: cleanupError } = await supabase
            .from('marketplace_orders')
            .delete()
            .eq('id', orderId)
          if (cleanupError) {
            console.warn('فشل تنظيف رأس الطلب بعد فشل حفظ الأصناف:', cleanupError.message)
          }
          throw linesError
        }
        saved += 1

        // Learn aliases for every successfully imported order (best-effort).
        for (const resolutionLine of order.lines) {
          if (resolutionLine.productId && resolutionLine.matchType !== 'exact') {
            await persistAlias(platform, resolutionLine.externalName, resolutionLine.productId, resolutionLine.soldUnitType)
          }
        }
      } catch (e) {
        failed += 1
        errors.push({
          externalOrderId: order.externalOrderId,
          message: (e as Error).message || 'خطأ غير معروف',
        })
        // Never leave an orphan customer behind when its order failed.
        if (createdCustomerId) {
          if (createdCustomerKey) customerCache.delete(createdCustomerKey)
          const { error: customerCleanupError } = await supabase
            .from('customers')
            .delete()
            .eq('id', createdCustomerId)
          if (customerCleanupError) {
            console.warn('فشل حذف العميل المؤقت بعد فشل حفظ الطلب:', customerCleanupError.message)
          }
        }
      }
      setProgress({ done: i + 1, total: readyOrders.length })
    }

    setPosting(false)
    setResult({ saved, failed, errors })
    setStep(3)
    if (saved > 0) {
      // Refresh the lifecycle board and the duplicate-key set immediately so
      // the new orders appear and a same-session re-upload is flagged.
      void queryClient.invalidateQueries({ queryKey: ['marketplace-orders'] })
      void queryClient.invalidateQueries({ queryKey: ['imported-external-order-keys'] })
      onSaved(`تم استيراد ${saved} طلب إلى مرحلة التأكيد${failed ? ` — فشل ${failed}` : ''}`)
    }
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
    customerBalance?: number
    paymentHint?: PaymentHint
    notes: string
    dueDate: string
    downPayment: number
    invoiceType: InvoiceType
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
            تم حفظ <span className="num text-emerald-700">{result.saved}</span> طلب في مرحلة التأكيد بنجاح
            {result.failed > 0 && <> — تعذّر حفظ <span className="num text-rose-600">{result.failed}</span></>}
          </p>
          <p className="text-xs text-slate-500">ستظهر الطلبات في «مبيعات المنصات ← دورة الطلبات» (للمدير) لبدء التحميل والتسليم. لم تُمس المخزون أو الفواتير بعد.</p>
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
      subtitle="استورد ملف إكسل/CSV من كرتونة أو مكسب، راجع الربط، ثم احفظ الطلبات في مرحلة التأكيد لبدء دورة التسليم."
      size="full"
      onClose={posting || parsing ? () => {} : onClose}
      footer={
        <div className="flex w-full flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="text-xs font-bold text-slate-600">
            {step === 2 && (
              <span>جاهز للحفظ: <span className="num font-extrabold text-emerald-700">{readyOrders.length}</span></span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onClose} disabled={posting || parsing} className="app-btn app-btn-ghost px-4 text-xs">إلغاء</button>
            {step === 2 && (
              <button type="button" onClick={() => setStep(1)} disabled={posting} className="app-btn app-btn-ghost px-4 text-xs">رجوع</button>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={postBatch}
                disabled={posting || keysLoading || keysError || deliveryRepsLoading || deliveryRepsError || readyOrders.length === 0}
                className="app-btn app-btn-primary px-5 text-xs font-bold"
              >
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
                          : `حفظ الطلبات المحددة (${readyOrders.length})`}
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
        <span>3. الحفظ</span>
      </div>

      {parseWarnings.length > 0 && step !== 1 && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs font-bold text-amber-800 space-y-1">
          <p>ملاحظات الاستيراد:</p>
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
              disabled={parsing}
              className="hidden"
              onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length > 0) void handleFiles(files); e.currentTarget.value = '' }}
            />
            <button type="button" onClick={() => inputRef.current?.click()} disabled={parsing} className="app-btn app-btn-primary px-5 text-xs font-bold">
              {parsing ? 'جارٍ قراءة الملف...' : 'اختيار ملف'}
            </button>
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
              ['جاهز للحفظ', summary.ready, 'text-emerald-700'],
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
                        checked={order.include && !isDuplicateNow(order)}
                        disabled={isDuplicateNow(order)}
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
                      {isDuplicateNow(order) && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">مكرر سابقاً</span>
                      )}
                      {!isDuplicateNow(order) && order.lines.length === 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200 text-[10px] font-bold">بدون أصناف</span>
                      )}
                      {!order.lines.every((l) => l.productId || isOutOfStockLine(l)) && !isDuplicateNow(order) && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200 text-[10px] font-bold">يحتاج ربط صنف</span>
                      )}
                      {!isDuplicateNow(order) && order.lines.length > 0 && order.lines.every((l) => l.productId || isOutOfStockLine(l)) && !orderValuesValid(order) && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold">بيانات غير صالحة</span>
                      )}
                      {!isDuplicateNow(order) && !hasValidDeliveryRep(order) && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold">بدون مندوب توصيل</span>
                      )}
                      {(() => {
                        const dupCount = countDuplicateMarketplaceLines(postableLines(order))
                        return dupCount > 0 ? (
                          <span
                            className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200 text-[10px] font-bold"
                            title="توجد أسطر مربوطة بنفس الصنف ونفس نوع الوحدة؛ سيتم دمج كمياتها وحساب متوسط السعر تلقائياً عند الحفظ"
                          >
                            سيُدمج {dupCount} سطر مكرر
                          </span>
                        ) : null
                      })()}
                      {order.discountAmount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-700 border border-orange-200 text-[10px] font-bold">
                          خصم {formatMoney(order.discountAmount)}
                        </span>
                      )}
                      {order.customerBalance !== undefined && (
                        <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 border border-sky-200 text-[10px] font-bold">
                          رصيد سابق {formatMoney(order.customerBalance)}
                        </span>
                      )}
                      {order.paymentHint && order.paymentHint !== 'unknown' && (
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${order.invoiceType === 'cash' ? 'bg-emerald-100 text-emerald-700 border-emerald-200' : 'bg-violet-100 text-violet-700 border-violet-200'}`} title="النوع المقترح من الملف">
                          {order.invoiceType === 'cash' ? 'نوع الطلب: نقدي' : 'نوع الطلب: آجل'}
                        </span>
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
                          {order.autoCreateCustomer && !order.customerId ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs text-slate-700">
                                {order.customerName || 'عميل جديد'}
                                {order.phone ? <span dir="ltr" className="text-slate-400 ms-1">({order.phone})</span> : null}
                              </span>
                              <button
                                type="button"
                                className="text-[11px] font-bold text-[var(--primary)] underline"
                                onClick={() => patchOrder(order.key, { autoCreateCustomer: false })}
                              >
                                اختيار يدوي
                              </button>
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
                          <SearchableSelect
                            options={deliveryRepOptions}
                            value={order.repId}
                            onChange={(id) => patchOrder(order.key, { repId: id })}
                            disabled={repSelectDisabled}
                            placeholder="اختر مندوب التوصيل"
                            searchPlaceholder="ابحث عن مندوب توصيل..."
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
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">نوع الفاتورة</label>
                          <select
                            className="app-input text-xs"
                            value={order.invoiceType}
                            onChange={(e) => {
                              const nextType = e.target.value as InvoiceType
                              patchOrder(order.key, {
                                invoiceType: nextType,
                                // Due date only applies to credit orders; the down
                                // payment (platform-settled part) applies to both.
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
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">ملاحظات الفاتورة</label>
                          <input type="text" value={order.notes} onChange={(e) => patchOrder(order.key, { notes: e.target.value })} className="app-input text-xs" placeholder="ملاحظات / بيان..." />
                        </div>
                      </div>

                      <div className="space-y-2">
                        {order.lines.map((line, lineIdx) => {
                          const outOfStock = isOutOfStockLine(line)
                          const product = productById.get(line.productId)
                          return (
                            <div key={`${order.key}-${lineIdx}`} className={`rounded-lg border p-2.5 space-y-2 ${outOfStock ? 'border-rose-200 bg-rose-50/40 opacity-80' : 'border-slate-200 bg-slate-50/50'}`}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs text-slate-600 truncate">من الملف: {line.externalName}</span>
                                <div className="flex items-center gap-2">
                                  {outOfStock && <span className="text-[10px] font-bold text-rose-600">رصيد المخزون 0 — يُحمّل عند التوفير</span>}
                                  {!outOfStock && line.matchType === 'exact' && <span className="text-[10px] font-bold text-emerald-600">مطابق تلقائيًا</span>}
                                  {!outOfStock && line.matchType === 'suggested' && <span className="text-[10px] font-bold text-blue-600">مقترح — أكّد الاختيار</span>}
                                  {!outOfStock && line.matchType === 'none' && <span className="text-[10px] font-bold text-amber-600">يحتاج ربط</span>}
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
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-500 mb-1">الكمية</label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    className="app-input num text-sm !py-1.5"
                                    dir="ltr"
                                    value={line.qty}
                                    onChange={(e) => patchLine(order.key, lineIdx, { qty: Number(e.target.value) })}
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-500 mb-1">السعر</label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    className="app-input num text-sm !py-1.5"
                                    dir="ltr"
                                    value={line.unitPrice}
                                    onChange={(e) => patchLine(order.key, lineIdx, { unitPrice: Number(e.target.value) })}
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <label className="block text-[10px] font-bold text-slate-500 mb-1">نوع البيع</label>
                                  <div className="flex gap-1">
                                    {(['package', 'unit'] as SoldUnitType[]).map((u) => (
                                      <button
                                        key={u}
                                        type="button"
                                        onClick={() => {
                                          patchLine(order.key, lineIdx, { soldUnitType: u })
                                          if (line.productId) void persistAlias(platform, line.externalName, line.productId, u)
                                        }}
                                        className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-bold transition-colors ${
                                          line.soldUnitType === u
                                            ? 'bg-[var(--primary)] text-white border-[var(--primary)]'
                                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                        }`}
                                      >
                                        {u === 'package' ? 'باكتة' : 'قطعة'}
                                      </button>
                                    ))}
                                  </div>
                                  {product && (
                                    <div className="mt-1 text-[10px] text-slate-400">
                                      {line.soldUnitType === 'package' ? (product.package_unit || 'باكتة') : (product.unit || 'وحدة')}
                                    </div>
                                  )}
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