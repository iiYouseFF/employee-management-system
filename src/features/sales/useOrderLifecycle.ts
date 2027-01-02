import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { getTenantId } from '@/shared/lib/tenant'
import { addDays, fromPiastres, getTodayISO, toPiastres } from '@/shared/lib/format'
import { PLATFORM_LABELS, type PlatformApp } from '@/features/sales/platforms'
import type { Json } from '@/shared/types/supabase'

/** The seven-stage pipeline implemented by migration 0068. */
export const ORDER_STAGES = [
  'confirming',
  'preparing',
  'loading',
  'delivery',
  'outcome',
  'in_custody',
  'posted',
] as const

export const CANCELLED_STAGE = 'cancelled' as const

export type OrderStage = (typeof ORDER_STAGES)[number]
export type OrderStageWithCancelled = OrderStage | typeof CANCELLED_STAGE

export const ORDER_STAGE_LABELS: Record<OrderStageWithCancelled, string> = {
  confirming: 'التأكيد',
  preparing: 'التحضير',
  loading: 'التحميل',
  delivery: 'الشحن',
  outcome: 'النتيجة',
  in_custody: 'العهدة',
  posted: 'الترحيل',
  cancelled: 'ملغي',
}

export const ORDER_STAGE_HINTS: Record<OrderStageWithCancelled, string> = {
  confirming: 'طلبات مستوردة بانتظار تأكيدها وبدء تجهيزها.',
  preparing: 'طلبات مؤكدة بانتظار إضافتها إلى إذن تحضير أو تحميلها على سيارة.',
  loading: 'طلبات جاهزة للتحميل — رتّب تسلسل التسليم ثم ابدأ التسليم لخصم المخزون.',
  delivery: 'طلبات في الطريق — سجّل الكميات المسلّمة والتحصيل.',
  outcome: 'نتيجة مسجّلة، بانتظار تسليم النقدية للعهدة/الخزنة.',
  in_custody: 'عهدة لدى المندوب، بانتظار تسليم الخزنة وترحيل المحاسب.',
  posted: 'طلبات مُرحّلة إلى الفواتير ولا يمكن تعديلها أو حذفها.',
  cancelled: 'طلبات ملغاة قبل بدء التسليم — يمكن حذفها نهائياً من السجل.',
}

/** Formats stored preparation-sheet references under the PREP- prefix for display and printing. */
export function formatPrepRef(raw?: string | null): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return '-'
  if (/^WAVE[-_\s]*/i.test(trimmed)) return `PREP-${trimmed.replace(/^WAVE[-_\s]*/i, '')}`
  if (/^W-/i.test(trimmed)) return `PREP-${trimmed.slice(2)}`
  if (/^PREP-/i.test(trimmed)) return trimmed.toUpperCase()
  return `PREP-${trimmed}`
}

export interface MarketplaceOrderLine {
  id: string
  order_id: string
  product_id: string
  ordered_qty: number
  delivered_qty: number
  unit_price: number
  sold_unit_type: string
  unit_label: string | null
  conversion_factor: number
  line_total: number | null
  delivered_total: number | null
}

export interface MarketplaceOrder {
  id: string
  source_app: 'cartona' | 'maxab' | string
  external_order_id: string
  customer_id: string | null
  rep_id: string | null
  order_date: string
  invoice_type: 'cash' | 'credit' | string
  stage: OrderStageWithCancelled
  total_amount: number
  discount_amount: number
  delivered_total_amount: number
  delivered_discount_amount: number
  driver_cash_amount: number
  app_settled_amount: number
  credit_amount: number
  due_date: string | null
  notes: string
  assigned_at: string | null
  shipped_at: string | null
  outcome_at: string | null
  custody_at: string | null
  posted_at: string | null
  created_at: string
  updated_at: string
  pick_wave_id?: string | null
  delivery_trip_id?: string | null
  cash_handover_id?: string | null
  route_name?: string | null
  call_status?: string | null
  call_note?: string | null
  called_at?: string | null
  called_by?: string | null
  confirmed_at?: string | null
  confirmed_by?: string | null
  confirmed_by_employee_id?: string | null
  cancelled_at?: string | null
  cancelled_by?: string | null
  cancelled_by_employee_id?: string | null
  cancel_reason?: string | null
  handed_over_at?: string | null
  last_actor_id?: string | null
  last_actor_employee_id?: string | null
  loading_sequence?: number | null
  rescheduled_for?: string | null
  reschedule_reason?: string | null
  reschedule_count?: number | null
  last_failed_delivery_at?: string | null
  lines: MarketplaceOrderLine[]
}

