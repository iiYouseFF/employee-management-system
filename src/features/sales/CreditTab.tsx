import { useState, useMemo, useEffect, lazy, Suspense } from 'react'
import { addDays, formatMoney, formatNumber, fromPiastres, getTodayISO, toPiastres } from '@/shared/lib/format'
import { resolveProductUnit } from '@/shared/lib/productUnits'
import Modal from '@/shared/ui/Modal'
import { usePrintPrompt } from '@/shared/ui/PrintSizePrompt'
import SearchableSelect from '@/shared/ui/SearchableSelect'
import { toSearchableOptions } from '@/shared/ui/searchableSelectUtils'
import InvoiceLineEditor, { type LineItem } from '@/features/sales/InvoiceLineEditor'
import { createEmptyInvoiceLine, isMeaningfulInvoiceLine } from '@/features/sales/invoiceLineUtils'
import BulkProductMatrixModal, { type BulkMatrixLine } from '@/features/sales/BulkProductMatrixModal'
import InvoiceDetailsModal from '@/features/sales/InvoiceDetailsModal'
import PostSaveInvoicePrintPrompt from '@/features/sales/PostSaveInvoicePrintPrompt'
import Pagination from '@/shared/ui/Pagination'
import PageHeader from '@/shared/ui/PageHeader'
import FilterToolbar from '@/shared/ui/FilterToolbar'
import ResponsiveDataView from '@/shared/ui/ResponsiveDataView'
import { useDatePreset } from '@/shared/hooks/useDatePreset'
import { useTextFilter } from '@/shared/hooks/useTextFilter'
import {
  useCreditInvoices,
  useCustomers,
  useCustomerLiveBalances,
} from '@/features/sales/useInvoices'
import { useProducts, type Product } from '@/features/products/useProducts'
import {
  useSaveCreditInvoice,
  useDeleteCreditInvoiceWithStock,
  useProductStock,
  useInvoiceLines,
  type InvoiceLine,
} from '@/features/inventory/useInventory'
import { useAuth } from '@/features/auth/useAuth'
import { useRowSelection } from '@/shared/hooks/useRowSelection'
import { pickDefaultRepId, type CustomerLike } from '@/features/sales/marketplaceImport'
import { useCreateManualMarketplaceOrder } from '@/features/sales/useOrderLifecycle'
import { BulkActionBar } from '@/shared/ui/BulkActionBar'
import { printInvoicesBatch } from '@/features/reporting/bulkInvoicePrint'
import { useSettings } from '@/features/settings/useSettings'
import PayCreditInvoiceButton from '@/features/payments/PayCreditInvoiceButton'
import { inInvoiceScope, isPlatformApp, platformLabel, platformMatches, PLATFORM_APPS, PLATFORM_LABELS, type PlatformApp, type PlatformFilter } from '@/features/sales/platforms'

const MarketplaceImportModal = lazy(() => import('@/features/sales/MarketplaceImportModal'))
const OrderDocumentImportModal = lazy(() => import('@/features/sales/OrderDocumentImportModal'))

const formatDate = (value?: string) =>
  value ? new Date(value).toLocaleDateString('ar-EG') : '-'

