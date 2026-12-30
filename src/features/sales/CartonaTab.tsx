import { useMemo, useState } from 'react'
import { addDays, formatMoney, getTodayISO } from '@/shared/lib/format'
import PageHeader from '@/shared/ui/PageHeader'
import FilterToolbar from '@/shared/ui/FilterToolbar'
import ResponsiveDataView from '@/shared/ui/ResponsiveDataView'
import Pagination from '@/shared/ui/Pagination'
import { BulkActionBar } from '@/shared/ui/BulkActionBar'
import { usePrintPrompt } from '@/shared/ui/PrintSizePrompt'
import { useDatePreset } from '@/shared/hooks/useDatePreset'
import { useTextFilter } from '@/shared/hooks/useTextFilter'
import { useRowSelection } from '@/shared/hooks/useRowSelection'
import { useAuth } from '@/features/auth/useAuth'
import { useSettings } from '@/features/settings/useSettings'
import { useProducts } from '@/features/products/useProducts'
import {
  useDeleteCashInvoiceWithStock,
  useDeleteCreditInvoiceWithStock,
  useProductStock,
} from '@/features/inventory/useInventory'
import {
  useCashInvoices,
  useCreditInvoices,
  useCustomers,
  type InvoiceType,
} from '@/features/sales/useInvoices'
import CashTab, { CashInvoiceModal } from '@/features/sales/CashTab'
import CreditTab, { CreditInvoiceModal } from '@/features/sales/CreditTab'
import OrderLifecycleBoardTab from '@/features/sales/OrderLifecycleBoardTab'
import InvoiceDetailsModal from '@/features/sales/InvoiceDetailsModal'
import PostSaveInvoicePrintPrompt from '@/features/sales/PostSaveInvoicePrintPrompt'
import { printInvoicesBatch } from '@/features/reporting/bulkInvoicePrint'
import PayCreditInvoiceButton from '@/features/payments/PayCreditInvoiceButton'
import CustomersTab from '@/features/customers/CustomersTab'
import PlatformSettingsTab from '@/features/sales/PlatformSettingsTab'
import { usePlatformSalesSettings } from '@/features/sales/usePlatformSettings'
import { isPlatformApp, platformMatches, PLATFORM_APPS, PLATFORM_LABELS, type PlatformFilter } from '@/features/sales/platforms'

type CartonaSubTab = 'cash' | 'credit' | 'discounted' | 'customers' | 'lifecycle' | 'settings'

interface DiscountedCartonaInvoice {
  key: string
  id: string
  invoiceType: InvoiceType
  date: string
  invoice_no: string
  customer_id: string | null
  rep_id: string | null
  amount: number
  discount_amount: number
  subtotal_amount: number
  remaining: number
  paid: number
  linked_payments: number
  status: string | null
  created_at: string
  raw: Record<string, unknown>
}

interface CartonaTabProps {
  repFilter: string
  reps: { id: string; name: string }[]
  showToast: (msg: string) => void
  canViewCash: boolean
  canViewCredit: boolean
  canViewCustomers: boolean
  canCreateCash: boolean
  canCreateCredit: boolean
  canManageLifecycle: boolean
  isReadOnly: boolean
  canCallCustomers: boolean
}

const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('ar-EG') : '-'