export interface MarketplacePickWave {
  id: string
  wave_no: string
  wave_date: string
  source_app: string
  rep_id: string | null
  route_name: string
  status: string
  notes: string
  created_at: string
}

export type DeliveryTripStatus = 'loading' | 'in_delivery' | 'completed' | 'cancelled'

export interface MarketplaceDeliveryTrip {
  id: string
  trip_no: string
  trip_date: string
  rep_id: string
  wave_id: string | null
  route_name: string
  vehicle_plate: string
  status: DeliveryTripStatus
  started_at: string | null
  completed_at: string | null
  created_at: string
}

export interface MarketplaceCashHandover {
  id: string
  handover_no: string
  rep_id: string
  handover_date: string
  total_cash: number
  order_count: number
  order_ids: string[]
  notes: string
  created_at: string
}

const PAGE_SIZE = 1000

/** Reads a table past PostgREST's default row cap. */
async function selectAllRows<T>(
  table:
    | 'marketplace_orders'
    | 'marketplace_order_lines'
    | 'rep_custody_entries'
    | 'marketplace_pick_waves'
    | 'marketplace_delivery_trips'
    | 'marketplace_cash_handovers'
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw error
    const batch = (data || []) as T[]
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) break
  }
  return rows
}

export function useMarketplaceOrders() {
  return useQuery({
    queryKey: ['marketplace-orders'],
    queryFn: async (): Promise<MarketplaceOrder[]> => {
      const [orders, lines] = await Promise.all([
        selectAllRows<Omit<MarketplaceOrder, 'lines'>>('marketplace_orders'),
        selectAllRows<MarketplaceOrderLine>('marketplace_order_lines'),
      ])

      const linesByOrder = new Map<string, MarketplaceOrderLine[]>()
      for (const line of lines) {
        const list = linesByOrder.get(line.order_id)
        if (list) list.push(line)
        else linesByOrder.set(line.order_id, [line])
      }

      return orders
        .map((order) => ({
          ...order,
          lines: (linesByOrder.get(order.id) || []).slice().sort((a, b) =>
            a.product_id.localeCompare(b.product_id)
          ),
        }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
    },
  })
}

export function useMarketplacePickWaves() {
  return useQuery({
    queryKey: ['marketplace-pick-waves'],
    queryFn: () => selectAllRows<MarketplacePickWave>('marketplace_pick_waves'),
  })
}

export function useMarketplaceDeliveryTrips() {
  return useQuery({
    queryKey: ['marketplace-delivery-trips'],
    queryFn: () => selectAllRows<MarketplaceDeliveryTrip>('marketplace_delivery_trips'),
  })
}

export function useMarketplaceCashHandovers() {
  return useQuery({
    queryKey: ['marketplace-cash-handovers'],
    queryFn: () => selectAllRows<MarketplaceCashHandover>('marketplace_cash_handovers'),
  })
}

function useLifecycleInvalidator() {
  const queryClient = useQueryClient()
  return () => {
    const keys = [
      'marketplace-orders',
      'marketplace-pick-waves',
      'marketplace-delivery-trips',
      'marketplace-cash-handovers',
      'imported-external-order-keys',
      'rep-custody-balances',
      'cash_invoices',
      'credit_invoices',
      'unpaid-credit-invoices',
      'invoice-details',
      'customer-live-balances',
      'customer_statement',
      'customer-statement-cumulative',
      'kpi-summary',
      'kpi_summary',
      'receivables_aging',
      'cashflow_series',
      'product_stock',
      'stock_movements',
      'stock_alerts_summary',
      'stock_valuation',
      'audit_logs',
    ]
    for (const key of keys) queryClient.invalidateQueries({ queryKey: [key] })
  }
}

function rpcError(error: { message: string } | null): void {
  if (error) throw new Error(error.message)
}

/** confirming -> preparing (bulk), recording the confirming actor/employee. */
export function useConfirmMarketplaceOrders() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({ orderIds, employeeId }: { orderIds: string[]; employeeId?: string }) => {
      const { data, error } = await supabase.rpc('confirm_marketplace_orders', {
        p_order_ids: orderIds,
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return Number(data || 0)
    },
    onSuccess: invalidate,
  })
}

/** confirming/preparing/loading -> cancelled (before dispatch). */
export function useCancelMarketplaceOrder() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({
      orderId,
      reason = '',
      employeeId,
    }: {
      orderId: string
      reason?: string
      employeeId?: string
    }) => {
      const { data, error } = await supabase.rpc('cancel_marketplace_order', {
        p_order_id: orderId,
        p_reason: reason,
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return Boolean(data)
    },
    onSuccess: invalidate,
  })
}

