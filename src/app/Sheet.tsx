import { Navigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useAuth } from '@/features/auth/useAuth'
import { useSettings } from '@/features/settings/useSettings'
import {
  useReps,
  useDeleteRep,
  useAddRep,
  useUpdateRep,
  useStaffAuthActions,
} from '@/features/reps/useReps'
import CashTab from '@/features/sales/CashTab'
import CreditTab from '@/features/sales/CreditTab'
import CartonaTab from '@/features/sales/CartonaTab'
import OrderLifecycleBoardTab from '@/features/sales/OrderLifecycleBoardTab'
import OverdueInvoicesTab from '@/features/sales/OverdueInvoicesTab'
import { useUnpaidCreditInvoices } from '@/features/sales/useInvoices'
import PaymentsTab from '@/features/payments/PaymentsTab'
import StatementTab from '@/features/statements/StatementTab'
import MonthlyTab from '@/features/dashboard/MonthlyTab'
import CustomersTab from '@/features/customers/CustomersTab'
import SupplierDirectoryTab from '@/features/suppliers/SupplierDirectoryTab'
import SupplierPurchasesTab from '@/features/suppliers/SupplierPurchasesTab'
import SupplierReturnsTab from '@/features/suppliers/SupplierReturnsTab'
import SupplierPaymentsTab from '@/features/suppliers/SupplierPaymentsTab'
import SupplierStatementTab from '@/features/suppliers/SupplierStatementTab'
import ExpensesTab from '@/features/expenses/ExpensesTab'
import ProductsTab from '@/features/products/ProductsTab'
import ManagerDashboardTab from '@/features/dashboard/ManagerDashboardTab'
import RepsTab from '@/features/reps/RepsTab'
import InventoryTab from '@/features/inventory/InventoryTab'
import ReturnsTab from '@/features/sales/ReturnsTab'
import AuditLogsTab from '@/features/audit/AuditLogsTab'
import NotificationsDrawer, { type NotificationTargetFilter } from '@/features/notifications/NotificationsDrawer'
import { useNotifications } from '@/hooks/useNotifications'
import Toast from '@/shared/ui/Toast'
// PaperSizeSelect removed – paper size is now prompted on each print action
import ReportModal from '@/features/reporting/ReportModal'
import DailyReportModal from '@/features/reporting/DailyReportModal'
import HrPayrollTab from '@/features/hr/HrPayrollTab'
import RepModal, { type RepModalInitialValues } from '@/features/reps/RepModal'
import ChangePasswordModal from '@/features/auth/ChangePasswordModal'
import AppNavigation, { type NavGroup } from '@/app/AppNavigation'
import MobileNavDrawer from '@/app/MobileNavDrawer'
import HeaderDropdown, { type HeaderDropdownItem } from '@/app/HeaderDropdown'
import { useQuickAction } from '@/app/quickActionStore'
import { useToast } from '@/shared/hooks/useToast'
import { friendlyError } from '@/shared/lib/errors'
import type { RepSubmitValues } from '@/features/reps/reps.types'
import { canRepAccessTab, DEFAULT_REP_PERMISSIONS } from '@/features/reps/repPermissions'

const REP_TABS = ['customers', 'cash', 'credit', 'cartona', 'overdue_invoices', 'payments', 'statement', 'returns', 'products']
const REP_OPTIONAL_TABS = ['inventory', 'monthly']
const MANAGER_TABS = [
  ...REP_TABS,
  'suppliers', 'supplier_purchases', 'supplier_returns', 'supplier_payments', 'supplier_statement',
  'expenses', 'inventory', 'monthly', 'kpi', 'reps', 'hr_payroll', 'audit_logs', 'order_lifecycle',
]

function AuthNotice({
  title,
  message,
  onSignOut,
}: {
  title: string
  message: string
  onSignOut: () => void
}) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-page-bg px-6 text-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-lg">
        <h1 className="text-lg font-bold text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-600 leading-6">{message}</p>
        <button type="button" onClick={onSignOut} className="mt-6 w-full rounded-xl bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[var(--primary-2)]">
          تسجيل الخروج
        </button>
      </div>
    </div>
  )
}

