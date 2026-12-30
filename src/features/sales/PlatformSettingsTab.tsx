import { useMemo, useState } from 'react'
import { formatMoney, formatNumber } from '@/shared/lib/format'
import { HIGH_CUSTODY_THRESHOLD } from '@/shared/lib/stockThresholds'
import { useSettings } from '@/features/settings/useSettings'
import { useAddRep, useReps, useUpdateRep } from '@/features/reps/useReps'
import { useRepCustodyBalances } from '@/features/sales/useOrderLifecycle'
import { PLATFORM_APPS, PLATFORM_LABELS, type PlatformApp, type PlatformFilter } from '@/features/sales/platforms'
import {
  defaultDeliveryRepSetting,
  usePlatformDeliveryRepSettings,
  usePlatformSalesSettings,
  useSaveDeliveryRepSetting,
  useSavePlatformSalesSettings,
  useUpdateAppPlatformControls,
  type DeliveryRepSetting,
  type PlatformSalesSettings,
} from '@/features/sales/usePlatformSettings'

interface PlatformSettingsTabProps {
  showToast: (msg: string) => void
}

type RepFilterMode = 'all' | 'enabled' | 'disabled' | 'over_limit'

interface NewRepDraft {
  name: string
  phone: string
  vehicle_plate: string
  default_route: string
  default_platform: PlatformFilter
  custody_limit: string
  max_daily_orders: string
  notes: string
}

interface RepInfoDraft {
  id: string
  name: string
  phone: string
  notes: string
  monthly_target: number
  is_active: boolean
}

const EMPTY_NEW_REP: NewRepDraft = {
  name: '',
  phone: '',
  vehicle_plate: '',
  default_route: '',
  default_platform: 'all',
  custody_limit: '',
  max_daily_orders: '',
  notes: '',
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return null
  return num
}