/** Permanently removes a non-posted order with its lines and route stock movements. */
export function useDeleteMarketplaceOrder() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async (orderId: string) => {
      const { data, error } = await supabase.rpc('delete_marketplace_order', {
        p_order_id: orderId,
      })
      rpcError(error)
      return Number(data || 0)
    },
    onSuccess: invalidate,
  })
}

/** Records a call status/note on any non-posted order. */
export function useRecordMarketplaceOrderCall() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({
      orderId,
      callStatus,
      callNote = '',
      employeeId,
    }: {
      orderId: string
      callStatus: 'pending' | 'answered' | 'no_answer' | 'scheduled'
      callNote?: string
      employeeId?: string
    }) => {
      const { data, error } = await supabase.rpc('record_marketplace_order_call', {
        p_order_id: orderId,
        p_call_status: callStatus,
        p_call_note: callNote,
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return Boolean(data)
    },
    onSuccess: invalidate,
  })
}

/** Groups preparing orders into a preparation sheet (prevents duplicates). */
export function useCreateMarketplacePickWave() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async (input: {
      sourceApp: string
      waveDate?: string
      routeName?: string
      repId?: string | null
      orderIds?: string[]
      notes?: string
      employeeId?: string
    }) => {
      const { data, error } = await supabase.rpc('create_marketplace_pick_wave', {
        p_source_app: input.sourceApp,
        p_wave_date: input.waveDate || undefined,
        p_route_name: input.routeName || '',
        p_rep_id: input.repId || undefined,
        p_order_ids: input.orderIds && input.orderIds.length > 0 ? input.orderIds : undefined,
        p_notes: input.notes || '',
        p_employee_id: input.employeeId || undefined,
      })
      rpcError(error)
      return String(data || '')
    },
    onSuccess: invalidate,
  })
}

/** Creates or updates a delivery trip and optionally attaches loading orders. */
export function useCreateOrUpdateDeliveryTrip() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async (input: {
      tripId?: string
      repId?: string | null
      tripDate?: string
      routeName?: string
      vehiclePlate?: string
      waveId?: string | null
      orderIds?: string[]
      status?: 'loading' | 'in_delivery' | 'completed' | 'cancelled'
      notes?: string
      employeeId?: string
    }) => {
      const { data, error } = await supabase.rpc('create_or_update_delivery_trip', {
        p_trip_id: input.tripId || undefined,
        p_rep_id: input.repId || undefined,
        p_trip_date: input.tripDate || undefined,
        p_route_name: input.routeName || '',
        p_vehicle_plate: input.vehiclePlate || '',
        p_wave_id: input.waveId || undefined,
        p_order_ids: input.orderIds && input.orderIds.length > 0 ? input.orderIds : undefined,
        p_status: input.status || 'loading',
        p_notes: input.notes || '',
        p_employee_id: input.employeeId || undefined,
      })
      rpcError(error)
      return String(data || '')
    },
    onSuccess: invalidate,
  })
}

