import { useMemo, useRef, useState } from 'react'
import Modal from '@/shared/ui/Modal'
import PageHeader from '@/shared/ui/PageHeader'
import ResponsiveDataView from '@/shared/ui/ResponsiveDataView'
import { addDays, formatMoney, formatNumber, getTodayISO } from '@/shared/lib/format'
import { supabase } from '@/shared/lib/supabase'
import { useSettings } from '@/features/settings/useSettings'
import { useProducts } from '@/features/products/useProducts'
import { useEmployees } from '@/features/hr/useHr'
import { useCustomers } from '@/features/sales/useInvoices'
import {
  CANCELLED_STAGE,
  ORDER_STAGES,
  ORDER_STAGE_HINTS,
  ORDER_STAGE_LABELS,
  formatPrepRef,
  orderDisplayTotal,
  useAssignOrderDriver,
  useAssignOrdersToLoading,
  useCancelMarketplaceOrder,
  useConfirmMarketplaceOrders,
  useCreateManagerCashHandover,
  useCreateMarketplacePickWave,
  useDeleteMarketplaceOrder,
  useMarketplaceCashHandovers,
  useMarketplaceOrders,
  useMarketplacePickWaves,
  usePostCustodyOrders,
  useQuickUpdateCustomerPhone,
  useRecordDeliveryOutcome,
  useRecordMarketplaceOrderCall,
  useReorderLoadingOrders,
  useRepCustodyBalances,
  useRescheduleMarketplaceOrder,
  useStartOrdersDelivery,
  type MarketplaceOrder,
  type OrderStageWithCancelled,
} from '@/features/sales/useOrderLifecycle'
import DeliveryOutcomeModal from '@/features/sales/DeliveryOutcomeModal'
import MarketplaceOrderDetailsModal, {
  type MarketplaceOrderCustomerInfo,
} from '@/features/sales/MarketplaceOrderDetailsModal'
import PostDispatchInvoicePrintPrompt from '@/features/sales/PostDispatchInvoicePrintPrompt'
import { printLoadingSheet, printSplitLoadingSheets, type LoadingSheetOrder } from '@/features/sales/loadingSheetPrint'
import { printPickWaveSheet, type PickWaveSheetLine } from '@/features/sales/pickWaveSheetPrint'
import { printReturnSettlement } from '@/features/sales/returnSettlementPrint'
import { printAllCustodyReport, printSafeHandover } from '@/features/sales/safeHandoverPrint'
import { platformLabel, platformMatches, type PlatformFilter } from '@/features/sales/platforms'
import { HIGH_CUSTODY_THRESHOLD } from '@/shared/lib/stockThresholds'
import {
  resolveDeliveryReps,
  usePlatformDeliveryRepSettings,
  usePlatformSalesSettings,
} from '@/features/sales/usePlatformSettings'

const RESCHEDULED_TAB = 'rescheduled' as const
type BoardTab = OrderStageWithCancelled | typeof RESCHEDULED_TAB
const ALL_TABS: BoardTab[] = [...ORDER_STAGES, RESCHEDULED_TAB, CANCELLED_STAGE]

const stageBadgeClass: Record<OrderStageWithCancelled, string> = {
  confirming: 'bg-amber-50 text-amber-800 border-amber-200',
  preparing: 'bg-slate-100 text-slate-700 border-slate-200',
  loading: 'bg-sky-50 text-sky-800 border-sky-200',
  delivery: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  outcome: 'bg-orange-50 text-orange-800 border-orange-200',
  in_custody: 'bg-violet-50 text-violet-800 border-violet-200',
  posted: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  cancelled: 'bg-rose-50 text-rose-800 border-rose-200',
}

const CALL_STATUS_LABELS: Record<string, string> = {
  pending: 'لم يتم الاتصال',
  answered: 'تم الرد',
  no_answer: 'لا رد',
  scheduled: 'موعد لاحق',
}