function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? 'border-[#1a4971] bg-[#1a4971]'
          : 'border-slate-300 bg-slate-200'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
          checked ? '-translate-x-5' : '-translate-x-1'
        }`}
      />
    </button>
  )
}

function DeliveryRepCard({
  rep,
  initialSetting,
  globalThreshold,
  custodyBalance,
  routes,
  onSaveSetting,
  onToggleRepActive,
  onEditRepInfo,
  savingSetting,
  savingActive,
}: {
  rep: { id: string; name: string; phone: string | null; is_active: boolean | null; notes: string | null; monthly_target: number | null }
  initialSetting: DeliveryRepSetting
  globalThreshold: number
  custodyBalance: number
  routes: string[]
  onSaveSetting: (next: DeliveryRepSetting) => void
  onToggleRepActive: (active: boolean) => void
  onEditRepInfo: () => void
  savingSetting: boolean
  savingActive: boolean
}) {
  const [draft, setDraft] = useState<DeliveryRepSetting>(initialSetting)
  const [prevUpdatedKey, setPrevUpdatedKey] = useState(
    `${initialSetting.updated_at || ''}:${initialSetting.is_delivery_enabled}:${initialSetting.default_platform}:${initialSetting.vehicle_plate}:${initialSetting.default_route}:${initialSetting.custody_limit ?? ''}:${initialSetting.max_daily_orders ?? ''}:${initialSetting.sort_order}:${initialSetting.notes}`
  )
  const currentKey = `${initialSetting.updated_at || ''}:${initialSetting.is_delivery_enabled}:${initialSetting.default_platform}:${initialSetting.vehicle_plate}:${initialSetting.default_route}:${initialSetting.custody_limit ?? ''}:${initialSetting.max_daily_orders ?? ''}:${initialSetting.sort_order}:${initialSetting.notes}`
  if (currentKey !== prevUpdatedKey) {
    setPrevUpdatedKey(currentKey)
    setDraft(initialSetting)
  }

  const isDirty =
    draft.is_delivery_enabled !== initialSetting.is_delivery_enabled
    || draft.default_platform !== initialSetting.default_platform
    || draft.vehicle_plate !== initialSetting.vehicle_plate
    || draft.default_route !== initialSetting.default_route
    || draft.custody_limit !== initialSetting.custody_limit
    || draft.max_daily_orders !== initialSetting.max_daily_orders
    || draft.sort_order !== initialSetting.sort_order
    || draft.notes !== initialSetting.notes

  const effectiveLimit = draft.custody_limit !== null ? draft.custody_limit : globalThreshold
  const isOverLimit = effectiveLimit > 0 && custodyBalance > effectiveLimit
  const routeListId = `route-options-${rep.id}`

  return (
    <div
      className={`rounded-2xl border p-4 transition-colors space-y-3 ${
        isOverLimit
          ? 'border-rose-300 bg-rose-50/40'
          : !rep.is_active || !draft.is_delivery_enabled
            ? 'border-slate-200 bg-slate-50/70'
            : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-extrabold text-slate-900">{rep.name}</h4>
            {!rep.is_active && (
              <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                حساب موقوف
              </span>
            )}
            {draft.is_delivery_enabled && rep.is_active !== false ? (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                متاح للتوصيل
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                مخفي من قوائم التوصيل
              </span>
            )}
            {isOverLimit && (
              <span className="rounded-full bg-rose-100 border border-rose-300 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                تجاوز حد العهدة
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span dir="ltr" className="font-mono">{rep.phone || 'بدون هاتف'}</span>
            <span className={isOverLimit ? 'font-bold text-rose-700' : 'font-semibold text-slate-700'}>
              العهدة الحالية: <span className="num">{formatMoney(custodyBalance)}</span>
              {effectiveLimit > 0 && (
                <span className="text-slate-400"> / الحد {formatMoney(effectiveLimit)}</span>
              )}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
            <ToggleSwitch
              checked={draft.is_delivery_enabled}
              onChange={(checked) => setDraft((prev) => ({ ...prev, is_delivery_enabled: checked }))}
              label={`تفعيل ${rep.name} للتوصيل`}
            />
            <span>مفعّل للتوصيل</span>
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
            <ToggleSwitch
              checked={rep.is_active !== false}
              onChange={onToggleRepActive}
              disabled={savingActive}
              label={`تفعيل حساب ${rep.name}`}
            />
            <span>نشط</span>
          </label>
          <button
            type="button"
            onClick={onEditRepInfo}
            className="app-btn app-btn-sm app-btn-ghost text-xs"
          >
            تعديل البيانات
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <label className="space-y-1 text-xs">
          <span className="block font-bold text-slate-600">المنصة المخصصة</span>
          <select
            value={draft.default_platform}
            onChange={(e) => setDraft((prev) => ({ ...prev, default_platform: e.target.value as PlatformFilter }))}
            className="app-select w-full text-xs"
          >
            <option value="all">كل المنصات</option>
            {PLATFORM_APPS.map((app) => (
              <option key={app} value={app}>{PLATFORM_LABELS[app]}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="block font-bold text-slate-600">رقم السيارة / اللوحة</span>
          <input
            type="text"
            value={draft.vehicle_plate}
            onChange={(e) => setDraft((prev) => ({ ...prev, vehicle_plate: e.target.value }))}
            placeholder="مثال: أ ب ج 1234"
            className="app-input w-full text-xs"
          />
        </label>

        <label className="space-y-1 text-xs">
          <span className="block font-bold text-slate-600">خط السير / المنطقة</span>
          <input
            type="text"
            list={routes.length > 0 ? routeListId : undefined}
            value={draft.default_route}
            onChange={(e) => setDraft((prev) => ({ ...prev, default_route: e.target.value }))}
            placeholder="مثال: شرق / مدينة نصر"
            className="app-input w-full text-xs"
          />
          {routes.length > 0 && (
            <datalist id={routeListId}>
              {routes.map((route) => (
                <option key={route} value={route} />
              ))}
            </datalist>
          )}
        </label>

        <label className="space-y-1 text-xs">
          <span className="block font-bold text-slate-600">حد العهدة (ج.م)</span>
          <input
            type="number"
            min="0"
            step="100"
            value={draft.custody_limit === null ? '' : String(draft.custody_limit)}
            onChange={(e) => setDraft((prev) => ({ ...prev, custody_limit: parseOptionalNumber(e.target.value) }))}
            placeholder={`الافتراضي: ${formatNumber(globalThreshold)}`}
            className="app-input w-full text-xs num"
            dir="ltr"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-xs">
            <span className="block font-bold text-slate-600">أقصى طلبات/يوم</span>
            <input
              type="number"
              min="0"
              step="1"
              value={draft.max_daily_orders === null ? '' : String(draft.max_daily_orders)}
              onChange={(e) => setDraft((prev) => ({
                ...prev,
                max_daily_orders: parseOptionalNumber(e.target.value),
              }))}
              placeholder="بدون حد"
              className="app-input w-full text-xs num"
              dir="ltr"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="block font-bold text-slate-600">الترتيب</span>
            <input
              type="number"
              min="0"
              step="1"
              value={String(draft.sort_order)}
              onChange={(e) => setDraft((prev) => ({
                ...prev,
                sort_order: Math.max(0, Math.round(Number(e.target.value) || 0)),
              }))}
              className="app-input w-full text-xs num"
              dir="ltr"
            />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="flex-1 min-w-[220px] space-y-1 text-xs">
          <span className="block font-bold text-slate-600">ملاحظات التوصيل</span>
          <input
            type="text"
            value={draft.notes}
            onChange={(e) => setDraft((prev) => ({ ...prev, notes: e.target.value }))}
            placeholder="ساعات العمل، المناطق المستثناة، ملاحظات السيارة..."
            className="app-input w-full text-xs"
          />
        </label>
        <div className="flex items-center gap-2">
          {isDirty && (
            <button
              type="button"
              onClick={() => setDraft(initialSetting)}
              className="app-btn app-btn-sm app-btn-ghost text-xs"
            >
              تراجع
            </button>
          )}
          <button
            type="button"
            disabled={!isDirty || savingSetting}
            onClick={() => onSaveSetting(draft)}
            className="app-btn app-btn-sm app-btn-primary text-xs disabled:opacity-50"
          >
            {savingSetting ? 'جارٍ الحفظ...' : isDirty ? 'حفظ إعدادات المندوب' : 'محفوظ'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function PlatformSettingsTab({ showToast }: PlatformSettingsTabProps) {
  const { data: settings, isLoading: appLoading, error: appError } = useSettings()
  const { data: platformSettings, isLoading: psLoading, error: psError } = usePlatformSalesSettings()
  const { data: repSettings = [], isLoading: rsLoading, error: rsError } = usePlatformDeliveryRepSettings()
  const { data: reps = [], isLoading: repsLoading, error: repsError } = useReps()
  const { data: custodyBalances = [] } = useRepCustodyBalances()

  const savePlatformSettings = useSavePlatformSalesSettings()
  const saveDeliveryRepSetting = useSaveDeliveryRepSetting()
  const updateAppControls = useUpdateAppPlatformControls()
  const addRep = useAddRep()
  const updateRep = useUpdateRep()

  const [psDraft, setPsDraft] = useState<PlatformSalesSettings | null>(null)
  const [globalThresholdDraft, setGlobalThresholdDraft] = useState<string | null>(null)
  const [allowNegativeDraft, setAllowNegativeDraft] = useState<boolean | null>(null)
  const [newRoute, setNewRoute] = useState('')
  const [repSearch, setRepSearch] = useState('')
  const [repFilterMode, setRepFilterMode] = useState<RepFilterMode>('all')
  const [savingRepId, setSavingRepId] = useState<string | null>(null)
  const [togglingRepId, setTogglingRepId] = useState<string | null>(null)

  const [addModalOpen, setAddModalOpen] = useState(false)
  const [newRepDraft, setNewRepDraft] = useState<NewRepDraft>(EMPTY_NEW_REP)
  const [editingRepInfo, setEditingRepInfo] = useState<RepInfoDraft | null>(null)

  const isLoading = appLoading || psLoading || rsLoading || repsLoading
  const error = appError || psError || rsError || repsError

  const currentPs = psDraft ?? platformSettings
  const currentThreshold = globalThresholdDraft !== null
    ? Math.max(0, Number(globalThresholdDraft) || 0)
    : Number(settings?.high_custody_threshold ?? HIGH_CUSTODY_THRESHOLD)
  const currentAllowNegative = allowNegativeDraft !== null
    ? allowNegativeDraft
    : Boolean(settings?.allow_negative_stock)

  const repSettingMap = useMemo(() => {
    const map = new Map<string, DeliveryRepSetting>()
    for (const row of repSettings) map.set(row.rep_id, row)
    return map
  }, [repSettings])

  const custodyByRep = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of custodyBalances) map.set(row.rep_id, Number(row.balance) || 0)
    return map
  }, [custodyBalances])

  const enrichedReps = useMemo(() => {
    return reps
      .map((rep, idx) => {
        const setting = repSettingMap.get(rep.id) || defaultDeliveryRepSetting(rep.id, idx)
        const balance = custodyByRep.get(rep.id) || 0
        const limit = setting.custody_limit !== null ? setting.custody_limit : currentThreshold
        return {
          rep,
          setting,
          balance,
          overLimit: limit > 0 && balance > limit,
        }
      })
      .sort((a, b) => {
        if (a.setting.sort_order !== b.setting.sort_order) return a.setting.sort_order - b.setting.sort_order
        return a.rep.name.localeCompare(b.rep.name, 'ar')
      })
  }, [reps, repSettingMap, custodyByRep, currentThreshold])

  const filteredReps = useMemo(() => {
    const needle = repSearch.trim().toLowerCase()
    return enrichedReps.filter(({ rep, setting, overLimit }) => {
      if (repFilterMode === 'enabled' && (!setting.is_delivery_enabled || rep.is_active === false)) return false
      if (repFilterMode === 'disabled' && setting.is_delivery_enabled && rep.is_active !== false) return false
      if (repFilterMode === 'over_limit' && !overLimit) return false
      if (!needle) return true
      const haystack = [
        rep.name,
        rep.phone || '',
        setting.vehicle_plate,
        setting.default_route,
        setting.notes,
      ].join(' ').toLowerCase()
      return haystack.includes(needle)
    })
  }, [enrichedReps, repSearch, repFilterMode])

  const summary = useMemo(() => {
    let enabledCount = 0
    let overLimitCount = 0
    let totalCustody = 0
    for (const item of enrichedReps) {
      if (item.setting.is_delivery_enabled && item.rep.is_active !== false) enabledCount += 1
      if (item.overLimit) overLimitCount += 1
      totalCustody += item.balance
    }
    return {
      totalReps: enrichedReps.length,
      enabledCount,
      overLimitCount,
      totalCustody,
      routeCount: currentPs?.delivery_routes.length || 0,
    }
  }, [enrichedReps, currentPs])

  const updatePsField = <K extends keyof PlatformSalesSettings>(key: K, value: PlatformSalesSettings[K]) => {
    if (!currentPs) return
    setPsDraft({ ...currentPs, [key]: value })
  }

  const toggleEnabledPlatform = (app: PlatformApp) => {
    if (!currentPs) return
    const exists = currentPs.enabled_platforms.includes(app)
    if (exists && currentPs.enabled_platforms.length === 1) {
      showToast('يجب إبقاء منصة واحدة مفعّلة على الأقل')
      return
    }
    const nextEnabled = exists
      ? currentPs.enabled_platforms.filter((item) => item !== app)
      : [...currentPs.enabled_platforms, app]
    const nextDefault =
      currentPs.default_platform !== 'all' && !nextEnabled.includes(currentPs.default_platform)
        ? 'all'
        : currentPs.default_platform
    setPsDraft({
      ...currentPs,
      enabled_platforms: nextEnabled,
      default_platform: nextDefault,
    })
  }

  const handleAddRoute = () => {
    if (!currentPs) return
    const trimmed = newRoute.trim()
    if (!trimmed) return
    if (currentPs.delivery_routes.includes(trimmed)) {
      showToast('خط السير مضاف مسبقاً')
      return
    }
    setPsDraft({
      ...currentPs,
      delivery_routes: [...currentPs.delivery_routes, trimmed],
    })
    setNewRoute('')
  }

  const handleRemoveRoute = (route: string) => {
    if (!currentPs) return
    setPsDraft({
      ...currentPs,
      delivery_routes: currentPs.delivery_routes.filter((r) => r !== route),
    })
  }

  const handleSavePlatformAndRules = async () => {
    if (!currentPs) return
    try {
      await Promise.all([
        savePlatformSettings.mutateAsync(currentPs),
        updateAppControls.mutateAsync({
          highCustodyThreshold: currentThreshold,
          allowNegativeStock: currentAllowNegative,
        }),
      ])
      setPsDraft(null)
      setGlobalThresholdDraft(null)
      setAllowNegativeDraft(null)
      showToast('تم حفظ إعدادات المنصات وقواعد دورة الطلبات')
    } catch (e) {
      showToast((e as Error).message)
    }
  }

  const handleSaveRepSetting = async (next: DeliveryRepSetting) => {
    setSavingRepId(next.rep_id)
    try {
      await saveDeliveryRepSetting.mutateAsync(next)
      showToast('تم حفظ إعدادات مندوب التوصيل')
    } catch (e) {
      showToast((e as Error).message)
    } finally {
      setSavingRepId(null)
    }
  }

  const handleToggleRepActive = async (
    rep: { id: string; name: string; phone: string | null; notes: string | null; monthly_target: number | null },
    active: boolean
  ) => {
    setTogglingRepId(rep.id)
    try {
      await updateRep.mutateAsync({
        id: rep.id,
        name: rep.name,
        phone: rep.phone,
        notes: rep.notes,
        monthly_target: rep.monthly_target ?? 0,
        is_active: active,
      })
      showToast(active ? `تم تفعيل المندوب ${rep.name}` : `تم إيقاف المندوب ${rep.name}`)
    } catch (e) {
      showToast((e as Error).message)
    } finally {
      setTogglingRepId(null)
    }
  }

  const handleCreateDeliveryRep = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = newRepDraft.name.trim()
    if (!name) {
      showToast('أدخل اسم مندوب التوصيل')
      return
    }
    try {
      const created = await addRep.mutateAsync({
        name,
        phone: newRepDraft.phone.trim() || null,
        notes: newRepDraft.notes.trim() || null,
        monthly_target: 0,
        is_active: true,
      })
      await saveDeliveryRepSetting.mutateAsync({
        rep_id: created.id,
        is_delivery_enabled: true,
        default_platform: newRepDraft.default_platform,
        vehicle_plate: newRepDraft.vehicle_plate.trim(),
        default_route: newRepDraft.default_route.trim(),
        custody_limit: parseOptionalNumber(newRepDraft.custody_limit),
        max_daily_orders: parseOptionalNumber(newRepDraft.max_daily_orders),
        sort_order: reps.length,
        notes: newRepDraft.notes.trim(),
      })
      setNewRepDraft(EMPTY_NEW_REP)
      setAddModalOpen(false)
      showToast(`تمت إضافة مندوب التوصيل "${name}" ومزامنته مع الموظفين`)
    } catch (err) {
      showToast((err as Error).message)
    }
  }

  const handleSaveRepInfo = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingRepInfo) return
    const name = editingRepInfo.name.trim()
    if (!name) {
      showToast('اسم المندوب مطلوب')
      return
    }
    try {
      await updateRep.mutateAsync({
        id: editingRepInfo.id,
        name,
        phone: editingRepInfo.phone.trim() || null,
        notes: editingRepInfo.notes.trim() || null,
        monthly_target: editingRepInfo.monthly_target,
        is_active: editingRepInfo.is_active,
      })
      setEditingRepInfo(null)
      showToast('تم تحديث بيانات المندوب')
    } catch (err) {
      showToast((err as Error).message)
    }
  }

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-bold text-slate-500">
        جارٍ تحميل إعدادات مبيعات المنصات ومناديب التوصيل...
      </div>
    )
  }

  if (error || !currentPs) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm font-bold text-rose-800">
        تعذّر تحميل الإعدادات: {(error as Error)?.message || 'خطأ غير معروف'}
      </div>
    )
  }

  const generalDirty = psDraft !== null || globalThresholdDraft !== null || allowNegativeDraft !== null
  const savingGeneral = savePlatformSettings.isPending || updateAppControls.isPending

  return (
    <div className="space-y-6">
      {/* KPI summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-bold text-slate-500">مناديب التوصيل المفعّلون</div>
          <div className="mt-1 text-2xl font-black text-[#1a4971] num">
            {formatNumber(summary.enabledCount)}
            <span className="ms-1 text-sm font-bold text-slate-400">/ {formatNumber(summary.totalReps)}</span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-bold text-slate-500">إجمالي العهدة الحالية</div>
          <div className="mt-1 text-2xl font-black text-slate-900 num">{formatMoney(summary.totalCustody)}</div>
        </div>
        <div className={`rounded-2xl border p-4 ${summary.overLimitCount > 0 ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
          <div className={`text-xs font-bold ${summary.overLimitCount > 0 ? 'text-rose-700' : 'text-slate-500'}`}>
            تجاوزوا حد العهدة
          </div>
          <div className={`mt-1 text-2xl font-black num ${summary.overLimitCount > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
            {formatNumber(summary.overLimitCount)}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-bold text-slate-500">خطوط السير المسجّلة</div>
          <div className="mt-1 text-2xl font-black text-slate-900 num">{formatNumber(summary.routeCount)}</div>
        </div>
      </div>

      {/* Section 1: Delivery Reps */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">التحكم في مناديب التوصيل</h3>
            <p className="text-xs text-slate-500">
              حدّد من يظهر في قوائم التحميل والشحن وتسليم العهدة، مع السيارة وخط السير وحد العهدة لكل مندوب. الإضافة والتعديل متزامنة تلقائياً مع الموظفين.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="app-btn app-btn-primary text-xs sm:text-sm"
          >
            + إضافة مندوب توصيل
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={repSearch}
            onChange={(e) => setRepSearch(e.target.value)}
            placeholder="بحث بالاسم أو الهاتف أو رقم السيارة أو خط السير..."
            className="app-input flex-1 min-w-[220px] text-xs"
          />
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
            {([
              ['all', 'الكل'],
              ['enabled', 'مفعّل للتوصيل'],
              ['disabled', 'مخفي / موقوف'],
              ['over_limit', 'تجاوز العهدة'],
            ] as [RepFilterMode, string][]).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setRepFilterMode(mode)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                  repFilterMode === mode
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredReps.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs font-bold text-slate-500">
            لا يوجد مناديب مطابقون للبحث أو التصفية الحالية.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredReps.map(({ rep, setting, balance }) => (
              <DeliveryRepCard
                key={rep.id}
                rep={{
                  id: rep.id,
                  name: rep.name,
                  phone: rep.phone ?? null,
                  is_active: rep.is_active ?? true,
                  notes: rep.notes ?? null,
                  monthly_target: rep.monthly_target ?? 0,
                }}
                initialSetting={setting}
                globalThreshold={currentThreshold}
                custodyBalance={balance}
                routes={currentPs.delivery_routes}
                onSaveSetting={(next) => void handleSaveRepSetting(next)}
                onToggleRepActive={(active) => void handleToggleRepActive(
                  {
                    id: rep.id,
                    name: rep.name,
                    phone: rep.phone ?? null,
                    notes: rep.notes ?? null,
                    monthly_target: rep.monthly_target ?? 0,
                  },
                  active
                )}
                onEditRepInfo={() => setEditingRepInfo({
                  id: rep.id,
                  name: rep.name,
                  phone: rep.phone || '',
                  notes: rep.notes || '',
                  monthly_target: Number(rep.monthly_target ?? 0),
                  is_active: rep.is_active !== false,
                })}
                savingSetting={savingRepId === rep.id}
                savingActive={togglingRepId === rep.id}
              />
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Platforms & Defaults */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">إعدادات المنصات والافتراضيات</h3>
            <p className="text-xs text-slate-500">
              التحكم في المنصات المفعّلة، القيم الافتراضية للفواتير، وخطوط السير المتاحة.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-2">
            <span className="block text-xs font-bold text-slate-700">المنصات المفعّلة</span>
            <div className="flex flex-wrap gap-2">
              {PLATFORM_APPS.map((app) => {
                const active = currentPs.enabled_platforms.includes(app)
                return (
                  <button
                    key={app}
                    type="button"
                    onClick={() => toggleEnabledPlatform(app)}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                      active
                        ? 'border-[#1a4971] bg-[#1a4971] text-white'
                        : 'border-slate-300 bg-slate-50 text-slate-500 hover:bg-slate-100'
                    }`}
                  >
                    {PLATFORM_LABELS[app]} {active ? '✓' : ''}
                  </button>
                )
              })}
            </div>
          </div>

          <label className="space-y-1 text-xs">
            <span className="block font-bold text-slate-700">الفلتر الافتراضي عند فتح التبويب</span>
            <select
              value={currentPs.default_platform}
              onChange={(e) => updatePsField('default_platform', e.target.value as PlatformFilter)}
              className="app-select w-full text-xs"
            >
              <option value="all">الكل</option>
              {currentPs.enabled_platforms.map((app) => (
                <option key={app} value={app}>{PLATFORM_LABELS[app]}</option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-bold text-slate-700">المندوب الافتراضي للتوصيل</span>
            <select
              value={currentPs.default_delivery_rep_id || ''}
              onChange={(e) => updatePsField('default_delivery_rep_id', e.target.value || null)}
              className="app-select w-full text-xs"
            >
              <option value="">بدون افتراضي</option>
              {enrichedReps
                .filter(({ rep, setting }) => rep.is_active !== false && setting.is_delivery_enabled)
                .map(({ rep }) => (
                  <option key={rep.id} value={rep.id}>{rep.name}</option>
                ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-bold text-slate-700">أيام الاستحقاق الافتراضية للآجل</span>
            <input
              type="number"
              min="0"
              max="365"
              value={String(currentPs.default_credit_due_days)}
              onChange={(e) => updatePsField('default_credit_due_days', Math.min(365, Math.max(0, Math.round(Number(e.target.value) || 0))))}
              className="app-input w-full text-xs num"
              dir="ltr"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-bold text-slate-700">بادئة رقم الطلب النقدي</span>
            <input
              type="text"
              value={currentPs.default_cash_prefix}
              onChange={(e) => updatePsField('default_cash_prefix', e.target.value)}
              dir="ltr"
              className="app-input w-full text-xs font-mono"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block font-bold text-slate-700">بادئة رقم الطلب الآجل</span>
            <input
              type="text"
              value={currentPs.default_credit_prefix}
              onChange={(e) => updatePsField('default_credit_prefix', e.target.value)}
              dir="ltr"
              className="app-input w-full text-xs font-mono"
            />
          </label>
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-4">
          <span className="block text-xs font-bold text-slate-700">خطوط السير / مناطق التوصيل</span>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={newRoute}
              onChange={(e) => setNewRoute(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleAddRoute()
                }
              }}
              placeholder="أضف اسم خط سير أو منطقة..."
              className="app-input flex-1 min-w-[200px] text-xs"
            />
            <button type="button" onClick={handleAddRoute} className="app-btn app-btn-secondary text-xs">
              + إضافة خط سير
            </button>
          </div>
          {currentPs.delivery_routes.length === 0 ? (
            <p className="text-xs text-slate-400">لا توجد خطوط سير مسجّلة بعد.</p>
          ) : (
            <div className="flex flex-wrap gap-2 pt-1">
              {currentPs.delivery_routes.map((route) => (
                <span
                  key={route}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700"
                >
                  <span>{route}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveRoute(route)}
                    aria-label={`حذف ${route}`}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Section 3: Lifecycle, Stock & Custody Rules */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div>
          <h3 className="text-base font-extrabold text-slate-900">قواعد دورة الطلبات والمخزون والعهدة</h3>
          <p className="text-xs text-slate-500">
            ضوابط تشغيلية تطبق مباشرة داخل دورة طلبات المنصات وتنبيهات العهدة والمخزون.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="space-y-0.5">
              <div className="text-xs font-extrabold text-slate-900">إلزام تعيين مندوب/سائق قبل بدء التسليم</div>
              <div className="text-[11px] text-slate-500">
                يمنع نقل الطلبات من «التحميل» إلى «الشحن» إذا كان أحد الطلبات بدون مندوب توصيل.
              </div>
            </div>
            <ToggleSwitch
              checked={currentPs.require_driver_before_delivery}
              onChange={(checked) => updatePsField('require_driver_before_delivery', checked)}
              label="إلزام تعيين مندوب قبل بدء التسليم"
            />
          </div>

          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="space-y-0.5">
              <div className="text-xs font-extrabold text-slate-900">تنبيه قبل تأكيد طلب بدون اتصال</div>
              <div className="text-[11px] text-slate-500">
                يعرض رسالة تأكيد إضافية عند محاولة تأكيد طلب لم تُسجّل له مكالمة «تم الرد».
              </div>
            </div>
            <ToggleSwitch
              checked={currentPs.require_call_before_confirm}
              onChange={(checked) => updatePsField('require_call_before_confirm', checked)}
              label="تنبيه قبل تأكيد طلب بدون اتصال"
            />
          </div>

          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="space-y-0.5">
              <div className="text-xs font-extrabold text-slate-900">السماح بالبيع بالسالب عند بدء التسليم</div>
              <div className="text-[11px] text-slate-500">
                إعداد عام (app_settings): عند الإيقاف يتخطى الصنف الناقص بدلاً من إيقاف الشحن.
              </div>
            </div>
            <ToggleSwitch
              checked={currentAllowNegative}
              onChange={setAllowNegativeDraft}
              label="السماح بالمخزون السالب"
            />
          </div>

          <label className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1 text-xs">
            <span className="block font-extrabold text-slate-900">حد تنبيه العهدة العام (ج.م)</span>
            <span className="block text-[11px] text-slate-500">
              يُطبّق على كل مندوب لم يُحدد له حد عهدة خاص.
            </span>
            <input
              type="number"
              min="0"
              step="500"
              value={String(currentThreshold)}
              onChange={(e) => setGlobalThresholdDraft(e.target.value)}
              dir="ltr"
              className="app-input mt-1 w-full bg-white text-xs num"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
          {generalDirty && (
            <button
              type="button"
              onClick={() => {
                setPsDraft(null)
                setGlobalThresholdDraft(null)
                setAllowNegativeDraft(null)
              }}
              className="app-btn app-btn-ghost text-xs"
            >
              تراجع عن التعديلات
            </button>
          )}
          <button
            type="button"
            disabled={!generalDirty || savingGeneral}
            onClick={() => void handleSavePlatformAndRules()}
            className="app-btn app-btn-primary text-xs sm:text-sm disabled:opacity-50"
          >
            {savingGeneral ? 'جارٍ الحفظ...' : generalDirty ? 'حفظ إعدادات المنصات والقواعد' : 'كل الإعدادات محفوظة'}
          </button>
        </div>
      </section>

      {/* Add Delivery Rep Modal */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setAddModalOpen(false)}>
          <form
            onSubmit={(e) => void handleCreateDeliveryRep(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold text-slate-900">إضافة مندوب توصيل جديد</h3>
              <button type="button" onClick={() => setAddModalOpen(false)} className="text-slate-400 hover:text-slate-700 text-lg font-bold">×</button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 sm:col-span-2">
                <span className="block font-bold text-slate-700">اسم المندوب *</span>
                <input
                  type="text"
                  required
                  value={newRepDraft.name}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, name: e.target.value }))}
                  className="app-input w-full text-xs"
                  placeholder="الاسم الكامل"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-bold text-slate-700">رقم الهاتف</span>
                <input
                  type="text"
                  value={newRepDraft.phone}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, phone: e.target.value }))}
                  dir="ltr"
                  className="app-input w-full text-xs"
                  placeholder="01xxxxxxxxx"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-bold text-slate-700">المنصة المخصصة</span>
                <select
                  value={newRepDraft.default_platform}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, default_platform: e.target.value as PlatformFilter }))}
                  className="app-select w-full text-xs"
                >
                  <option value="all">كل المنصات</option>
                  {PLATFORM_APPS.map((app) => (
                    <option key={app} value={app}>{PLATFORM_LABELS[app]}</option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="block font-bold text-slate-700">رقم السيارة</span>
                <input
                  type="text"
                  value={newRepDraft.vehicle_plate}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, vehicle_plate: e.target.value }))}
                  className="app-input w-full text-xs"
                  placeholder="أ ب ج 1234"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-bold text-slate-700">خط السير</span>
                <input
                  type="text"
                  value={newRepDraft.default_route}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, default_route: e.target.value }))}
                  className="app-input w-full text-xs"
                  placeholder="المنطقة / خط السير"
                />
              </label>

              <label className="space-y-1">
                <span className="block font-bold text-slate-700">حد العهدة (اختياري)</span>
                <input
                  type="number"
                  min="0"
                  step="100"
                  value={newRepDraft.custody_limit}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, custody_limit: e.target.value }))}
                  dir="ltr"
                  className="app-input w-full text-xs num"
                  placeholder={String(currentThreshold)}
                />
              </label>

              <label className="space-y-1">
                <span className="block font-bold text-slate-700">أقصى طلبات/يوم (اختياري)</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={newRepDraft.max_daily_orders}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, max_daily_orders: e.target.value }))}
                  dir="ltr"
                  className="app-input w-full text-xs num"
                />
              </label>

              <label className="space-y-1 sm:col-span-2">
                <span className="block font-bold text-slate-700">ملاحظات</span>
                <input
                  type="text"
                  value={newRepDraft.notes}
                  onChange={(e) => setNewRepDraft((prev) => ({ ...prev, notes: e.target.value }))}
                  className="app-input w-full text-xs"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setAddModalOpen(false)} className="app-btn app-btn-ghost text-xs">
                إلغاء
              </button>
              <button
                type="submit"
                disabled={addRep.isPending || saveDeliveryRepSetting.isPending}
                className="app-btn app-btn-primary text-xs"
              >
                {addRep.isPending || saveDeliveryRepSetting.isPending ? 'جارٍ الإضافة...' : 'إضافة المندوب'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Rep Info Modal */}
      {editingRepInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setEditingRepInfo(null)}>
          <form
            onSubmit={(e) => void handleSaveRepInfo(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold text-slate-900">تعديل بيانات المندوب</h3>
              <button type="button" onClick={() => setEditingRepInfo(null)} className="text-slate-400 hover:text-slate-700 text-lg font-bold">×</button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="block font-bold text-slate-700">الاسم *</span>
                <input
                  type="text"
                  required
                  value={editingRepInfo.name}
                  onChange={(e) => setEditingRepInfo((prev) => prev ? { ...prev, name: e.target.value } : prev)}
                  className="app-input w-full text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="block font-bold text-slate-700">رقم الهاتف</span>
                <input
                  type="text"
                  value={editingRepInfo.phone}
                  onChange={(e) => setEditingRepInfo((prev) => prev ? { ...prev, phone: e.target.value } : prev)}
                  dir="ltr"
                  className="app-input w-full text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span className="block font-bold text-slate-700">ملاحظات</span>
                <input
                  type="text"
                  value={editingRepInfo.notes}
                  onChange={(e) => setEditingRepInfo((prev) => prev ? { ...prev, notes: e.target.value } : prev)}
                  className="app-input w-full text-xs"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setEditingRepInfo(null)} className="app-btn app-btn-ghost text-xs">
                إلغاء
              </button>
              <button
                type="submit"
                disabled={updateRep.isPending}
                className="app-btn app-btn-primary text-xs"
              >
                {updateRep.isPending ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