/** Records manager receipt of driver cash into the safe for in_custody orders. */
export function useCreateManagerCashHandover() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async (input: {
      repId: string
      orderIds?: string[]
      handoverDate?: string
      notes?: string
      employeeId?: string
    }) => {
      const { data, error } = await supabase.rpc('create_manager_cash_handover', {
        p_rep_id: input.repId,
        p_order_ids: input.orderIds && input.orderIds.length > 0 ? input.orderIds : undefined,
        p_handover_date: input.handoverDate || undefined,
        p_notes: input.notes || '',
        p_employee_id: input.employeeId || undefined,
      })
      rpcError(error)
      return String(data || '')
    },
    onSuccess: invalidate,
  })
}

/** Persists drag-and-drop sequence order (1..N) for loading-stage orders. */
export function useReorderLoadingOrders() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async (orderIds: string[]) => {
      const { data, error } = await supabase.rpc('reorder_loading_orders', {
        p_order_ids: orderIds,
      })
      rpcError(error)
      return Number(data || 0)
    },
    onSuccess: invalidate,
  })
}

/** Updates a loading-stage order's assigned driver (rep_id) without altering its stage. */
export function useAssignOrderDriver() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({ orderId, repId }: { orderId: string; repId: string | null }) => {
      const { error } = await supabase
        .from('marketplace_orders')
        .update({ rep_id: repId })
        .eq('id', orderId)
      rpcError(error)
      return true
    },
    onSuccess: invalidate,
  })
}

/** Failed delivery: return route stock and move the order back to loading, scheduled for a date. */
export function useRescheduleMarketplaceOrder() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({
      orderId,
      rescheduledFor,
      reason = '',
      employeeId,
    }: {
      orderId: string
      rescheduledFor: string
      reason?: string
      employeeId?: string
    }) => {
      const { error } = await supabase.rpc('reschedule_marketplace_order', {
        p_order_id: orderId,
        p_rescheduled_for: rescheduledFor,
        p_reason: reason,
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return true
    },
    onSuccess: invalidate,
  })
}

/** Updates a customer's phone number inline from the confirmation tab. */
export function useQuickUpdateCustomerPhone() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ customerId, phone }: { customerId: string; phone: string }) => {
      const trimmed = phone.trim()
      if (!trimmed) throw new Error('رقم الهاتف مطلوب')
      const { error } = await supabase
        .from('customers')
        .update({ phone: trimmed })
        .eq('id', customerId)
      rpcError(error)
      return trimmed
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customers'] })
    },
  })
}

/** preparing -> loading, optionally assigning the driver/rep/prep-sheet. */
export function useAssignOrdersToLoading() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({
      orderIds,
      repId,
      waveId,
      tripId,
      routeName,
      employeeId,
    }: {
      orderIds: string[]
      repId?: string | null
      waveId?: string | null
      tripId?: string | null
      routeName?: string
      employeeId?: string
    }) => {
      // Omitted optional params let the RPC defaults (keep existing value) apply.
      const { data, error } = await supabase.rpc('assign_orders_to_loading', {
        p_order_ids: orderIds,
        p_rep_id: repId || undefined,
        p_wave_id: waveId || undefined,
        p_trip_id: tripId || undefined,
        p_route_name: routeName || '',
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return Number(data || 0)
    },
    onSuccess: invalidate,
  })
}

/**
 * Value shown on the board: the ordered net for confirming/preparing/loading/delivery,
 * the delivered net once the outcome has been recorded (migration 0063, orig. 0060).
 */
export function orderDisplayTotal(order: MarketplaceOrder): number {
  const delivered = Number(order.delivered_total_amount) || 0
  if (delivered > 0) return delivered
  if (order.stage === 'outcome' || order.stage === 'in_custody' || order.stage === 'posted') {
    return (Number(order.driver_cash_amount) || 0)
      + (Number(order.app_settled_amount) || 0)
      + (Number(order.credit_amount) || 0)
  }
  return Number(order.total_amount) || 0
}

