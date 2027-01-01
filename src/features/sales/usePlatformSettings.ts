import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { getTenantId } from '@/shared/lib/tenant'
import { PLATFORM_APPS, type PlatformApp, type PlatformFilter } from '@/features/sales/platforms'
import { HIGH_CUSTODY_THRESHOLD } from '@/shared/lib/stockThresholds'

export interface PlatformSalesSettings {
  id?: string
  default_platform: PlatformFilter
  enabled_platforms: PlatformApp[]
  default_credit_due_days: number
  default_cash_prefix: string
  default_credit_prefix: string
  delivery_routes: string[]
  require_driver_before_delivery: boolean
  require_call_before_confirm: boolean
  default_delivery_rep_id: string | null
  updated_at?: string
}

export const DEFAULT_PLATFORM_SALES_SETTINGS: PlatformSalesSettings = {
  default_platform: 'all',
  enabled_platforms: [...PLATFORM_APPS],
  default_credit_due_days: 15,
  default_cash_prefix: 'PLATFORM-',
  default_credit_prefix: 'PLATFORM-A-',
  delivery_routes: [],
  require_driver_before_delivery: false,
  require_call_before_confirm: false,
  default_delivery_rep_id: null,
}

export interface DeliveryRepSetting {
  id?: string
  rep_id: string
  is_delivery_enabled: boolean
  default_platform: PlatformFilter
  vehicle_plate: string
  default_route: string
  custody_limit: number | null
  max_daily_orders: number | null
  sort_order: number
  notes: string
  updated_at?: string
}

export interface RepBasic {
  id: string
  name: string
  phone?: string | null
  is_active?: boolean | null
}

function normalizePlatformFilter(value: unknown): PlatformFilter {
  if (value === 'cartona' || value === 'maxab') return value
  return 'all'
}

function normalizeEnabledPlatforms(value: unknown): PlatformApp[] {
  if (!Array.isArray(value)) return [...PLATFORM_APPS]
  const filtered = value.filter((item): item is PlatformApp => item === 'cartona' || item === 'maxab')
  return filtered.length > 0 ? Array.from(new Set(filtered)) : [...PLATFORM_APPS]
}