// ─── Credit Invoice edit modal with line items ──────────────────────────────
export function CreditInvoiceModal({
  invoice,
  reps,
  customers,
  products,
  stockMap,
  platformScope = false,
  onClose,
  onSaved,
}: {
  invoice: Record<string, unknown>
  reps: { id: string; name: string }[]
  customers: { id: string; name: string; representative_id?: string | null; platform?: string | null }[]
  products: Product[]
  stockMap: Record<string, number>
  platformScope?: boolean
  onClose: () => void
  onSaved: (msg: string, savedInvoiceId?: string, status?: 'draft' | 'confirmed' | 'cancelled', isNew?: boolean) => void
}) {
  const isEdit = !!invoice.id
  const { data: existingLines = [], isLoading: linesLoading } = useInvoiceLines(
    'credit',
    isEdit ? (invoice.id as string) : null
  )

  const save = useSaveCreditInvoice()
  const createMarketplaceOrder = useCreateManualMarketplaceOrder()
  const { data: liveBalances = [] } = useCustomerLiveBalances()
  const liveById = useMemo(() => {
    const map: Record<string, any> = {}
    for (const row of liveBalances as any[]) map[String(row.customer_id)] = row
    return map
  }, [liveBalances])

  const projectedBalance = (customerId: string, paidNow: number) => {
    const live = liveById[customerId]
    if (!live) return 0
    const oldAmount = isEdit ? Number(invoice.amount || 0) : 0
    const oldPaid = isEdit ? Number(invoice.paid || 0) : 0
    return Number(live.live_balance || 0) - oldAmount + oldPaid + grandTotal - Number(paidNow || 0)
  }

  const [form, setForm] = useState({
    date: (invoice.date as string) || getTodayISO(),
    invoice_no: (invoice.invoice_no as string) || '',
    customer_id: (invoice.customer_id as string) || '',
    rep_id: (invoice.rep_id as string) || '',
    item: (invoice.item as string) || '',
    due_date: (invoice.due_date as string) || '',
    paid: (invoice.paid as number) ?? 0,
    discount_amount: Number(invoice.discount_amount ?? 0),
    source_app: (invoice.source_app as string) || '',
    status: (invoice.status as 'draft' | 'confirmed' | 'cancelled') || 'confirmed',
  })
  const [lines, setLines] = useState<LineItem[]>([createEmptyInvoiceLine()])
  const [linesReady, setLinesReady] = useState(!isEdit)
  const [bulkMatrixOpen, setBulkMatrixOpen] = useState(false)
  const [err, setErr] = useState('')

  if (isEdit && !linesLoading && !linesReady) {
    const mapped: LineItem[] = existingLines.map((l: Record<string, unknown>) => ({
      _key: l.id as string,
      product_id: l.product_id as string,
      product_name: ((l.products as Record<string, unknown>)?.name_ar as string) || '',
      unit: resolveProductUnit((l.unit as string) || ((l.products as Record<string, unknown>)?.unit as string)),
      unit_price: Number(l.unit_price),
      qty: Number(l.qty),
      line_total: Number(l.line_total),
      on_hand: stockMap[l.product_id as string] ?? 0,
      sold_unit_type: l.sold_unit_type === 'package' ? 'package' : 'unit',
      conversion_factor: Number(l.conversion_factor) || 1,
    }))
    setLines(mapped.length ? mapped : [])
    setLinesReady(true)
  }

  const setField = (name: string, value: unknown) =>
    setForm((f) => {
      const next = { ...f, [name]: value }
      if (name === 'date' && typeof value === 'string' && value) {
        // 15-day payment term: keep the due date in sync with the invoice date.
        next.due_date = addDays(value, 15)
      }
      if (name === 'customer_id') {
        const cust = customers.find((c) => c.id === value)
        if (isPlatformApp(cust?.platform)) {
          next.source_app = cust!.platform!
        } else if (cust?.representative_id) {
          next.rep_id = cust.representative_id
        }
      }
      return next
    })

  const handleCommitMatrix = (matrixLines: BulkMatrixLine[]) => {
    const newItems: LineItem[] = matrixLines.map((ml) => ({
      _key: Math.random().toString(36).slice(2),
      product_id: ml.product_id,
      product_name: ml.product_name,
      unit: ml.unit || '',
      unit_price: ml.unit_price,
      qty: ml.qty,
      line_total: ml.line_total,
      on_hand: ml.available_qty ?? stockMap[ml.product_id] ?? 0,
      sold_unit_type: ml.sold_unit_type || 'unit',
      conversion_factor: Number(ml.conversion_factor) || 1,
    }))
    setLines((prev) => {
      const filtered = prev.filter((p) => p.product_id && p.qty > 0)
      return [...filtered, ...newItems]
    })
    setBulkMatrixOpen(false)
  }

  const isSubmitting = save.isPending || createMarketplaceOrder.isPending
  const isManualPlatformOrder = !isEdit && platformScope

  const handleSubmit = async (e: React.FormEvent, submitStatus?: 'draft' | 'confirmed') => {
    if (e && e.preventDefault) e.preventDefault()
    setErr('')

    const meaningfulLines = lines.filter(isMeaningfulInvoiceLine)
    const hasInvalidQty = lines.some((l) => l.product_id && Number(l.qty) <= 0)
    if (hasInvalidQty) {
      setErr('يوجد صنف بكمية غير صالحة. الكمية يجب أن تكون أكبر من صفر')
      return
    }

    const validLines: InvoiceLine[] = meaningfulLines
      .map((l) => ({
        product_id: l.product_id,
        qty: l.qty,
        unit_price: l.unit_price,
        unit: l.unit,
        unit_label: l.unit,
        sold_unit_type: l.sold_unit_type,
        conversion_factor: l.conversion_factor,
      }))

    if (validLines.length === 0) {
      setErr('أضف صنفاً واحداً على الأقل للفاتورة')
      return
    }
    if (!platformMode && !form.rep_id) {
      setErr('اختر المندوب')
      return
    }
    const discountPiastres = Math.max(0, toPiastres(form.discount_amount))
    const linesTotalPiastres = toPiastres(linesTotal)
    if (discountPiastres > linesTotalPiastres) {
      setErr('قيمة الخصم لا يمكن أن تتجاوز إجمالي الأصناف')
      return
    }
    const discountValue = fromPiastres(discountPiastres)

    if (isManualPlatformOrder) {
      if (!form.customer_id) {
        setErr('اختر العميل لإرسال الطلب إلى دورة الطلبات')
        return
      }
      const sourceApp: PlatformApp = isPlatformApp(form.source_app) ? form.source_app : 'cartona'
      try {
        const orderId = await createMarketplaceOrder.mutateAsync({
          source_app: sourceApp,
          external_order_id: String(form.invoice_no || ''),
          customer_id: form.customer_id,
          rep_id: form.rep_id || null,
          order_date: form.date,
          invoice_type: 'credit',
          discount_amount: discountValue,
          app_settled_amount: Math.max(0, Number(form.paid) || 0),
          due_date: String(form.due_date || '').trim() || addDays(form.date || getTodayISO(), 15),
          notes: form.item,
          lines: validLines.map((l) => ({
            product_id: l.product_id,
            qty: l.qty,
            unit_price: l.unit_price,
            sold_unit_type: l.sold_unit_type === 'package' ? 'package' : 'unit',
            unit_label: l.unit_label || l.unit || undefined,
            conversion_factor: l.conversion_factor,
          })),
        })
        onSaved('تم إضافة الطلب إلى مرحلة التأكيد (دورة الطلبات)', orderId, undefined, false)
      } catch (e: unknown) {
        setErr((e as Error).message)
      }
      return
    }

    const finalStatus = submitStatus || form.status

    try {
      const payload: Record<string, unknown> = {
        ...form,
        discount_amount: discountValue,
        status: finalStatus,
      }
      if (!payload.source_app) delete payload.source_app
      if (!String(payload.due_date || '').trim()) {
        payload.due_date = null
      }
      if (isEdit) payload.id = invoice.id
      let savedId: unknown
      try {
        savedId = await save.mutateAsync({ invoice: payload, lines: validLines })
      } catch (err) {
        const msg = (err as Error).message || ''
        if (msg.includes('يتجاوز حد الائتمان') && confirm(`تجاوز حد الائتمان.\n\n${msg}\n\nهل تريد المتابعة كتجاوز مدير؟`)) {
          savedId = await save.mutateAsync({ invoice: payload, lines: validLines, override: true })
        } else {
          throw err
        }
      }
      onSaved(
        finalStatus === 'draft'
          ? 'تم حفظ الفاتورة الآجلة كمسودة وحجز الكميات (Draft)'
          : isEdit
          ? 'تم تحديث الفاتورة وتعديل المخزون'
          : 'تمت إضافة الفاتورة الآجلة وتأكيد صرف المخزون',
        (savedId as string) || (invoice.id as string) || '',
        finalStatus,
        !isEdit
      )
    } catch (e: unknown) {
      setErr((e as Error).message)
    }
  }

  const meaningfulLines = lines.filter(isMeaningfulInvoiceLine)
  const linesTotalPiastres = meaningfulLines.reduce((s, l) => s + toPiastres(l.line_total || 0), 0)
  const discountPiastres = Math.max(0, toPiastres(form.discount_amount))
  const linesTotal = fromPiastres(linesTotalPiastres)
  const discountAmount = fromPiastres(discountPiastres)
  const grandTotal = fromPiastres(Math.max(0, linesTotalPiastres - discountPiastres))
  const itemCount = meaningfulLines.length
  const totalQty = meaningfulLines.reduce((s, l) => s + (Number(l.qty) || 0), 0)
  const liveRow = liveById[form.customer_id]
  const liveBalance = Number(liveRow?.live_balance ?? 0)
  const creditLimit = Number((customers.find((c) => c.id === form.customer_id) as any)?.credit_limit ?? liveRow?.credit_limit ?? 0)
  const projected = projectedBalance(form.customer_id, Number(form.paid || 0))
  const platformMode = platformScope || isPlatformApp(form.source_app)
  const scopedCustomers = platformMode
    ? customers.filter((c) => isPlatformApp(c.platform) && (!isPlatformApp(form.source_app) || c.platform === form.source_app))
    : customers.filter((c) => !isPlatformApp(c.platform))
  const customerOptions = toSearchableOptions(scopedCustomers).map((option) => {
    const b = Number(liveById[option.value]?.live_balance ?? 0)
    return {
      ...option,
      meta: b > 0
        ? <span className="font-bold font-num tabular-nums text-primary-700">المتبقي: <span dir="ltr">{formatMoney(b)}</span></span>
        : undefined,
    }
  })

  if (isEdit && linesLoading) {
    return (
      <Modal title="تعديل فاتورة آجلة" onClose={onClose}>
        <div className="flex justify-center py-8">
          <div className="h-6 w-6 border-3 border-slate-200 border-t-primary-700 rounded-full animate-spin" />
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      title={isEdit ? 'تعديل فاتورة آجلة' : isManualPlatformOrder ? 'طلب منصة آجل جديد (دورة الطلبات)' : 'فاتورة آجلة جديدة'}
      subtitle={isManualPlatformOrder
        ? 'يبدأ الطلب في مرحلة التأكيد ضمن المراحل السبع؛ لا يُخصم المخزون ولا تُنشأ الفاتورة النهائية إلا عبر دورة الطلبات.'
        : 'نظّم بيانات الفاتورة والذمم والأصناف في أقسام واضحة.'}
      size="full"
      onClose={isSubmitting ? () => {} : onClose}
      footer={
        <div className="flex w-full flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-semibold text-slate-600">
            <span>عدد الأصناف: <span className="num text-slate-900">{itemCount}</span></span>
            <span>إجمالي الكمية: <span className="num text-slate-900">{formatNumber(totalQty)}</span></span>
            {discountAmount > 0 && (
              <>
                <span>قبل الخصم: <span className="num text-slate-900">{formatMoney(linesTotal)}</span></span>
                <span>الخصم: <span className="num text-amber-700 font-bold">{formatMoney(discountAmount)}</span></span>
              </>
            )}
            <span>المتبقي بعد الدفعة: <span className="num font-bold text-rose-700">{formatMoney(Math.max(0, grandTotal - Number(form.paid)))}</span></span>
            <span className="flex items-center gap-1.5">الإجمالي الكلي:
              <span className="num font-extrabold text-[18px] text-primary-700">{formatMoney(grandTotal)}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onClose} disabled={isSubmitting} className="app-btn app-btn-ghost px-4 text-xs">إلغاء</button>
            {!isManualPlatformOrder && (
              <button type="button" onClick={(e) => handleSubmit(e, 'draft')} disabled={isSubmitting} className="app-btn app-btn-ghost border-amber-300 text-amber-800 hover:bg-amber-50 px-4 text-xs font-bold">حفظ كمسودة</button>
            )}
            <button
              type="button"
              onClick={(e) => handleSubmit(e, 'confirmed')}
              disabled={isSubmitting}
              className="app-btn app-btn-primary px-5 text-xs font-bold"
            >
              {isSubmitting ? 'جارٍ الحفظ...' : isManualPlatformOrder ? 'إرسال إلى مرحلة التأكيد' : isEdit ? 'تحديث وتأكيد الصرف' : 'تأكيد وصرف'}
            </button>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-6">
        <section className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800">بيانات الفاتورة</h3>
            <span className="text-[11px] text-slate-500">العميل، المندوب، والاستحقاق</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">تاريخ الفاتورة *</label>
            <input type="date" value={form.date} onChange={(e) => setField('date', e.target.value)}
              className="app-input text-xs" required />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">رقم الفاتورة *</label>
            <input type="text" value={form.invoice_no} onChange={(e) => setField('invoice_no', e.target.value)}
              className="app-input text-xs font-mono" dir="ltr" required />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">{isManualPlatformOrder ? 'العميل *' : 'العميل'}</label>
            <SearchableSelect
              options={customerOptions}
              value={form.customer_id || ''}
              onChange={(id) => setField('customer_id', id)}
              placeholder="ابحث عن عميل بالاسم أو الهاتف..."
              searchPlaceholder="ابحث عن عميل بالاسم أو الهاتف..."
            />
          </div>
          {platformMode ? (
            <>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">المنصة *</label>
                <select
                  className="app-select"
                  value={isPlatformApp(form.source_app) ? form.source_app : 'cartona'}
                  onChange={(e) => {
                    const nextPlatform = e.target.value as PlatformApp
                    const selected = customers.find((c) => c.id === form.customer_id)
                  setForm((f) => ({
                    ...f,
                    source_app: nextPlatform,
                    customer_id: selected?.platform === nextPlatform ? f.customer_id : '',
                  }))
                }}
              >
                {PLATFORM_APPS.map((p) => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">المندوب <span className="font-medium text-slate-400">(اختياري)</span></label>
              <SearchableSelect
                options={toSearchableOptions(reps)}
                value={form.rep_id || ''}
                onChange={(id) => setField('rep_id', id)}
                placeholder="تحديد لاحقاً عند التحميل..."
                searchPlaceholder="ابحث عن مندوب..."
              />
            </div>
            </>
          ) : (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">المندوب *</label>
              <SearchableSelect
                options={toSearchableOptions(reps)}
                value={form.rep_id || ''}
                onChange={(id) => setField('rep_id', id)}
                placeholder="اختر المندوب"
                searchPlaceholder="ابحث عن مندوب..."
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">تاريخ الاستحقاق <span className="font-medium text-slate-400">(تلقائي: +15 يوم)</span></label>
            <input type="date" value={form.due_date} onChange={(e) => setField('due_date', e.target.value)}
              className="app-input text-xs" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">{isManualPlatformOrder ? 'تسوية التطبيق / دفعة مقدمة (ج.م)' : 'المبلغ المدفوع مقدماً (ج.م)'}</label>
            <input type="number" min={0} step="0.01" value={form.paid} onChange={(e) => setField('paid', parseFloat(e.target.value) || 0)}
              className="app-input text-xs font-mono" dir="ltr" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">الخصم (ج.م)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.discount_amount}
              onChange={(e) => setField('discount_amount', parseFloat(e.target.value) || 0)}
              className="app-input text-xs font-mono"
              dir="ltr"
              placeholder="0.00"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-4">
            <label className="block text-xs font-bold text-slate-700 mb-1">ملاحظات / بيان إضافي</label>
            <input type="text" value={form.item} onChange={(e) => setField('item', e.target.value)}
              className="app-input text-xs" placeholder="بيان الأصناف أو ملاحظات..." />
          </div>
          </div>
          {form.customer_id && (
            <div className="rounded-xl border border-primary-100 bg-primary-50 px-3 py-2 text-xs font-bold text-primary-800 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>إجمالي رصيد العميل الحالي (افتتاحي + فواتير آجلة غير مسددة)</span>
                <span className="num font-extrabold text-[13px]">{formatMoney(liveBalance)}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
                <span>رصيد أول المدة المتبقي: <span className="num font-bold">{formatMoney(Number(liveRow?.remaining_opening_balance ?? 0))}</span></span>
                <span>الرصيد المتوقع بعد هذه الفاتورة: <span className={`num font-bold ${creditLimit > 0 && projected > creditLimit ? 'text-rose-700' : 'text-primary-800'}`}>{formatMoney(projected)}</span></span>
              </div>
              {creditLimit > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]"><span>حد الائتمان</span><span className="num">{formatMoney(projected)} / {formatMoney(creditLimit)}</span></div>
                  <div className="h-1.5 rounded-full bg-primary-100 overflow-hidden"><div className={`h-full rounded-full ${projected > creditLimit ? 'bg-rose-500' : 'bg-primary-600'}`} style={{ width: `${Math.min(100, (projected / creditLimit) * 100)}%` }} /></div>
                  {projected > creditLimit && <div className="text-[11px] text-rose-700 font-bold">تجاوز حد الائتمان — يتطلب موافقة مدير عند الحفظ.</div>}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-800">أصناف الفاتورة</h3>
            <span className="text-[11px] text-slate-500">أضف المنتجات والكميات والأسعار</span>
          </div>
          {linesReady ? (
            <InvoiceLineEditor
              products={products}
              stockMap={stockMap}
              initialLines={lines.length ? lines : undefined}
              onChange={setLines}
              disabled={isSubmitting}
              onOpenBulkMatrix={() => setBulkMatrixOpen(true)}
            />
          ) : (
            <div className="flex justify-center py-8">
              <div className="h-6 w-6 border-3 border-slate-200 border-t-primary-700 rounded-full animate-spin" />
            </div>
          )}
        </section>

        {err && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700 font-medium">
            {err}
          </div>
        )}
      </form>

      {bulkMatrixOpen && (
        <BulkProductMatrixModal
          isOpen={bulkMatrixOpen}
          mode="sale"
          onClose={() => setBulkMatrixOpen(false)}
          onCommit={handleCommitMatrix}
        />
      )}
    </Modal>
  )
}

// ─── Main CreditTab ──────────────────────────────────────────────────────────
export default function CreditTab({
  repFilter,
  reps,
  showToast,
  isReadOnly = false,
  createSignal,
  onSignalHandled,
  sourceFilter,
  platformFilter = 'all',
  embedded = false,
  allowDirectPost = false,
}: {
  repFilter: string
  reps: { id: string; name: string }[]
  showToast: (msg: string) => void
  isReadOnly?: boolean
  createSignal?: number
  onSignalHandled?: () => void
  sourceFilter?: 'platform'
  platformFilter?: PlatformFilter
  embedded?: boolean
  /** Manager-only toggle inside document import modal. */
  allowDirectPost?: boolean
}) {
  const { data: rawInvoices = [], isLoading: invoicesLoading, error: invoicesError } = useCreditInvoices(repFilter)
  const invoices = useMemo(() => {
    const list = rawInvoices as any[]
    return list.filter((inv) =>
      sourceFilter === 'platform'
        ? platformMatches(inv.source_app, platformFilter)
        : inInvoiceScope(inv.source_app, 'regular')
    )
  }, [rawInvoices, sourceFilter, platformFilter])
  const { data: allInvoices = [] } = useCreditInvoices()
  const { data: customers = [] } = useCustomers()
  const { data: products = [] } = useProducts()
  const { data: stockRows = [] } = useProductStock()
  const deleteInvoice = useDeleteCreditInvoiceWithStock()
  const { can } = useAuth()
  const canExportPrint = can('export_print')
  const { data: settings } = useSettings()

  const stockMap: Record<string, number> = {}
  for (const r of stockRows) stockMap[r.product_id] = Number(r.on_hand)

  const [editing, setEditing] = useState<Record<string, unknown> | null>(null)
  const [viewingId, setViewingId] = useState<string | null>(null)
  const [printPrompt, setPrintPrompt] = useState<{ id: string; invoiceNo?: string } | null>(null)
  useEffect(() => { if (createSignal) { openNew(); onSignalHandled?.() } }, [createSignal]) // eslint-disable-line react-hooks/exhaustive-deps

  const nextInvoiceNo = (prefix = 'A-') => {
    const used = new Set(allInvoices.map((inv: any) => inv.invoice_no))
    let n = 2000 + allInvoices.length + 1
    while (used.has(`${prefix}${n}`)) n++
    return `${prefix}${n}`
  }

  const openNew = () => {
    const isPlatform = sourceFilter === 'platform'
    const defaultRep = isPlatform ? '' : (repFilter !== 'all' ? repFilter : pickDefaultRepId(reps))
    const today = getTodayISO()
    setEditing({
      date: today,
      invoice_no: nextInvoiceNo(isPlatform ? 'PLATFORM-A-' : 'A-'),
      customer_id: '',
      rep_id: defaultRep,
      item: '',
      due_date: addDays(today, 15),
      paid: 0,
      discount_amount: 0,
      ...(isPlatform ? { source_app: platformFilter === 'all' ? 'cartona' : platformFilter } : {}),
    })
  }

  const handleDelete = (invoice: Record<string, unknown>) => {
    if (!confirm(`هل أنت متأكد من حذف الفاتورة ${invoice.invoice_no}؟`)) return
    deleteInvoice.mutate(invoice.id as string, {
      onSuccess: () => showToast('تم الحذف وعُكس تأثيره على المخزون'),
      onError: (e) => showToast((e as Error).message),
    })
  }

  const openDetails = (invoice: { id: string }) => setViewingId(String(invoice.id))

  const customerById = useMemo(() => {
    const map = new Map<string, { name: string; phone: string | null }>()
    for (const c of customers as { id: string; name: string; phone?: string | null }[]) {
      map.set(c.id, { name: c.name, phone: c.phone ?? null })
    }
    return map
  }, [customers])

  const customerName = (id?: string | null) =>
    (id ? customerById.get(id)?.name : undefined) || '-'

  const repName = (id?: string | null) => reps.find((r) => r.id === id)?.name || '-'

  const getStatusBadge = (invoice: any) => {
    if (invoice.status === 'draft') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 font-bold text-[10px]">
          مسودة (حجز)
        </span>
      )
    }
    if (invoice.status === 'cancelled') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px]">
          ملغاة
        </span>
      )
    }
    const remaining = parseFloat(invoice.remaining || 0)
    if (remaining <= 0) {
      return <span className="badge badge-success">مسدد بالكامل</span>
    }
    if (parseFloat(invoice.paid || 0) > 0 || parseFloat(invoice.linked_payments || 0) > 0) {
      return <span className="badge badge-warning">مسدد جزئياً</span>
    }
    return <span className="badge badge-danger">غير مسدد</span>
  }

  const [searchTerm, setSearchTerm] = useState('')
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [documentImportOpen, setDocumentImportOpen] = useState(false)
  const { preset, from, to, setPreset, setFrom, setTo, reset } = useDatePreset('all')

  const dateScopedInvoices = useMemo(() => {
    return (invoices as any[]).filter((inv) => {
      const date = String(inv.date || '')
      if (from && date < from) return false
      if (to && date > to) return false
      return true
    })
  }, [invoices, from, to])

  const filteredInvoices = useTextFilter(
    dateScopedInvoices,
    searchTerm,
    (inv) => [
      inv.invoice_no,
      customerById.get(String(inv.customer_id || ''))?.name,
    ],
    (inv) => [customerById.get(String(inv.customer_id || ''))?.phone],
  )

  const filteredTotals = filteredInvoices.reduce(
    (acc: any, inv: any) => {
      if (inv.status === 'cancelled' || inv.status === 'draft') return acc
      acc.amount += parseFloat(inv.amount || 0)
      acc.paid += parseFloat(inv.paid || 0) + parseFloat(inv.linked_payments || 0)
      acc.remaining += parseFloat(inv.remaining || 0)
      return acc
    },
    { amount: 0, paid: 0, remaining: 0 }
  )

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(15)

  const totalPages = Math.ceil(filteredInvoices.length / pageSize) || 1
  const paginatedInvoices = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredInvoices.slice(start, start + pageSize)
  }, [filteredInvoices, currentPage, pageSize])

  const hasActiveFilters = !!searchTerm.trim() || !!from || !!to
  const resetFilters = () => {
    setSearchTerm('')
    reset()
    setCurrentPage(1)
  }

  // ── Bulk selection (print/delete the checked rows on this page) ─────────────
  const canSelect = canExportPrint || !isReadOnly
  const [bulkPrinting, setBulkPrinting] = useState(false)
  const [printSizePrompt, promptForSize] = usePrintPrompt()
  const selection = useRowSelection(
    paginatedInvoices as Record<string, unknown>[],
    (invoice) => String(invoice.id)
  )

  const handleBulkPrint = async () => {
    if (bulkPrinting) return
    const paperSize = await promptForSize()
    if (!paperSize) return
    setBulkPrinting(true)
    try {
      const result = await printInvoicesBatch({
        invoices: selection.selectedRows.map((invoice) => ({
          id: String(invoice.id),
          type: 'credit' as const,
        })),
        companyName: settings?.title || 'المؤسسة المصرية لتوزيع المواد الغذائية',
        dir: document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl',
        title: 'فواتير البيع الآجل المحددة',
        paperSize,
      })
      if (result.printed && result.failed === 0) selection.clear()
      if (!result.printed) showToast('يرجى السماح بالنوافذ المنبثقة للطباعة')
      if (result.failed) {
        showToast(result.printed
          ? `تعذّر تحميل ${result.failed} فاتورة؛ تمت طباعة الباقي. لم يتم إلغاء التحديد`
          : `تعذّر تحميل ${result.failed} فاتورة؛ لم تتم الطباعة`)
      }
    } finally {
      setBulkPrinting(false)
    }
  }

  const handleBulkDelete = async () => {
    if (!confirm(`هل أنت متأكد من حذف ${selection.count} فاتورة؟ سيُعكس تأثيرها على المخزون.`)) return
    let failed = 0
    for (const invoice of selection.selectedRows) {
      try {
        await deleteInvoice.mutateAsync(String(invoice.id))
      } catch {
        failed += 1
      }
    }
    showToast(failed ? `تم حذف ${selection.count - failed} فاتورة وفشل ${failed}` : `تم حذف ${selection.count} فاتورة`)
    selection.clear()
  }

  const actionButtons = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
        <span>إجمالي الآجل:</span>
        <span className="num font-extrabold text-sm">{formatMoney(filteredTotals.amount)}</span>
      </div>
      <div className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
        <span>المتبقي:</span>
        <span className="num font-extrabold text-sm">{formatMoney(filteredTotals.remaining)}</span>
      </div>
      {!isReadOnly && (
        <>
          {(sourceFilter !== 'platform' || allowDirectPost) && (
            <button type="button" onClick={openNew} className="app-btn app-btn-primary">
              {sourceFilter === 'platform' ? '+ طلب منصة آجل' : '+ فاتورة آجلة جديدة'}
            </button>
          )}
          {(sourceFilter !== 'platform' || allowDirectPost) && (
            <>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="app-btn app-btn-ghost px-4 text-xs font-bold"
              >
                📥 استيراد الملفات
              </button>
              <button
                type="button"
                onClick={() => setDocumentImportOpen(true)}
                className="app-btn app-btn-ghost px-4 text-xs font-bold"
              >
                📷 استيراد بالصورة / PDF
              </button>
            </>
          )}
        </>
      )}
    </div>
  )

  return (
    <div className="app-page space-y-5">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-500">
            عدد الفواتير: <span className="num text-slate-900">{filteredInvoices.length}</span>
          </span>
          {actionButtons}
        </div>
      ) : (
        <PageHeader
          title={sourceFilter === 'platform' ? 'مبيعات المنصات — الآجل' : 'سجل فواتير البيع الآجل (الذمم المدينة)'}
          subtitle="تابع الفواتير والذمم المدينة والمدفوعات والمتبقي لكل عميل."
          count={`${filteredInvoices.length} فاتورة`}
          actions={actionButtons}
        />
      )}

      <FilterToolbar
        search={searchTerm}
        onSearchChange={(v) => { setSearchTerm(v); setCurrentPage(1) }}
        searchPlaceholder="بحث برقم الفاتورة..."
        preset={preset}
        onPresetChange={(p) => { setPreset(p); setCurrentPage(1) }}
        from={from}
        to={to}
        onFromChange={(v) => { setFrom(v); setCurrentPage(1) }}
        onToChange={(v) => { setTo(v); setCurrentPage(1) }}
        onReset={resetFilters}
        hasActiveFilters={hasActiveFilters}
      />

      {canSelect && (
        <BulkActionBar
          count={selection.count}
          onPrint={canExportPrint ? () => void handleBulkPrint() : undefined}
          onDelete={!isReadOnly ? () => void handleBulkDelete() : undefined}
          onClear={selection.clear}
          printLabel="طباعة الفواتير المحددة"
          deleteLabel="حذف الفواتير المحددة"
          busy={bulkPrinting}
        />
      )}

      <ResponsiveDataView
        loading={invoicesLoading}
        error={invoicesError ? 'تعذّر تحميل الفواتير الآجلة. أعد المحاولة لاحقاً.' : undefined}
        hasData={filteredInvoices.length > 0}
        empty="لا توجد فواتير آجلة مطابقة للفلاتر الحالية."
        table={(
      <>
      {/* Desktop Table View */}
      <div className="hidden md:block overflow-x-auto rounded-2xl border border-border shadow-sm">
        <table className="app-table">
          <thead>
            <tr>
              {canSelect && (
                <th className="w-10 text-center">
                  <input
                    type="checkbox"
                    checked={selection.allCurrentPageSelected}
                    onChange={selection.toggleCurrentPage}
                    aria-label="تحديد كل فواتير الصفحة"
                    className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                  />
                </th>
              )}
              <th className="w-12 text-center">#</th>
              <th className="text-center w-28">التاريخ</th>
              <th className="text-center w-32">رقم الفاتورة</th>
              <th>العميل</th>
              <th className="text-center">المندوب</th>
              <th>بيان / أصناف</th>
              <th className="text-center w-28 font-bold">المبلغ (ج.م)</th>
              <th className="text-center w-28">الاستحقاق</th>
              <th className="text-center w-28">المسدد</th>
              <th className="text-center w-28 font-bold">المتبقي</th>
              <th className="text-center">الحالة</th>
              <th className="text-center min-w-[190px]">الإجراءات</th>
            </tr>
          </thead>
          <tbody>
            {(paginatedInvoices as any[]).map((invoice: any, idx: number) => (
              <tr
                key={invoice.id}
                className="cursor-pointer hover:bg-slate-50/80"
                onClick={() => openDetails(invoice)}
              >
                {canSelect && (
                  <td className="text-center" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selection.isSelected(String(invoice.id))}
                      onChange={() => selection.toggle(String(invoice.id))}
                      aria-label={`تحديد الفاتورة ${String(invoice.invoice_no || '')}`}
                      className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                    />
                  </td>
                )}
                <td className="text-center text-xs text-slate-400 font-mono">
                  {filteredInvoices.length - ((currentPage - 1) * pageSize + idx)}
                </td>
                <td className="text-center text-xs text-slate-600 font-medium whitespace-nowrap">
                  {formatDate(invoice.date)}
                </td>
                <td className="text-center text-xs" dir="ltr">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openDetails(invoice) }}
                    className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono font-bold text-[var(--primary)] underline-offset-4 hover:underline cursor-pointer"
                  >
                    {invoice.invoice_no}
                  </button>
                </td>
                <td className="font-semibold text-slate-800">
                  {customerName(invoice.customer_id)}
                </td>
                <td className="text-center text-xs">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                    {repName(invoice.rep_id)}
                  </span>
                </td>
                <td className="text-xs text-slate-500 max-w-xs truncate">
                  {invoice.item || '-'}
                </td>
                <td className="text-center font-extrabold text-slate-950 font-num text-sm whitespace-nowrap" dir="ltr">
                  <div>{formatMoney(invoice.amount || 0, { withCurrency: false })}</div>
                  {Number(invoice.discount_amount || 0) > 0 && (
                    <span className="inline-block mt-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold" dir="rtl">
                      خصم {formatMoney(Number(invoice.discount_amount), { withCurrency: false })}
                    </span>
                  )}
                </td>
                <td className="text-center text-xs text-slate-600 font-num font-semibold whitespace-nowrap" dir="ltr">
                  {formatDate(invoice.due_date)}
                </td>
                <td className="text-center font-num font-bold text-xs text-emerald-700 whitespace-nowrap" dir="ltr">
                  {formatMoney(parseFloat(invoice.paid || 0) + parseFloat(invoice.linked_payments || 0), { withCurrency: false })}
                </td>
                <td className="text-center font-num text-sm font-extrabold text-rose-700 whitespace-nowrap" dir="ltr">
                  {formatMoney(invoice.remaining || 0, { withCurrency: false })}
                </td>
                <td className="text-center">
                  <div className="inline-flex flex-col items-center gap-0.5">
                    {getStatusBadge(invoice)}
                    {sourceFilter === 'platform' && isPlatformApp(invoice.source_app) && (
                      <span className="app-pill app-pill-primary text-[10px] px-1.5 py-0">
                        {platformLabel(invoice.source_app)}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <div className="flex flex-nowrap justify-center gap-1">
                    <button
                      type="button"
                      title={canExportPrint ? 'عرض / طباعة' : 'عرض'}
                      aria-label={`${canExportPrint ? 'عرض / طباعة' : 'عرض'} الفاتورة ${invoice.invoice_no}`}
                      onClick={(e) => { e.stopPropagation(); openDetails(invoice) }}
                      className="app-btn app-btn-sm app-btn-ghost px-2 text-xs text-[var(--primary)] hover:border-blue-400"
                    >
                      {canExportPrint ? 'عرض / طباعة' : 'عرض'}
                    </button>
                    <PayCreditInvoiceButton invoice={invoice} showToast={showToast} />
                    {!isReadOnly && (
                      <>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setEditing({ ...invoice }) }}
                          className="app-btn app-btn-sm app-btn-ghost text-xs hover:border-blue-400 hover:text-blue-700"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleDelete(invoice) }}
                          className="app-btn app-btn-sm app-btn-ghost text-xs text-rose-600 hover:bg-rose-50 hover:border-rose-300"
                        >
                          حذف
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          {filteredInvoices.length > 0 && (
            <tfoot>
              <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-200">
                <td className="px-3.5 py-3 text-center text-slate-700 font-extrabold" colSpan={canSelect ? 7 : 6}>
                  {hasActiveFilters ? 'إجمالي نتائج البحث' : 'الإجمالي'}
                </td>
                <td className="px-3.5 py-3 text-center text-slate-950 font-num text-sm font-extrabold whitespace-nowrap tabular-nums" dir="ltr">
                  {formatMoney(filteredTotals.amount, { withCurrency: false })}
                </td>
                <td className="px-3.5 py-3"></td>
                <td className="px-3.5 py-3 text-center text-emerald-800 font-num text-sm font-extrabold whitespace-nowrap tabular-nums" dir="ltr">
                  {formatMoney(filteredTotals.paid, { withCurrency: false })}
                </td>
                <td className="px-3.5 py-3 text-center text-rose-800 font-num text-sm font-extrabold whitespace-nowrap tabular-nums" dir="ltr">
                  {formatMoney(filteredTotals.remaining, { withCurrency: false })}
                </td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Mobile Card View (Optimized for field reps on phones) */}
      <div className="md:hidden space-y-3">
        {(paginatedInvoices as any[]).map((invoice: any) => (
          <div
            key={invoice.id}
            className="app-card cursor-pointer p-3.5 shadow-sm space-y-2.5 hover:border-[var(--primary)]/40"
            role="group"
            aria-label={`فاتورة ${invoice.invoice_no}`}
            onClick={() => openDetails(invoice)}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
              {canSelect && (
                <input
                  type="checkbox"
                  checked={selection.isSelected(String(invoice.id))}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => selection.toggle(String(invoice.id))}
                  aria-label={`تحديد الفاتورة ${String(invoice.invoice_no || '')}`}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--primary)] cursor-pointer"
                />
              )}
              <div className="min-w-0 flex-1">
                <span className="font-extrabold text-slate-800 text-sm block truncate">
                  {customerName(invoice.customer_id)}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); openDetails(invoice) }}
                    className="font-mono text-[11px] font-bold text-[var(--primary)] underline-offset-4 hover:underline cursor-pointer"
                    dir="ltr"
                  >
                    {invoice.invoice_no}
                  </button>
                  <span className="text-[11px] text-slate-400 font-mono" dir="ltr">
                    • {formatDate(invoice.date)}
                  </span>
                  {sourceFilter === 'platform' && isPlatformApp(invoice.source_app) && (
                    <span className="app-pill app-pill-primary text-[10px] px-1.5 py-0">
                      {platformLabel(invoice.source_app)}
                    </span>
                  )}
                </div>
              </div>
              <div className="text-end shrink-0">
                <span className="font-num font-extrabold text-slate-950 text-base block" dir="ltr">
                  {formatMoney(invoice.amount || 0)}
                </span>
                <span className="text-[10px] font-bold text-slate-500">آجل</span>
                {Number(invoice.discount_amount || 0) > 0 && (
                  <span className="block text-[10px] font-bold text-amber-700">
                    خصم {formatMoney(Number(invoice.discount_amount))}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between text-xs bg-slate-50 p-2 rounded-xl">
              <div>
                <span className="text-slate-500 font-semibold block text-[10px]">المسدد:</span>
                <span className="font-num font-bold text-emerald-700 text-xs" dir="ltr">
                  {formatMoney(parseFloat(invoice.paid || 0) + parseFloat(invoice.linked_payments || 0))}
                </span>
              </div>
              <div className="text-center">
                <span className="text-slate-500 font-semibold block text-[10px]">المتبقي:</span>
                <span className="font-num font-extrabold text-rose-700 text-xs" dir="ltr">
                  {formatMoney(invoice.remaining || 0)}
                </span>
              </div>
              <div className="text-end">
                {getStatusBadge(invoice)}
              </div>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px]">
                المندوب: {repName(invoice.rep_id)}
              </span>
              {invoice.due_date && (
                <span className="text-[11px] text-slate-500 font-mono">
                  استحقاق: {formatDate(invoice.due_date)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-2">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); openDetails(invoice) }}
                className="app-btn app-btn-ghost app-btn-sm flex-1 py-1.5 text-xs font-bold text-[var(--primary)] border-blue-200 hover:bg-blue-50"
              >
                {canExportPrint ? 'عرض / طباعة' : 'عرض'}
              </button>
              <PayCreditInvoiceButton
                invoice={invoice}
                showToast={showToast}
                className="flex-1 py-1.5"
              />
              {!isReadOnly && (
                <>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setEditing({ ...invoice }) }}
                    className="app-btn app-btn-ghost app-btn-sm flex-1 py-1.5 text-xs font-semibold text-blue-700 border-blue-200 hover:bg-blue-50"
                  >
                    تعديل الفاتورة
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleDelete(invoice) }}
                    className="app-btn app-btn-ghost app-btn-sm px-3 py-1.5 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                  >
                    حذف
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Pagination Component */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        totalItems={filteredInvoices.length}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
      />
      </>
        )}
      />

      {viewingId && (
        <InvoiceDetailsModal
          invoiceId={viewingId}
          invoiceType="credit"
          onClose={() => setViewingId(null)}
        />
      )}

      {editing && (
        <CreditInvoiceModal
          invoice={editing}
          reps={reps}
          customers={customers as { id: string; name: string; representative_id?: string | null; platform?: string | null }[]}
          platformScope={sourceFilter === 'platform'}
          products={products}
          stockMap={stockMap}
          onClose={() => setEditing(null)}
          onSaved={(msg, savedInvoiceId, status, isNew) => {
            showToast(msg)
            const invoiceNo = String(editing.invoice_no || '')
            setEditing(null)
            if (isNew && status === 'confirmed' && savedInvoiceId) {
              setPrintPrompt({ id: savedInvoiceId, invoiceNo })
            }
          }}
        />
      )}

      {importModalOpen && (
        <Suspense fallback={null}>
          <MarketplaceImportModal
            customers={customers as unknown as CustomerLike[]}
            products={products}
            reps={reps}
            defaultRepId={repFilter !== 'all' ? repFilter : sourceFilter === 'platform' ? undefined : pickDefaultRepId(reps)}
            initialPlatform={platformFilter === 'maxab' ? 'maxab' : 'cartona'}
            initialType="credit"
            onClose={() => setImportModalOpen(false)}
            onSaved={(msg) => showToast(msg)}
          />
        </Suspense>
      )}

      {documentImportOpen && (
        <Suspense fallback={null}>
          <OrderDocumentImportModal
            customers={customers as unknown as CustomerLike[]}
            products={products}
            reps={reps}
            defaultRepId={repFilter !== 'all' ? repFilter : sourceFilter === 'platform' ? undefined : pickDefaultRepId(reps)}
            initialPlatform={platformFilter === 'maxab' ? 'maxab' : 'cartona'}
            initialType="credit"
            allowDirectPost={allowDirectPost}
            onClose={() => setDocumentImportOpen(false)}
            onSaved={(msg) => showToast(msg)}
          />
        </Suspense>
      )}

      {printPrompt && (
        <PostSaveInvoicePrintPrompt
          invoiceId={printPrompt.id}
          invoiceType="credit"
          invoiceNo={printPrompt.invoiceNo}
          onClose={() => setPrintPrompt(null)}
        />
      )}
      {printSizePrompt}
    </div>
  )
}



