import { useMemo, useState } from 'react'
import PageHeader from '@/shared/ui/PageHeader'
import ResponsiveDataView from '@/shared/ui/ResponsiveDataView'
import { formatMoney, formatNumber } from '@/shared/lib/format'
import { useSettings } from '@/features/settings/useSettings'
import { useProducts } from '@/features/products/useProducts'
import { useCustomers } from '@/features/sales/useInvoices'
import {
  ORDER_STAGES,
  ORDER_STAGE_HINTS,
  ORDER_STAGE_LABELS,
  useAssignOrdersToLoading,
  orderDisplayTotal,
  useMarketplaceOrders,
  usePostCustodyOrders,
  useRecordDeliveryOutcome,
  useRepCustodyBalances,
  useStartOrdersDelivery,
  type MarketplaceOrder,
  type OrderStage,
} from '@/features/sales/useOrderLifecycle'
import DeliveryOutcomeModal from '@/features/sales/DeliveryOutcomeModal'
import { printLoadingSheet, type LoadingSheetOrder } from '@/features/sales/loadingSheetPrint'

const stageBadgeClass: Record<OrderStage, string> = {
  preparing: 'bg-slate-100 text-slate-700 border-slate-200',
  loading: 'bg-sky-50 text-sky-800 border-sky-200',
  delivery: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  outcome: 'bg-amber-50 text-amber-800 border-amber-200',
  in_custody: 'bg-violet-50 text-violet-800 border-violet-200',
  posted: 'bg-emerald-50 text-emerald-800 border-emerald-200',
}

const platformLabel = (app: string) =>
  app === 'cartona' ? 'كرتونة' : app === 'maxab' ? 'مكسب' : app

const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('ar-EG') : '-'