const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('ar-EG') : '-'
const sheetDir = () => (document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl')

function StageBadge({ stage }: { stage: OrderStageWithCancelled }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${stageBadgeClass[stage]}`}>
      {ORDER_STAGE_LABELS[stage]}
    </span>
  )
}

function GripIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="9" cy="6" r="1.6" />
      <circle cx="15" cy="6" r="1.6" />
      <circle cx="9" cy="12" r="1.6" />
      <circle cx="15" cy="12" r="1.6" />
      <circle cx="9" cy="18" r="1.6" />
      <circle cx="15" cy="18" r="1.6" />
    </svg>
  )
}

function PhoneIcon() {
  return (
    <svg className="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92Z" />
    </svg>
  )
}

interface LoadingRepGroup {
  key: string
  repId: string | null
  label: string
  rows: MarketplaceOrder[]
}

function sortByLoadingSequence(a: MarketplaceOrder, b: MarketplaceOrder): number {
  const seqA = typeof a.loading_sequence === 'number' && a.loading_sequence > 0 ? a.loading_sequence : Number.MAX_SAFE_INTEGER
  const seqB = typeof b.loading_sequence === 'number' && b.loading_sequence > 0 ? b.loading_sequence : Number.MAX_SAFE_INTEGER
  if (seqA !== seqB) return seqA - seqB
  const timeA = a.assigned_at || a.created_at || ''
  const timeB = b.assigned_at || b.created_at || ''
  if (timeA !== timeB) return timeA.localeCompare(timeB)
  return a.id.localeCompare(b.id)
}

/** Splits loading orders into one group per delivery rep (car), in a stable rep order. */
function groupOrdersByRep(
  rows: MarketplaceOrder[],
  reps: { id: string }[],
  repName: (id: string | null) => string
): LoadingRepGroup[] {
  const byKey = new Map<string, MarketplaceOrder[]>()
  for (const row of rows) {
    const key = row.rep_id || ''
    byKey.set(key, [...(byKey.get(key) || []), row])
  }
  const repRank = new Map(reps.map((rep, idx) => [rep.id, idx]))
  const keys = [...byKey.keys()].sort((a, b) => {
    if (a === '') return 1
    if (b === '') return -1
    const rankA = repRank.get(a) ?? Number.MAX_SAFE_INTEGER
    const rankB = repRank.get(b) ?? Number.MAX_SAFE_INTEGER
    if (rankA !== rankB) return rankA - rankB
    return repName(a).localeCompare(repName(b), 'ar')
  })
  return keys.map((key) => ({
    key,
    repId: key || null,
    label: key ? repName(key) : 'بدون مندوب',
    rows: byKey.get(key) || [],
  }))
}

export default function OrderLifecycleBoardTab({
  repFilter,
  reps,
  showToast,
  embedded = false,
  platformFilter = 'all',
}: {
  repFilter: string
  reps: { id: string; name: string }[]
  showToast: (message: string) => void
  embedded?: boolean
  platformFilter?: PlatformFilter
}) {
  const { data: orders = [], isLoading, error } = useMarketplaceOrders()
  const { data: prepSheets = [] } = useMarketplacePickWaves()
  const { data: handovers = [] } = useMarketplaceCashHandovers()
  const { data: products = [] } = useProducts()
  const { data: employees = [] } = useEmployees()
  const { data: customers = [] } = useCustomers()
  const { data: settings } = useSettings()
  const { data: custodyBalances = [] } = useRepCustodyBalances()
  const { data: platformSettings } = usePlatformSalesSettings()
  const { data: deliveryRepSettings = [] } = usePlatformDeliveryRepSettings()

  const confirmOrders = useConfirmMarketplaceOrders()
  const cancelOrder = useCancelMarketplaceOrder()
  const deleteOrder = useDeleteMarketplaceOrder()
  const recordCall = useRecordMarketplaceOrderCall()
  const createPrepSheet = useCreateMarketplacePickWave()
  const createHandover = useCreateManagerCashHandover()
  const assignToLoading = useAssignOrdersToLoading()
  const assignOrderDriver = useAssignOrderDriver()
  const reorderLoading = useReorderLoadingOrders()
  const quickUpdatePhone = useQuickUpdateCustomerPhone()
  const startDelivery = useStartOrdersDelivery()
  const recordOutcome = useRecordDeliveryOutcome()
  const rescheduleOrderMutation = useRescheduleMarketplaceOrder()
  const postCustody = usePostCustodyOrders()

  const [activeStage, setActiveStage] = useState<BoardTab>('confirming')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [selectedPrepId, setSelectedPrepId] = useState('')
  const [handoverRepId, setHandoverRepId] = useState(repFilter !== 'all' ? repFilter : '')
  const [actorEmployeeId, setActorEmployeeId] = useState('')
  const [outcomeOrder, setOutcomeOrder] = useState<MarketplaceOrder | null>(null)
  const [rescheduleOrder, setRescheduleOrder] = useState<MarketplaceOrder | null>(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleReason, setRescheduleReason] = useState('')
  const [detailOrderId, setDetailOrderId] = useState<string | null>(null)
  const [dispatchedOrders, setDispatchedOrders] = useState<MarketplaceOrder[] | null>(null)
  const [editingPhoneOrderId, setEditingPhoneOrderId] = useState<string | null>(null)
  const [editingPhoneDraft, setEditingPhoneDraft] = useState('')
  const [loadingOrderOverride, setLoadingOrderOverride] = useState<string[] | null>(null)
  const [splitLoadingByRep, setSplitLoadingByRep] = useState(true)
  const [draggedOrderId, setDraggedOrderId] = useState<string | null>(null)
  const [dragOverOrderId, setDragOverOrderId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const justDraggedRef = useRef(false)

  // Keep rep pickers in sync with the global rep filter (render-adjust pattern).
  const [prevRepFilter, setPrevRepFilter] = useState(repFilter)
  if (repFilter !== prevRepFilter) {
    setPrevRepFilter(repFilter)
    const next = repFilter !== 'all' ? repFilter : ''
    setHandoverRepId(next)
  }

  // Clear selection when the parent platform filter changes.
  const [prevPlatformFilter, setPrevPlatformFilter] = useState(platformFilter)
  if (platformFilter !== prevPlatformFilter) {
    setPrevPlatformFilter(platformFilter)
    setSelected([])
  }

  const employeeId = actorEmployeeId || undefined
  const companyName = settings?.title || 'المؤسسة المصرية لتوزيع المواد الغذائية'
  const globalCustodyThreshold = Number(settings?.high_custody_threshold ?? HIGH_CUSTODY_THRESHOLD)

  const deliveryRepSettingById = useMemo(() => {
    const map = new Map<string, (typeof deliveryRepSettings)[number]>()
    for (const row of deliveryRepSettings) map.set(row.rep_id, row)
    return map
  }, [deliveryRepSettings])

  const effectiveCustodyLimitForRep = (repId: string): number => {
    const custom = deliveryRepSettingById.get(repId)?.custody_limit
    return custom !== null && custom !== undefined ? custom : globalCustodyThreshold
  }

  const getDriverOptionsForOrder = (order?: MarketplaceOrder) =>
    resolveDeliveryReps(reps, deliveryRepSettings, {
      platformFilter: order?.source_app === 'cartona' || order?.source_app === 'maxab'
        ? order.source_app
        : platformFilter,
      includeRepIds: order?.rep_id ? [order.rep_id] : [],
      globalCustodyThreshold,
    })

  const handoverRepOptions = useMemo(() => {
    const activeRepIds = orders
      .filter((order) => order.stage === 'in_custody' && order.rep_id)
      .map((order) => order.rep_id as string)
    return resolveDeliveryReps(reps, deliveryRepSettings, {
      platformFilter: 'all',
      includeRepIds: handoverRepId ? [...activeRepIds, handoverRepId] : activeRepIds,
      globalCustodyThreshold,
    })
  }, [reps, deliveryRepSettings, orders, handoverRepId, globalCustodyThreshold])

  const productById = useMemo(() => {
    const map = new Map<string, (typeof products)[number]>()
    for (const product of products) map.set(product.id, product)
    return map
  }, [products])

  const productNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const product of products) map.set(product.id, product.name_ar)
    return map
  }, [products])

  const customerById = useMemo(() => {
    const map = new Map<string, MarketplaceOrderCustomerInfo>()
    for (const customer of customers as MarketplaceOrderCustomerInfo[]) {
      map.set(customer.id, customer)
    }
    return map
  }, [customers])

  const customerName = useMemo(() => {
    return (id: string | null) => (id ? customerById.get(id)?.name || '-' : '-')
  }, [customerById])

  const customerPhone = useMemo(() => {
    return (id: string | null) => (id ? (customerById.get(id)?.phone || '').trim() : '')
  }, [customerById])

  const customerAddress = useMemo(() => {
    return (id: string | null) => {
      if (!id) return 'غير مسجل'
      const addr = (customerById.get(id)?.address || '').trim()
      return addr || 'غير مسجل'
    }
  }, [customerById])

  const repName = useMemo(() => {
    const map = new Map<string, string>()
    for (const rep of reps) map.set(rep.id, rep.name)
    return (id: string | null) => (id ? map.get(id) || '-' : '-')
  }, [reps])

  const ordersById = useMemo(() => {
    const map = new Map<string, MarketplaceOrder>()
    for (const order of orders) map.set(order.id, order)
    return map
  }, [orders])

  const recentPrepSheets = useMemo(
    () => [...prepSheets].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [prepSheets]
  )
  const recentHandovers = useMemo(
    () => [...handovers].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [handovers]
  )

  const today = getTodayISO()

  const scopedOrders = useMemo(
    () => orders.filter((order) => platformMatches(order.source_app, platformFilter)),
    [orders, platformFilter]
  )

  const counts = useMemo(() => {
    const base: Record<OrderStageWithCancelled, number> & { rescheduled: number } = {
      confirming: 0, preparing: 0, loading: 0, delivery: 0,
      outcome: 0, in_custody: 0, posted: 0, cancelled: 0, rescheduled: 0,
    }
    for (const order of scopedOrders) {
      if (repFilter !== 'all' && order.rep_id !== repFilter) continue
      if (order.stage === 'loading' && order.rescheduled_for && String(order.rescheduled_for) > today) {
        base.rescheduled += 1
        continue
      }
      base[order.stage] = (base[order.stage] || 0) + 1
    }
    return base
  }, [scopedOrders, repFilter, today])

  // Full ordered list of all loading orders (preserves persisted DB sequence
  // plus optimistic local reorder override).
  const allLoadingOrdersSorted = useMemo(() => {
    const base = orders.filter((order) => order.stage === 'loading').slice().sort(sortByLoadingSequence)
    if (!loadingOrderOverride || loadingOrderOverride.length === 0) return base
    const rank = new Map<string, number>()
    loadingOrderOverride.forEach((id, idx) => rank.set(id, idx))
    return base.slice().sort((a, b) => {
      const rankA = rank.has(a.id) ? (rank.get(a.id) as number) : Number.MAX_SAFE_INTEGER
      const rankB = rank.has(b.id) ? (rank.get(b.id) as number) : Number.MAX_SAFE_INTEGER
      if (rankA !== rankB) return rankA - rankB
      return sortByLoadingSequence(a, b)
    })
  }, [orders, loadingOrderOverride])

  const loadingSequenceById = useMemo(() => {
    const map = new Map<string, number>()
    allLoadingOrdersSorted.forEach((order, idx) => {
      map.set(order.id, idx + 1)
    })
    return map
  }, [allLoadingOrdersSorted])

  const stageRows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const filtered = scopedOrders.filter((order) => {
      if (repFilter !== 'all' && order.rep_id !== repFilter) return false
      if (activeStage === RESCHEDULED_TAB) {
        if (order.stage !== 'loading' || !order.rescheduled_for || String(order.rescheduled_for) <= today) return false
      } else {
        if (order.stage !== activeStage) return false
        if (activeStage === 'loading' && order.rescheduled_for && String(order.rescheduled_for) > today) return false
      }
      if (!needle) return true
      const haystack = [
        order.external_order_id,
        order.source_app,
        customerName(order.customer_id),
        customerPhone(order.customer_id),
        customerAddress(order.customer_id),
        repName(order.rep_id),
        order.call_note || '',
        order.reschedule_reason || '',
        order.rescheduled_for || '',
      ].join(' ').toLowerCase()
      return haystack.includes(needle)
    })
    if (activeStage === 'loading' || activeStage === RESCHEDULED_TAB) {
      return filtered.slice().sort((a, b) => {
        if (activeStage === RESCHEDULED_TAB) {
          const da = a.rescheduled_for || ''
          const db = b.rescheduled_for || ''
          if (da !== db) return da.localeCompare(db)
        }
        const seqA = loadingSequenceById.get(a.id) ?? Number.MAX_SAFE_INTEGER
        const seqB = loadingSequenceById.get(b.id) ?? Number.MAX_SAFE_INTEGER
        return seqA - seqB
      })
    }
    return filtered
  }, [scopedOrders, activeStage, repFilter, search, customerName, customerPhone, customerAddress, repName, loadingSequenceById, today])

  const selectedSet = useMemo(() => new Set(selected), [selected])
  const isSelected = (id: string) => selectedSet.has(id)
  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }
  const clearSelection = () => setSelected([])
  const changeStage = (stage: BoardTab) => {
    setActiveStage(stage)
    setEditingPhoneOrderId(null)
    clearSelection()
  }

  const selectedRows = useMemo(
    () => stageRows.filter((row) => selectedSet.has(row.id)),
    [stageRows, selectedSet]
  )
  const actionRows = selectedRows.length > 0 ? selectedRows : stageRows
  const actionable = activeStage !== 'posted' && activeStage !== RESCHEDULED_TAB
  const rowsClickable = activeStage === 'confirming' || activeStage === 'loading' || activeStage === RESCHEDULED_TAB
  const isLoadingTab = activeStage === 'loading'
  const isRescheduledTab = activeStage === RESCHEDULED_TAB
  const isConfirmingTab = activeStage === 'confirming'
  const splitActive = isLoadingTab && splitLoadingByRep

  const loadingGroups = useMemo(
    () => (splitActive ? groupOrdersByRep(stageRows, reps, repName) : []),
    [splitActive, stageRows, reps, repName]
  )

  const loadingSections = useMemo(
    () => (splitActive && loadingGroups.length > 0
      ? loadingGroups.map((group) => ({ key: group.key, label: group.label, rows: group.rows }))
      : [{ key: '__all__', label: '', rows: stageRows }]),
    [splitActive, loadingGroups, stageRows]
  )

  // Number each visible section 1..N independently (one sequence per car when split).
  const loadingDisplaySequenceById = useMemo(() => {
    const map = new Map<string, number>()
    for (const section of loadingSections) {
      section.rows.forEach((row, idx) => map.set(row.id, idx + 1))
    }
    return map
  }, [loadingSections])

  const toggleGroup = (rows: MarketplaceOrder[]) => {
    const ids = rows.map((row) => row.id)
    const allSelected = ids.length > 0 && ids.every((id) => selectedSet.has(id))
    setSelected((prev) => allSelected
      ? prev.filter((id) => !ids.includes(id))
      : [...new Set([...prev, ...ids])])
  }

  const openDetails = (order: MarketplaceOrder) => {
    if (!rowsClickable) return
    if (justDraggedRef.current) {
      justDraggedRef.current = false
      return
    }
    setDetailOrderId(order.id)
  }

  const persistLoadingOrder = (nextVisibleIds: string[]) => {
    const visibleSet = new Set(nextVisibleIds)
    const remainingIds = allLoadingOrdersSorted
      .map((order) => order.id)
      .filter((id) => !visibleSet.has(id))
    const fullOrderIds = [...nextVisibleIds, ...remainingIds]

    setLoadingOrderOverride(fullOrderIds)
    reorderLoading.mutate(fullOrderIds, {
      onSuccess: () => {
        showToast('تم حفظ ترتيب التحميل')
      },
      onError: (e) => {
        setLoadingOrderOverride(null)
        showToast(`تعذّر حفظ ترتيب التحميل: ${(e as Error).message}`)
      },
    })
  }

  // Reordering stays inside the active rep (car) group so each car keeps its own
  // sequence, while every other loading order (including filtered-out rows) keeps
  // its exact slot in the persisted global sequence.
  const persistGroupOrder = (nextGroupIds: string[]) => {
    const nextSet = new Set(nextGroupIds)
    const nextOrder = nextGroupIds.slice()
    const fullIds = allLoadingOrdersSorted.map((order) =>
      nextSet.has(order.id) ? (nextOrder.shift() as string) : order.id
    )
    persistLoadingOrder(fullIds)
  }

  const reorderByMove = (sourceId: string, targetId: string, groupRows: MarketplaceOrder[]) => {
    if (sourceId === targetId) return
    const ids = groupRows.map((row) => row.id)
    const fromIndex = ids.indexOf(sourceId)
    const toIndex = ids.indexOf(targetId)
    if (fromIndex < 0 || toIndex < 0) return
    const next = ids.slice()
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    persistGroupOrder(next)
  }

  const moveLoadingRowByOffset = (orderId: string, delta: -1 | 1, groupRows: MarketplaceOrder[]) => {
    const ids = groupRows.map((row) => row.id)
    const fromIndex = ids.indexOf(orderId)
    const toIndex = fromIndex + delta
    if (fromIndex < 0 || toIndex < 0 || toIndex >= ids.length) return
    const next = ids.slice()
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    persistGroupOrder(next)
  }

  const buildLoadingSheetOrders = (rows: MarketplaceOrder[]): LoadingSheetOrder[] =>
    rows.map((order, index) => ({
      sequenceNo: loadingDisplaySequenceById.get(order.id) ?? index + 1,
      sourceApp: order.source_app,
      externalOrderId: order.external_order_id,
      orderDate: formatDate(order.order_date),
      customerName: customerName(order.customer_id),
      customerPhone: customerPhone(order.customer_id),
      customerAddress: customerAddress(order.customer_id),
      repName: repName(order.rep_id),
      invoiceType: order.invoice_type,
      discountAmount: Number(order.discount_amount) || 0,
      total: Number(order.total_amount) || 0,
      notes: [order.call_note, order.notes].filter(Boolean).join(' — '),
      lines: order.lines.map((line) => ({
        productName: productNameById.get(line.product_id) || 'صنف',
        qty: Number(line.ordered_qty) || 0,
        unitLabel: line.unit_label
          || (line.sold_unit_type === 'package'
            ? productById.get(line.product_id)?.package_unit || ''
            : productById.get(line.product_id)?.unit || ''),
        unitPrice: Number(line.unit_price) || 0,
        total: (Number(line.ordered_qty) || 0) * (Number(line.unit_price) || 0),
      })),
    }))

  const buildPrepSheetLines = (rows: MarketplaceOrder[]): PickWaveSheetLine[] =>
    rows.flatMap((order) =>
      order.lines.map((line) => ({
        productName: productNameById.get(line.product_id) || 'صنف',
        qty: Number(line.ordered_qty) || 0,
        unitLabel: line.unit_label
          || (line.sold_unit_type === 'package'
            ? productById.get(line.product_id)?.package_unit || ''
            : productById.get(line.product_id)?.unit || ''),
        externalOrderId: order.external_order_id,
        customerName: customerName(order.customer_id),
      }))
    )

  const handlePrintError = (e: unknown) => showToast((e as Error).message)

  const runPrintLoading = async (overrideRows?: MarketplaceOrder[]) => {
    const baseRows = overrideRows ?? actionRows
    const rows = baseRows.slice().sort((a, b) => {
      const seqA = loadingDisplaySequenceById.get(a.id) ?? Number.MAX_SAFE_INTEGER
      const seqB = loadingDisplaySequenceById.get(b.id) ?? Number.MAX_SAFE_INTEGER
      if (seqA !== seqB) return seqA - seqB
      return sortByLoadingSequence(a, b)
    })
    if (rows.length === 0) {
      showToast('لا توجد طلبات لطباعة إذن التحميل')
      return
    }
    try {
      const date = new Date().toLocaleDateString('ar-EG')
      const dir = sheetDir()
      if (splitActive) {
        // One independent loading-permit batch per delivery rep (car), numbered 1..N per car.
        const groups = groupOrdersByRep(rows, reps, repName)
        const printed = await printSplitLoadingSheets(
          groups.map((group) => ({
            companyName,
            date,
            repName: group.label,
            orders: buildLoadingSheetOrders(
              group.rows.slice().sort((a, b) =>
                (loadingDisplaySequenceById.get(a.id) ?? Number.MAX_SAFE_INTEGER)
                - (loadingDisplaySequenceById.get(b.id) ?? Number.MAX_SAFE_INTEGER)
              )
            ).map((sheetOrder, idx) => ({ ...sheetOrder, sequenceNo: idx + 1 })),
            dir,
          }))
        )
        if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
      } else {
        const distinctReps = new Set(rows.map((row) => row.rep_id))
        const sheetRep = distinctReps.size === 1 ? repName(rows[0].rep_id) : 'أكثر من مندوب'
        const printed = await printLoadingSheet({
          companyName,
          date,
          repName: sheetRep,
          orders: buildLoadingSheetOrders(rows).map((sheetOrder, idx) => ({ ...sheetOrder, sequenceNo: idx + 1 })),
          dir,
        })
        if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
      }
    } catch (e) {
      handlePrintError(e)
    }
  }

  const runPrintPrepSheet = async (overrideRows?: MarketplaceOrder[], prepRef?: string) => {
    const rows = (overrideRows ?? actionRows).filter((row) => row.stage !== 'cancelled')
    if (rows.length === 0) {
      showToast('لا توجد طلبات لطباعة إذن تحضير')
      return
    }
    const distinctReps = new Set(rows.map((row) => row.rep_id))
    const sheetRep = distinctReps.size === 1 ? repName(rows[0].rep_id) : 'أكثر من مندوب'
    try {
      const fallbackPrepId = rows.find((row) => row.pick_wave_id)?.pick_wave_id
      const fallbackPrepRef = fallbackPrepId
        ? prepSheets.find((sheet) => sheet.id === fallbackPrepId)?.wave_no || ''
        : ''
      const printed = await printPickWaveSheet({
        companyName,
        waveNo: prepRef || fallbackPrepRef || '-',
        date: new Date().toLocaleDateString('ar-EG'),
        repName: sheetRep,
        lines: buildPrepSheetLines(rows),
        dir: sheetDir(),
      })
      if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
    } catch (e) {
      handlePrintError(e)
    }
  }

  const runPrintReturnSettlement = async (overrideRows?: MarketplaceOrder[]) => {
    const rows = overrideRows ?? actionRows
    if (rows.length === 0) {
      showToast('لا توجد طلبات لطباعة تسوية المرتجعات')
      return
    }
    const distinctReps = new Set(rows.map((row) => row.rep_id))
    const sheetRep = distinctReps.size === 1 ? repName(rows[0].rep_id) : 'أكثر من مندوب'
    try {
      const printed = await printReturnSettlement({
        companyName,
        date: new Date().toLocaleDateString('ar-EG'),
        repName: sheetRep,
        orders: rows,
        productNameById,
        dir: sheetDir(),
      })
      if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
    } catch (e) {
      handlePrintError(e)
    }
  }

  const runPrintSafeHandover = async (overrideRows?: MarketplaceOrder[], handoverNo?: string) => {
    const rows = overrideRows ?? actionRows
    if (rows.length === 0) {
      showToast('لا توجد طلبات لطباعة إذن تسليم النقدية')
      return
    }
    const distinctReps = new Set(rows.map((row) => row.rep_id))
    const sheetRep = distinctReps.size === 1 ? repName(rows[0].rep_id) : 'أكثر من مندوب'
    try {
      const printed = await printSafeHandover({
        companyName,
        handoverNo: handoverNo || '-',
        date: new Date().toLocaleDateString('ar-EG'),
        repName: sheetRep,
        totalCash: rows.reduce((sum, row) => sum + (Number(row.driver_cash_amount) || 0), 0),
        orders: rows.map((row) => ({
          externalOrderId: row.external_order_id,
          sourceApp: row.source_app,
          driverCash: Number(row.driver_cash_amount) || 0,
          appSettled: Number(row.app_settled_amount) || 0,
        })),
        dir: sheetDir(),
      })
      if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
    } catch (e) {
      handlePrintError(e)
    }
  }

  const runPrintAllCustody = async () => {
    if (stageRows.length === 0) {
      showToast('لا توجد طلبات في العهدة للطباعة')
      return
    }
    try {
      const printed = await printAllCustodyReport({
        companyName,
        date: new Date().toLocaleDateString('ar-EG'),
        orders: stageRows.map((row) => ({
          repId: row.rep_id,
          repName: row.rep_id ? repName(row.rep_id) : 'بدون مندوب',
          sourceApp: row.source_app,
          externalOrderId: row.external_order_id,
          customerName: customerName(row.customer_id),
          driverCash: Number(row.driver_cash_amount) || 0,
          appSettled: Number(row.app_settled_amount) || 0,
          credit: Number(row.credit_amount) || 0,
          handedOver: Boolean(row.cash_handover_id),
        })),
        dir: sheetDir(),
      })
      if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
    } catch (e) {
      handlePrintError(e)
    }
  }

  const runConfirm = () => {
    const rows = actionRows
    if (rows.length === 0) {
      showToast('لا توجد طلبات لتأكيدها')
      return
    }
    if (platformSettings?.require_call_before_confirm) {
      const uncalled = rows.filter((row) => row.call_status !== 'answered')
      if (uncalled.length > 0 && !confirm(`يوجد ${uncalled.length} طلب لم تُسجّل له مكالمة «تم الرد». متابعة التأكيد على أي حال؟`)) {
        return
      }
    }
    confirmOrders.mutate(
      { orderIds: rows.map((row) => row.id), employeeId },
      {
        onSuccess: (count) => {
          showToast(`تم تأكيد ${count} طلب وبدء التجهيز`)
          clearSelection()
          changeStage('preparing')
        },
        onError: (e) => showToast((e as Error).message),
      }
    )
  }

  const runCancel = async (rows: MarketplaceOrder[]) => {
    if (rows.length === 0) {
      showToast('حدد الطلبات المراد إلغاءها أولاً')
      return
    }
    const reason = rows.length === 1
      ? (window.prompt(`سبب إلغاء الطلب ${rows[0].external_order_id} (اختياري):`) ?? null)
      : (window.prompt(`سبب إلغاء ${rows.length} طلب (اختياري):`) ?? null)
    if (reason === null) return
    setBusy(true)
    let done = 0
    const failures: string[] = []
    for (const row of rows) {
      try {
        await cancelOrder.mutateAsync({ orderId: row.id, reason, employeeId })
        done += 1
      } catch (e) {
        failures.push(`${row.external_order_id}: ${(e as Error).message}`)
      }
    }
    setBusy(false)
    if (failures.length > 0) showToast(`أُلغي ${done} طلب — فشل ${failures.length} (${failures[0]})`)
    else showToast(`تم إلغاء ${done} طلب`)
  }

  const runDelete = async (rows: MarketplaceOrder[]) => {
    if (rows.length === 0) {
      showToast('حدد الطلبات المراد حذفها أولاً')
      return
    }
    const label = rows.length === 1
      ? `الطلب ${rows[0].external_order_id}`
      : `${rows.length} طلبات`
    if (!confirm(`حذف ${label} نهائياً؟ سيُحذف معه سجل الأصناف وحركات المخزون المرتبطة بالطلب (إن وجدت).`)) return
    setBusy(true)
    let done = 0
    const failures: string[] = []
    for (const row of rows) {
      try {
        await deleteOrder.mutateAsync(row.id)
        done += 1
      } catch (e) {
        failures.push(`${row.external_order_id}: ${(e as Error).message}`)
      }
    }
    setBusy(false)
    if (failures.length > 0) showToast(`تم حذف ${done} طلب — فشل ${failures.length} (${failures[0]})`)
    else showToast(`تم حذف ${done} طلب نهائياً`)
  }

  const runCreatePrepSheet = async () => {
    // Prevent already-prepared orders from being added twice to a new preparation sheet.
    const rows = actionRows.filter((row) => !row.pick_wave_id)
    if (rows.length === 0) {
      showToast('لا توجد طلبات غير مضافة لإذن تحضير سابق')
      return
    }
    // A preparation sheet belongs to a single platform; split mixed selections per app.
    const groups = new Map<string, MarketplaceOrder[]>()
    for (const row of rows) {
      const app = row.source_app === 'maxab' ? 'maxab' : 'cartona'
      groups.set(app, [...(groups.get(app) || []), row])
    }
    setBusy(true)
    let created = 0
    const failures: string[] = []
    for (const [sourceApp, groupRows] of groups) {
      try {
        await createPrepSheet.mutateAsync({
          sourceApp,
          waveDate: new Date().toISOString().slice(0, 10),
          routeName: '',
          repId: repFilter !== 'all' ? repFilter : null,
          orderIds: groupRows.map((row) => row.id),
          employeeId,
        })
        created += groupRows.length
      } catch (e) {
        failures.push(`${sourceApp}: ${(e as Error).message}`)
      }
    }
    setBusy(false)
    if (failures.length > 0) showToast(`تم إنشاء أذون تحضير لـ ${created} طلب — فشل ${failures.length} (${failures[0]})`)
    else showToast(`تم إنشاء ${groups.size} إذن تحضير لـ ${created} طلب`)
  }

  const runAssign = () => {
    const rows = selectedRows
    if (rows.length === 0) {
      showToast('حدد الطلبات المراد تحميلها أولاً')
      return
    }
    assignToLoading.mutate(
      {
        orderIds: rows.map((row) => row.id),
        repId: repFilter !== 'all' ? repFilter : null,
        waveId: selectedPrepId || null,
        employeeId,
      },
      {
        onSuccess: (count) => {
          showToast(`تم تحميل ${count} طلب على السيارة`)
          clearSelection()
          changeStage('loading')
        },
        onError: (e) => showToast((e as Error).message),
      }
    )
  }

  const runStartDelivery = (overrideRows?: MarketplaceOrder[], stayOnLoading = false) => {
    const rows = overrideRows ?? actionRows
    if (rows.length === 0) {
      showToast('لا توجد طلبات لبدء تسليمها')
      return
    }
    if (platformSettings?.require_driver_before_delivery) {
      const missingDriver = rows.filter((row) => !row.rep_id)
      if (missingDriver.length > 0) {
        showToast(`لا يمكن بدء التسليم: يوجد ${missingDriver.length} طلب بدون مندوب/سائق معيّن`)
        return
      }
    }
    if ((overrideRows || selectedRows.length === 0)
      && !confirm(`بدء تسليم ${rows.length} طلب وخصم كمياتها من المخزون؟`)) return
    const dispatchedSnapshot = rows.slice()
    const startedIds = new Set(dispatchedSnapshot.map((row) => row.id))
    startDelivery.mutate(
      { orderIds: [...startedIds], employeeId },
      {
        onSuccess: (count) => {
          showToast(`بدأ تسليم ${count} طلب — تم خصم الكميات من المخزون`)
          setSelected((prev) => prev.filter((id) => !startedIds.has(id)))
          setDispatchedOrders(dispatchedSnapshot)
          if (!stayOnLoading) changeStage('delivery')
        },
        onError: (e) => showToast((e as Error).message),
      }
    )
  }

  const handoverOrders = async (rows: MarketplaceOrder[]) => {
    if (rows.length === 0) {
      showToast('حدد الطلبات التي تم استلام نقديتها')
      return
    }
    setBusy(true)
    let done = 0
    const succeededIds: string[] = []
    const failures: { id: string; message: string }[] = []
    for (const row of rows) {
      try {
        await recordOutcome.mutateAsync({ orderId: row.id, lines: [], employeeId })
        done += 1
        succeededIds.push(row.id)
      } catch (e) {
        failures.push({ id: row.external_order_id, message: (e as Error).message })
      }
    }
    setBusy(false)
    if (succeededIds.length > 0) {
      setSelected((prev) => prev.filter((id) => !succeededIds.includes(id)))
      if (failures.length === 0) changeStage('in_custody')
    }
    if (failures.length > 0) {
      const first = failures[0]
      showToast(`تم تسليم ${done} طلب للعهدة — فشل ${failures.length} (أول خطأ: طلب ${first.id}: ${first.message})`)
    } else {
      showToast(`تم تسليم ${done} طلب لعهدة المحاسب`)
    }
  }

  const runHandover = () => handoverOrders(selectedRows)

  const runManagerCashHandover = async () => {
    const readyRows = selectedRows.filter((row) => row.stage === 'in_custody' && !row.cash_handover_id)
    const repId = handoverRepId
      || (readyRows.length > 0 && readyRows.every((row) => row.rep_id === readyRows[0].rep_id)
        ? readyRows[0].rep_id
        : '')
    if (!repId) {
      showToast('اختر المندوب المسلم للنقدية أولاً')
      return
    }
    const candidateRows = (readyRows.length > 0 ? readyRows : stageRows)
      .filter((row) => row.rep_id === repId && row.stage === 'in_custody' && !row.cash_handover_id)
    if (candidateRows.length === 0) {
      showToast('لا توجد طلبات في العهدة بانتظار تسليم النقدية لهذا المندوب')
      return
    }
    setBusy(true)
    try {
      const handoverId = await createHandover.mutateAsync({
        repId,
        orderIds: candidateRows.map((row) => row.id),
        handoverDate: new Date().toISOString().slice(0, 10),
        employeeId,
      })
      const { data: saved } = await supabase
        .from('marketplace_cash_handovers')
        .select('handover_no, order_ids')
        .eq('id', handoverId)
        .maybeSingle()
      const receiptRows = (saved?.order_ids || candidateRows.map((row) => row.id))
        .map((id) => ordersById.get(id))
        .filter((row): row is MarketplaceOrder => Boolean(row))
      showToast('تم تسجيل تسليم النقدية للخزنة')
      if (receiptRows.length > 0) {
        await runPrintSafeHandover(receiptRows, saved?.handover_no || undefined)
      }
      clearSelection()
    } catch (e) {
      showToast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const runPost = () => {
    const ids = actionRows.map((row) => row.id)
    if (ids.length === 0) {
      showToast('لا توجد طلبات للترحيل')
      return
    }
    if (!confirm(`ترحيل ${ids.length} طلب إلى الفواتير؟ لا يمكن التراجع عن هذه الخطوة.`)) return
    postCustody.mutate({ orderIds: ids, employeeId }, {
      onSuccess: (count) => {
        showToast(`تم ترحيل ${count} طلب وإنشاء فواتيره`)
        clearSelection()
        changeStage('posted')
      },
      onError: (e) => showToast((e as Error).message),
    })
  }

  const saveInlinePhone = (order: MarketplaceOrder) => {
    if (!order.customer_id) return
    quickUpdatePhone.mutate(
      { customerId: order.customer_id, phone: editingPhoneDraft },
      {
        onSuccess: () => {
          showToast('تم تحديث رقم هاتف العميل')
          setEditingPhoneOrderId(null)
        },
        onError: (e) => showToast((e as Error).message),
      }
    )
  }

  const stageDate = (order: MarketplaceOrder): string => {
    if (order.stage === 'confirming') return formatDate(order.order_date)
    if (order.stage === 'preparing') return formatDate(order.confirmed_at || order.order_date)
    if (order.stage === 'loading') return formatDate(order.assigned_at)
    if (order.stage === 'delivery') return formatDate(order.shipped_at)
    if (order.stage === 'outcome') return formatDate(order.outcome_at)
    if (order.stage === 'in_custody') return formatDate(order.custody_at || order.outcome_at)
    if (order.stage === 'cancelled') return formatDate(order.cancelled_at)
    return formatDate(order.posted_at)
  }

  const renderPhoneControl = (order: MarketplaceOrder) => {
    const phone = customerPhone(order.customer_id)
    const isEditing = editingPhoneOrderId === order.id
    if (isEditing) {
      return (
        <div
          className="mt-1 flex flex-wrap items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="tel"
            value={editingPhoneDraft}
            onChange={(e) => setEditingPhoneDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            placeholder="01xxxxxxxxx"
            dir="ltr"
            className="h-7 w-28 rounded-lg border border-sky-300 bg-white px-1.5 font-mono text-[11px] font-bold text-slate-800"
            aria-label={`تعديل هاتف العميل للطلب ${order.external_order_id}`}
          />
          <button
            type="button"
            disabled={quickUpdatePhone.isPending}
            onClick={(e) => {
              e.stopPropagation()
              saveInlinePhone(order)
            }}
            className="rounded-lg bg-[#1a4971] px-2 py-1 text-[10px] font-bold text-white disabled:opacity-50"
          >
            حفظ
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setEditingPhoneOrderId(null)
            }}
            className="rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-bold text-slate-600"
          >
            إلغاء
          </button>
        </div>
      )
    }

    return (
      <div className="mt-0.5 flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        {phone ? (
          <a
            href={`tel:${phone}`}
            onClick={(e) => e.stopPropagation()}
            dir="ltr"
            className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#1a4971] hover:bg-sky-100"
          >
            <PhoneIcon />
            <span>{phone}</span>
          </a>
        ) : (
          <span className="text-[10px] font-semibold text-slate-400">بدون هاتف</span>
        )}
        {order.customer_id && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setEditingPhoneOrderId(order.id)
              setEditingPhoneDraft(phone)
            }}
            className="text-[10px] font-bold text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-[#1a4971]"
          >
            تعديل
          </button>
        )}
      </div>
    )
  }

  const actionButton = (order: MarketplaceOrder) => {
    const buttons: React.ReactNode[] = []
    if (order.stage === 'confirming') {
      buttons.push(
        <button
          key="confirm"
          type="button"
          className="app-btn app-btn-sm app-btn-primary"
          disabled={confirmOrders.isPending}
          onClick={(e) => {
            e.stopPropagation()
            if (platformSettings?.require_call_before_confirm && order.call_status !== 'answered') {
              if (!confirm(`الطلب ${order.external_order_id} لم تُسجّل له مكالمة «تم الرد». متابعة التأكيد؟`)) return
            }
            confirmOrders.mutate(
              { orderIds: [order.id], employeeId },
              { onSuccess: () => showToast(`تم تأكيد الطلب ${order.external_order_id}`), onError: (err) => showToast((err as Error).message) }
            )
          }}
        >
          تأكيد
        </button>,
        <button
          key="no-answer"
          type="button"
          className="app-btn app-btn-sm app-btn-ghost text-amber-700 hover:bg-amber-50"
          disabled={recordCall.isPending}
          onClick={(e) => {
            e.stopPropagation()
            recordCall.mutate(
              { orderId: order.id, callStatus: 'no_answer', employeeId },
              { onSuccess: () => showToast(`تم تسجيل لا رد للطلب ${order.external_order_id}`), onError: (err) => showToast((err as Error).message) }
            )
          }}
        >
          لا رد
        </button>
      )
    }
    if (order.stage === 'confirming' || order.stage === 'preparing' || order.stage === 'loading') {
      buttons.push(
        <button
          key="cancel"
          type="button"
          className="app-btn app-btn-sm app-btn-ghost text-rose-600 hover:bg-rose-50"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            void runCancel([order])
          }}
        >
          إلغاء
        </button>
      )
    }
    if (order.stage === 'delivery') {
      buttons.push(
        <button
          key="outcome"
          type="button"
          className="app-btn app-btn-sm app-btn-primary"
          onClick={(e) => {
            e.stopPropagation()
            setOutcomeOrder(order)
          }}
        >
          تسجيل النتيجة
        </button>,
        <button
          key="reschedule"
          type="button"
          className="app-btn app-btn-sm app-btn-ghost text-amber-700 hover:bg-amber-50"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            setRescheduleOrder(order)
            setRescheduleDate(addDays(getTodayISO(), 1))
            setRescheduleReason('')
          }}
        >
          لم يُستلم – إعادة جدولة
        </button>
      )
    }
    if (order.stage === 'outcome') {
      buttons.push(
        <button
          key="custody"
          type="button"
          className="app-btn app-btn-sm app-btn-secondary"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            void handoverOrders([order])
          }}
        >
          تسليم للعهدة
        </button>,
        <button
          key="return-print"
          type="button"
          className="app-btn app-btn-sm app-btn-ghost"
          onClick={(e) => {
            e.stopPropagation()
            void runPrintReturnSettlement([order])
          }}
        >
          تسوية المرتجعات
        </button>
      )
    }
    if (order.stage === 'in_custody') {
      buttons.push(
        <button
          key="safe-print"
          type="button"
          className="app-btn app-btn-sm app-btn-ghost"
          onClick={(e) => {
            e.stopPropagation()
            void runPrintSafeHandover([order])
          }}
        >
          إذن الخزنة
        </button>
      )
    }
    if (order.stage !== 'posted') {
      buttons.push(
        <button
          key="delete"
          type="button"
          className="app-btn app-btn-sm app-btn-ghost text-rose-600 hover:bg-rose-50"
          disabled={busy || deleteOrder.isPending}
          onClick={(e) => {
            e.stopPropagation()
            void runDelete([order])
          }}
          title="حذف الطلب نهائياً"
        >
          حذف
        </button>
      )
    }
    return buttons.length > 0
      ? <div className="flex flex-wrap items-center justify-center gap-1">{buttons}</div>
      : <span className="text-[11px] font-semibold text-slate-400">—</span>
  }

  const dragRowProps = (order: MarketplaceOrder, groupRows: MarketplaceOrder[]) => {
    if (!isLoadingTab || reorderLoading.isPending) return {}
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!draggedOrderId || draggedOrderId === order.id) return
        if (!groupRows.some((row) => row.id === draggedOrderId)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        if (dragOverOrderId !== order.id) setDragOverOrderId(order.id)
      },
      onDragLeave: () => {
        if (dragOverOrderId === order.id) setDragOverOrderId(null)
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault()
        e.stopPropagation()
        const sourceId = draggedOrderId || e.dataTransfer.getData('text/plain')
        setDraggedOrderId(null)
        setDragOverOrderId(null)
        if (sourceId && sourceId !== order.id) {
          reorderByMove(sourceId, order.id, groupRows)
        }
      },
    }
  }

  const renderDragHandle = (order: MarketplaceOrder, index: number, groupRows: MarketplaceOrder[]) => (
    <div
      className="inline-flex items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      <span
        draggable={!reorderLoading.isPending}
        onDragStart={(e) => {
          if (reorderLoading.isPending) {
            e.preventDefault()
            return
          }
          justDraggedRef.current = true
          setDraggedOrderId(order.id)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', order.id)
        }}
        onDragEnd={() => {
          setDraggedOrderId(null)
          setDragOverOrderId(null)
          window.setTimeout(() => {
            justDraggedRef.current = false
          }, 80)
        }}
        onClick={(e) => e.stopPropagation()}
        className="inline-flex h-7 w-6 cursor-grab items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 active:cursor-grabbing"
        title="اسحب لإعادة الترتيب"
        aria-label={`سحب لإعادة ترتيب الطلب ${order.external_order_id}`}
      >
        <GripIcon />
      </span>
      <span className="inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-slate-900 px-1.5 font-mono text-[11px] font-extrabold text-white tabular-nums" dir="ltr">
        {index + 1}
      </span>
      <div className="flex flex-col gap-0.5">
        <button
          type="button"
          disabled={index === 0 || reorderLoading.isPending}
          onClick={(e) => {
            e.stopPropagation()
            moveLoadingRowByOffset(order.id, -1, groupRows)
          }}
          className="flex h-3.5 w-4 items-center justify-center rounded bg-slate-100 text-[9px] font-bold text-slate-600 hover:bg-slate-200 disabled:opacity-30"
          title="تحريك لأعلى"
          aria-label={`تحريك الطلب ${order.external_order_id} لأعلى`}
        >
          ▲
        </button>
        <button
          type="button"
          disabled={index === groupRows.length - 1 || reorderLoading.isPending}
          onClick={(e) => {
            e.stopPropagation()
            moveLoadingRowByOffset(order.id, 1, groupRows)
          }}
          className="flex h-3.5 w-4 items-center justify-center rounded bg-slate-100 text-[9px] font-bold text-slate-600 hover:bg-slate-200 disabled:opacity-30"
          title="تحريك لأسفل"
          aria-label={`تحريك الطلب ${order.external_order_id} لأسفل`}
        >
          ▼
        </button>
      </div>
    </div>
  )

  const renderDriverSelector = (order: MarketplaceOrder) => {
    const driverOptions = getDriverOptionsForOrder(order)
    return (
      <select
        value={order.rep_id || ''}
        onChange={(e) => {
          const nextRep = e.target.value || null
          assignOrderDriver.mutate(
            { orderId: order.id, repId: nextRep },
            {
              onSuccess: () => showToast('تم تحديث مندوب التوصيل'),
              onError: (err) => showToast((err as Error).message),
            }
          )
        }}
        onClick={(e) => e.stopPropagation()}
        className="h-7 max-w-[140px] rounded-lg border border-slate-200 bg-white px-1.5 text-[11px] font-bold text-slate-700"
        aria-label={`مندوب التوصيل للطلب ${order.external_order_id}`}
      >
        <option value="">بدون مندوب</option>
        {driverOptions.map((rep) => (
          <option key={rep.id} value={rep.id}>
            {rep.setting.vehicle_plate ? `${rep.name} (${rep.setting.vehicle_plate})` : rep.name}
          </option>
        ))}
      </select>
    )
  }

  const detailOrder = detailOrderId ? ordersById.get(detailOrderId) || null : null

  const renderGroupHeader = (section: { key: string; label: string; rows: MarketplaceOrder[] }) => {
    if (!splitActive || !section.label) return null
    const total = section.rows.reduce((sum, row) => sum + orderDisplayTotal(row), 0)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50/80 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[10px] font-bold text-sky-700">مندوب التوصيل</span>
          <span className="font-extrabold text-slate-900">{section.label}</span>
          <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-sky-800">{formatNumber(section.rows.length)} طلب</span>
          <span className="num font-extrabold text-slate-900" dir="ltr">{formatMoney(total, { withCurrency: false })}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            className="app-btn app-btn-secondary app-btn-sm"
            onClick={() => void runPrintLoading(section.rows)}
          >
            إذن التحميل ({section.rows.length})
          </button>
          <button
            type="button"
            className="app-btn app-btn-primary app-btn-sm"
            onClick={() => runStartDelivery(section.rows, true)}
            disabled={startDelivery.isPending || !section.rows.some((row) => row.rep_id)}
            title={section.rows.some((row) => row.rep_id) ? undefined : 'عيّن مندوب التوصيل أولاً'}
          >
            بدء التسليم ({section.rows.length})
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={embedded ? 'space-y-5' : 'app-page space-y-5'}>
      {!embedded && (
        <PageHeader
          title="دورة طلبات المنصات"
          subtitle="تسلسل العمل من التأكيد حتى الترحيل المحاسبي: تأكيد ← تجهيز ← تحميل ← تسليم ← نتيجة ← عهدة ← ترحيل."
          count={`${orders.length} طلب`}
        />
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {ALL_TABS.map((stage, index) => {
          const active = activeStage === stage
          const isRescheduled = stage === RESCHEDULED_TAB
          return (
            <button
              key={stage}
              type="button"
              onClick={() => changeStage(stage)}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold transition-all ${
                active ? 'bg-[#1a4971] text-white shadow-sm' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {stage !== CANCELLED_STAGE && !isRescheduled && <span className="num text-[10px] opacity-70">{index + 1}</span>}
              <span>{isRescheduled ? 'الفواتير المجدولة' : ORDER_STAGE_LABELS[stage]}</span>
              <span
                className={`inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-num font-extrabold tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
                }`}
              >
                {counts[stage]}
              </span>
            </button>
          )
        })}
      </div>

      <div className="app-card p-3 sm:p-4 space-y-3">
        <p className="text-xs font-semibold text-slate-500">
          {activeStage === RESCHEDULED_TAB
            ? 'طلبات فشل تسليمها وأُعيدت إلى المخزن، بانتظار تاريخ إعادة الجدولة — تظهر تلقائياً في مرحلة التحميل عند حلول التاريخ.'
            : ORDER_STAGE_HINTS[activeStage]}
          {isLoadingTab && ' اسحب أي فاتورة من المقبض (⋮⋮) أو استخدم الأسهم لترتيب الطلبات داخل كل مندوب توصيل (سيارة) — يُطبع لكل سيارة إذن تحميل منفصل بترتيبها الخاص.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={actorEmployeeId}
            onChange={(e) => setActorEmployeeId(e.target.value)}
            className="app-input w-auto min-w-[180px] max-w-full !py-1.5 min-h-[36px] text-xs"
            aria-label="الموظف المسؤول عن الحركة"
          >
            <option value="">الموظف المسؤول: المستخدم الحالي</option>
            {employees.filter((emp) => emp.is_active).map((emp) => (
              <option key={emp.id} value={emp.id}>{emp.full_name}</option>
            ))}
          </select>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الطلب أو العميل أو العنوان..."
            className="app-input w-full sm:w-60 !py-1.5 min-h-[36px] text-xs"
            aria-label="بحث في الطلبات"
          />
          {activeStage === 'confirming' && (
            <>
              <button
                type="button"
                className="app-btn app-btn-primary app-btn-sm"
                onClick={runConfirm}
                disabled={confirmOrders.isPending || stageRows.length === 0}
              >
                {confirmOrders.isPending ? 'جاري التأكيد...' : `تأكيد (${actionRows.length})`}
              </button>
              <button
                type="button"
                className="app-btn app-btn-ghost app-btn-sm text-rose-600"
                onClick={() => runCancel(selectedRows)}
                disabled={busy || selectedRows.length === 0}
              >
                إلغاء المحدد ({selectedRows.length})
              </button>
            </>
          )}
          {activeStage === 'preparing' && (
            <>
              <select
                value={selectedPrepId}
                onChange={(e) => setSelectedPrepId(e.target.value)}
                className="app-input w-auto min-w-[150px] !py-1.5 min-h-[36px] text-xs"
                aria-label="إذن تحضير"
              >
                <option value="">بدون إذن تحضير</option>
                {recentPrepSheets.slice(0, 60).map((sheet) => (
                  <option key={sheet.id} value={sheet.id}>{formatPrepRef(sheet.wave_no)}</option>
                ))}
              </select>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => void runPrintPrepSheet()}
                disabled={stageRows.length === 0}
              >
                إذن تحضير
              </button>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => void runCreatePrepSheet()}
                disabled={busy || createPrepSheet.isPending || stageRows.length === 0}
              >
                إنشاء إذن تحضير
              </button>
              <button
                type="button"
                className="app-btn app-btn-primary app-btn-sm"
                onClick={runAssign}
                disabled={assignToLoading.isPending || selectedRows.length === 0}
              >
                {assignToLoading.isPending ? 'جاري التحميل...' : `تحميل المحدد (${selectedRows.length})`}
              </button>
              <button
                type="button"
                className="app-btn app-btn-ghost app-btn-sm text-rose-600"
                onClick={() => void runCancel(selectedRows)}
                disabled={busy || selectedRows.length === 0}
              >
                إلغاء المحدد ({selectedRows.length})
              </button>
            </>
          )}
          {activeStage === 'loading' && (
            <>
              <button
                type="button"
                className={`app-btn app-btn-sm ${splitLoadingByRep ? 'app-btn-primary' : 'app-btn-secondary'}`}
                onClick={() => setSplitLoadingByRep((prev) => !prev)}
                aria-pressed={splitLoadingByRep}
                title="تقسيم الطلبات وعرضها وطباعتها بشكل منفصل لكل مندوب توصيل (سيارة)"
              >
                {splitLoadingByRep ? 'مقسّم حسب مندوب التوصيل ✓' : 'تقسيم حسب مندوب التوصيل'}
              </button>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => void runPrintLoading()}
                disabled={stageRows.length === 0}
              >
                إذن التحميل ({actionRows.length})
              </button>
              <button
                type="button"
                className="app-btn app-btn-primary app-btn-sm"
                onClick={() => runStartDelivery()}
                disabled={startDelivery.isPending || stageRows.length === 0}
              >
                {startDelivery.isPending ? 'جاري البدء...' : `بدء التسليم (${actionRows.length})`}
              </button>
              <button
                type="button"
                className="app-btn app-btn-ghost app-btn-sm text-rose-600"
                onClick={() => void runCancel(selectedRows)}
                disabled={busy || selectedRows.length === 0}
              >
                إلغاء المحدد ({selectedRows.length})
              </button>
            </>
          )}
          {isRescheduledTab && (
            <span className="text-xs font-semibold text-amber-700">
              تُعرض هذه الطلبات تلقائياً في «التحميل» عند حلول تاريخ إعادة الجدولة
            </span>
          )}
          {activeStage === 'outcome' && (
            <>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => void runPrintReturnSettlement()}
                disabled={stageRows.length === 0}
              >
                تسوية المرتجعات
              </button>
              <button
                type="button"
                className="app-btn app-btn-primary app-btn-sm"
                onClick={() => void runHandover()}
                disabled={busy || selectedRows.length === 0}
              >
                {busy ? 'جاري التسليم...' : `تسليم المحدد للعهدة (${selectedRows.length})`}
              </button>
            </>
          )}
          {activeStage === 'in_custody' && (
            <>
              <select
                value={handoverRepId}
                onChange={(e) => setHandoverRepId(e.target.value)}
                className="app-input w-auto min-w-[130px] !py-1.5 min-h-[36px] text-xs"
                aria-label="المندوب المسلم للنقدية"
              >
                <option value="">اختر المندوب</option>
                {handoverRepOptions.map((rep) => (
                  <option key={rep.id} value={rep.id}>{rep.name}</option>
                ))}
              </select>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => { void runManagerCashHandover() }}
                disabled={busy || createHandover.isPending || stageRows.length === 0}
              >
                {busy || createHandover.isPending ? 'جاري التسليم...' : 'تسليم النقدية للخزنة'}
              </button>
              <button
                type="button"
                className="app-btn app-btn-secondary app-btn-sm"
                onClick={() => { void runPrintAllCustody() }}
                disabled={stageRows.length === 0}
              >
                طباعة كل العهدة ({stageRows.length})
              </button>
              <button
                type="button"
                className="app-btn app-btn-primary app-btn-sm"
                onClick={runPost}
                disabled={postCustody.isPending || stageRows.length === 0}
              >
                {postCustody.isPending ? 'جاري الترحيل...' : `ترحيل الفواتير (${actionRows.length})`}
              </button>
            </>
          )}
          {activeStage === CANCELLED_STAGE && selectedRows.length > 0 && (
            <button
              type="button"
              className="app-btn app-btn-ghost app-btn-sm text-rose-600"
              onClick={() => void runDelete(selectedRows)}
              disabled={busy}
            >
              حذف المحدد ({selectedRows.length})
            </button>
          )}
        </div>
      </div>

      {activeStage === 'in_custody' && custodyBalances.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {custodyBalances.slice(0, 6).map((row) => {
            const limit = effectiveCustodyLimitForRep(row.rep_id)
            const overLimit = limit > 0 && row.balance > limit
            return (
              <span
                key={row.rep_id}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[11px] font-bold ${
                  overLimit
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : 'border-violet-200 bg-violet-50 text-violet-800'
                }`}
              >
                <span>عهدة {repName(row.rep_id)}</span>
                <span className="num font-extrabold">{formatMoney(row.balance)}</span>
                {overLimit && <span className="text-[10px]">(تجاوز {formatMoney(limit)})</span>}
              </span>
            )
          })}
        </div>
      )}

      {(recentPrepSheets.length > 0 || recentHandovers.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
          <span className="text-[11px] font-bold text-slate-500">آخر الحركات:</span>
          {recentPrepSheets.slice(0, 3).map((sheet) => {
            const sheetRows = orders.filter((order) => order.pick_wave_id === sheet.id)
            const ref = formatPrepRef(sheet.wave_no)
            return (
              <button
                key={sheet.id}
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-bold text-slate-700 hover:bg-sky-50"
                onClick={() => { void runPrintPrepSheet(sheetRows, sheet.wave_no) }}
                disabled={sheetRows.length === 0}
              >
                إذن تحضير {ref} · طباعة
              </button>
            )
          })}
          {recentHandovers.slice(0, 3).map((handover) => {
            const receiptRows = handover.order_ids
              .map((id) => ordersById.get(id))
              .filter((row): row is MarketplaceOrder => Boolean(row))
            return (
              <button
                key={handover.id}
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100"
                onClick={() => { void runPrintSafeHandover(receiptRows, handover.handover_no) }}
              >
                خزنة {handover.handover_no} · طباعة
              </button>
            )
          })}
        </div>
      )}

      <ResponsiveDataView
        loading={isLoading}
        error={error ? 'تعذّر تحميل طلبات المنصات. أعد المحاولة لاحقاً.' : undefined}
        hasData={stageRows.length > 0}
        empty={activeStage === RESCHEDULED_TAB
          ? 'لا توجد فواتير مجدولة لإعادة التسليم.'
          : `لا توجد طلبات في مرحلة ${ORDER_STAGE_LABELS[activeStage]}.`}
        table={(
          <div className="space-y-3">
            {loadingSections.map((section) => (
              <div key={section.key} className="space-y-2">
                {renderGroupHeader(section)}
                <div className="overflow-x-auto rounded-2xl border border-border shadow-sm">
                  <table className="app-table">
                    <thead>
                      <tr>
                        {actionable && (
                          <th className="w-10 text-center">
                            <input
                              type="checkbox"
                              checked={section.rows.length > 0 && section.rows.every((row) => isSelected(row.id))}
                              onChange={() => toggleGroup(section.rows)}
                              aria-label={`تحديد كل طلبات ${section.label || 'المرحلة'}`}
                              className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                            />
                          </th>
                        )}
                        <th className={`text-center ${isLoadingTab ? 'w-28' : 'w-12'}`}>#</th>
                        <th className="text-center w-24">المنصة</th>
                        <th className="text-center w-40">رقم الطلب</th>
                        <th>العميل</th>
                        {isLoadingTab && <th className="min-w-[180px] text-start">العنوان</th>}
                        <th className="text-center w-36">{isLoadingTab ? 'مندوب التوصيل' : 'المندوب'}</th>
                        <th className="text-center w-24">النوع</th>
                        <th className="text-center w-28">القيمة</th>
                        <th className="text-center w-28">المرحلة</th>
                        <th className="text-center w-52">الإجراء</th>
                      </tr>
                    </thead>
                    <tbody>
                      {section.rows.map((order, index) => {
                        const isDragOver = isLoadingTab && dragOverOrderId === order.id && draggedOrderId !== order.id
                        const isDragging = isLoadingTab && draggedOrderId === order.id
                        return (
                          <tr
                            key={order.id}
                            onClick={() => openDetails(order)}
                            className={`transition-colors ${
                              rowsClickable ? 'cursor-pointer hover:bg-sky-50/60' : 'hover:bg-slate-50/80'
                            } ${isDragging ? 'opacity-50' : ''} ${isDragOver ? 'border-t-2 border-t-[#1a4971] bg-sky-50' : ''}`}
                            {...dragRowProps(order, section.rows)}
                          >
                            {actionable && (
                              <td className="text-center" onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={isSelected(order.id)}
                                  onChange={() => toggle(order.id)}
                                  onClick={(e) => e.stopPropagation()}
                                  aria-label={`تحديد الطلب ${order.external_order_id}`}
                                  className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                                />
                              </td>
                            )}
                            <td className="text-center text-xs text-slate-400 font-mono">
                              {isLoadingTab ? renderDragHandle(order, index, section.rows) : index + 1}
                            </td>
                            <td className="text-center">
                              <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                {platformLabel(order.source_app)}
                              </span>
                            </td>
                            <td className="text-center text-xs font-mono font-bold text-[var(--primary)]" dir="ltr">
                              {order.external_order_id}
                            </td>
                            <td>
                              <div className="font-semibold text-slate-800 text-sm">{customerName(order.customer_id)}</div>
                              {isConfirmingTab && renderPhoneControl(order)}
                            </td>
                            {isLoadingTab && (
                              <td className="text-xs font-semibold text-slate-700">
                                {customerAddress(order.customer_id)}
                              </td>
                            )}
                            <td className="text-center text-xs" onClick={isLoadingTab ? (e) => e.stopPropagation() : undefined}>
                              {isLoadingTab ? (
                                renderDriverSelector(order)
                              ) : (
                                <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
                                  {repName(order.rep_id)}
                                </span>
                              )}
                            </td>
                            <td className="text-center">
                              <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                order.invoice_type === 'cash'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-sky-50 text-sky-700 border-sky-200'
                              }`}>
                                {order.invoice_type === 'cash' ? 'نقدي' : 'آجل'}
                              </span>
                            </td>
                            <td className="text-center num text-sm font-extrabold text-slate-900 whitespace-nowrap" dir="ltr">
                              {formatMoney(orderDisplayTotal(order), { withCurrency: false })}
                            </td>
                            <td className="text-center">
                              <div className="flex flex-col items-center gap-1">
                                <StageBadge stage={order.stage} />
                                <span className="text-[10px] text-slate-400 font-mono">{stageDate(order)}</span>
                                {activeStage === 'preparing' && order.pick_wave_id && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-600" dir="ltr">
                                    {formatPrepRef(prepSheets.find((s) => s.id === order.pick_wave_id)?.wave_no || '')}
                                  </span>
                                )}
                                {order.stage === 'loading' && order.rescheduled_for && (
                                  <span
                                    className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-800"
                                    title={order.reschedule_reason || undefined}
                                  >
                                    إعادة جدولة{(order.reschedule_count || 0) > 1 ? ` ×${formatNumber(order.reschedule_count || 0)}` : ''}: {formatDate(order.rescheduled_for)}
                                    {order.reschedule_reason ? ` — ${order.reschedule_reason}` : ''}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="text-center" onClick={(e) => e.stopPropagation()}>
                              <div className="flex flex-col items-center gap-1">
                                {actionButton(order)}
                                {order.stage !== 'posted' && order.stage !== 'cancelled' && (
                                  <select
                                    value={order.call_status || 'pending'}
                                    onChange={(e) => recordCall.mutate(
                                      { orderId: order.id, callStatus: e.target.value as 'pending' | 'answered' | 'no_answer' | 'scheduled', employeeId },
                                      { onError: (err) => showToast((err as Error).message) }
                                    )}
                                    onClick={(e) => e.stopPropagation()}
                                    className="h-6 rounded-lg border border-slate-200 bg-white px-1 text-[10px] font-bold text-slate-600"
                                    aria-label={`حالة الاتصال للطلب ${order.external_order_id}`}
                                  >
                                    {Object.entries(CALL_STATUS_LABELS).map(([value, label]) => (
                                      <option key={value} value={value}>{label}</option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                    {section.rows.length > 0 && (
                      <tfoot>
                        <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-200">
                          <td colSpan={(actionable ? 7 : 6) + (isLoadingTab ? 1 : 0)} className="px-3.5 py-3 text-slate-700 font-extrabold">
                            {section.label
                              ? `إجمالي مندوب التوصيل (${section.label}) (${section.rows.length} طلب)`
                              : `إجمالي المرحلة (${section.rows.length} طلب)`}
                          </td>
                          <td className="px-3.5 py-3 text-center text-sm font-extrabold text-slate-900 num" dir="ltr">
                            {formatMoney(section.rows.reduce((sum, row) => sum + orderDisplayTotal(row), 0), { withCurrency: false })}
                          </td>
                          <td colSpan={2} />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
        cards={(
          <>
            {loadingSections.map((section) => (
              <div key={section.key} className="space-y-2.5">
                {renderGroupHeader(section)}
                {actionable && section.rows.length > 0 && (
                  <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={section.rows.length > 0 && section.rows.every((row) => isSelected(row.id))}
                        onChange={() => toggleGroup(section.rows)}
                        className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                      />
                      تحديد الكل ({section.rows.length})
                    </label>
                    <span className="num font-extrabold text-slate-900" dir="ltr">
                      {formatMoney(section.rows.reduce((sum, row) => sum + orderDisplayTotal(row), 0), { withCurrency: false })}
                    </span>
                  </div>
                )}
                {section.rows.map((order, index) => {
                  const isDragOver = isLoadingTab && dragOverOrderId === order.id && draggedOrderId !== order.id
                  const isDragging = isLoadingTab && draggedOrderId === order.id
                  return (
                    <div
                      key={order.id}
                      onClick={() => openDetails(order)}
                      className={`app-card p-3.5 shadow-sm space-y-2.5 transition-colors ${
                        rowsClickable ? 'cursor-pointer hover:border-sky-300' : ''
                      } ${isDragging ? 'opacity-50' : ''} ${isDragOver ? 'border-t-2 border-t-[#1a4971] bg-sky-50' : ''}`}
                      {...dragRowProps(order, section.rows)}
                    >
                      <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            {isLoadingTab && renderDragHandle(order, index, section.rows)}
                            <span className="block truncate text-sm font-extrabold text-slate-800">{customerName(order.customer_id)}</span>
                          </div>
                          {isConfirmingTab && renderPhoneControl(order)}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-bold text-[var(--primary)]" dir="ltr">{order.external_order_id}</span>
                            <StageBadge stage={order.stage} />
                            <span className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${
                              order.invoice_type === 'cash'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-sky-50 text-sky-700 border-sky-200'
                            }`}>
                              {order.invoice_type === 'cash' ? 'نقدي' : 'آجل'}
                            </span>
                            {activeStage === 'preparing' && order.pick_wave_id && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-600" dir="ltr">
                                {formatPrepRef(prepSheets.find((s) => s.id === order.pick_wave_id)?.wave_no || '')}
                              </span>
                            )}
                            {order.stage === 'loading' && order.rescheduled_for && (
                              <span
                                className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-amber-800"
                                title={order.reschedule_reason || undefined}
                              >
                                إعادة جدولة{(order.reschedule_count || 0) > 1 ? ` ×${formatNumber(order.reschedule_count || 0)}` : ''}: {formatDate(order.rescheduled_for)}
                                {order.reschedule_reason ? ` — ${order.reschedule_reason}` : ''}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-end shrink-0">
                          <span className="num text-sm font-extrabold text-slate-900 block" dir="ltr">
                            {formatMoney(orderDisplayTotal(order), { withCurrency: false })}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono block">{stageDate(order)}</span>
                        </div>
                      </div>
                      {isLoadingTab && (
                        <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                          <span className="text-[10px] font-bold text-slate-500">العنوان: </span>
                          {customerAddress(order.customer_id)}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-xs gap-2">
                        <div className="min-w-0">
                          <span className="block text-[10px] text-slate-500">{isLoadingTab ? 'المنصة / مندوب التوصيل' : 'المنصة / المندوب'}</span>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-semibold text-slate-700">
                            <span>{platformLabel(order.source_app)}</span>
                            {isLoadingTab ? renderDriverSelector(order) : <span>• {repName(order.rep_id)}</span>}
                          </div>
                        </div>
                        <div className="text-end shrink-0">
                          <span className="block text-[10px] text-slate-500">عدد الأصناف</span>
                          <span className="num font-bold text-slate-700">{formatNumber(order.lines.length)}</span>
                        </div>
                      </div>
                      <div
                        className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {actionable && (
                          <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={isSelected(order.id)}
                              onChange={() => toggle(order.id)}
                              onClick={(e) => e.stopPropagation()}
                              className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                            />
                            تحديد
                          </label>
                        )}
                        {order.stage !== 'posted' && order.stage !== 'cancelled' && (
                          <select
                            value={order.call_status || 'pending'}
                            onChange={(e) => recordCall.mutate(
                              { orderId: order.id, callStatus: e.target.value as 'pending' | 'answered' | 'no_answer' | 'scheduled', employeeId },
                              { onError: (err) => showToast((err as Error).message) }
                            )}
                            onClick={(e) => e.stopPropagation()}
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-slate-600"
                            aria-label={`حالة الاتصال للطلب ${order.external_order_id}`}
                          >
                            {Object.entries(CALL_STATUS_LABELS).map(([value, label]) => (
                              <option key={value} value={value}>{label}</option>
                            ))}
                          </select>
                        )}
                        {actionButton(order)}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </>
        )}
      />

      {outcomeOrder && (
        <DeliveryOutcomeModal
          key={outcomeOrder.id}
          order={outcomeOrder}
          productById={productById}
          employeeId={employeeId}
          onClose={() => setOutcomeOrder(null)}
          onSaved={(message) => {
            showToast(message)
            changeStage('outcome')
          }}
        />
      )}

      {rescheduleOrder && (
        <Modal
          title={`إعادة جدولة التسليم — ${rescheduleOrder.external_order_id}`}
          subtitle="لم يستلم العميل الطلب. ستُعاد الكميات المحمّلة إلى المخزن، وسيظهر الطلب تلقائياً في «التحميل» عند حلول التاريخ المحدد."
          onClose={rescheduleOrderMutation.isPending ? () => {} : () => setRescheduleOrder(null)}
          footer={(
            <div className="flex w-full justify-end gap-2">
              <button
                type="button"
                className="app-btn app-btn-ghost"
                disabled={rescheduleOrderMutation.isPending}
                onClick={() => setRescheduleOrder(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="app-btn app-btn-primary"
                disabled={rescheduleOrderMutation.isPending || !rescheduleDate}
                onClick={() => rescheduleOrderMutation.mutate(
                  {
                    orderId: rescheduleOrder.id,
                    rescheduledFor: rescheduleDate,
                    reason: rescheduleReason,
                    employeeId,
                  },
                  {
                    onSuccess: () => {
                      const dueNow = rescheduleDate <= getTodayISO()
                      showToast(dueNow
                        ? 'تمت إعادة الجدولة وإرجاع الكميات إلى المخزن — الطلب متاح الآن في «التحميل»'
                        : 'تمت إعادة الجدولة وإرجاع الكميات إلى المخزن')
                      setRescheduleOrder(null)
                      changeStage(dueNow ? 'loading' : RESCHEDULED_TAB)
                    },
                    onError: (err) => showToast((err as Error).message),
                  }
                )}
              >
                {rescheduleOrderMutation.isPending ? 'جاري الحفظ...' : 'تأكيد إعادة الجدولة'}
              </button>
            </div>
          )}
        >
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">تاريخ إعادة الجدولة</label>
              <input
                type="date"
                value={rescheduleDate}
                min={getTodayISO()}
                onChange={(e) => setRescheduleDate(e.target.value)}
                className="app-input"
                aria-label="تاريخ إعادة الجدولة"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-700">سبب عدم الاستلام (اختياري)</label>
              <textarea
                value={rescheduleReason}
                onChange={(e) => setRescheduleReason(e.target.value)}
                placeholder="مثال: العميل طلب التسليم في اليوم التالي"
                className="app-input min-h-[80px]"
                rows={3}
              />
            </div>
          </div>
        </Modal>
      )}

      {detailOrder && (
        <MarketplaceOrderDetailsModal
          order={detailOrder}
          customer={detailOrder.customer_id ? customerById.get(detailOrder.customer_id) || null : null}
          repName={repName(detailOrder.rep_id)}
          productById={productById}
          sequenceNo={activeStage === 'loading' ? loadingDisplaySequenceById.get(detailOrder.id) || null : null}
          onClose={() => setDetailOrderId(null)}
        />
      )}

      {dispatchedOrders && (
        <PostDispatchInvoicePrintPrompt
          orders={dispatchedOrders}
          companyName={companyName}
          customerById={customerById}
          productById={productById}
          repName={repName}
          onClose={() => setDispatchedOrders(null)}
        />
      )}
    </div>
  )
}