/** loading -> delivery; dispatches route stock movements. */
export function useStartOrdersDelivery() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({
      orderIds,
      tripId,
      employeeId,
    }: {
      orderIds: string[]
      tripId?: string
      employeeId?: string
    }) => {
      const { data, error } = await supabase.rpc('start_orders_delivery', {
        p_order_ids: orderIds,
        p_trip_id: tripId || undefined,
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return Number(data || 0)
    },
    onSuccess: invalidate,
  })
}

export interface DeliveryOutcomeLineInput {
  line_id: string
  delivered_qty: number
}

/** delivery -> outcome (saves quantities) or outcome -> in_custody (driver cash). */
export function useRecordDeliveryOutcome() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({
      orderId,
      lines,
      driverCash = 0,
      appSettled = 0,
      employeeId,
    }: {
      orderId: string
      lines: DeliveryOutcomeLineInput[]
      driverCash?: number
      appSettled?: number
      employeeId?: string
    }) => {
      const { data, error } = await supabase.rpc('record_delivery_outcome_to_custody', {
        p_order_id: orderId,
        p_lines: lines as unknown as Json,
        p_driver_cash: driverCash,
        p_app_settled: appSettled,
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return String(data || '')
    },
    onSuccess: invalidate,
  })
}

/** in_custody -> posted; creates the accounting invoices and clears custody. */
export function usePostCustodyOrders() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({ orderIds, employeeId }: { orderIds: string[]; employeeId?: string }) => {
      const { data, error } = await supabase.rpc('accountant_post_custody_orders', {
        p_order_ids: orderIds,
        p_employee_id: employeeId || undefined,
      })
      rpcError(error)
      return Number(data || 0)
    },
    onSuccess: invalidate,
  })
}

export interface ManualMarketplaceOrderLineInput {
  product_id: string
  qty: number
  unit_price: number
  sold_unit_type?: 'unit' | 'package'
  unit_label?: string
  conversion_factor?: number
}

export interface ManualMarketplaceOrderInput {
  source_app: PlatformApp
  external_order_id: string
  customer_id: string
  rep_id?: string | null
  order_date: string
  invoice_type: 'cash' | 'credit'
  discount_amount?: number
  app_settled_amount?: number
  due_date?: string | null
  notes?: string
  lines: ManualMarketplaceOrderLineInput[]
}

