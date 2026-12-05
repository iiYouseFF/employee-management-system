import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import {
  useProductStock,
  useStockMovements,
  useStockValuation,
  useReceiveStock,
  useAdjustStock,
  type ProductStockRow,
  type StockMovementRow,
  type StockValuationRow,
} from '@/features/inventory/useInventory'
import { useProducts } from '@/features/products/useProducts'
import { formatNumber, formatPackagedStock, getTodayISO } from '@/shared/lib/format'
import { useDatePreset } from '@/shared/hooks/useDatePreset'
import { useTextFilter } from '@/shared/hooks/useTextFilter'
import Modal from '@/shared/ui/Modal'
import { usePrintPrompt } from '@/shared/ui/PrintSizePrompt'
import Pagination from '@/shared/ui/Pagination'
import PageHeader from '@/shared/ui/PageHeader'
import FilterToolbar from '@/shared/ui/FilterToolbar'
import ResponsiveDataView from '@/shared/ui/ResponsiveDataView'
import SearchableSelect from '@/shared/ui/SearchableSelect'
import { toSearchableOptions } from '@/shared/ui/searchableSelectUtils'
import BulkProductMatrixModal from '@/features/sales/BulkProductMatrixModal'
import ProductConsumptionModal from '@/features/products/ProductConsumptionModal'
import {
  printLowStockReport,
  shareLowStockWhatsApp,
  printStockCountReport,
  shareStockCountWhatsApp,
  printCurrentStockReport,
  type LowStockReportRow,
} from '@/features/reporting/pdfGenerators'
import { LOW_STOCK_THRESHOLD } from '@/shared/lib/stockThresholds'
import { useAuth } from '@/features/auth/useAuth'
import { getUiLang, localISODate } from '@/shared/lib/bilingual'