export default function Sheet() {
  const { user, role, repProfile, isRep, isReadOnly, isManager, can, signOut, loading: authLoading } = useAuth()
  const { data: settings, isLoading: settingsLoading } = useSettings()
  const { data: reps = [] } = useReps()
  const { data: unpaidInvoices = [] } = useUnpaidCreditInvoices()
  const addRep = useAddRep()
  const updateRep = useUpdateRep()
  const deleteRep = useDeleteRep()
  const { createRepAuth, resetRepPassword, setRepActive } = useStaffAuthActions()
  const { toast, showToast } = useToast()
  const { pending, nonce, trigger, consume } = useQuickAction()
  const { unreadCount, criticalCount } = useNotifications()

  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [inventoryNav, setInventoryNav] = useState<{
    filter: NotificationTargetFilter
    nonce: number
  }>({ filter: 'all', nonce: 0 })

  const [activeTabState, setActiveTabState] = useState<string>(() => {
    try { return sessionStorage.getItem('ems:activeTab') || 'cash' } catch { return 'cash' }
  })
  const repPermissions = repProfile?.permissions ?? DEFAULT_REP_PERMISSIONS
  const allowedTabs = isManager
    ? MANAGER_TABS
    : [
        ...REP_TABS.filter((tab) => canRepAccessTab(repPermissions, tab)),
        ...REP_OPTIONAL_TABS.filter((tab) => canRepAccessTab(repPermissions, tab)),
      ]
  // Ignore a stored tab that the current role/permissions cannot open (avoids a blank main area).
  const activeTab = allowedTabs.includes(activeTabState) ? activeTabState : allowedTabs[0] || 'customers'
  const [repFilter, setRepFilter] = useState<string>('all')
  const [reportAction, setReportAction] = useState<'print' | 'csv' | null>(null)
  const [dailyReportOpen, setDailyReportOpen] = useState(false)
  const [repModalOpen, setRepModalOpen] = useState(false)
  const [editingRep, setEditingRep] = useState<RepModalInitialValues | null>(null)
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const effectiveRepFilter = isRep && repProfile?.id ? repProfile.id : repFilter
  const badgeRepFilter = isManager ? repFilter : (repProfile?.id || 'all')
  const overdueCount = unpaidInvoices.filter(
    (inv) => inv.is_overdue && (badgeRepFilter === 'all' || inv.rep_id === badgeRepFilter)
  ).length

  const canCreateCashInvoice = can('create_cash_invoice')
  const canCreateCreditInvoice = can('create_credit_invoice')
  const canRecordPayment = can('record_payment')
  const canCreateReturn = can('create_return')
  const canExportPrint = can('export_print')
  const canCallCustomers = can('call_customers')

  const setActiveTab = (tab: string) => {
    // Role guard: a tab outside the current role's allowed list can never be
    // opened (e.g. a stale quick-action signal for a manager-only tab).
    if (!allowedTabs.includes(tab)) return
    setActiveTabState(tab)
    // A normal tab switch always opens Inventory in its default on-hand view.
    setInventoryNav((prev) => ({ filter: 'all', nonce: prev.nonce + 1 }))
    try { sessionStorage.setItem('ems:activeTab', tab) } catch { /* ignore */ }
  }

  const navigateFromAlert = (tab: string, filter?: NotificationTargetFilter) => {
    if (!allowedTabs.includes(tab)) return
    setActiveTabState(tab)
    try { sessionStorage.setItem('ems:activeTab', tab) } catch { /* ignore */ }
    if (tab === 'inventory') {
      setInventoryNav((prev) => ({ filter: filter ?? 'alerts', nonce: prev.nonce + 1 }))
    }
    setNotificationsOpen(false)
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const dir = params.get('dir')
    if (dir === 'ltr' || dir === 'rtl') document.documentElement.dir = dir
  }, [])

  // Keep the signal alive until the target tab mounts and consumes it.
  useEffect(() => {
    if (!pending) return
    setActiveTab(pending)
  }, [pending, nonce]) // eslint-disable-line react-hooks/exhaustive-deps

  if (authLoading || settingsLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-page-bg text-slate-600 gap-3">
        <div className="h-10 w-10 border-4 border-slate-200 border-t-[var(--primary)] rounded-full animate-spin" />
        <span className="font-semibold text-sm">جاري تحميل بيانات النظام...</span>
      </div>
    )
  }

  if (!user) return <Navigate to="/login" replace />

  if (!role) {
    return <AuthNotice title="لا تملك صلاحية الوصول" message="هذا الحساب غير مرتبط بدور صلاحية (مدير أو مندوب). يرجى التواصل مع المدير لتفعيل حسابك." onSignOut={() => { void signOut() }} />
  }

  if (isRep && !repProfile) {
    return <AuthNotice title="الحساب غير مرتبط بمندوب" message="تم تسجيل الدخول بنجاح لكن لم يتم ربط حسابك ببيانات مندوب. يرجى التواصل مع المدير." onSignOut={() => { void signOut() }} />
  }

  if (isRep && allowedTabs.length === 0) {
    return <AuthNotice title="لا تملك صلاحية عرض" message="لم يمنحك المدير صلاحية عرض أي قسم. يرجى التواصل مع المدير لتفعيل الصلاحيات." onSignOut={() => { void signOut() }} />
  }

  const defaultTabNames: Record<string, string> = {
    cash: 'فاتورة نقدي', credit: 'فاتورة آجل', cartona: 'فواتير كرتونة', overdue_invoices: 'الفواتير المتأخرة وغير المسددة', payments: 'المدفوعات', statement: 'كشف حساب العميل',
    monthly: 'التقرير الشهري', customers: 'العملاء', returns: 'مرتجعات المبيعات', reps: 'إدارة المناديب',
    suppliers: 'دليل الموردين', supplier_purchases: 'مشتريات الموردين', supplier_returns: 'مرتجعات المشتريات', supplier_payments: 'مدفوعات الموردين', supplier_statement: 'كشف حساب مورد',
    expenses: 'المصاريف', inventory: 'المخزون', products: 'كتالوج الأسعار والمنتجات',
    kpi: 'مؤشرات الأداء المالية (KPIs)', hr_payroll: 'شؤون الموظفين والرواتب', audit_logs: 'سجل العمليات والنظام',
    order_lifecycle: 'دورة طلبات المنصات',
  }
  const customTabNames = typeof settings?.tab_names === 'object' && settings?.tab_names !== null ? (settings.tab_names as Record<string, string>) : {}
  const getTabLabel = (key: string) => customTabNames[key] || defaultTabNames[key] || key

  const salesGroupIcon = (
    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
    </svg>
  )
  const purchasesGroupIcon = (
    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
    </svg>
  )
  const reportsGroupIcon = (
    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  )

  const navGroups: NavGroup[] = isManager ? [
    {
      id: 'sales', label: 'المبيعات والعملاء', icon: salesGroupIcon,
      tabs: [
        { id: 'customers', label: getTabLabel('customers') },
        { id: 'cash', label: getTabLabel('cash') },
        { id: 'credit', label: getTabLabel('credit') },
        { id: 'cartona', label: getTabLabel('cartona') },
        { id: 'order_lifecycle', label: getTabLabel('order_lifecycle') },
        { id: 'overdue_invoices', label: getTabLabel('overdue_invoices'), badge: overdueCount > 0 ? overdueCount : undefined },
        { id: 'payments', label: getTabLabel('payments') },
        { id: 'statement', label: getTabLabel('statement') },
        { id: 'returns', label: getTabLabel('returns') },
      ],
    },
    {
      id: 'purchases', label: 'المشتريات والموردين', icon: purchasesGroupIcon,
      tabs: [
        { id: 'suppliers', label: getTabLabel('suppliers') },
        { id: 'supplier_purchases', label: getTabLabel('supplier_purchases') },
        { id: 'supplier_returns', label: getTabLabel('supplier_returns') },
        { id: 'supplier_payments', label: getTabLabel('supplier_payments') },
        { id: 'supplier_statement', label: getTabLabel('supplier_statement') },
        { id: 'expenses', label: getTabLabel('expenses') },
      ],
    },
    {
      id: 'inventory_reports', label: 'المخزون والتقارير', icon: reportsGroupIcon,
      tabs: [
        { id: 'inventory', label: getTabLabel('inventory') },
        { id: 'products', label: getTabLabel('products') },
        { id: 'monthly', label: getTabLabel('monthly') },
        { id: 'kpi', label: getTabLabel('kpi') },
        { id: 'reps', label: getTabLabel('reps') },
        { id: 'hr_payroll', label: getTabLabel('hr_payroll') },
        { id: 'audit_logs', label: getTabLabel('audit_logs') },
      ],
    },
  ] : [
    {
      id: 'sales', label: 'المبيعات والعملاء', icon: salesGroupIcon,
      tabs: [
        { id: 'customers', label: getTabLabel('customers') },
        { id: 'cash', label: getTabLabel('cash') },
        { id: 'credit', label: getTabLabel('credit') },
        { id: 'cartona', label: getTabLabel('cartona') },
        { id: 'overdue_invoices', label: getTabLabel('overdue_invoices'), badge: overdueCount > 0 ? overdueCount : undefined },
        { id: 'payments', label: getTabLabel('payments') },
        { id: 'statement', label: getTabLabel('statement') },
        { id: 'returns', label: getTabLabel('returns') },
      ].filter((tab) => allowedTabs.includes(tab.id)),
    },
    ...(() => {
      const reportTabs = [
        { id: 'products', label: getTabLabel('products') },
        { id: 'inventory', label: getTabLabel('inventory') },
        { id: 'monthly', label: getTabLabel('monthly') },
      ].filter((tab) => allowedTabs.includes(tab.id))
      return reportTabs.length
        ? [{ id: 'inventory_reports', label: 'المخزون والتقارير', icon: reportsGroupIcon, tabs: reportTabs }]
        : []
    })(),
  ]

  const handleSaveRep = async (values: RepSubmitValues) => {
    try {
      const wasEditing = Boolean(editingRep?.id)
      const wasLinked = Boolean(editingRep?.is_linked)
      // Linked reps get their active flag from set_active so the auth ban and
      // the reps row change together.
      const profileValues = wasLinked ? { ...values, is_active: undefined } : values
      const saved = wasEditing
        ? await updateRep.mutateAsync({ id: editingRep!.id!, ...profileValues })
        : await addRep.mutateAsync(values)

      // If provisioning fails, remember the created row so a retry updates it
      // instead of inserting a duplicate rep.
      if (!wasEditing && saved) {
        setEditingRep({
          id: saved.id,
          name: saved.name,
          username: values.username ?? null,
          phone: saved.phone,
          notes: saved.notes,
          monthly_target: saved.monthly_target,
          is_active: saved.is_active,
          is_linked: false,
          user_id: saved.user_id,
        })
      }

      // A linked rep's status must also ban/unban the auth user.
      if (
        wasEditing &&
        wasLinked &&
        editingRep?.id &&
        (values.is_active ?? true) !== (editingRep.is_active ?? true)
      ) {
        await setRepActive({ repId: editingRep.id, active: values.is_active ?? true })
      }

      // Provision the login account only for reps that are not linked yet.
      if (!wasLinked && saved?.id && values.username && values.password) {
        await createRepAuth({
          repId: saved.id,
          username: values.username,
          password: values.password,
        })
      }

      showToast(wasEditing ? 'تم تحديث بيانات المندوب بنجاح' : 'تمت إضافة المندوب وحساب الدخول بنجاح')
      setEditingRep(null)
    } catch (error) {
      throw new Error(friendlyError(error, 'تعذر حفظ بيانات المندوب، حاول مرة أخرى'))
    }
  }

  const handleResetRepPassword = async (targetUserId: string, newPassword: string) => {
    try {
      await resetRepPassword({ targetUserId, newPassword })
    } catch (error) {
      throw new Error(friendlyError(error, 'تعذر إعادة تعيين كلمة المرور، حاول مرة أخرى'))
    }
  }
  const handleDeleteRep = async (rep: { id: string; name: string }) => {
    if (reps.length <= 1) { showToast('لا يمكن حذف آخر مندوب متبقٍ'); return }
    try {
      await deleteRep.mutateAsync(rep.id)
      if (repFilter === rep.id) setRepFilter('all')
      showToast('تم حذف المندوب')
    } catch { showToast('لم يتم حذف ' + rep.name + ' - تحقق من ارتباطه ببيانات') }
  }

  const roleBadge = isManager
    ? <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 text-white border border-white/20 px-2.5 py-1 text-[11px] font-bold backdrop-blur-sm"><span className="h-2 w-2 rounded-full bg-emerald-400" />مدير النظام</span>
    : <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 text-amber-950 border border-amber-300 px-2.5 py-1 text-[11px] font-bold"><span className="h-2 w-2 rounded-full bg-amber-700" />مندوب مبيعات</span>

  return (
    <div className="min-h-screen bg-page-bg text-slate-900" dir={document.documentElement.dir || 'rtl'}>
      <MobileNavDrawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title={settings?.title || (isRep ? `مرحباً، ${repProfile?.name || 'مندوب'}` : 'لوحة إدارة المؤسسة')}
        roleBadge={roleBadge}
        groups={navGroups}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isManager={isManager}
        repFilter={repFilter}
        onRepFilterChange={setRepFilter}
        reps={reps}
        canExportPrint={canExportPrint}
        onDailyReport={isManager ? () => setDailyReportOpen(true) : undefined}
        onPrint={() => setReportAction('print')}
        onExportCsv={() => setReportAction('csv')}
        onChangePassword={() => setChangePasswordOpen(true)}
        onSignOut={() => { void signOut() }}
      />
      <header
        className="sticky top-0 z-40 border-b border-[#122e49] text-white shadow-header"
        style={{
          backgroundColor: '#1a4971',
          backgroundImage: 'linear-gradient(135deg, #102a43 0%, #1a4971 60%, #245e8e 100%)',
        }}
      >
        <div className="mx-auto max-w-[1480px] px-3 sm:px-6 lg:px-8 py-2.5 lg:py-3">
          <div className="flex items-center justify-between gap-2.5 lg:gap-3">
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="فتح قائمة التنقل"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15 text-white hover:bg-white/25 lg:hidden"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl sm:rounded-2xl bg-white text-[#1a4971] grid place-items-center font-extrabold text-lg sm:text-xl shadow-card border border-white/20 shrink-0">م</div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-sm sm:text-lg font-extrabold tracking-tight text-white leading-tight truncate">
                    {settings?.title || (isRep ? `مرحباً، ${repProfile?.name || 'مندوب'}` : 'لوحة إدارة المؤسسة')}
                  </h1>
                  <span className="hidden sm:inline-flex shrink-0">{roleBadge}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Paper size is now prompted on each print action */}
              {isManager && (
                <div className="hidden lg:flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-2.5 py-1 backdrop-blur-sm">
                  <span className="text-xs font-semibold text-white/90">المندوب:</span>
                  <select aria-label="تصفية حسب المندوب" value={repFilter} onChange={(e) => setRepFilter(e.target.value)} className="app-select min-w-[140px] py-1 text-xs bg-white text-slate-800 border-white/30">
                    <option value="all">كل المناديب</option>
                    {reps.map((rep) => <option key={rep.id} value={rep.id}>{rep.name}</option>)}
                  </select>
                </div>
              )}

              <button
                type="button"
                onClick={() => setNotificationsOpen(true)}
                aria-label="تنبيهات النظام"
                title="تنبيهات النظام"
                className="app-btn-header relative inline-flex items-center justify-center px-2.5"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                </svg>
                {unreadCount + criticalCount > 0 && (
                  <span className="absolute -top-1.5 -end-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white grid place-items-center text-[10px] font-extrabold tabular-nums shadow-sm">
                    {unreadCount + criticalCount > 99 ? '99+' : unreadCount + criticalCount}
                  </span>
                )}
              </button>

              <HeaderDropdown
                className="hidden lg:block"
                label="التقارير"
                icon={<svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>}
                items={[
                  ...(isManager ? [{
                    id: 'daily-report',
                    label: 'التقرير اليومي',
                    onClick: () => setDailyReportOpen(true),
                    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>,
                  }] : []),
                  ...(canExportPrint ? [
                    {
                      id: 'print',
                      label: 'طباعة',
                      onClick: () => setReportAction('print'),
                      icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" /></svg>,
                    },
                    {
                      id: 'csv',
                      label: 'تصدير CSV',
                      onClick: () => setReportAction('csv'),
                      icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>,
                    },
                  ] : []),
                ] satisfies HeaderDropdownItem[]}
              />

              <HeaderDropdown
                className="hidden lg:block"
                label="الحساب"
                icon={<svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>}
                items={[
                  {
                    id: 'change-password',
                    label: 'تغيير كلمة المرور',
                    onClick: () => setChangePasswordOpen(true),
                    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /></svg>,
                  },
                  {
                    id: 'sign-out',
                    label: 'تسجيل الخروج',
                    danger: true,
                    onClick: () => { void signOut() },
                    icon: <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>,
                  },
                ]}
              />
            </div>
          </div>

          <div className="hidden lg:block">
            <AppNavigation groups={navGroups} activeTab={activeTab} onSelectTab={setActiveTab} />
          </div>
        </div>
      </header>

      {isManager && (
        <div className="border-b border-border bg-white/80 backdrop-blur-sm">
          <div className="mx-auto max-w-[1480px] px-4 sm:px-6 lg:px-8 py-2 flex items-center gap-2 overflow-x-auto scrollbar-none">
            <span className="text-xs font-extrabold text-slate-600 whitespace-nowrap shrink-0 me-1">إجراءات سريعة:</span>
            <button type="button" onClick={() => trigger('cash')} className="app-btn app-btn-sm bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0">+ فاتورة نقدي</button>
            <button type="button" onClick={() => trigger('credit')} className="app-btn app-btn-sm bg-sky-50 border border-sky-200 text-sky-800 hover:bg-sky-100 whitespace-nowrap shrink-0">+ فاتورة آجل</button>
            <button type="button" onClick={() => trigger('payments')} className="app-btn app-btn-sm bg-violet-50 border border-violet-200 text-violet-800 hover:bg-violet-100 whitespace-nowrap shrink-0">+ دفعة عميل</button>
            <button type="button" onClick={() => trigger('supplier_purchases')} className="app-btn app-btn-sm bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0">+ مشتريات مورد</button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-[1480px] px-2.5 py-3 sm:px-6 lg:px-8 sm:py-6">
        <div className="app-card p-3 sm:p-6 lg:p-7 min-h-[500px]">
          {activeTab === 'cash' && <CashTab repFilter={effectiveRepFilter} reps={reps} showToast={showToast} isReadOnly={!canCreateCashInvoice} createSignal={pending === 'cash' ? nonce : undefined} onSignalHandled={consume} />}
          {activeTab === 'credit' && <CreditTab repFilter={effectiveRepFilter} reps={reps} showToast={showToast} isReadOnly={!canCreateCreditInvoice} createSignal={pending === 'credit' ? nonce : undefined} onSignalHandled={consume} />}
          {activeTab === 'cartona' && (
            <CartonaTab
              repFilter={effectiveRepFilter}
              reps={reps}
              showToast={showToast}
              canViewCash={isManager || repPermissions.view_cash}
              canViewCredit={isManager || repPermissions.view_credit}
              canCreateCash={canCreateCashInvoice}
              canCreateCredit={canCreateCreditInvoice}
            />
          )}
          {activeTab === 'order_lifecycle' && isManager && (
            <OrderLifecycleBoardTab repFilter={effectiveRepFilter} reps={reps} showToast={showToast} />
          )}
          {activeTab === 'overdue_invoices' && <OverdueInvoicesTab repFilter={effectiveRepFilter} reps={reps} showToast={showToast} />}
          {activeTab === 'payments' && <PaymentsTab repFilter={effectiveRepFilter} reps={reps} showToast={showToast} isReadOnly={!canRecordPayment} createSignal={pending === 'payments' ? nonce : undefined} onSignalHandled={consume} />}
          {activeTab === 'returns' && <ReturnsTab repFilter={effectiveRepFilter} reps={reps} showToast={showToast} isReadOnly={!canCreateReturn} />}
          {activeTab === 'statement' && <StatementTab repFilter={effectiveRepFilter} />}
          {activeTab === 'monthly' && <MonthlyTab repFilter={effectiveRepFilter} reps={reps} />}
          {activeTab === 'customers' && <CustomersTab showToast={showToast} repFilter={effectiveRepFilter} isReadOnly={isReadOnly} canCallCustomers={canCallCustomers} />}
          {activeTab === 'suppliers' && isManager && <SupplierDirectoryTab showToast={showToast} />}
          {activeTab === 'supplier_purchases' && isManager && <SupplierPurchasesTab showToast={showToast} createSignal={pending === 'supplier_purchases' ? nonce : undefined} onSignalHandled={consume} />}
          {activeTab === 'supplier_returns' && isManager && <SupplierReturnsTab showToast={showToast} />}
          {activeTab === 'supplier_payments' && isManager && <SupplierPaymentsTab showToast={showToast} />}
          {activeTab === 'supplier_statement' && isManager && <SupplierStatementTab />}
          {activeTab === 'expenses' && isManager && <ExpensesTab showToast={showToast} />}
          {activeTab === 'inventory' && (
            <InventoryTab
              key={inventoryNav.nonce}
              isReadOnly={isRep}
              companyName={settings?.title}
              initialAlertFilter={inventoryNav.filter}
              canExportPrint={canExportPrint}
            />
          )}
          {activeTab === 'reps' && isManager && <RepsTab onAdd={() => { setEditingRep(null); setRepModalOpen(true) }} onEdit={(rep) => { setEditingRep(rep); setRepModalOpen(true) }} onDelete={handleDeleteRep} />}
          {activeTab === 'hr_payroll' && isManager && <HrPayrollTab showToast={showToast} />}
          {activeTab === 'products' && <ProductsTab isReadOnly={isReadOnly} />}
          {activeTab === 'kpi' && isManager && <ManagerDashboardTab />}
          {activeTab === 'audit_logs' && isManager && <AuditLogsTab />}
        </div>
      </main>

      {notificationsOpen && (
        <NotificationsDrawer
          open={notificationsOpen}
          onClose={() => setNotificationsOpen(false)}
          onNavigate={navigateFromAlert}
          companyName={settings?.title}
          canExportPrint={canExportPrint}
        />
      )}
      {repModalOpen && (
        <RepModal
          key={editingRep?.id ?? 'new-rep'}
          initialValues={editingRep}
          onClose={() => {
            setRepModalOpen(false)
            setEditingRep(null)
          }}
          onSubmit={handleSaveRep}
          onResetPassword={handleResetRepPassword}
        />
      )}
      {reportAction && <ReportModal defaultTab={activeTab} defaultRepFilter={effectiveRepFilter} defaultAction={reportAction} showToast={showToast} onClose={() => setReportAction(null)} />}
      {dailyReportOpen && <DailyReportModal onClose={() => setDailyReportOpen(false)} showToast={showToast} />}
      <ChangePasswordModal isOpen={changePasswordOpen} onClose={() => setChangePasswordOpen(false)} onSuccess={(msg) => showToast(msg)} />
      <Toast message={toast} />
    </div>
  )
}