function DiscountedCartonaSection({
  repFilter,
  reps,
  showToast,
  canViewCash,
  canViewCredit,
  canCreateCash,
  canCreateCredit,
  canManageLifecycle,
  platformFilter = 'all',
}: Pick<CartonaTabProps, 'repFilter' | 'reps' | 'showToast' | 'canViewCash' | 'canViewCredit' | 'canCreateCash' | 'canCreateCredit' | 'canManageLifecycle'> & { platformFilter?: PlatformFilter }) {
  const { data: cashRaw = [], isLoading: cashLoading, error: cashError } = useCashInvoices(repFilter, { enabled: canViewCash })
  const { data: creditRaw = [], isLoading: creditLoading, error: creditError } = useCreditInvoices(repFilter, { enabled: canViewCredit })
  const { data: allCreditInvoices = [] } = useCreditInvoices(undefined, { enabled: canCreateCredit })
  const { data: platformSettings } = usePlatformSalesSettings()
  const { data: customers = [] } = useCustomers()
  const { data: products = [] } = useProducts()
  const { data: stockRows = [] } = useProductStock()
  const deleteCash = useDeleteCashInvoiceWithStock()
  const deleteCredit = useDeleteCreditInvoiceWithStock()
  const { can } = useAuth()
  const canExportPrint = can('export_print')
  const { data: settings } = useSettings()

  const stockMap = useMemo(() => {
    const map: Record<string, number> = {}
    for (const row of stockRows) map[row.product_id] = Number(row.on_hand)
    return map
  }, [stockRows])

  const customerById = useMemo(() => {
    const map = new Map<string, { name: string; phone: string | null }>()
    for (const c of customers as { id: string; name: string; phone?: string | null; platform?: string | null }[]) {
      map.set(c.id, { name: c.name, phone: c.phone ?? null })
    }
    return map
  }, [customers])

  const repName = (id?: string | null) => reps.find((r) => r.id === id)?.name || '-'
  const customerName = (id?: string | null) => (id ? customerById.get(id)?.name : undefined) || '-'

  const discountedRows = useMemo<DiscountedCartonaInvoice[]>(() => {
    const rows: DiscountedCartonaInvoice[] = []

    if (canViewCash) {
      for (const inv of cashRaw as Record<string, unknown>[]) {
        if (!platformMatches(inv.source_app, platformFilter)) continue
        const discount = Number(inv.discount_amount || 0)
        if (discount <= 0) continue
        const amount = Number(inv.amount || 0)
        rows.push({
          key: `cash:${String(inv.id)}`,
          id: String(inv.id),
          invoiceType: 'cash',
          date: String(inv.date || ''),
          invoice_no: String(inv.invoice_no || ''),
          customer_id: inv.customer_id ? String(inv.customer_id) : null,
          rep_id: inv.rep_id ? String(inv.rep_id) : null,
          amount,
          discount_amount: discount,
          subtotal_amount: amount + discount,
          remaining: 0,
          paid: amount,
          linked_payments: 0,
          status: inv.status ? String(inv.status) : 'confirmed',
          created_at: String(inv.created_at || inv.date || ''),
          raw: inv,
        })
      }
    }

    if (canViewCredit) {
      for (const inv of creditRaw as Record<string, unknown>[]) {
        if (!platformMatches(inv.source_app, platformFilter)) continue
        const discount = Number(inv.discount_amount || 0)
        if (discount <= 0) continue
        const amount = Number(inv.amount || 0)
        rows.push({
          key: `credit:${String(inv.id)}`,
          id: String(inv.id),
          invoiceType: 'credit',
          date: String(inv.date || ''),
          invoice_no: String(inv.invoice_no || ''),
          customer_id: inv.customer_id ? String(inv.customer_id) : null,
          rep_id: inv.rep_id ? String(inv.rep_id) : null,
          amount,
          discount_amount: discount,
          subtotal_amount: amount + discount,
          remaining: Number(inv.remaining || 0),
          paid: Number(inv.paid || 0),
          linked_payments: Number(inv.linked_payments || 0),
          status: inv.status ? String(inv.status) : null,
          created_at: String(inv.created_at || inv.date || ''),
          raw: inv,
        })
      }
    }

    rows.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date)
      return b.created_at.localeCompare(a.created_at)
    })
    return rows
  }, [cashRaw, creditRaw, canViewCash, canViewCredit, platformFilter])

  const [searchTerm, setSearchTerm] = useState('')
  const { preset, from, to, setPreset, setFrom, setTo, reset } = useDatePreset('all')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(15)

  const dateScopedRows = useMemo(() => {
    return discountedRows.filter((row) => {
      if (from && row.date < from) return false
      if (to && row.date > to) return false
      return true
    })
  }, [discountedRows, from, to])

  const filteredRows = useTextFilter(
    dateScopedRows,
    searchTerm,
    (row) => [row.invoice_no, customerById.get(row.customer_id || '')?.name],
    (row) => [customerById.get(row.customer_id || '')?.phone],
  )

  const totals = useMemo(() => {
    return filteredRows.reduce(
      (acc, row) => {
        if (row.status === 'cancelled' || row.status === 'draft') return acc
        acc.subtotal += row.subtotal_amount
        acc.discount += row.discount_amount
        acc.net += row.amount
        return acc
      },
      { subtotal: 0, discount: 0, net: 0 }
    )
  }, [filteredRows])

  const totalPages = Math.ceil(filteredRows.length / pageSize) || 1
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return filteredRows.slice(start, start + pageSize)
  }, [filteredRows, currentPage, pageSize])

  const hasActiveFilters = !!searchTerm.trim() || !!from || !!to
  const resetFilters = () => {
    setSearchTerm('')
    reset()
    setCurrentPage(1)
  }

  const [viewing, setViewing] = useState<{ id: string; type: InvoiceType } | null>(null)
  const [editingCash, setEditingCash] = useState<Record<string, unknown> | null>(null)
  const [editingCredit, setEditingCredit] = useState<Record<string, unknown> | null>(null)
  const [printPrompt, setPrintPrompt] = useState<{ id: string; type: InvoiceType; invoiceNo?: string } | null>(null)

  const canSelect = canExportPrint || canCreateCash || canCreateCredit
  const [bulkPrinting, setBulkPrinting] = useState(false)
  const [printSizePrompt, promptForSize] = usePrintPrompt()
  const selection = useRowSelection(paginatedRows, (row) => row.key)

  const cashPrefix = platformSettings?.default_cash_prefix || 'PLATFORM-'
  const creditPrefix = platformSettings?.default_credit_prefix || 'PLATFORM-A-'
  const creditDueDays = platformSettings?.default_credit_due_days ?? 15

  const nextCreditNo = () => {
    const used = new Set((allCreditInvoices as Record<string, unknown>[]).map((inv) => String(inv.invoice_no || '')))
    let n = 2000 + allCreditInvoices.length + 1
    while (used.has(`${creditPrefix}${n}`)) n += 1
    return `${creditPrefix}${n}`
  }

  const defaultPlatform = platformFilter === 'all'
    ? (platformSettings?.enabled_platforms[0] ?? 'cartona')
    : platformFilter

  const renderStatusBadge = (row: DiscountedCartonaInvoice) => {
    if (row.invoiceType === 'cash') {
      if (row.status === 'draft') {
        return <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 font-bold text-[10px]">مسودة</span>
      }
      if (row.status === 'cancelled') {
        return <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px]">ملغاة</span>
      }
      return <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-[10px]">مؤكدة</span>
    }
    if (row.status === 'draft') {
      return <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 font-bold text-[10px]">مسودة (حجز)</span>
    }
    if (row.status === 'cancelled') {
      return <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 text-[10px]">ملغاة</span>
    }
    if (row.remaining <= 0) {
      return <span className="badge badge-success">مسدد بالكامل</span>
    }
    if (row.paid > 0 || row.linked_payments > 0) {
      return <span className="badge badge-warning">مسدد جزئياً</span>
    }
    return <span className="badge badge-danger">غير مسدد</span>
  }

  const openNewDiscountedCash = () => {
    setEditingCash({
      date: getTodayISO(),
      invoice_no: `${cashPrefix}${Date.now().toString().slice(-6)}`,
      customer_id: '',
      rep_id: platformSettings?.default_delivery_rep_id || '',
      item: '',
      notes: 'مبيعات المنصات — خصم',
      discount_amount: 0,
      source_app: defaultPlatform,
    })
  }

  const openNewDiscountedCredit = () => {
    const today = getTodayISO()
    setEditingCredit({
      date: today,
      invoice_no: nextCreditNo(),
      customer_id: '',
      rep_id: platformSettings?.default_delivery_rep_id || '',
      item: '',
      due_date: addDays(today, creditDueDays),
      paid: 0,
      discount_amount: 0,
      source_app: defaultPlatform,
    })
  }

  const canModifyRow = (row: DiscountedCartonaInvoice) =>
    row.invoiceType === 'cash' ? canCreateCash : canCreateCredit

  const handleDelete = (row: DiscountedCartonaInvoice) => {
    if (!canModifyRow(row)) return
    if (!confirm(`هل أنت متأكد من حذف الفاتورة ${row.invoice_no}؟`)) return
    const mutation = row.invoiceType === 'cash' ? deleteCash : deleteCredit
    mutation.mutate(row.id, {
      onSuccess: () => showToast('تم الحذف وعُكس تأثيره على المخزون'),
      onError: (e) => showToast((e as Error).message),
    })
  }

  const handleBulkPrint = async () => {
    if (bulkPrinting) return
    const paperSize = await promptForSize()
    if (!paperSize) return
    setBulkPrinting(true)
    try {
      const result = await printInvoicesBatch({
        invoices: selection.selectedRows.map((row) => ({
          id: row.id,
          type: row.invoiceType,
        })),
        companyName: settings?.title || 'المؤسسة المصرية لتوزيع المواد الغذائية',
        dir: document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl',
        title: 'فواتير المنصات ذات الخصومات المحددة',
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
    const deletable = selection.selectedRows.filter(canModifyRow)
    if (deletable.length === 0) {
      showToast('لا تملك صلاحية حذف الفواتير المحددة')
      return
    }
    if (!confirm(`هل أنت متأكد من حذف ${deletable.length} فاتورة؟ سيُعكس تأثيرها على المخزون.`)) return
    let failed = 0
    let firstError = ''
    for (const row of deletable) {
      try {
        if (row.invoiceType === 'cash') await deleteCash.mutateAsync(row.id)
        else await deleteCredit.mutateAsync(row.id)
      } catch (e) {
        failed += 1
        if (!firstError) firstError = (e as Error).message || 'خطأ غير معروف'
      }
    }
    showToast(
      failed
        ? `تم حذف ${deletable.length - failed} فاتورة وفشل ${failed} (${firstError})`
        : `تم حذف ${deletable.length} فاتورة`
    )
    selection.clear()
  }

  const canBulkDeleteSelected = selection.selectedRows.some(canModifyRow)
  const isLoading = (canViewCash && cashLoading) || (canViewCredit && creditLoading)
  const hasError = (canViewCash && Boolean(cashError)) || (canViewCredit && Boolean(creditError))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-500">
          عدد الفواتير: <span className="num text-slate-900">{filteredRows.length}</span>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
            <span>قبل الخصم:</span>
            <span className="num font-extrabold text-sm">{formatMoney(totals.subtotal)}</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            <span>إجمالي الخصومات:</span>
            <span className="num font-extrabold text-sm">{formatMoney(totals.discount)}</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
            <span>الصافي:</span>
            <span className="num font-extrabold text-sm">{formatMoney(totals.net)}</span>
          </div>
          {canCreateCash && canManageLifecycle && (
            <button type="button" onClick={openNewDiscountedCash} className="app-btn app-btn-primary">
              + طلب نقدي بخصم
            </button>
          )}
          {canCreateCredit && canManageLifecycle && (
            <button type="button" onClick={openNewDiscountedCredit} className="app-btn app-btn-secondary">
              + طلب آجل بخصم
            </button>
          )}
        </div>
      </div>

      <FilterToolbar
        search={searchTerm}
        onSearchChange={(v) => { setSearchTerm(v); setCurrentPage(1) }}
        searchPlaceholder="بحث برقم الفاتورة أو العميل..."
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
          onDelete={canBulkDeleteSelected ? () => void handleBulkDelete() : undefined}
          onClear={selection.clear}
          printLabel="طباعة الفواتير المحددة"
          deleteLabel="حذف الفواتير المحددة"
          busy={bulkPrinting}
        />
      )}

      <ResponsiveDataView
        loading={isLoading}
        error={hasError ? 'تعذّر تحميل الفواتير ذات الخصومات. أعد المحاولة لاحقاً.' : undefined}
        hasData={filteredRows.length > 0}
        empty="لا توجد فواتير منصات بخصومات مطابقة للفلاتر الحالية."
        table={(
          <>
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
                    <th className="text-center w-36">رقم الفاتورة</th>
                    <th className="text-center w-24">النوع</th>
                    <th>العميل</th>
                    <th className="text-center">المندوب</th>
                    <th className="text-center w-28">قبل الخصم</th>
                    <th className="text-center w-28">الخصم</th>
                    <th className="text-center w-32 font-bold">الصافي (ج.م)</th>
                    <th className="text-center w-28">الحالة</th>
                    <th className="text-center min-w-[190px]">الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedRows.map((row, idx) => {
                    const editable = canModifyRow(row)
                    return (
                      <tr
                        key={row.key}
                        className="cursor-pointer hover:bg-slate-50/80"
                        onClick={() => setViewing({ id: row.id, type: row.invoiceType })}
                      >
                        {canSelect && (
                          <td className="text-center" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selection.isSelected(row.key)}
                              onChange={() => selection.toggle(row.key)}
                              aria-label={`تحديد الفاتورة ${row.invoice_no}`}
                              className="h-4 w-4 accent-[var(--primary)] cursor-pointer"
                            />
                          </td>
                        )}
                        <td className="text-center text-xs text-slate-400 font-mono">
                          {filteredRows.length - ((currentPage - 1) * pageSize + idx)}
                        </td>
                        <td className="text-center text-xs text-slate-600 font-medium whitespace-nowrap">
                          {formatDate(row.date)}
                        </td>
                        <td className="text-center text-xs" dir="ltr">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setViewing({ id: row.id, type: row.invoiceType }) }}
                            className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono font-bold text-[var(--primary)] underline-offset-4 hover:underline cursor-pointer"
                          >
                            {row.invoice_no}
                          </button>
                        </td>
                        <td className="text-center text-xs whitespace-nowrap">
                          <div className="inline-flex flex-col items-center gap-0.5">
                            {row.invoiceType === 'cash' ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10px]">
                                نقدي
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 font-bold text-[10px]">
                                آجل
                              </span>
                            )}
                            {isPlatformApp(row.raw.source_app) && (
                              <span className="app-pill app-pill-primary text-[10px] px-1.5 py-0">{PLATFORM_LABELS[row.raw.source_app]}</span>
                            )}
                          </div>
                        </td>
                        <td className="font-semibold text-slate-800">{customerName(row.customer_id)}</td>
                        <td className="text-center text-xs">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                            {repName(row.rep_id)}
                          </span>
                        </td>
                        <td className="text-center font-num text-xs font-semibold text-slate-600 whitespace-nowrap" dir="ltr">
                          {formatMoney(row.subtotal_amount, { withCurrency: false })}
                        </td>
                        <td className="text-center font-num text-xs font-extrabold text-amber-700 whitespace-nowrap" dir="ltr">
                          {formatMoney(row.discount_amount, { withCurrency: false })}
                        </td>
                        <td className="text-center font-extrabold text-slate-950 font-num text-sm whitespace-nowrap" dir="ltr">
                          {formatMoney(row.amount, { withCurrency: false })}
                        </td>
                        <td className="text-center text-xs whitespace-nowrap">
                          {renderStatusBadge(row)}
                        </td>
                        <td>
                          <div className="flex flex-nowrap justify-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setViewing({ id: row.id, type: row.invoiceType }) }}
                              className="app-btn app-btn-sm app-btn-ghost px-2 text-xs text-[var(--primary)] hover:border-blue-400"
                            >
                              {canExportPrint ? 'عرض / طباعة' : 'عرض'}
                            </button>
                            {row.invoiceType === 'credit' && (
                              <PayCreditInvoiceButton invoice={row} showToast={showToast} />
                            )}
                            {editable && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    if (row.invoiceType === 'cash') setEditingCash({ ...row.raw })
                                    else setEditingCredit({ ...row.raw })
                                  }}
                                  className="app-btn app-btn-sm app-btn-ghost text-xs hover:border-blue-400 hover:text-blue-700"
                                >
                                  تعديل
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); handleDelete(row) }}
                                  className="app-btn app-btn-sm app-btn-ghost text-xs text-rose-600 hover:bg-rose-50 hover:border-rose-300"
                                >
                                  حذف
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                {filteredRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-200">
                      <td className="px-3.5 py-3 text-center text-slate-700 font-extrabold" colSpan={canSelect ? 7 : 6}>
                        {hasActiveFilters ? 'إجمالي نتائج البحث' : 'الإجمالي الكلي للفواتير ذات الخصومات'}
                      </td>
                      <td className="px-3.5 py-3 text-center text-slate-800 font-num text-sm font-extrabold whitespace-nowrap tabular-nums" dir="ltr">
                        {formatMoney(totals.subtotal, { withCurrency: false })}
                      </td>
                      <td className="px-3.5 py-3 text-center text-amber-800 font-num text-sm font-extrabold whitespace-nowrap tabular-nums" dir="ltr">
                        {formatMoney(totals.discount, { withCurrency: false })}
                      </td>
                      <td className="px-3.5 py-3 text-center text-emerald-800 font-num text-base font-extrabold whitespace-nowrap tabular-nums" dir="ltr">
                        {formatMoney(totals.net)}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            <div className="md:hidden space-y-3">
              {paginatedRows.map((row) => {
                const editable = canModifyRow(row)
                return (
                  <div
                    key={row.key}
                    className="app-card cursor-pointer p-3.5 shadow-sm space-y-2.5 hover:border-[var(--primary)]/40"
                    onClick={() => setViewing({ id: row.id, type: row.invoiceType })}
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2">
                      <div className="flex items-start gap-2 min-w-0">
                        {canSelect && (
                          <input
                            type="checkbox"
                            checked={selection.isSelected(row.key)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => selection.toggle(row.key)}
                            aria-label={`تحديد الفاتورة ${row.invoice_no}`}
                            className="mt-1 h-4 w-4 shrink-0 accent-[var(--primary)] cursor-pointer"
                          />
                        )}
                        <div className="min-w-0">
                          <span className="font-extrabold text-slate-800 text-sm block truncate">{customerName(row.customer_id)}</span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-bold text-[var(--primary)]" dir="ltr">{row.invoice_no}</span>
                            <span className="text-[11px] text-slate-400 font-mono" dir="ltr">• {formatDate(row.date)}</span>
                            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${row.invoiceType === 'cash' ? 'bg-emerald-50 text-emerald-700' : 'bg-sky-50 text-sky-700'}`}>
                              {row.invoiceType === 'cash' ? 'نقدي' : 'آجل'}
                            </span>
                            {isPlatformApp(row.raw.source_app) && (
                              <span className="app-pill app-pill-primary text-[10px] px-1.5 py-0">{PLATFORM_LABELS[row.raw.source_app]}</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                        <span className="font-num font-extrabold text-emerald-700 text-base block" dir="ltr">
                          {formatMoney(row.amount)}
                        </span>
                        <span className="text-[10px] font-bold text-amber-700 block">
                          خصم: {formatMoney(row.discount_amount)}
                        </span>
                        <div className="mt-1">{renderStatusBadge(row)}</div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs bg-slate-50 p-2 rounded-xl">
                      <div>
                        <span className="text-slate-500 block text-[10px]">قبل الخصم:</span>
                        <span className="font-num font-bold text-slate-700" dir="ltr">{formatMoney(row.subtotal_amount)}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block text-[10px]">المندوب:</span>
                        <span className="font-semibold text-slate-700">{repName(row.rep_id)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-2">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setViewing({ id: row.id, type: row.invoiceType }) }}
                        className="app-btn app-btn-ghost app-btn-sm flex-1 py-1.5 text-xs font-bold text-[var(--primary)] border-blue-200 hover:bg-blue-50"
                      >
                        {canExportPrint ? 'عرض / طباعة' : 'عرض'}
                      </button>
                      {row.invoiceType === 'credit' && (
                        <PayCreditInvoiceButton
                          invoice={row}
                          showToast={showToast}
                          className="flex-1 py-1.5"
                        />
                      )}
                      {editable && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              if (row.invoiceType === 'cash') setEditingCash({ ...row.raw })
                              else setEditingCredit({ ...row.raw })
                            }}
                            className="app-btn app-btn-ghost app-btn-sm flex-1 py-1.5 text-xs font-semibold text-blue-700 border-blue-200 hover:bg-blue-50"
                          >
                            تعديل
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleDelete(row) }}
                            className="app-btn app-btn-ghost app-btn-sm px-3 py-1.5 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                          >
                            حذف
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredRows.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={setPageSize}
            />
          </>
        )}
      />

      {viewing && (
        <InvoiceDetailsModal
          invoiceId={viewing.id}
          invoiceType={viewing.type}
          onClose={() => setViewing(null)}
        />
      )}

      {editingCash && (
        <CashInvoiceModal
          invoice={editingCash}
          reps={reps}
          customers={customers as { id: string; name: string; representative_id?: string | null; platform?: string | null }[]}
          products={products}
          stockMap={stockMap}
          platformScope
          onClose={() => setEditingCash(null)}
          onSaved={(msg, savedInvoiceId, status, isNew) => {
            showToast(msg)
            const invoiceNo = String(editingCash.invoice_no || '')
            setEditingCash(null)
            if (isNew && status === 'confirmed' && savedInvoiceId) {
              setPrintPrompt({ id: savedInvoiceId, type: 'cash', invoiceNo })
            }
          }}
        />
      )}

      {editingCredit && (
        <CreditInvoiceModal
          invoice={editingCredit}
          reps={reps}
          customers={customers as { id: string; name: string; representative_id?: string | null; platform?: string | null }[]}
          products={products}
          stockMap={stockMap}
          platformScope
          onClose={() => setEditingCredit(null)}
          onSaved={(msg, savedInvoiceId, status, isNew) => {
            showToast(msg)
            const invoiceNo = String(editingCredit.invoice_no || '')
            setEditingCredit(null)
            if (isNew && status === 'confirmed' && savedInvoiceId) {
              setPrintPrompt({ id: savedInvoiceId, type: 'credit', invoiceNo })
            }
          }}
        />
      )}

      {printPrompt && (
        <PostSaveInvoicePrintPrompt
          invoiceId={printPrompt.id}
          invoiceType={printPrompt.type}
          invoiceNo={printPrompt.invoiceNo}
          onClose={() => setPrintPrompt(null)}
        />
      )}

      {printSizePrompt}
    </div>
  )
}

export default function CartonaTab(props: CartonaTabProps) {
  const { repFilter, reps, showToast, canViewCash, canViewCredit, canViewCustomers, canCreateCash, canCreateCredit, canManageLifecycle, isReadOnly, canCallCustomers } = props
  const { data: cashRaw = [] } = useCashInvoices(repFilter, { enabled: canViewCash })
  const { data: creditRaw = [] } = useCreditInvoices(repFilter, { enabled: canViewCredit })
  const { data: platformSettings } = usePlatformSalesSettings()

  const defaultSubTab: CartonaSubTab = canViewCash ? 'cash' : canViewCredit ? 'credit' : 'discounted'
  const [subTabState, setSubTab] = useState<CartonaSubTab>(defaultSubTab)
  const [platformFilterOverride, setPlatformFilterOverride] = useState<PlatformFilter | null>(null)

  const enabledPlatformApps = useMemo(
    () => (platformSettings?.enabled_platforms.length ? platformSettings.enabled_platforms : [...PLATFORM_APPS]),
    [platformSettings]
  )
  const rawPlatformFilter = platformFilterOverride ?? platformSettings?.default_platform ?? 'all'
  const platformFilter: PlatformFilter =
    rawPlatformFilter !== 'all' && !enabledPlatformApps.includes(rawPlatformFilter) ? 'all' : rawPlatformFilter
  const setPlatformFilter = (next: PlatformFilter) => setPlatformFilterOverride(next)

  const counts = useMemo(() => {
    const cashList = canViewCash
      ? (cashRaw as Record<string, unknown>[]).filter((inv) => platformMatches(inv.source_app, platformFilter))
      : []
    const creditList = canViewCredit
      ? (creditRaw as Record<string, unknown>[]).filter((inv) => platformMatches(inv.source_app, platformFilter))
      : []
    const discountedCount = [...cashList, ...creditList].filter(
      (inv) => Number(inv.discount_amount || 0) > 0
    ).length
    return {
      cash: cashList.length,
      credit: creditList.length,
      discounted: discountedCount,
    }
  }, [cashRaw, creditRaw, canViewCash, canViewCredit, platformFilter])

  const availableTabs = useMemo(() => {
    const tabs: { id: CartonaSubTab; label: string; count?: number }[] = []
    if (canViewCash) tabs.push({ id: 'cash', label: 'نقدي', count: counts.cash })
    if (canViewCredit) tabs.push({ id: 'credit', label: 'آجل', count: counts.credit })
    if (canViewCash || canViewCredit) {
      tabs.push({ id: 'discounted', label: 'فواتير ذات خصومات', count: counts.discounted })
    }
    if (canViewCustomers) tabs.push({ id: 'customers', label: 'عملاء المنصات' })
    // Manager-only: the 7-stage delivery/custody board and platform settings.
    if (canManageLifecycle) {
      tabs.push({ id: 'lifecycle', label: 'دورة الطلبات' })
      tabs.push({ id: 'settings', label: 'الإعدادات' })
    }
    return tabs
  }, [canViewCash, canViewCredit, canViewCustomers, counts, canManageLifecycle])

  const activeSubTab = availableTabs.some((t) => t.id === subTabState)
    ? subTabState
    : availableTabs[0]?.id || 'discounted'

  return (
    <div className="app-page space-y-5">
      <PageHeader
        title="مبيعات المنصات"
        subtitle={`إدارة طلبات وفواتير منصتي كرتونة ومكسب، منفصلة عن البيع المباشر (نقدي، آجل، خصومات، عملاء المنصات${canManageLifecycle ? '، ودورة تسليم الطلبات' : ''}).`}
        count={`${counts.cash + counts.credit} فاتورة`}
      />

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
        <span className="text-xs font-bold text-slate-500">المنصة:</span>
        {(['all', ...enabledPlatformApps] as PlatformFilter[]).map((app) => {
          const active = platformFilter === app
          const label = app === 'all' ? 'الكل' : PLATFORM_LABELS[app]
          return (
            <button
              key={app}
              type="button"
              onClick={() => setPlatformFilter(app)}
              className={`rounded-lg px-3 py-1 text-xs font-bold transition-all ${
                active
                  ? 'bg-[#1a4971] text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {availableTabs.map((tab) => {
          const active = activeSubTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-bold transition-all ${
                active
                  ? 'bg-[#1a4971] text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={`inline-flex min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-num font-extrabold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {activeSubTab === 'cash' && canViewCash && (
        <CashTab
          key={platformFilter}
          repFilter={repFilter}
          reps={reps}
          showToast={showToast}
          isReadOnly={!canCreateCash}
          sourceFilter="platform"
          platformFilter={platformFilter}
          allowDirectPost={canManageLifecycle}
          embedded
        />
      )}

      {activeSubTab === 'credit' && canViewCredit && (
        <CreditTab
          key={platformFilter}
          repFilter={repFilter}
          reps={reps}
          showToast={showToast}
          isReadOnly={!canCreateCredit}
          sourceFilter="platform"
          platformFilter={platformFilter}
          allowDirectPost={canManageLifecycle}
          embedded
        />
      )}

      {activeSubTab === 'discounted' && (
        <DiscountedCartonaSection
          key={platformFilter}
          repFilter={repFilter}
          reps={reps}
          showToast={showToast}
          canViewCash={canViewCash}
          canViewCredit={canViewCredit}
          canCreateCash={canCreateCash}
          canCreateCredit={canCreateCredit}
          canManageLifecycle={canManageLifecycle}
          platformFilter={platformFilter}
        />
      )}

      {activeSubTab === 'customers' && canViewCustomers && (
        <CustomersTab
          key={platformFilter}
          showToast={showToast}
          isReadOnly={isReadOnly}
          canCallCustomers={canCallCustomers}
          scope="platform"
          platformFilter={platformFilter}
        />
      )}

      {activeSubTab === 'lifecycle' && canManageLifecycle && (
        <OrderLifecycleBoardTab
          repFilter={repFilter}
          reps={reps}
          showToast={showToast}
          platformFilter={platformFilter}
          embedded
        />
      )}

      {activeSubTab === 'settings' && canManageLifecycle && (
        <PlatformSettingsTab showToast={showToast} />
      )}
    </div>
  )
}