function normalizeRoutes(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return Array.from(
    new Set(
      value
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  )
}

export function normalizePlatformSalesSettings(raw: Record<string, unknown> | null | undefined): PlatformSalesSettings {
  if (!raw) return DEFAULT_PLATFORM_SALES_SETTINGS
  const enabledPlatforms = normalizeEnabledPlatforms(raw.enabled_platforms)
  const rawDefault = normalizePlatformFilter(raw.default_platform)
  const defaultPlatform: PlatformFilter =
    rawDefault !== 'all' && !enabledPlatforms.includes(rawDefault) ? 'all' : rawDefault
  const dueDays = Number(raw.default_credit_due_days)

  return {
    id: raw.id ? String(raw.id) : undefined,
    default_platform: defaultPlatform,
    enabled_platforms: enabledPlatforms,
    default_credit_due_days: Number.isFinite(dueDays) && dueDays >= 0 && dueDays <= 365 ? Math.round(dueDays) : 15,
    default_cash_prefix: typeof raw.default_cash_prefix === 'string' && raw.default_cash_prefix.trim()
      ? raw.default_cash_prefix.trim()
      : 'PLATFORM-',
    default_credit_prefix: typeof raw.default_credit_prefix === 'string' && raw.default_credit_prefix.trim()
      ? raw.default_credit_prefix.trim()
      : 'PLATFORM-A-',
    delivery_routes: normalizeRoutes(raw.delivery_routes),
    require_driver_before_delivery: Boolean(raw.require_driver_before_delivery),
    require_call_before_confirm: Boolean(raw.require_call_before_confirm),
    default_delivery_rep_id: raw.default_delivery_rep_id ? String(raw.default_delivery_rep_id) : null,
    updated_at: raw.updated_at ? String(raw.updated_at) : undefined,
  }
}

export function defaultDeliveryRepSetting(repId: string, sortOrder = 0): DeliveryRepSetting {
  return {
    rep_id: repId,
    is_delivery_enabled: true,
    default_platform: 'all',
    vehicle_plate: '',
    default_route: '',
    custody_limit: null,
    max_daily_orders: null,
    sort_order: sortOrder,
    notes: '',
  }
}

export function normalizeDeliveryRepSetting(raw: Record<string, unknown>): DeliveryRepSetting {
  const custodyLimit = raw.custody_limit === null || raw.custody_limit === undefined || raw.custody_limit === ''
    ? null
    : Number(raw.custody_limit)
  const maxDaily = raw.max_daily_orders === null || raw.max_daily_orders === undefined || raw.max_daily_orders === ''
    ? null
    : Number(raw.max_daily_orders)

  return {
    id: raw.id ? String(raw.id) : undefined,
    rep_id: String(raw.rep_id),
    is_delivery_enabled: raw.is_delivery_enabled !== false,
    default_platform: normalizePlatformFilter(raw.default_platform),
    vehicle_plate: typeof raw.vehicle_plate === 'string' ? raw.vehicle_plate : '',
    default_route: typeof raw.default_route === 'string' ? raw.default_route : '',
    custody_limit: custodyLimit !== null && Number.isFinite(custodyLimit) && custodyLimit >= 0 ? custodyLimit : null,
    max_daily_orders: maxDaily !== null && Number.isFinite(maxDaily) && maxDaily >= 0 ? Math.round(maxDaily) : null,
    sort_order: Number.isFinite(Number(raw.sort_order)) ? Math.round(Number(raw.sort_order)) : 0,
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    updated_at: raw.updated_at ? String(raw.updated_at) : undefined,
  }
}

export interface ResolvedDeliveryRep extends RepBasic {
  setting: DeliveryRepSetting
  effectiveCustodyLimit: number
}

/**
 * Returns reps filtered and sorted according to per-rep delivery settings.
 * Reps listed in `includeRepIds` are always preserved so existing orders never lose their label.
 */
export function resolveDeliveryReps(
  reps: RepBasic[],
  repSettings: DeliveryRepSetting[],
  options?: {
    platformFilter?: PlatformFilter
    includeRepIds?: string[]
    globalCustodyThreshold?: number
  }
): ResolvedDeliveryRep[] {
  const settingsByRep = new Map<string, DeliveryRepSetting>()
  for (const row of repSettings) settingsByRep.set(row.rep_id, row)

  const keepIds = new Set((options?.includeRepIds || []).filter(Boolean))
  const platform = options?.platformFilter ?? 'all'
  const fallbackThreshold = options?.globalCustodyThreshold ?? HIGH_CUSTODY_THRESHOLD

  const resolved: ResolvedDeliveryRep[] = reps.map((rep, idx) => {
    const setting = settingsByRep.get(rep.id) || defaultDeliveryRepSetting(rep.id, idx)
    return {
      ...rep,
      setting,
      effectiveCustodyLimit: setting.custody_limit !== null ? setting.custody_limit : fallbackThreshold,
    }
  })

  return resolved
    .filter((entry) => {
      if (keepIds.has(entry.id)) return true
      if (entry.is_active === false) return false
      if (!entry.setting.is_delivery_enabled) return false
      if (platform !== 'all' && entry.setting.default_platform !== 'all' && entry.setting.default_platform !== platform) {
        return false
      }
      return true
    })
    .sort((a, b) => {
      if (a.setting.sort_order !== b.setting.sort_order) return a.setting.sort_order - b.setting.sort_order
      return a.name.localeCompare(b.name, 'ar')
    })
}

export const PLATFORM_SETTINGS_KEY = ['platform-sales-settings'] as const
export const DELIVERY_REP_SETTINGS_KEY = ['platform-delivery-rep-settings'] as const

export function usePlatformSalesSettings() {
  return useQuery({
    queryKey: PLATFORM_SETTINGS_KEY,
    queryFn: async (): Promise<PlatformSalesSettings> => {
      const { data, error } = await supabase
        .from('platform_sales_settings')
        .select('*')
        .maybeSingle()
      if (error) throw error
      return normalizePlatformSalesSettings(data as Record<string, unknown> | null)
    },
  })
}

export function useSavePlatformSalesSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: PlatformSalesSettings): Promise<PlatformSalesSettings> => {
      const ownerId = await getTenantId()
      const enabledPlatforms: PlatformApp[] = input.enabled_platforms.length > 0
        ? Array.from(new Set(input.enabled_platforms))
        : [...PLATFORM_APPS]
      const defaultPlatform: PlatformFilter =
        input.default_platform !== 'all' && !enabledPlatforms.includes(input.default_platform)
          ? 'all'
          : input.default_platform
      const dueDays = Math.min(365, Math.max(0, Math.round(Number(input.default_credit_due_days) || 0)))
      const routes = normalizeRoutes(input.delivery_routes)

      const { data, error } = await supabase
        .from('platform_sales_settings')
        .upsert(
          {
            owner_id: ownerId,
            default_platform: defaultPlatform,
            enabled_platforms: enabledPlatforms,
            default_credit_due_days: dueDays,
            default_cash_prefix: input.default_cash_prefix.trim() || 'PLATFORM-',
            default_credit_prefix: input.default_credit_prefix.trim() || 'PLATFORM-A-',
            delivery_routes: routes,
            require_driver_before_delivery: Boolean(input.require_driver_before_delivery),
            require_call_before_confirm: Boolean(input.require_call_before_confirm),
            default_delivery_rep_id: input.default_delivery_rep_id || null,
          },
          { onConflict: 'owner_id' }
        )
        .select('*')
        .single()
      if (error) throw error
      return normalizePlatformSalesSettings(data as Record<string, unknown>)
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(PLATFORM_SETTINGS_KEY, saved)
      queryClient.invalidateQueries({ queryKey: PLATFORM_SETTINGS_KEY })
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] })
    },
  })
}