function StageBadge({ stage }: { stage: OrderStage }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${stageBadgeClass[stage]}`}>
      {ORDER_STAGE_LABELS[stage]}
    </span>
  )
}

export default function OrderLifecycleBoardTab({
  repFilter,
  reps,
  showToast,
  embedded = false,
}: {
  repFilter: string
  reps: { id: string; name: string }[]
  showToast: (message: string) => void
  embedded?: boolean
}) {
  const { data: orders = [], isLoading, error } = useMarketplaceOrders()
  const { data: products = [] } = useProducts()
  const { data: customers = [] } = useCustomers()
  const { data: settings } = useSettings()
  const { data: custodyBalances = [] } = useRepCustodyBalances()

  const assignToLoading = useAssignOrdersToLoading()
  const startDelivery = useStartOrdersDelivery()
  const recordOutcome = useRecordDeliveryOutcome()
  const postCustody = usePostCustodyOrders()

  const [activeStage, setActiveStage] = useState<OrderStage>('preparing')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [assignRepId, setAssignRepId] = useState(repFilter !== 'all' ? repFilter : '')
  const [outcomeOrder, setOutcomeOrder] = useState<MarketplaceOrder | null>(null)
  const [busy, setBusy] = useState(false)

  // Keep the assign-rep picker in sync with the global rep filter using the
  // render-adjust pattern (no effect-driven setState).
  const [prevRepFilter, setPrevRepFilter] = useState(repFilter)
  if (repFilter !== prevRepFilter) {
    setPrevRepFilter(repFilter)
    setAssignRepId(repFilter !== 'all' ? repFilter : '')
  }

  const productById = useMemo(() => {
    const map = new Map<string, (typeof products)[number]>()
    for (const product of products) map.set(product.id, product)
    return map
  }, [products])

  const customerName = useMemo(() => {
    const map = new Map<string, string>()
    for (const customer of customers as { id: string; name: string }[]) map.set(customer.id, customer.name)
    return (id: string | null) => (id ? map.get(id) || '-' : '-')
  }, [customers])

  const repName = useMemo(() => {
    const map = new Map<string, string>()
    for (const rep of reps) map.set(rep.id, rep.name)
    return (id: string | null) => (id ? map.get(id) || '-' : '-')
  }, [reps])

  const counts = useMemo(() => {
    const base: Record<OrderStage, number> = {
      preparing: 0, loading: 0, delivery: 0, outcome: 0, in_custody: 0, posted: 0,
    }
    for (const order of orders) {
      if (repFilter !== 'all' && order.rep_id !== repFilter) continue
      base[order.stage] = (base[order.stage] || 0) + 1
    }
    return base
  }, [orders, repFilter])

  const stageRows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return orders.filter((order) => {
      if (order.stage !== activeStage) return false
      if (repFilter !== 'all' && order.rep_id !== repFilter) return false
      if (!needle) return true
      const haystack = [
        order.external_order_id,
        order.source_app,
        customerName(order.customer_id),
        repName(order.rep_id),
      ].join(' ').toLowerCase()
      return haystack.includes(needle)
    })
  }, [orders, activeStage, repFilter, search, customerName, repName])

  const selectedSet = useMemo(() => new Set(selected), [selected])
  const isSelected = (id: string) => selectedSet.has(id)
  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }
  const selectAllCurrent = () => setSelected(stageRows.map((row) => row.id))
  const clearSelection = () => setSelected([])
  const changeStage = (stage: OrderStage) => {
    setActiveStage(stage)
    clearSelection()
  }

  const actionable = activeStage !== 'posted'
  // Selection is always intersected with the currently visible rows so stale
  // ids (e.g. from a previous search) can never hit a stage RPC.
  const selectedRows = useMemo(
    () => stageRows.filter((row) => selectedSet.has(row.id)),
    [stageRows, selectedSet]
  )
  const actionIds = selectedRows.length > 0 ? selectedRows.map((row) => row.id) : stageRows.map((row) => row.id)

  const buildLoadingSheetOrders = (rows: MarketplaceOrder[]): LoadingSheetOrder[] =>
    rows.map((order) => ({
      sourceApp: order.source_app,
      externalOrderId: order.external_order_id,
      customerName: customerName(order.customer_id),
      invoiceType: order.invoice_type,
      discountAmount: Number(order.discount_amount) || 0,
      total: Number(order.total_amount) || 0,
      lines: order.lines.map((line) => ({
        productName: productById.get(line.product_id)?.name_ar || 'صنف',
        qty: Number(line.ordered_qty) || 0,
        unitLabel: line.unit_label
          || (line.sold_unit_type === 'package'
            ? productById.get(line.product_id)?.package_unit || ''
            : productById.get(line.product_id)?.unit || ''),
        unitPrice: Number(line.unit_price) || 0,
        total: (Number(line.ordered_qty) || 0) * (Number(line.unit_price) || 0),
      })),
    }))

  const runAssign = () => {
    if (selectedRows.length === 0) {
      showToast('حدد الطلبات المراد تحميلها أولاً')
      return
    }
    if (!assignRepId && selectedRows.some((row) => !row.rep_id)) {
      showToast('اختر المندوب المسؤول — بعض الطلبات المحددة بدون مندوب')
      return
    }
    assignToLoading.mutate(
      { orderIds: selectedRows.map((row) => row.id), repId: assignRepId || null },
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

  const runStartDelivery = () => {
    if (actionIds.length === 0) {
      showToast('لا توجد طلبات لبدء تسليمها')
      return
    }
    // Bulk fallback (nothing explicitly selected) needs confirmation, like posting.
    if (selectedRows.length === 0 && !confirm(`بدء تسليم ${actionIds.length} طلب وخصم كمياتها من المخزون؟`)) return
    startDelivery.mutate(actionIds, {
      onSuccess: (count) => {
        showToast(`بدأ تسليم ${count} طلب — تم خصم الكميات من المخزون`)
        clearSelection()
        changeStage('delivery')
      },
      onError: (e) => showToast((e as Error).message),
    })
  }

  const runPrintLoading = async (overrideRows?: MarketplaceOrder[]) => {
    const rows = overrideRows ?? (selectedRows.length > 0 ? selectedRows : stageRows)
    if (rows.length === 0) {
      showToast('لا توجد طلبات لطباعة إذن التحميل')
      return
    }
    const distinctReps = new Set(rows.map((row) => row.rep_id))
    const sheetRep = distinctReps.size === 1 ? repName(rows[0].rep_id) : 'أكثر من مندوب'
    try {
      const printed = await printLoadingSheet({
        companyName: settings?.title || 'المؤسسة المصرية لتوزيع المواد الغذائية',
        date: new Date().toLocaleDateString('ar-EG'),
        repName: sheetRep,
        orders: buildLoadingSheetOrders(rows),
        dir: document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl',
      })
      if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
    } catch (e) {
      showToast((e as Error).message)
    }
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
        // Handover amount is DB-authoritative (migration 0063, orig. 0060): the RPC
        // records v_order.driver_cash_amount, amounts are not sent from here.
        await recordOutcome.mutateAsync({ orderId: row.id, lines: [] })
        done += 1
        succeededIds.push(row.id)
      } catch (e) {
        failures.push({ id: row.external_order_id, message: (e as Error).message })
      }
    }
    setBusy(false)
    // Only succeeded rows leave the selection; failed ones stay checked. The
    // stage only advances when every handover succeeded (changeStage clears
    // the selection, which would hide the still-checked failures).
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

  const runPost = () => {
    const ids = actionIds
    if (ids.length === 0) {
      showToast('لا توجد طلبات للترحيل')
      return
    }
    if (!confirm(`ترحيل ${ids.length} طلب إلى الفواتير؟ لا يمكن التراجع عن هذه الخطوة.`)) return
    postCustody.mutate(ids, {
      onSuccess: (count) => {
        showToast(`تم ترحيل ${count} طلب وإنشاء فواتيره`)
        clearSelection()
        changeStage('posted')
      },
      onError: (e) => showToast((e as Error).message),
    })
  }

  const stageDate = (order: MarketplaceOrder): string => {
    if (order.stage === 'preparing') return formatDate(order.order_date)
    if (order.stage === 'loading') return formatDate(order.assigned_at)
    if (order.stage === 'delivery') return formatDate(order.shipped_at)
    if (order.stage === 'outcome') return formatDate(order.outcome_at)
    if (order.stage === 'in_custody') return formatDate(order.custody_at)
    return formatDate(order.posted_at)
  }

  const actionButton = (order: MarketplaceOrder) => {
    if (order.stage === 'delivery') {
      return (
        <button
          type="button"
          className="app-btn app-btn-sm app-btn-primary"
          onClick={() => setOutcomeOrder(order)}
        >
          تسجيل النتيجة
        </button>
      )
    }
    if (order.stage === 'outcome') {
      return (
        <button
          type="button"
          className="app-btn app-btn-sm app-btn-secondary"
          disabled={busy}
          onClick={() => { void handoverOrders([order]) }}
        >
          تسليم للعهدة
        </button>
      )
    }
    return <span className="text-[11px] font-semibold text-slate-400">—</span>
  }

  return (
    <div className={embedded ? 'space-y-5' : 'app-page space-y-5'}>
      {!embedded && (
        <PageHeader
          title="دورة طلبات المنصات"
          subtitle="مسار صارم من التجهيز حتى الترحيل المحاسبي: تجهيز ← تحميل السيارة ← تسليم ← نتيجة ← عهدة ← ترحيل."
          count={`${orders.length} طلب`}
        />
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {ORDER_STAGES.map((stage, index) => {
          const active = activeStage === stage
          return (
            <button
              key={stage}
              type="button"
              onClick={() => changeStage(stage)}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold transition-all ${
                active ? 'bg-[#1a4971] text-white shadow-sm' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span className="num text-[10px] opacity-70">{index + 1}</span>
              <span>{ORDER_STAGE_LABELS[stage]}</span>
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

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-500">{ORDER_STAGE_HINTS[activeStage]}</p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الطلب أو العميل..."
            className="app-input h-9 w-56 text-xs"
            aria-label="بحث في الطلبات"
          />
          {activeStage === 'preparing' && (
            <>
              <select
                value={assignRepId}
                onChange={(e) => setAssignRepId(e.target.value)}
                className="app-input h-9 text-xs"
                aria-label="المندوب المسؤول"
              >
                <option value="">اختر المندوب</option>
                {reps.map((rep) => (
                  <option key={rep.id} value={rep.id}>{rep.name}</option>
                ))}
              </select>
              <button
                type="button"
                className="app-btn app-btn-primary"
                onClick={runAssign}
                disabled={assignToLoading.isPending || selectedRows.length === 0}
              >
                {assignToLoading.isPending ? 'جاري التحميل...' : `تحميل المحدد (${selectedRows.length})`}
              </button>
            </>
          )}
          {activeStage === 'loading' && (
            <>
              <button type="button" className="app-btn app-btn-secondary" onClick={() => void runPrintLoading()}>
                طباعة إذن التحميل
              </button>
              <button
                type="button"
                className="app-btn app-btn-primary"
                onClick={runStartDelivery}
                disabled={startDelivery.isPending || stageRows.length === 0}
              >
                {startDelivery.isPending ? 'جاري البدء...' : `بدء التسليم (${selectedRows.length || stageRows.length})`}
              </button>
            </>
          )}
          {activeStage === 'outcome' && (
            <button
              type="button"
              className="app-btn app-btn-primary"
              onClick={() => void runHandover()}
              disabled={busy || selectedRows.length === 0}
            >
              {busy ? 'جاري التسليم...' : `تسليم المحدد للعهدة (${selectedRows.length})`}
            </button>
          )}
          {activeStage === 'in_custody' && (
            <button
              type="button"
              className="app-btn app-btn-primary"
              onClick={runPost}
              disabled={postCustody.isPending || stageRows.length === 0}
            >
              {postCustody.isPending ? 'جاري الترحيل...' : `ترحيل الفواتير (${selectedRows.length || stageRows.length})`}
            </button>
          )}
        </div>
      </div>

      {activeStage === 'in_custody' && custodyBalances.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {custodyBalances.slice(0, 6).map((row) => (
            <span key={row.rep_id} className="inline-flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-1.5 text-[11px] font-bold text-violet-800">
              <span>عهدة {repName(row.rep_id)}</span>
              <span className="num font-extrabold">{formatMoney(row.balance)}</span>
            </span>
          ))}
        </div>
      )}

      <ResponsiveDataView
        loading={isLoading}
        error={error ? 'تعذّر تحميل طلبات المنصات. أعد المحاولة لاحقاً.' : undefined}
        hasData={stageRows.length > 0}
        empty={`لا توجد طلبات في مرحلة ${ORDER_STAGE_LABELS[activeStage]}.`}
        table={(
          <div className="overflow-x-auto rounded-2xl border border-border shadow-sm">
            <table className="app-table">
              <thead>
                <tr>
                  {actionable && (
                    <th className="w-10 text-center">
                      <input
                        type="checkbox"
                        checked={stageRows.length > 0 && stageRows.every((row) => isSelected(row.id))}
                        onChange={() => (stageRows.every((row) => isSelected(row.id)) ? clearSelection() : selectAllCurrent())}
                        aria-label="تحديد كل طلبات المرحلة"
                        className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="text-center w-12">#</th>
                  <th className="text-center w-24">المنصة</th>
                  <th className="text-center w-40">رقم الطلب</th>
                  <th>العميل</th>
                  <th className="text-center w-32">المندوب</th>
                  <th className="text-center w-24">النوع</th>
                  <th className="text-center w-28">القيمة</th>
                  <th className="text-center w-28">المرحلة</th>
                  <th className="text-center w-36">الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {stageRows.map((order, index) => (
                  <tr key={order.id} className="hover:bg-slate-50/80">
                    {actionable && (
                      <td className="text-center">
                        <input
                          type="checkbox"
                          checked={isSelected(order.id)}
                          onChange={() => toggle(order.id)}
                          aria-label={`تحديد الطلب ${order.external_order_id}`}
                          className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="text-center text-xs text-slate-400 font-mono">{index + 1}</td>
                    <td className="text-center">
                      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                        {platformLabel(order.source_app)}
                      </span>
                    </td>
                    <td className="text-center text-xs font-mono font-bold text-[var(--primary)]" dir="ltr">
                      {order.external_order_id}
                    </td>
                    <td className="font-semibold text-slate-800 text-sm">{customerName(order.customer_id)}</td>
                    <td className="text-center text-xs">
                      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">
                        {repName(order.rep_id)}
                      </span>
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
                      </div>
                    </td>
                    <td className="text-center">
                      {order.stage === 'loading' && (
                        <button
                          type="button"
                          className="app-btn app-btn-sm app-btn-ghost text-xs"
                          onClick={() => { void runPrintLoading([order]) }}
                        >
                          طباعة الإذن
                        </button>
                      )}
                      {actionButton(order)}
                    </td>
                  </tr>
                ))}
              </tbody>
              {stageRows.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-200">
                    <td colSpan={actionable ? 7 : 6} className="px-3.5 py-3 text-slate-700 font-extrabold">
                      إجمالي المرحلة ({stageRows.length} طلب)
                    </td>
                    <td className="px-3.5 py-3 text-center text-sm font-extrabold text-slate-900 num" dir="ltr">
                      {formatMoney(stageRows.reduce((sum, row) => sum + orderDisplayTotal(row), 0), { withCurrency: false })}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        cards={stageRows.map((order) => (
          <div key={order.id} className="app-card p-3.5 shadow-sm space-y-2.5">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
              <div className="min-w-0">
                <span className="block truncate text-sm font-extrabold text-slate-800">{customerName(order.customer_id)}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] font-bold text-[var(--primary)]" dir="ltr">{order.external_order_id}</span>
                  <StageBadge stage={order.stage} />
                </div>
              </div>
              <span className="num text-sm font-extrabold text-slate-900" dir="ltr">
                {formatMoney(orderDisplayTotal(order), { withCurrency: false })}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <div>
                <span className="block text-[10px] text-slate-500">المنصة / المندوب</span>
                <span className="font-semibold text-slate-700">
                  {platformLabel(order.source_app)} • {repName(order.rep_id)}
                </span>
              </div>
              <div className="text-end">
                <span className="block text-[10px] text-slate-500">عدد الأصناف</span>
                <span className="num font-bold text-slate-700">{formatNumber(order.lines.length)}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
              {actionable && (
                <label className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600">
                  <input
                    type="checkbox"
                    checked={isSelected(order.id)}
                    onChange={() => toggle(order.id)}
                    className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                  />
                  تحديد
                </label>
              )}
              {order.stage === 'loading' && (
                <button
                  type="button"
                  className="app-btn app-btn-ghost app-btn-sm text-xs"
                  onClick={() => { void runPrintLoading([order]) }}
                >
                  طباعة الإذن
                </button>
              )}
              {actionButton(order)}
            </div>
          </div>
        ))}
      />

      {outcomeOrder && (
        <DeliveryOutcomeModal
          order={outcomeOrder}
          productById={productById}
          onClose={() => setOutcomeOrder(null)}
          onSaved={(message) => {
            showToast(message)
            changeStage('outcome')
          }}
        />
      )}
    </div>
  )
}