// ─── Stock-in form modal ──────────────────────────────────────────────────────
function StockInModal({
  products,
  defaultProductId,
  onClose,
  onSuccess,
}: {
  products: { id: string; name_ar: string; sku: string | null; unit: string | null }[]
  defaultProductId?: string
  onClose: () => void
  onSuccess: () => void
}) {
  const receive = useReceiveStock()
  const [form, setForm] = useState({
    product_id: defaultProductId ?? '',
    qty: '',
    unit_cost: '',
    notes: '',
    expiry_date: '',
    batch_number: '',
  })
  const [err, setErr] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    if (!form.product_id) { setErr('اختر المنتج'); return }
    const qty = parseFloat(form.qty)
    const cost = parseFloat(form.unit_cost)
    if (!qty || qty <= 0) { setErr('الكمية يجب أن تكون أكبر من صفر'); return }
    if (isNaN(cost) || cost < 0) { setErr('تكلفة الوحدة غير صحيحة'); return }

    try {
      await receive.mutateAsync({
        productId: form.product_id,
        qty,
        unitCost: cost,
        notes: form.notes || undefined,
        expiryDate: form.expiry_date || undefined,
        batchNumber: form.batch_number || undefined,
      })
      onSuccess()
    } catch (e: unknown) {
      setErr((e as Error).message)
    }
  }

  return (
    <Modal
      title="استلام بضاعة يدوي (بدون فاتورة مورد)"
      subtitle="للبضاعة غير المرتبطة بفاتورة مورد. المشتريات من مورد تُسجّل من تبويب الموردين ← مشتريات الموردين."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">المنتج *</label>
          <SearchableSelect
            options={toSearchableOptions(products)}
            value={form.product_id}
            onChange={(id) => setForm((f) => ({ ...f, product_id: id }))}
            placeholder="— اختر منتجاً —"
            searchPlaceholder="ابحث باسم المنتج أو SKU..."
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">الكمية *</label>
            <input
              type="number" min={0.001} step="any"
              value={form.qty}
              onChange={(e) => setForm((f) => ({ ...f, qty: e.target.value }))}
              className="app-input font-mono" dir="ltr" placeholder="0"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">تكلفة الوحدة (ج.م) *</label>
            <input
              type="number" min={0} step="any"
              value={form.unit_cost}
              onChange={(e) => setForm((f) => ({ ...f, unit_cost: e.target.value }))}
              className="app-input font-mono" dir="ltr" placeholder="0.00"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">تاريخ انتهاء الصلاحية</label>
            <input
              type="date"
              value={form.expiry_date}
              onChange={(e) => setForm((f) => ({ ...f, expiry_date: e.target.value }))}
              className="app-input text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">رقم التشغيلة (Batch/Lot)</label>
            <input
              type="text"
              value={form.batch_number}
              onChange={(e) => setForm((f) => ({ ...f, batch_number: e.target.value }))}
              className="app-input font-mono text-xs"
              dir="ltr"
              placeholder="LOT-1234"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">ملاحظات / مرجع</label>
          <input
            type="text"
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            className="app-input" placeholder="رقم فاتورة المورد أو ملاحظة"
          />
        </div>

        {err && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 font-medium">
            {err}
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <button type="submit" disabled={receive.isPending} className="app-btn app-btn-primary flex-1">
            {receive.isPending ? 'جاري الحفظ...' : 'تسجيل الاستلام'}
          </button>
          <button type="button" onClick={onClose} className="app-btn app-btn-ghost px-5">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ─── Adjustment form modal ────────────────────────────────────────────────────
function AdjustStockModal({
  products,
  defaultProductId,
  onClose,
  onSuccess,
}: {
  products: { id: string; name_ar: string; sku: string | null }[]
  defaultProductId?: string
  onClose: () => void
  onSuccess: () => void
}) {
  const adjust = useAdjustStock()
  const [form, setForm] = useState({
    product_id: defaultProductId ?? '',
    qty_delta: '',
    notes: '',
  })
  const [err, setErr] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    if (!form.product_id) { setErr('اختر المنتج'); return }
    const delta = parseFloat(form.qty_delta)
    if (isNaN(delta) || delta === 0) { setErr('الكمية يجب أن تكون مختلفة عن صفر'); return }

    try {
      await adjust.mutateAsync({
        productId: form.product_id,
        qtyDelta: delta,
        notes: form.notes || undefined,
      })
      onSuccess()
    } catch (e: unknown) {
      setErr((e as Error).message)
    }
  }

  return (
    <Modal title="تسوية مخزون (Adjustment)" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">المنتج *</label>
          <SearchableSelect
            options={toSearchableOptions(products)}
            value={form.product_id}
            onChange={(id) => setForm((f) => ({ ...f, product_id: id }))}
            placeholder="— اختر منتجاً —"
            searchPlaceholder="ابحث باسم المنتج أو SKU..."
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">
            كمية التعديل * <span className="text-slate-400 font-normal">(موجب = إضافة، سالب = خصم)</span>
          </label>
          <input
            type="number" step="any"
            value={form.qty_delta}
            onChange={(e) => setForm((f) => ({ ...f, qty_delta: e.target.value }))}
            className="app-input font-mono" dir="ltr" placeholder="+5 أو -3"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">سبب التسوية *</label>
          <input
            type="text"
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            className="app-input" placeholder="تلف / فرق جرد / تصحيح..."
            required
          />
        </div>

        {err && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 font-medium">
            {err}
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <button type="submit" disabled={adjust.isPending} className="app-btn app-btn-primary flex-1">
            {adjust.isPending ? 'جاري الحفظ...' : 'تطبيق التسوية'}
          </button>
          <button type="button" onClick={onClose} className="app-btn app-btn-ghost px-5">
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ─── Movement history panel ───────────────────────────────────────────────────
function MovementTypeLabel({ type }: { type: string }) {
  if (type === 'in') return <span className="badge badge-success text-[10px]">وارد</span>
  if (type === 'out') return <span className="badge badge-primary text-[10px]">صادر</span>
  return <span className="badge text-[10px] bg-amber-50 text-amber-800 border-amber-200">تسوية</span>
}

function movementReferenceLabel(type: string) {
  if (type === 'cash_invoice') return 'فاتورة كاش'
  if (type === 'credit_invoice') return 'فاتورة آجل'
  if (type === 'manual') return 'استلام يدوي'
  if (type === 'adjustment') return 'تسوية'
  if (type === 'supplier_purchase') return 'فاتورة مشتريات'
  if (type === 'supplier_purchase_history') return 'فاتورة مشتريات (معدّلة)'
  if (type === 'reversal') return 'عكس قيد'
  return type
}

function shiftISODate(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, (m || 1) - 1, (d || 1) + days)
  return localISODate(dt)
}

interface ExportMenuItem {
  id: string
  label: string
  hint?: string
  disabled?: boolean
  tone?: 'teal' | 'primary' | 'emerald' | 'orange'
  onClick: () => void
}

function InventoryExportMenu({ items }: { items: ExportMenuItem[] }) {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (items.length === 0) return null

  const toneClasses: Record<NonNullable<ExportMenuItem['tone']>, string> = {
    teal: 'text-teal-800 hover:bg-teal-50',
    primary: 'text-primary-800 hover:bg-primary-50',
    emerald: 'text-emerald-800 hover:bg-emerald-50',
    orange: 'text-orange-800 hover:bg-orange-50',
  }

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="app-btn app-btn-ghost text-xs py-2 whitespace-nowrap"
      >
        <svg className="w-4 h-4 text-slate-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
        </svg>
        <span>طباعة وتصدير</span>
        <svg
          className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute end-0 mt-2 w-64 origin-top-end rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ring-1 ring-black/5 z-50 space-y-0.5"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              title={item.hint}
              onClick={() => {
                setOpen(false)
                item.onClick()
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-bold text-start transition-colors disabled:opacity-50 ${
                item.tone ? toneClasses[item.tone] : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Main InventoryTab ────────────────────────────────────────────────────────
interface InventoryTabProps {
  isReadOnly?: boolean
  companyName?: string
  initialAlertFilter?: 'low_stock' | 'out_of_stock' | 'alerts' | 'all'
  canExportPrint?: boolean
}

export default function InventoryTab({
  isReadOnly = false,
  companyName,
  initialAlertFilter = 'all',
  canExportPrint = true,
}: InventoryTabProps) {
  const { data: products = [], isLoading: loadingProducts, error: productsError } = useProducts()
  const { data: stock = [], isLoading: loadingStock, error: stockError } = useProductStock()
  const receiveStockMutation = useReceiveStock()
  const [activeSection, setActiveSection] = useState<'onhand' | 'movements' | 'valuation' | 'alerts'>(
    initialAlertFilter !== 'all' ? 'alerts' : 'onhand'
  )
  const [stockInOpen, setStockInOpen] = useState(false)
  const [stockInDefaultId, setStockInDefaultId] = useState<string | undefined>()
  const [bulkReceiveOpen, setBulkReceiveOpen] = useState(false)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [adjustDefaultId, setAdjustDefaultId] = useState<string | undefined>()
  const [analyticsRow, setAnalyticsRow] = useState<ProductStockRow | null>(null)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [search, setSearch] = useState('')
  const [filterCategory, setFilterCategory] = useState('all')
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'has_balance' | 'zero'>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [alertFilter, setAlertFilter] = useState<'all' | 'out_of_stock' | 'low_stock' | 'expired' | 'expiring_soon'>(
    initialAlertFilter === 'alerts' ? 'all' : initialAlertFilter
  )
  const [sharingLowStock, setSharingLowStock] = useState(false)
  const [sharingStockCount, setSharingStockCount] = useState(false)
  const [stockCountScope, setStockCountScope] = useState<'all' | 'filtered'>('all')
  const { can } = useAuth()
  // Managers always pass `can`; reps need both inventory view and print/export rights.
  const canPrintStockCount = canExportPrint && can('view_inventory')

  // Movement filter
  const [movFilter, setMovFilter] = useState({ productId: '' })
  const { preset, from, to, setPreset, setFrom, setTo, reset } = useDatePreset('all')
  const { data: movements = [], isLoading: loadingMovements, error: movementsError } = useStockMovements({
    productId: movFilter.productId || undefined,
    from: from || undefined,
    to: to || undefined,
  })
  // Dedicated window (±1 day) so Movements tab filters and UTC midnight offsets do not skew Today's KPI.
  const todayISO = getTodayISO()
  const yesterdayISO = shiftISODate(todayISO, -1)
  const tomorrowISO = shiftISODate(todayISO, 1)
  const { data: todayWindowMovements = [] } = useStockMovements({
    from: yesterdayISO,
    to: tomorrowISO,
  })
  const todayMovementsCount = useMemo(
    () => todayWindowMovements.filter((m) => localISODate(new Date(m.created_at)) === todayISO).length,
    [todayWindowMovements, todayISO]
  )
  const { data: valuation = [], isLoading: loadingValuation, error: valuationError } = useStockValuation()

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type })
    setTimeout(() => setToast(null), 3500)
  }, [])

  // Row-level stock-in actions preselect the clicked product; the header action leaves it blank.
  const openStockIn = (productId?: string) => {
    setStockInDefaultId(productId)
    setStockInOpen(true)
  }

  const categories = useMemo(() => {
    const s = new Set<string>()
    stock.forEach((r: ProductStockRow) => { if (r.category) s.add(r.category) })
    return Array.from(s).sort()
  }, [stock])

  const scopedStock = useMemo(() => {
    return stock.filter((r: ProductStockRow) => {
      const matchCat = filterCategory === 'all' || r.category === filterCategory
      const onHand = Number(r.on_hand) || 0
      const matchBalance =
        balanceFilter === 'all' ||
        (balanceFilter === 'has_balance' && onHand > 0) ||
        (balanceFilter === 'zero' && onHand <= 0)
      const isActive = r.is_active !== false
      const matchStatus =
        statusFilter === 'all' ||
        (statusFilter === 'active' && isActive) ||
        (statusFilter === 'inactive' && !isActive)
      return matchCat && matchBalance && matchStatus
    })
  }, [stock, filterCategory, balanceFilter, statusFilter])

  const filteredStock = useTextFilter(
    scopedStock,
    search,
    (r: ProductStockRow) => [r.name_ar, r.name_en, r.sku, r.category],
  )

  const currentStockReportRows = useMemo(
    () =>
      stock
        .filter((row: ProductStockRow) => row.is_active !== false && Number(row.on_hand) > 0)
        .map((row: ProductStockRow) => ({
          name_ar: row.name_ar,
          name_en: row.name_en,
          sku: row.sku,
          category: row.category,
          unit: row.unit,
          on_hand: Number(row.on_hand) || 0,
          reserved_qty: Number(row.reserved_qty) || 0,
          available_qty: Number(row.available_qty ?? row.on_hand) || 0,
          avg_cost: Number(row.avg_cost) || 0,
          stock_value: Number(row.stock_value) || 0,
        })),
    [stock]
  )

  const { productSortOrderById, skuByProductId } = useMemo(() => {
    const orderById = new Map<string, number | null>()
    const skuMap = new Map<string, string | null>()
    products.forEach((product) => {
      orderById.set(product.id, product.sort_order ?? null)
      skuMap.set(product.id, product.sku ?? null)
    })
    return { productSortOrderById: orderById, skuByProductId: skuMap }
  }, [products])

  const stockCountRows = useMemo(() => {
    // "Filtered" mirrors the on-screen list exactly (all active filters, incl. status);
    // "All" is the full active-product list for a complete warehouse count.
    const source =
      stockCountScope === 'filtered'
        ? filteredStock
        : stock.filter((row: ProductStockRow) => row.is_active !== false)
    return source.map((row: ProductStockRow) => ({
      name_ar: row.name_ar,
      name_en: row.name_en,
      sku: row.sku,
      category: row.category,
      unit: row.unit,
      current_stock: Number(row.on_hand) || 0,
      sort_order: productSortOrderById.get(row.product_id) ?? null,
      is_active: row.is_active,
    }))
  }, [stockCountScope, stock, filteredStock, productSortOrderById])
  const stockCountCategory = stockCountScope === 'filtered' ? filterCategory : 'all'

  const totalStockValue = useMemo(
    () => valuation.reduce((s: number, r: StockValuationRow) => s + (Number(r.stock_value) || 0), 0),
    [valuation]
  )

  const activeStock = useMemo(() => stock.filter((r: ProductStockRow) => r.is_active !== false), [stock])

  const lowStockCount = activeStock.filter((r: ProductStockRow) => r.alert_status === 'out_of_stock' || r.alert_status === 'low_stock').length
  const expiredCount = activeStock.filter((r: ProductStockRow) => r.alert_status === 'expired').length
  const expiringSoonCount = activeStock.filter((r: ProductStockRow) => r.alert_status === 'expiring_soon').length
  const totalAlertsCount = activeStock.filter((r: ProductStockRow) => r.alert_status && r.alert_status !== 'ok').length

  const alertProducts = useMemo(() => {
    return activeStock.filter((r: ProductStockRow) => {
      if (alertFilter === 'all') return r.alert_status && r.alert_status !== 'ok'
      return r.alert_status === alertFilter
    })
  }, [activeStock, alertFilter])

  // Pagination
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(15)

  useEffect(() => {
    setCurrentPage(1)
  }, [activeSection, search, filterCategory, balanceFilter, statusFilter, alertFilter, movFilter.productId, from, to])

  const totalStockPages = Math.ceil(filteredStock.length / pageSize) || 1
  const paginatedStock = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredStock.slice(start, start + pageSize)
  }, [filteredStock, currentPage, pageSize])

  const totalMovementPages = Math.ceil(movements.length / pageSize) || 1
  const paginatedMovements = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return movements.slice(start, start + pageSize)
  }, [movements, currentPage, pageSize])

  const totalValuationPages = Math.ceil(valuation.length / pageSize) || 1
  const paginatedValuation = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return valuation.slice(start, start + pageSize)
  }, [valuation, currentPage, pageSize])

  const totalAlertPages = Math.ceil(alertProducts.length / pageSize) || 1
  const paginatedAlerts = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return alertProducts.slice(start, start + pageSize)
  }, [alertProducts, currentPage, pageSize])

  const lowStockReportRows = useMemo<LowStockReportRow[]>(
    () =>
      stock
        .filter((row) => row.is_active !== false && (row.alert_status === 'low_stock' || row.alert_status === 'out_of_stock'))
        .map((row) => ({
          name_ar: row.name_ar,
          sku: row.sku,
          category: row.category,
          unit: row.unit,
          available_qty: Number(row.available_qty) || 0,
          min_stock_alert: Number(row.min_stock_alert) || undefined,
          alert_status: row.alert_status,
          has_package: row.has_package,
          package_unit: row.package_unit,
          units_per_package: row.units_per_package,
        })),
    [stock]
  )

  const [printSizePrompt, promptForSize] = usePrintPrompt()

  const handlePrintLowStock = useCallback(async () => {
    if (!lowStockReportRows.length) {
      showToast('لا توجد أصناف نواقص حالياً')
      return false
    }
    const paperSize = await promptForSize()
    if (!paperSize) return false
    const printed = await printLowStockReport({ rows: lowStockReportRows, companyName }, paperSize)
    if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة', 'error')
    return printed
  }, [lowStockReportRows, companyName, showToast, promptForSize])

  const handleShareLowStock = async () => {
    if (!lowStockReportRows.length) {
      showToast('لا توجد أصناف نواقص حالياً')
      return
    }
    setSharingLowStock(true)
    try {
      await shareLowStockWhatsApp({ rows: lowStockReportRows, companyName })
      showToast('تم تجهيز قائمة النواقص للمشاركة عبر واتساب')
    } catch {
      showToast('تعذر مشاركة قائمة النواقص. حاول مرة أخرى.', 'error')
    } finally {
      setSharingLowStock(false)
    }
  }

  const handlePrintCurrentStock = async () => {
    if (!currentStockReportRows.length) {
      showToast('لا توجد أصناف برصيد حالي أكبر من صفر لطباعتها')
      return false
    }
    const paperSize = await promptForSize()
    if (!paperSize) return false
    const printed = await printCurrentStockReport(
      {
        rows: currentStockReportRows,
        companyName,
        dir: getUiLang() === 'en' ? 'ltr' : 'rtl',
      },
      paperSize
    )
    if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة', 'error')
    return printed
  }

  const stockCountInput = {
    rows: stockCountRows,
    categoryFilter: stockCountCategory,
    companyName,
    dir: getUiLang() === 'en' ? ('ltr' as const) : ('rtl' as const),
  }

  const handlePrintStockCount = async () => {
    if (!stockCountRows.length) {
      showToast('لا توجد أصناف مطابقة لطباعة كشف الجرد')
      return false
    }
    const paperSize = await promptForSize()
    if (!paperSize) return false
    const printed = await printStockCountReport(stockCountInput, paperSize)
    if (!printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة', 'error')
    return printed
  }

  const handleShareStockCount = async () => {
    if (!stockCountRows.length) {
      showToast('لا توجد أصناف مطابقة لمشاركة كشف الجرد')
      return
    }
    setSharingStockCount(true)
    try {
      await shareStockCountWhatsApp(stockCountInput)
      showToast('تم تجهيز كشف الجرد للمشاركة عبر واتساب')
    } catch {
      showToast('تعذر مشاركة كشف الجرد. حاول مرة أخرى.', 'error')
    } finally {
      setSharingStockCount(false)
    }
  }

  useEffect(() => {
    if (!canExportPrint) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'n' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return
      void handlePrintLowStock()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handlePrintLowStock, canExportPrint])

  if (loadingProducts || loadingStock) {
    return (
      <div className="flex justify-center items-center py-16 text-slate-500 gap-3">
        <div className="h-6 w-6 border-4 border-slate-200 border-t-primary-700 rounded-full animate-spin" />
        <span className="font-semibold text-sm">جاري تحميل بيانات المخزون...</span>
      </div>
    )
  }

  return (
    <div className="space-y-5" dir="rtl">
      {/* Toast */}
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          className={`fixed top-5 end-5 z-50 animate-slide-in text-white px-4 py-2.5 rounded-xl shadow-lg text-sm font-semibold ${
            toast.type === 'error' ? 'bg-rose-700' : 'bg-emerald-700'
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Header */}
      <PageHeader
        title="إدارة المخزون"
        subtitle="تتبع الكميات والتكاليف وتاريخ الحركات — الاستلام هنا للبضاعة بدون فاتورة مورد؛ المشتريات من مورد تُسجّل من تبويب الموردين."
        count={stock.length}
        actions={
          <>
            {!isReadOnly && (
              <>
                <button type="button" onClick={() => openStockIn()} className="app-btn app-btn-primary text-xs py-2 whitespace-nowrap">
                  <span>+</span> استلام فردي (بدون فاتورة)
                </button>
                <button
                  type="button"
                  onClick={() => setBulkReceiveOpen(true)}
                  className="app-btn app-btn-primary bg-indigo-700 hover:bg-indigo-800 text-xs py-2 whitespace-nowrap"
                >
                  <span>+</span> استلام بضاعة متعددة (Matrix)
                </button>
                <button
                  type="button"
                  onClick={() => { setAdjustDefaultId(undefined); setAdjustOpen(true) }}
                  className="app-btn app-btn-ghost text-xs py-2 border-amber-300 text-amber-800 hover:bg-amber-50 whitespace-nowrap"
                >
                  تسوية مخزون
                </button>
              </>
            )}
            {canExportPrint && (
              <InventoryExportMenu
                items={[
                  ...(canPrintStockCount
                    ? [
                        {
                          id: 'current-stock-pdf',
                          label: 'طباعة الأرصدة الحالية (PDF)',
                          hint: 'طباعة تقرير PDF بالأصناف التي رصيدها الحالي أكبر من صفر',
                          tone: 'teal' as const,
                          onClick: () => void handlePrintCurrentStock(),
                        },
                        {
                          id: 'stock-count-pdf',
                          label: 'طباعة كشف جرد',
                          hint: 'طباعة كشف جرد فارغ لتسجيل الأعداد الفعلية',
                          tone: 'primary' as const,
                          onClick: () => void handlePrintStockCount(),
                        },
                        {
                          id: 'stock-count-whatsapp',
                          label: sharingStockCount ? 'جاري المشاركة...' : 'مشاركة كشف الجرد واتساب',
                          disabled: sharingStockCount,
                          tone: 'emerald' as const,
                          onClick: () => void handleShareStockCount(),
                        },
                      ]
                    : []),
                  {
                    id: 'low-stock-pdf',
                    label: 'طباعة النواقص (N)',
                    hint: `طباعة الأصناف التي رصيدها ${formatNumber(LOW_STOCK_THRESHOLD)} أو أقل`,
                    tone: 'orange' as const,
                    onClick: () => void handlePrintLowStock(),
                  },
                  {
                    id: 'low-stock-whatsapp',
                    label: sharingLowStock ? 'جاري المشاركة...' : 'مشاركة النواقص واتساب',
                    disabled: sharingLowStock,
                    tone: 'emerald' as const,
                    onClick: () => void handleShareLowStock(),
                  },
                ]}
              />
            )}
          </>
        }
      />

      {/* KPI strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="app-card p-4">
          <p className="text-xs text-slate-500 font-medium">إجمالي المنتجات</p>
          <p className="text-2xl font-extrabold text-slate-800 mt-1">{stock.length}</p>
        </div>
        <div className="app-card p-4">
          <p className="text-xs text-slate-500 font-medium">قيمة المخزون</p>
          <p className="text-2xl font-extrabold text-emerald-700 mt-1 font-mono">
            {formatNumber(totalStockValue)} <span className="text-sm font-bold text-slate-500">ج.م</span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setActiveSection('alerts'); setAlertFilter('all') }}
          className={`app-card p-4 text-start w-full cursor-pointer transition-all hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
            totalAlertsCount > 0 ? 'border-amber-300 bg-amber-50/50' : ''
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 font-medium">تنبيهات المخزون والصلاحية</p>
            {totalAlertsCount > 0 && (
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
            )}
          </div>
          <p className={`text-2xl font-extrabold mt-1 ${totalAlertsCount > 0 ? 'text-amber-700' : 'text-slate-800'}`}>
            {totalAlertsCount}
          </p>
          <div className="text-[10px] text-slate-500 mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
            <span>النواقص (≤{formatNumber(LOW_STOCK_THRESHOLD)}): {lowStockCount}</span>
            <span>•</span>
            <span>صلاحية: {expiredCount + expiringSoonCount}</span>
          </div>
        </button>
        <div className="app-card p-4">
          <p className="text-xs text-slate-500 font-medium">حركات اليوم</p>
          <p className="text-2xl font-extrabold text-slate-800 mt-1">
            {todayMovementsCount}
          </p>
        </div>
      </div>

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label="أقسام المخزون"
        className="flex gap-2 border-b border-border pb-0 overflow-x-auto scrollbar-none"
      >
        {[
          { key: 'onhand', label: 'الأرصدة الحالية' },
          {
            key: 'alerts',
            label: `التنبيهات والصلاحية ${totalAlertsCount > 0 ? `(${totalAlertsCount})` : ''}`,
            highlight: totalAlertsCount > 0
          },
          { key: 'movements', label: 'تاريخ الحركات' },
          { key: 'valuation', label: 'تقييم المخزون' },
        ].map(({ key, label, highlight }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeSection === key}
            onClick={() => setActiveSection(key as typeof activeSection)}
            className={`px-4 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeSection === key
                ? 'border-primary-600 text-primary-700 bg-primary-50/60'
                : highlight
                ? 'border-transparent text-rose-600 hover:text-rose-700 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <span>{label}</span>
            {highlight && activeSection !== key && (
              <span className="w-2 h-2 rounded-full bg-rose-500" />
            )}
          </button>
        ))}
      </div>

      {/* ── On-hand ── */}
      {activeSection === 'onhand' && (
        <div className="space-y-3">
          <FilterToolbar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="بحث باسم المنتج أو SKU..."
            onReset={() => { setSearch(''); setFilterCategory('all'); setBalanceFilter('all'); setStatusFilter('all') }}
            hasActiveFilters={!!search.trim() || filterCategory !== 'all' || balanceFilter !== 'all' || statusFilter !== 'all'}
          >
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="app-select text-sm"
            >
              <option value="all">جميع الفئات</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={balanceFilter}
              onChange={(e) => setBalanceFilter(e.target.value as 'all' | 'has_balance' | 'zero')}
              className="app-select text-sm"
              aria-label="فلتر الرصيد"
            >
              <option value="all">كل الأرصدة</option>
              <option value="has_balance">له رصيد فقط</option>
              <option value="zero">بدون رصيد (≤ 0)</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              className="app-select text-sm"
              aria-label="فلتر حالة المنتج"
            >
              <option value="all">كل الحالات</option>
              <option value="active">نشط</option>
              <option value="inactive">غير نشط</option>
            </select>
            {canPrintStockCount && (
              <div
                className="flex items-center gap-1 bg-slate-100 rounded-xl p-1"
                role="group"
                aria-label="نطاق كشف الجرد"
              >
                {(
                  [
                    ['all', 'كل الأصناف النشطة'],
                    ['filtered', 'العرض المفلتر'],
                  ] as const
                ).map(([scope, label]) => (
                  <button
                    key={scope}
                    type="button"
                    aria-pressed={stockCountScope === scope}
                    onClick={() => setStockCountScope(scope)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                      stockCountScope === scope
                        ? 'bg-white text-primary-800 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </FilterToolbar>

          <ResponsiveDataView
            loading={loadingStock}
            error={stockError || productsError ? 'تعذّر تحميل بيانات المخزون.' : undefined}
            hasData={filteredStock.length > 0}
            empty={
              search.trim() || filterCategory !== 'all' || balanceFilter !== 'all' || statusFilter !== 'all'
                ? 'لا توجد منتجات مطابقة للفلاتر المختارة'
                : 'لا توجد منتجات في المخزون'
            }
            table={(
              <div className="overflow-x-auto rounded-2xl border border-border shadow-sm">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th className="text-start">المنتج</th>
                      <th className="text-center">الفئة</th>
                      <th className="text-center">الوحدة</th>
                      <th className="text-center">الرصيد الفعلي</th>
                      <th className="text-center">المحجوز</th>
                      <th className="text-center">متاح للطلب (ATP)</th>
                      <th className="text-center">الصلاحية والتنبيهات</th>
                      <th className="text-center">متوسط التكلفة</th>
                      <th className="text-center">قيمة المخزون</th>
                      <th className="text-center">سعر البيع</th>
                      <th className="text-center w-40">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedStock.map((row: ProductStockRow) => {
                      const onHand = Number(row.on_hand)
                      const reserved = Number(row.reserved_qty || 0)
                      const available = Number(row.available_qty ?? onHand)
                      const threshold = Number(row.min_stock_alert) > 0 ? Number(row.min_stock_alert) : LOW_STOCK_THRESHOLD
                      const isLow = available <= 0
                      return (
                        <tr key={row.product_id} className={isLow ? 'bg-amber-50/60' : ''}>
                          <td>
                            <button
                              type="button"
                              onClick={() => setAnalyticsRow(row)}
                              className="font-semibold text-slate-800 text-sm text-start hover:text-primary-700"
                              title="فتح تحليل مبيعات الصنف"
                            >
                              {row.name_ar}
                            </button>
                            {row.name_en && <div className="text-xs text-slate-400">{row.name_en}</div>}
                            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                              {row.sku && (
                                <span className="text-[10px] font-mono text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                                  {row.sku}
                                </span>
                              )}
                              {row.is_active === false && (
                                <span className="badge badge-neutral text-[10px]">غير نشط</span>
                              )}
                            </div>
                          </td>
                          <td className="text-center text-xs text-slate-600">{row.category || '-'}</td>
                          <td className="text-center text-xs text-slate-600">{row.unit || '-'}</td>
                          <td className="text-center font-mono text-xs text-slate-700">
                            {formatPackagedStock(onHand, {
                              hasPackage: row.has_package,
                              packageUnit: row.package_unit,
                              unitsPerPackage: row.units_per_package,
                              baseUnit: row.unit,
                            })}
                          </td>
                          <td className="text-center font-mono text-xs text-amber-700 font-semibold">
                            {reserved > 0 ? formatNumber(reserved) : '-'}
                          </td>
                          <td className="text-center">
                            <span
                              className={`font-mono font-bold text-sm ${
                                isLow ? 'text-rose-600' : available < threshold ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {formatPackagedStock(available, {
                                hasPackage: row.has_package,
                                packageUnit: row.package_unit,
                                unitsPerPackage: row.units_per_package,
                                baseUnit: row.unit,
                              })}
                            </span>
                            {isLow && (
                              <span className="block text-[10px] text-rose-500 font-semibold">غير متاح</span>
                            )}
                          </td>
                          <td className="text-center">
                            {row.alert_status === 'out_of_stock' && (
                              <span className="badge text-[10px] bg-rose-50 text-rose-700 border-rose-200">نفد المخزون</span>
                            )}
                            {row.alert_status === 'expired' && (
                              <span className="badge text-[10px] bg-rose-100 text-rose-800 border-rose-300">منتهي الصلاحية</span>
                            )}
                            {row.alert_status === 'expiring_soon' && (
                              <span className="badge text-[10px] bg-amber-50 text-amber-800 border-amber-300">
                                ينتهي خلال {row.days_to_expiry} يوم
                              </span>
                            )}
                            {row.alert_status === 'low_stock' && (
                              <span className="badge text-[10px] bg-orange-50 text-orange-800 border-orange-300">
                                ناقص (حد الأمان: {formatNumber(row.min_stock_alert)})
                              </span>
                            )}
                            {row.alert_status === 'ok' && row.expiry_date && (
                              <span className="text-[10px] text-slate-500 font-mono">
                                صالح حتى {row.expiry_date}
                              </span>
                            )}
                            {row.alert_status === 'ok' && !row.expiry_date && (
                              <span className="text-[10px] text-slate-400">—</span>
                            )}
                          </td>
                          <td className="text-center font-mono text-xs text-slate-700">
                            {formatNumber(row.avg_cost)}
                          </td>
                          <td className="text-center font-mono font-semibold text-slate-800 text-sm">
                            {formatNumber(row.stock_value)}
                          </td>
                          <td className="text-center font-mono text-xs text-slate-700">
                            {formatNumber(row.price)}
                          </td>
                          <td>
                            <div className="flex gap-1 justify-center flex-wrap">
                              <button
                                type="button"
                                onClick={() => setAnalyticsRow(row)}
                                className="app-btn app-btn-sm app-btn-ghost text-[10px] text-primary-700 hover:border-primary-400"
                                title="تحليل مبيعات الصنف"
                              >
                                تحليل المبيعات
                              </button>
                              {!isReadOnly && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openStockIn(row.product_id)}
                                    className="app-btn app-btn-sm app-btn-ghost text-[10px] text-emerald-700 hover:border-emerald-400"
                                    title="استلام بضاعة"
                                  >
                                    وارد
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAdjustDefaultId(row.product_id)
                                      setAdjustOpen(true)
                                    }}
                                    className="app-btn app-btn-sm app-btn-ghost text-[10px] text-amber-700 hover:border-amber-400"
                                    title="تسوية"
                                  >
                                    تسوية
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            cards={paginatedStock.map((row: ProductStockRow) => {
              const onHand = Number(row.on_hand)
              const reserved = Number(row.reserved_qty || 0)
              const available = Number(row.available_qty ?? onHand)
              const threshold = Number(row.min_stock_alert) > 0 ? Number(row.min_stock_alert) : LOW_STOCK_THRESHOLD
              const isLow = available <= 0
              return (
                <div
                  key={row.product_id}
                  className={`bg-white rounded-2xl p-4 border shadow-card transition-all space-y-3 ${
                    isLow ? 'border-amber-300 bg-amber-50/40' : 'border-border'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <button
                        type="button"
                        onClick={() => setAnalyticsRow(row)}
                        className="font-bold text-slate-900 text-sm text-start hover:text-primary-700"
                      >
                        {row.name_ar}
                      </button>
                      {row.name_en && <p className="text-xs text-slate-400 font-sans" dir="ltr">{row.name_en}</p>}
                    </div>
                    <div className="text-end">
                      <span
                        className={`font-mono font-black text-base ${
                          isLow ? 'text-rose-600' : available < threshold ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatPackagedStock(available, {
                          hasPackage: row.has_package,
                          packageUnit: row.package_unit,
                          unitsPerPackage: row.units_per_package,
                          baseUnit: row.unit,
                        })}
                      </span>
                      <span className={`block text-[10px] font-semibold ${isLow ? 'text-rose-500' : 'text-slate-400'}`}>
                        {isLow ? 'غير متاح للطلب (ATP)' : 'متاح للطلب (ATP)'}
                      </span>
                    </div>
                  </div>

                  {(reserved > 0 || available !== onHand) && (
                    <div className="flex items-center justify-between text-xs bg-amber-50/70 border border-amber-200/70 rounded-xl px-3 py-1.5">
                      <span className="text-slate-600">
                        الرصيد الفعلي:{' '}
                        <strong className="font-mono text-slate-800">
                          {formatPackagedStock(onHand, {
                            hasPackage: row.has_package,
                            packageUnit: row.package_unit,
                            unitsPerPackage: row.units_per_package,
                            baseUnit: row.unit,
                          })}
                        </strong>
                      </span>
                      {reserved > 0 && (
                        <span className="text-amber-800 font-semibold">
                          محجوز: <strong className="font-mono">{formatNumber(reserved)}</strong>
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 flex-wrap text-xs pt-1 border-t border-border/40">
                    {row.category && <span className="badge badge-neutral text-xs">{row.category}</span>}
                    {row.sku && (
                      <span className="font-mono text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded border border-slate-200" dir="ltr">
                        {row.sku}
                      </span>
                    )}
                    {row.is_active === false && (
                      <span className="badge badge-neutral text-xs">غير نشط</span>
                    )}
                    {row.alert_status === 'out_of_stock' && (
                      <span className="badge text-xs bg-rose-50 text-rose-700 border-rose-200">نفد المخزون</span>
                    )}
                    {row.alert_status === 'expired' && (
                      <span className="badge text-xs bg-rose-100 text-rose-800 border-rose-300">منتهي الصلاحية</span>
                    )}
                    {row.alert_status === 'expiring_soon' && (
                      <span className="badge text-xs bg-amber-50 text-amber-800 border-amber-300">
                        ينتهي خلال {row.days_to_expiry} يوم
                      </span>
                    )}
                    {row.alert_status === 'low_stock' && (
                      <span className="badge text-xs bg-orange-50 text-orange-800 border-orange-300">
                        ناقص (حد الأمان: {formatNumber(row.min_stock_alert)})
                      </span>
                    )}
                    {row.alert_status === 'ok' && row.expiry_date && (
                      <span className="text-[11px] text-slate-500 font-mono">
                        صالح حتى {row.expiry_date}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-xs bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    <div>
                      <div className="text-[10px] text-slate-500">متوسط التكلفة</div>
                      <div className="font-mono font-bold text-slate-700 mt-0.5">{formatNumber(row.avg_cost)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">قيمة المخزون</div>
                      <div className="font-mono font-bold text-slate-800 mt-0.5">{formatNumber(row.stock_value)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">سعر البيع</div>
                      <div className="font-mono font-bold text-primary-800 mt-0.5">{formatNumber(row.price)}</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/50 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setAnalyticsRow(row)}
                      className="app-btn app-btn-sm app-btn-ghost text-xs text-primary-700 hover:border-primary-400"
                    >
                      تحليل المبيعات
                    </button>
                    {!isReadOnly && (
                      <>
                        <button
                          type="button"
                          onClick={() => openStockIn(row.product_id)}
                          className="app-btn app-btn-sm app-btn-ghost text-xs text-emerald-700 hover:border-emerald-400"
                        >
                          + وارد
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustDefaultId(row.product_id)
                            setAdjustOpen(true)
                          }}
                          className="app-btn app-btn-sm app-btn-ghost text-xs text-amber-700 hover:border-amber-400"
                        >
                          تسوية
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
            footer={(
          <Pagination
            currentPage={currentPage}
            totalPages={totalStockPages}
            totalItems={filteredStock.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
            )}
          />
        </div>
      )}

      {/* ── Alerts & Expiry Section ── */}
      {activeSection === 'alerts' && (
        <div className="space-y-4">
          <FilterToolbar
            onReset={() => setAlertFilter('all')}
            hasActiveFilters={alertFilter !== 'all'}
          >
          {/* Quick Filter Tabs for Alerts */}
          <div className="flex flex-wrap gap-2 items-center">
            {[
              { id: 'all', label: `جميع التنبيهات (${totalAlertsCount})` },
              { id: 'expired', label: `منتهي الصلاحية (${expiredCount})`, color: 'bg-rose-100 text-rose-800' },
              { id: 'expiring_soon', label: `قريب الانتهاء (30 يوم) (${expiringSoonCount})`, color: 'bg-amber-100 text-amber-800' },
              { id: 'out_of_stock', label: `نفد المخزون (${activeStock.filter(r => r.alert_status === 'out_of_stock').length})`, color: 'bg-red-100 text-red-800' },
              { id: 'low_stock', label: `نواقص (≤${formatNumber(LOW_STOCK_THRESHOLD)}) (${activeStock.filter(r => r.alert_status === 'low_stock').length})`, color: 'bg-orange-100 text-orange-800' },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setAlertFilter(f.id as typeof alertFilter)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  alertFilter === f.id
                    ? 'bg-slate-800 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          </FilterToolbar>

          <ResponsiveDataView
            loading={loadingStock}
            error={stockError ? 'تعذّر تحميل بيانات المخزون.' : undefined}
            hasData={alertProducts.length > 0}
            empty={
              alertFilter === 'all'
                ? 'لا توجد أي تنبيهات حالياً. جميع المنتجات النشطة بحالة ممتازة!'
                : 'لا توجد تنبيهات مطابقة لهذا النوع حالياً'
            }
            table={(
              <div className="overflow-x-auto rounded-2xl border border-border shadow-sm">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th className="text-start">المنتج</th>
                      <th className="text-center">الفئة</th>
                      <th className="text-center">الكمية الحالية</th>
                      <th className="text-center">حد الأمان</th>
                      <th className="text-center">تاريخ الصلاحية</th>
                      <th className="text-center">التشغيلة (Batch)</th>
                      <th className="text-center">حالة التنبيه</th>
                      {!isReadOnly && <th className="text-center w-28">إجراء سريع</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedAlerts.map((row: ProductStockRow) => {
                      const onHand = Number(row.on_hand)
                      return (
                        <tr key={row.product_id} className="hover:bg-slate-50/70">
                          <td>
                            <div className="font-semibold text-slate-800 text-sm">{row.name_ar}</div>
                            {row.name_en && <div className="text-xs text-slate-400">{row.name_en}</div>}
                            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                              {row.sku && (
                                <span className="text-[10px] font-mono text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                                  {row.sku}
                                </span>
                              )}
                              {row.is_active === false && (
                                <span className="badge badge-neutral text-[10px]">غير نشط</span>
                              )}
                            </div>
                          </td>
                          <td className="text-center text-xs text-slate-600">{row.category || '-'}</td>
                          <td className="text-center font-mono font-bold text-sm">
                            <span className={onHand <= 0 ? 'text-rose-600' : 'text-slate-800'}>
                              {formatNumber(onHand)} {row.unit || ''}
                            </span>
                          </td>
                          <td className="text-center font-mono text-xs text-slate-600">
                            {row.min_stock_alert > 0 ? formatNumber(row.min_stock_alert) : 'غير محدد'}
                          </td>
                          <td className="text-center text-xs font-mono">
                            {row.expiry_date ? (
                              <div className={row.alert_status === 'expired' ? 'text-rose-600 font-bold' : ''}>
                                {row.expiry_date}
                                {row.days_to_expiry !== null && (
                                  <span className="block text-[10px] text-slate-400">
                                    {row.days_to_expiry < 0
                                      ? `(انتهى منذ ${Math.abs(row.days_to_expiry)} يوم)`
                                      : `(متبقي ${row.days_to_expiry} يوم)`}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="text-center font-mono text-xs text-slate-600">
                            {row.batch_number || '—'}
                          </td>
                          <td className="text-center">
                            {row.alert_status === 'expired' && (
                              <span className="badge badge-error text-[10px] bg-rose-100 text-rose-800 border-rose-300">
                                منتهي الصلاحية
                              </span>
                            )}
                            {row.alert_status === 'expiring_soon' && (
                              <span className="badge text-[10px] bg-amber-100 text-amber-900 border-amber-300">
                                ينتهي قريباً
                              </span>
                            )}
                            {row.alert_status === 'out_of_stock' && (
                              <span className="badge text-[10px] bg-red-50 text-red-700 border-red-200">
                                نفد المخزون
                              </span>
                            )}
                            {row.alert_status === 'low_stock' && (
                              <span className="badge text-[10px] bg-orange-50 text-orange-800 border-orange-300">
                                مخزون منخفض
                              </span>
                            )}
                          </td>
                          {!isReadOnly && (
                            <td>
                              <div className="flex gap-1 justify-center">
                                <button
                                  type="button"
                                  onClick={() => openStockIn(row.product_id)}
                                  className="app-btn app-btn-sm app-btn-ghost text-[10px] text-emerald-700 hover:border-emerald-400"
                                >
                                  + توريد
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdjustDefaultId(row.product_id)
                                    setAdjustOpen(true)
                                  }}
                                  className="app-btn app-btn-sm app-btn-ghost text-[10px] text-amber-700 hover:border-amber-400"
                                >
                                  تسوية
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            cards={paginatedAlerts.map((row: ProductStockRow) => (
              <div key={row.product_id} className="bg-white rounded-2xl p-4 border border-border space-y-3 shadow-card">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm">{row.name_ar}</h4>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      {row.category && <span className="text-[11px] text-slate-500">{row.category}</span>}
                      {row.sku && <span className="text-[10px] font-mono text-slate-400">{row.sku}</span>}
                      {row.is_active === false && (
                        <span className="badge badge-neutral text-[10px]">غير نشط</span>
                      )}
                    </div>
                  </div>
                  <div>
                    {row.alert_status === 'expired' && (
                      <span className="badge text-xs bg-rose-100 text-rose-800 border-rose-300">منتهي</span>
                    )}
                    {row.alert_status === 'expiring_soon' && (
                      <span className="badge text-xs bg-amber-100 text-amber-900 border-amber-300">قريب الانتهاء</span>
                    )}
                    {row.alert_status === 'out_of_stock' && (
                      <span className="badge text-xs bg-red-100 text-red-800 border-red-300">نفد</span>
                    )}
                    {row.alert_status === 'low_stock' && (
                      <span className="badge text-xs bg-orange-100 text-orange-800 border-orange-300">منخفض</span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <div>
                    <span className="text-slate-400 block text-[10px]">الكمية الحالية</span>
                    <span className={`font-mono font-bold ${Number(row.on_hand) <= 0 ? 'text-rose-600' : 'text-slate-800'}`}>
                      {formatNumber(row.on_hand)} {row.unit}
                    </span>
                    <span className="block text-[10px] text-slate-500 mt-0.5">
                      حد الأمان: {row.min_stock_alert > 0 ? formatNumber(row.min_stock_alert) : 'غير محدد'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">تاريخ الصلاحية</span>
                    <span className={`font-mono ${row.alert_status === 'expired' ? 'text-rose-600 font-bold' : 'text-slate-800'}`}>
                      {row.expiry_date || 'غير محدد'}
                    </span>
                    {row.expiry_date && row.days_to_expiry !== null && (
                      <span className="block text-[10px] text-slate-500 mt-0.5">
                        {row.days_to_expiry < 0
                          ? `انتهى منذ ${Math.abs(row.days_to_expiry)} يوم`
                          : `متبقي ${row.days_to_expiry} يوم`}
                      </span>
                    )}
                    {row.batch_number && (
                      <span className="block text-[10px] font-mono text-slate-500 mt-0.5">
                        {row.batch_number}
                      </span>
                    )}
                  </div>
                </div>
                {!isReadOnly && (
                  <div className="flex justify-end gap-2 pt-2 border-t border-border/50">
                    <button
                      type="button"
                      onClick={() => openStockIn(row.product_id)}
                      className="app-btn app-btn-sm app-btn-ghost text-xs text-emerald-700"
                    >
                      + توريد
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAdjustDefaultId(row.product_id)
                        setAdjustOpen(true)
                      }}
                      className="app-btn app-btn-sm app-btn-ghost text-xs text-amber-700"
                    >
                      تسوية
                    </button>
                  </div>
                )}
              </div>
            ))}
            footer={(
          <Pagination
            currentPage={currentPage}
            totalPages={totalAlertPages}
            totalItems={alertProducts.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
            )}
          />
        </div>
      )}

      {/* ── Movements ── */}
      {activeSection === 'movements' && (
        <div className="space-y-3">
          <FilterToolbar
            preset={preset}
            onPresetChange={setPreset}
            from={from}
            to={to}
            onFromChange={setFrom}
            onToChange={setTo}
            onReset={() => { reset(); setMovFilter({ productId: '' }) }}
            hasActiveFilters={preset !== 'all' || !!from || !!to || !!movFilter.productId}
          >
            <div className="w-full sm:w-64">
              <SearchableSelect
                options={toSearchableOptions(products)}
                value={movFilter.productId}
                onChange={(id) => setMovFilter((f) => ({ ...f, productId: id }))}
                placeholder="كل المنتجات — تصفية حسب المنتج"
                searchPlaceholder="ابحث باسم المنتج أو SKU..."
                className="text-xs"
              />
            </div>
          </FilterToolbar>

          <ResponsiveDataView
            loading={loadingMovements}
            error={movementsError ? 'تعذّر تحميل حركات المخزون.' : undefined}
            hasData={movements.length > 0}
            empty="لا توجد حركات مطابقة"
            table={(
              <div className="overflow-x-auto rounded-2xl border border-border shadow-sm">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th className="text-center w-32">التاريخ والوقت</th>
                      <th className="text-start">المنتج</th>
                      <th className="text-center w-24">النوع</th>
                      <th className="text-center w-24">الكمية</th>
                      <th className="text-center w-28">التكلفة/الوحدة</th>
                      <th className="text-start">المرجع / الملاحظات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedMovements.map((m: StockMovementRow) => {
                      const refText = [
                        m.reference_type ? `${movementReferenceLabel(m.reference_type)}:` : '',
                        m.notes || '-',
                      ].filter(Boolean).join(' ')
                      return (
                        <tr key={m.id}>
                          <td className="text-center text-xs font-mono text-slate-500 whitespace-nowrap">
                            {new Date(m.created_at).toLocaleDateString('ar-EG')}
                            <br />
                            <span className="text-slate-400">
                              {new Date(m.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </td>
                          <td className="font-semibold text-slate-800 text-sm">{m.product_name}</td>
                          <td className="text-center">
                            <MovementTypeLabel type={m.movement_type} />
                          </td>
                          <td className="text-center font-mono font-bold text-slate-900">
                            <span className={m.qty > 0 ? 'text-emerald-700' : 'text-rose-600'}>
                              {m.qty > 0 ? '+' : ''}{formatNumber(m.qty)}
                            </span>
                          </td>
                          <td className="text-center font-mono text-xs text-slate-700">
                            {formatNumber(m.unit_cost)}
                          </td>
                          <td className="text-xs text-slate-500 max-w-xs truncate" title={refText}>
                            {m.reference_type && (
                              <span className="font-semibold text-slate-600 me-1">
                                {movementReferenceLabel(m.reference_type)}:
                              </span>
                            )}
                            {m.notes || '-'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            cards={paginatedMovements.map((m: StockMovementRow) => (
              <div key={m.id} className="bg-white rounded-2xl p-4 border border-border shadow-card space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-900 text-sm">{m.product_name}</h3>
                    <div className="text-xs text-slate-400 font-mono mt-0.5">
                      {new Date(m.created_at).toLocaleDateString('ar-EG')} • {new Date(m.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                  <div className="text-end">
                    <div className="font-mono font-bold text-base">
                      <span className={m.qty > 0 ? 'text-emerald-700' : 'text-rose-600'}>
                        {m.qty > 0 ? '+' : ''}{formatNumber(m.qty)}
                      </span>
                    </div>
                    <div className="mt-0.5">
                      <MovementTypeLabel type={m.movement_type} />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-border/50">
                  <span className="text-slate-500">التكلفة للوحدة:</span>
                  <span className="font-mono font-bold text-slate-700">{formatNumber(m.unit_cost)} ج.م</span>
                </div>

                {(m.reference_type || m.notes) && (
                  <div className="text-xs text-slate-600 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    {m.reference_type && (
                      <span className="font-bold text-slate-700 me-1">
                        {movementReferenceLabel(m.reference_type)}:
                      </span>
                    )}
                    <span>{m.notes || '—'}</span>
                  </div>
                )}
              </div>
            ))}
            footer={(
          <Pagination
            currentPage={currentPage}
            totalPages={totalMovementPages}
            totalItems={movements.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
            )}
          />
        </div>
      )}

      {/* ── Valuation ── */}
      {activeSection === 'valuation' && (
        <div className="space-y-3">
          <div className="app-card p-4 bg-gradient-to-l from-emerald-50 to-white flex items-center gap-4">
            <div>
              <p className="text-xs text-slate-500 font-medium">إجمالي قيمة المخزون (بالتكلفة)</p>
              <p className="text-2xl font-extrabold text-emerald-700 font-mono mt-0.5">
                {formatNumber(totalStockValue)} ج.م
              </p>
            </div>
          </div>

          <ResponsiveDataView
            loading={loadingValuation}
            error={valuationError ? 'تعذّر تحميل تقييم المخزون.' : undefined}
            hasData={valuation.length > 0}
            empty="لا توجد بيانات تقييم مخزون"
            table={(
              <div className="overflow-x-auto rounded-2xl border border-border shadow-sm">
                <table className="app-table">
                  <thead>
                    <tr>
                      <th className="text-start">المنتج</th>
                      <th className="text-center">الفئة</th>
                      <th className="text-center">الوحدة</th>
                      <th className="text-center">الكمية المتاحة</th>
                      <th className="text-center">متوسط التكلفة</th>
                      <th className="text-center">قيمة المخزون (ج.م)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedValuation.map((r: StockValuationRow) => {
                      const sku = skuByProductId.get(r.product_id)
                      return (
                        <tr key={r.product_id}>
                          <td>
                            <div className="font-semibold text-slate-800">{r.name_ar}</div>
                            {sku && <span className="text-[10px] font-mono text-slate-400">{sku}</span>}
                          </td>
                          <td className="text-center text-xs text-slate-600">{r.category || '-'}</td>
                          <td className="text-center text-xs text-slate-600">{r.unit || '-'}</td>
                          <td className="text-center font-mono font-bold text-slate-900">
                            {formatNumber(r.on_hand)}
                          </td>
                          <td className="text-center font-mono text-xs text-slate-700">
                            {formatNumber(r.avg_cost)}
                          </td>
                          <td className="text-center font-mono font-bold text-emerald-800 text-sm">
                            {formatNumber(r.stock_value)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t-2 border-slate-200">
                    <tr>
                      <td colSpan={5} className="px-3.5 py-3 text-end font-bold text-slate-700">
                        الإجمالي الكلي
                      </td>
                      <td className="px-3.5 py-3 text-center font-mono font-extrabold text-emerald-800 text-base">
                        {formatNumber(totalStockValue)} ج.م
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            cards={paginatedValuation.map((r: StockValuationRow) => {
              const sku = skuByProductId.get(r.product_id)
              return (
                <div key={r.product_id} className="bg-white rounded-2xl p-4 border border-border shadow-card space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-bold text-slate-900 text-sm">{r.name_ar}</h3>
                      {sku && (
                        <span className="text-[10px] font-mono text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                          {sku}
                        </span>
                      )}
                    </div>
                    <div className="text-end">
                      <div className="font-mono font-black text-emerald-800 text-base">
                        {formatNumber(r.stock_value)} <span className="text-xs font-normal text-slate-500">ج.م</span>
                      </div>
                      <div className="text-xs text-slate-500 font-medium mt-0.5">
                        الكمية: <span className="font-mono font-bold text-slate-800">{formatNumber(r.on_hand)}</span> {r.unit || ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs pt-2 border-t border-border/50">
                    <span className="text-slate-500">التصنيف: {r.category || '-'}</span>
                    <span className="text-slate-600">
                      متوسط التكلفة: <strong className="font-mono">{formatNumber(r.avg_cost)}</strong> ج.م
                    </span>
                  </div>
                </div>
              )
            })}
            footer={(
          <Pagination
            currentPage={currentPage}
            totalPages={totalValuationPages}
            totalItems={valuation.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
            )}
          />
        </div>
      )}

      {/* Modals */}
      {bulkReceiveOpen && (
        <BulkProductMatrixModal
          isOpen={bulkReceiveOpen}
          mode="receive"
          onClose={() => setBulkReceiveOpen(false)}
          onCommit={async (lines) => {
            try {
              let count = 0
              for (const l of lines) {
                await receiveStockMutation.mutateAsync({
                  productId: l.product_id,
                  qty: l.qty,
                  unitCost: l.unit_price,
                  notes: 'استلام بضاعة مجمع (Matrix)',
                  expiryDate: l.expiry_date || undefined,
                  batchNumber: l.batch_number || undefined,
                })
                count++
              }
              setBulkReceiveOpen(false)
              showToast(`تم استلام ${count} صنف بنجاح`)
            } catch (e: unknown) {
              showToast(`خطأ في الاستلام: ${(e as Error).message}`, 'error')
              throw e
            }
          }}
        />
      )}
      {stockInOpen && (
        <StockInModal
          products={products}
          defaultProductId={stockInDefaultId}
          onClose={() => { setStockInOpen(false); setStockInDefaultId(undefined) }}
          onSuccess={() => {
            setStockInOpen(false)
            setStockInDefaultId(undefined)
            showToast('تم تسجيل استلام البضاعة بنجاح')
          }}
        />
      )}
      {adjustOpen && (
        <AdjustStockModal
          products={products}
          defaultProductId={adjustDefaultId}
          onClose={() => { setAdjustOpen(false); setAdjustDefaultId(undefined) }}
          onSuccess={() => {
            setAdjustOpen(false)
            setAdjustDefaultId(undefined)
            showToast('تمت التسوية بنجاح')
          }}
        />
      )}
      {analyticsRow && (
        <ProductConsumptionModal
          product={{
            id: analyticsRow.product_id,
            name_ar: analyticsRow.name_ar,
            name_en: analyticsRow.name_en,
            sku: analyticsRow.sku,
            unit: analyticsRow.unit,
            price: analyticsRow.price ?? 0,
          }}
          stockQty={analyticsRow.on_hand}
          onClose={() => setAnalyticsRow(null)}
        />
      )}
      {printSizePrompt}
    </div>
  )
}