export function usePlatformDeliveryRepSettings() {
  return useQuery({
    queryKey: DELIVERY_REP_SETTINGS_KEY,
    queryFn: async (): Promise<DeliveryRepSetting[]> => {
      const { data, error } = await supabase
        .from('platform_delivery_rep_settings')
        .select('*')
        .order('sort_order', { ascending: true })
      if (error) throw error
      return ((data || []) as Record<string, unknown>[]).map(normalizeDeliveryRepSetting)
    },
  })
}

export function useSaveDeliveryRepSetting() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: DeliveryRepSetting): Promise<DeliveryRepSetting> => {
      const ownerId = await getTenantId()
      const { data, error } = await supabase
        .from('platform_delivery_rep_settings')
        .upsert(
          {
            owner_id: ownerId,
            rep_id: input.rep_id,
            is_delivery_enabled: Boolean(input.is_delivery_enabled),
            default_platform: input.default_platform,
            vehicle_plate: input.vehicle_plate.trim(),
            default_route: input.default_route.trim(),
            custody_limit: input.custody_limit !== null && Number.isFinite(input.custody_limit)
              ? Math.max(0, Number(input.custody_limit))
              : null,
            max_daily_orders: input.max_daily_orders !== null && Number.isFinite(input.max_daily_orders)
              ? Math.max(0, Math.round(Number(input.max_daily_orders)))
              : null,
            sort_order: Math.max(0, Math.round(Number(input.sort_order) || 0)),
            notes: input.notes.trim(),
          },
          { onConflict: 'owner_id,rep_id' }
        )
        .select('*')
        .single()
      if (error) throw error
      return normalizeDeliveryRepSetting(data as Record<string, unknown>)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: DELIVERY_REP_SETTINGS_KEY })
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] })
    },
  })
}

export function useUpdateAppPlatformControls() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      highCustodyThreshold,
      allowNegativeStock,
    }: {
      highCustodyThreshold: number
      allowNegativeStock: boolean
    }) => {
      const ownerId = await getTenantId()
      const threshold = Math.max(0, Number(highCustodyThreshold) || 0)
      const { error } = await supabase
        .from('app_settings')
        .update({
          high_custody_threshold: threshold,
          allow_negative_stock: Boolean(allowNegativeStock),
        })
        .eq('owner_id', ownerId)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] })
      queryClient.invalidateQueries({ queryKey: ['audit_logs'] })
    },
  })
}

/**
 * Active, delivery-enabled reps for platform invoice assignment.
 * Platform invoices carry a delivery rep (car), never a sales rep.
 */
export function useDeliveryRepOptions(
  reps: readonly RepBasic[],
  platformFilter: PlatformFilter = 'all',
  preferredRepId?: string
) {
  const { data: deliveryRepSettings = [], isLoading: settingsLoading, isError: settingsError } = usePlatformDeliveryRepSettings()
  const { data: platformSettings, isLoading: platformSettingsLoading, isError: platformSettingsError } = usePlatformSalesSettings()

  // Only compute deliveryReps when both settings queries have loaded successfully.
  // While loading, return empty lists and '' default so no non-delivery rep can be selected.
  const deliveryReps = useMemo(() => {
    if (settingsLoading || platformSettingsLoading) return []
    if (settingsError || platformSettingsError) return []
    return resolveDeliveryReps([...reps], deliveryRepSettings, { platformFilter })
  }, [reps, deliveryRepSettings, platformFilter, settingsLoading, platformSettingsLoading, settingsError, platformSettingsError])
  const deliveryRepIds = useMemo(() => new Set(deliveryReps.map((rep) => rep.id)), [deliveryReps])
  const defaultDeliveryRepId = useMemo(() => {
    if (settingsLoading || platformSettingsLoading) return ''
    if (settingsError || platformSettingsError) return ''
    const candidates = [platformSettings?.default_delivery_rep_id, preferredRepId]
    return candidates.find((id) => id && deliveryRepIds.has(id)) || ''
  }, [platformSettings, preferredRepId, deliveryRepIds, settingsLoading, platformSettingsLoading, settingsError, platformSettingsError])

  return {
    deliveryReps,
    deliveryRepIds,
    defaultDeliveryRepId,
    isLoading: settingsLoading || platformSettingsLoading,
    isError: settingsError || platformSettingsError,
  }
}