/** Creates a manual platform order in the entry stage (`confirming`) of the 7-stage lifecycle. */
export function useCreateManualMarketplaceOrder() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async (input: ManualMarketplaceOrderInput): Promise<string> => {
      const externalOrderId = input.external_order_id.trim()
      if (!externalOrderId) throw new Error('رقم الفاتورة / الطلب مطلوب')
      if (!input.customer_id) throw new Error('اختر العميل لإرسال الطلب إلى دورة الطلبات')
      if (!input.lines.length) throw new Error('أضف صنفاً واحداً على الأقل للطلب')

      const seen = new Set<string>()
      let grossPiastres = 0
      const lineRows = input.lines.map((line) => {
        const qty = Number(line.qty)
        const unitPrice = Number(line.unit_price)
        if (!line.product_id || !Number.isFinite(qty) || qty <= 0) {
          throw new Error('تأكد من اختيار الصنف وإدخال كمية أكبر من صفر')
        }
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
          throw new Error('سعر الوحدة غير صالح')
        }
        const soldUnitType: 'unit' | 'package' = line.sold_unit_type === 'package' ? 'package' : 'unit'
        const dedupeKey = `${line.product_id}:${soldUnitType}`
        if (seen.has(dedupeKey)) {
          throw new Error('لا يمكن تكرار نفس الصنف بنفس نوع الوحدة داخل نفس الطلب — اجمع الكميات في سطر واحد')
        }
        seen.add(dedupeKey)
        const unitPricePiastres = toPiastres(unitPrice)
        const normalizedUnitPrice = fromPiastres(unitPricePiastres)
        grossPiastres += toPiastres(qty * normalizedUnitPrice)
        const conversionFactor = Number(line.conversion_factor)
        return {
          product_id: line.product_id,
          ordered_qty: qty,
          unit_price: normalizedUnitPrice,
          sold_unit_type: soldUnitType,
          unit_label: line.unit_label?.trim() || null,
          conversion_factor: Number.isFinite(conversionFactor) && conversionFactor > 0 ? conversionFactor : 1,
        }
      })

      const discountPiastres = Math.max(0, toPiastres(input.discount_amount ?? 0))
      if (discountPiastres > grossPiastres) {
        throw new Error('قيمة الخصم لا يمكن أن تتجاوز إجمالي الأصناف')
      }
      const netPiastres = Math.max(0, grossPiastres - discountPiastres)
      const appSettledPiastres = Math.max(0, toPiastres(input.app_settled_amount ?? 0))
      if (appSettledPiastres > netPiastres) {
        throw new Error('قيمة التسوية / المدفوع مقدماً لا يمكن أن تتجاوز صافي الطلب')
      }
      const orderDate = input.order_date || getTodayISO()
      const notes = [`إدخال يدوي — ${PLATFORM_LABELS[input.source_app]}`, (input.notes || '').trim()]
        .filter(Boolean)
        .join(' — ')

      const ownerId = await getTenantId()
      const { data: inserted, error: orderError } = await supabase
        .from('marketplace_orders')
        .insert({
          owner_id: ownerId,
          source_app: input.source_app,
          external_order_id: externalOrderId,
          customer_id: input.customer_id,
          rep_id: input.rep_id || null,
          order_date: orderDate,
          invoice_type: input.invoice_type,
          stage: 'confirming',
          total_amount: fromPiastres(netPiastres),
          discount_amount: fromPiastres(discountPiastres),
          app_settled_amount: fromPiastres(appSettledPiastres),
          due_date: input.invoice_type === 'credit' ? (input.due_date?.trim() || addDays(orderDate, 15)) : null,
          notes,
        })
        .select('id')
        .single()

      if (orderError) {
        if (orderError.code === '23505' || orderError.message.toLowerCase().includes('duplicate')) {
          throw new Error(`رقم الطلب/الفاتورة "${externalOrderId}" مسجّل مسبقاً لمنصة ${PLATFORM_LABELS[input.source_app]}`)
        }
        throw new Error(orderError.message)
      }

      const orderId = (inserted as { id: string }).id
      const { error: linesError } = await supabase
        .from('marketplace_order_lines')
        .insert(lineRows.map((line) => ({ ...line, owner_id: ownerId, order_id: orderId })))

      if (linesError) {
        const { error: cleanupError } = await supabase
          .from('marketplace_orders')
          .delete()
          .eq('id', orderId)
        if (cleanupError) {
          console.warn('فشل تنظيف رأس الطلب بعد فشل حفظ الأصناف:', cleanupError.message)
        }
        throw new Error(linesError.message)
      }

      return orderId
    },
    onSuccess: invalidate,
  })
}

export interface CustodyBalanceRow {
  rep_id: string
  cash_in: number
  cash_out: number
  balance: number
}

/** Cash currently in each rep's custody (collected minus deposited). */
export function useRepCustodyBalances() {
  return useQuery({
    queryKey: ['rep-custody-balances'],
    queryFn: async (): Promise<CustodyBalanceRow[]> => {
      // Paged read: an unpaged select would silently truncate at PostgREST's
      // 1000-row cap once the ledger grows.
      const rows = await selectAllRows<{ rep_id: string; entry_type: string; amount: number }>(
        'rep_custody_entries'
      )

      const map = new Map<string, CustodyBalanceRow>()
      for (const row of rows) {
        const repId = String(row.rep_id)
        const current = map.get(repId) || { rep_id: repId, cash_in: 0, cash_out: 0, balance: 0 }
        const amount = Number(row.amount) || 0
        if (row.entry_type === 'cash_collected') current.cash_in += amount
        else if (row.entry_type === 'deposit') current.cash_out += amount
        // Manual custody adjustments add to cash_in (amount has CHECK > 0).
        else if (row.entry_type === 'adjustment') current.cash_in += amount
        current.balance = current.cash_in - current.cash_out
        map.set(repId, current)
      }
      return Array.from(map.values()).sort((a, b) => b.balance - a.balance)
    },
  })
}
