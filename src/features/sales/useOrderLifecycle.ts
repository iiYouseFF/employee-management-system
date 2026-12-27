import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import type { Json } from '@/shared/types/supabase'

/** The strict six-stage pipeline implemented by migration 0062 (orig. 0059). */
export const ORDER_STAGES = [
  'preparing',
  'loading',
  'delivery',
  'outcome',
  'in_custody',
  'posted',
] as const

export type OrderStage = (typeof ORDER_STAGES)[number]

export const ORDER_STAGE_LABELS: Record<OrderStage, string> = {
  preparing: 'التجهيز',
  loading: 'التحميل',
  delivery: 'التسليم',
  outcome: 'النتيجة',
  in_custody: 'العهدة',
  posted: 'الترحيل',
}

export const ORDER_STAGE_HINTS: Record<OrderStage, string> = {
  preparing: 'طلبات مستوردة لم تُحمّل على سيارة بعد.',
  loading: 'طلبات محمّلة على سيارة، بانتظار بدء التسليم.',
  delivery: 'طلبات في الطريق — سجّل الكميات المسلّمة والتحصيل.',
  outcome: 'نتيجة مسجّلة، بانتظار تسليم النقدية للعهدة.',
  in_custody: 'عهدة لدى المندوب، بانتظار ترحيل المحاسب.',
  posted: 'طلبات مُرحّلة إلى الفواتير ولا يمكن تعديلها.',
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
  stage: OrderStage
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
  lines: MarketplaceOrderLine[]
}

const PAGE_SIZE = 1000

/** Reads a table past PostgREST's default row cap. */
async function selectAllRows<T>(
  table: 'marketplace_orders' | 'marketplace_order_lines' | 'rep_custody_entries'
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

function useLifecycleInvalidator() {
  const queryClient = useQueryClient()
  return () => {
    const keys = [
      'marketplace-orders',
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
    ]
    for (const key of keys) queryClient.invalidateQueries({ queryKey: [key] })
  }
}

function rpcError(error: { message: string } | null): void {
  if (error) throw new Error(error.message)
}

/** preparing -> loading, optionally assigning the driver/rep in the same step. */
export function useAssignOrdersToLoading() {
  const invalidate = useLifecycleInvalidator()
  return useMutation({
    mutationFn: async ({ orderIds, repId }: { orderIds: string[]; repId?: string | null }) => {
      // p_rep_id omitted entirely when unset so the RPC default (keep the
      // existing rep / leave null) applies.
      const { data, error } = await supabase.rpc('assign_orders_to_loading', {
        p_order_ids: orderIds,
        p_rep_id: repId || undefined,
      })
      rpcError(error)
      return Number(data || 0)
    },
    onSuccess: invalidate,
  })
}

/**
 * Value shown on the board: the ordered net for preparing/loading/delivery,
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
    mutationFn: async (orderIds: string[]) => {
      const { data, error } = await supabase.rpc('start_orders_delivery', { p_order_ids: orderIds })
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
    }: {
      orderId: string
      lines: DeliveryOutcomeLineInput[]
      driverCash?: number
      appSettled?: number
    }) => {
      const { data, error } = await supabase.rpc('record_delivery_outcome_to_custody', {
        p_order_id: orderId,
        p_lines: lines as unknown as Json,
        p_driver_cash: driverCash,
        p_app_settled: appSettled,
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
    mutationFn: async (orderIds: string[]) => {
      const { data, error } = await supabase.rpc('accountant_post_custody_orders', {
        p_order_ids: orderIds,
      })
      rpcError(error)
      return Number(data || 0)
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
