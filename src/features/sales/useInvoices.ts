import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/shared/lib/supabase'
import { getTenantId } from '@/shared/lib/tenant'
import { resolveProductUnit } from '@/shared/lib/productUnits'
import { parseMoneyInput, type NumericInput } from '@/shared/lib/format'


export function useCustomers(repFilter?: string) {
  return useQuery({
    queryKey: ['customers', repFilter],
    queryFn: async () => {
      let query = supabase
        .from('customers')
        .select('*')
        .order('name')

      if (repFilter && repFilter !== 'all') {
        query = query.eq('representative_id', repFilter)
      }

      const { data, error } = await query
      if (error) throw error
      return data || []
    },
  })
}

export function useCustomerLiveBalances() {
  return useQuery({
    queryKey: ['customer-live-balances'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_customer_live_balances')
        .select('*')
      if (error) throw error
      return data || []
    },
  })
}

export function useUpsertCustomer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ name, phone, address, representative_id, representative_name, opening_balance, credit_limit, platform }: { name: string, phone?: string, address?: string | null, representative_id?: string | null, representative_name?: string | null, opening_balance?: NumericInput, credit_limit?: NumericInput, platform?: string | null }) => {
      const tenantId = await getTenantId()
      const { data, error } = await supabase
        .from('customers')
        .insert({
          name,
          phone: phone || '',
          address: address?.trim() || null,
          representative_id: platform ? null : (representative_id || null),
          representative_name: platform ? null : (representative_name || null),
          platform: platform || null,
          opening_balance: parseMoneyInput(opening_balance),
          credit_limit: parseMoneyInput(credit_limit),
          owner_id: tenantId,
        })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customers'] })
      queryClient.invalidateQueries({ queryKey: ['customer-live-balances'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
      queryClient.invalidateQueries({ queryKey: ['invoice-details'] })
      queryClient.invalidateQueries({ queryKey: ['customer_statement'] })
      queryClient.invalidateQueries({ queryKey: ['customer-statement-cumulative'] })
      queryClient.invalidateQueries({ queryKey: ['kpi-summary'] })
    },
  })
}

export function useUpdateCustomer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, name, phone, address, representative_id, representative_name, opening_balance, credit_limit, platform }: { id: string, name: string, phone: string, address?: string | null, representative_id?: string | null, representative_name?: string | null, opening_balance?: NumericInput, credit_limit?: NumericInput, platform?: string | null }) => {
      const trimmedPhone = String(phone || '').trim()
      if (!trimmedPhone) throw new Error('رقم هاتف العميل مطلوب')
      const { data, error } = await supabase
        .from('customers')
        .update({
          name,
          phone: trimmedPhone,
          address: address?.trim() || null,
          representative_id: platform ? null : (representative_id || null),
          representative_name: platform ? null : (representative_name || null),
          platform: platform || null,
          opening_balance: parseMoneyInput(opening_balance),
          credit_limit: parseMoneyInput(credit_limit),
        })
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customers'] })
      queryClient.invalidateQueries({ queryKey: ['customer-live-balances'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
      queryClient.invalidateQueries({ queryKey: ['invoice-details'] })
      queryClient.invalidateQueries({ queryKey: ['customer_statement'] })
      queryClient.invalidateQueries({ queryKey: ['customer-statement-cumulative'] })
      queryClient.invalidateQueries({ queryKey: ['kpi-summary'] })
    },
  })
}

export function useDeleteCustomer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('customers')
        .delete()
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customers'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
      queryClient.invalidateQueries({ queryKey: ['invoice-details'] })
      queryClient.invalidateQueries({ queryKey: ['customer_statement'] })
    },
  })
}

export function useCashInvoices(repFilter?: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['cash_invoices', repFilter],
    enabled: options?.enabled ?? true,
    queryFn: async () => {
      let query = supabase
        .from('cash_invoices')
        .select('*, customers(name), reps(name)')
        .order('created_at', { ascending: false })
      
      if (repFilter && repFilter !== 'all') {
        query = query.eq('rep_id', repFilter)
      }
      
      const { data, error } = await query
      if (error) throw error
      return data || []
    },
  })
}

export function useCreditInvoices(repFilter?: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['credit_invoices', repFilter],
    enabled: options?.enabled ?? true,
    queryFn: async () => {
      let query = supabase
        .from('v_credit_invoices')
        .select('*')
        .order('created_at', { ascending: false })
      
      if (repFilter && repFilter !== 'all') {
        query = query.eq('rep_id', repFilter)
      }
      
      const { data, error } = await query
      if (error) throw error
      return data || []
    },
  })
}

/**
 * Keys (`sourceApp:externalOrderId`) of invoices already imported from a
 * marketplace. Reads both base tables directly (paged past PostgREST's
 * 1000-row cap) so duplicate uploads are flagged before the database's
 * partial unique indexes reject them.
 */
export function useImportedExternalOrderKeys() {
  return useQuery({
    queryKey: ['imported-external-order-keys'],
    queryFn: async () => {
      const pageSize = 1000
      type KeyRow = { source_app: string | null; external_order_id: string | null }

      const fetchTable = async (table: 'cash_invoices' | 'credit_invoices' | 'marketplace_orders'): Promise<KeyRow[]> => {
        const rows: KeyRow[] = []
        for (let from = 0; ; from += pageSize) {
          const { data, error } = await supabase
            .from(table)
            .select('source_app, external_order_id')
            .not('external_order_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1)
          if (error) throw error
          const batch = (data || []) as KeyRow[]
          rows.push(...batch)
          if (batch.length < pageSize) break
        }
        return rows
      }

      const [cashRows, creditRows, orderRows] = await Promise.all([
        fetchTable('cash_invoices'),
        fetchTable('credit_invoices'),
        fetchTable('marketplace_orders'),
      ])

      const keys = new Set<string>()
      for (const row of [...cashRows, ...creditRows, ...orderRows]) {
        if (row.source_app && row.external_order_id) {
          keys.add(`${row.source_app}:${row.external_order_id}`)
        }
      }
      return keys
    },
  })
}

export type UnpaidCreditInvoice = {
  invoice_id: string
  invoice_no: string
  invoice_date: string
  due_date: string
  days_diff: number
  is_overdue: boolean
  customer_id: string | null
  customer_name: string | null
  customer_phone: string | null
  rep_id: string | null
  rep_name: string | null
  total_amount: number
  paid_amount: number
  remaining_amount: number
  status: string
}

/** Unpaid / overdue credit invoices, RLS-scoped by the SECURITY INVOKER RPC. */
export function useUnpaidCreditInvoices() {
  return useQuery({
    queryKey: ['unpaid-credit-invoices'],
    queryFn: async (): Promise<UnpaidCreditInvoice[]> => {
      const { data, error } = await supabase.rpc('unpaid_credit_invoices_list')
      if (error) throw error
      return (data || []) as UnpaidCreditInvoice[]
    },
  })
}

export function usePayments(repFilter?: string) {
  return useQuery({
    queryKey: ['payments', repFilter],
    queryFn: async () => {
      let query = supabase
        .from('payments')
        .select('*, customers(name), reps(name), credit_invoices(invoice_no)')
        .order('created_at', { ascending: false })
      
      if (repFilter && repFilter !== 'all') {
        query = query.eq('rep_id', repFilter)
      }
      
      const { data, error } = await query
      if (error) throw error
      return data || []
    },
  })
}

export function useAddPayment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (payment: any) => {
      const tenantId = await getTenantId()
      const { data, error } = await supabase
        .from('payments')
        .insert({ ...payment, owner_id: tenantId })
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] })
      queryClient.invalidateQueries({ queryKey: ['credit_invoices'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
      queryClient.invalidateQueries({ queryKey: ['invoice-details'] })
      queryClient.invalidateQueries({ queryKey: ['customer_statement'] })
      queryClient.invalidateQueries({ queryKey: ['customer-statement-cumulative'] })
      queryClient.invalidateQueries({ queryKey: ['customer-live-balances'] })
      queryClient.invalidateQueries({ queryKey: ['kpi-summary'] })
    },
  })
}

export function useUpdatePayment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...updates }: any) => {
      const { data, error } = await supabase
        .from('payments')
        .update(updates)
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] })
      queryClient.invalidateQueries({ queryKey: ['credit_invoices'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
      queryClient.invalidateQueries({ queryKey: ['invoice-details'] })
      queryClient.invalidateQueries({ queryKey: ['customer_statement'] })
      queryClient.invalidateQueries({ queryKey: ['customer-statement-cumulative'] })
      queryClient.invalidateQueries({ queryKey: ['customer-live-balances'] })
      queryClient.invalidateQueries({ queryKey: ['kpi-summary'] })
    },
  })
}

export function useDeletePayment() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('payments')
        .delete()
        .eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] })
      queryClient.invalidateQueries({ queryKey: ['credit_invoices'] })
      queryClient.invalidateQueries({ queryKey: ['unpaid-credit-invoices'] })
      queryClient.invalidateQueries({ queryKey: ['invoice-details'] })
    },
  })
}

export function useCustomerStatement(repFilter?: string) {
  return useQuery({
    queryKey: ['customer_statement', repFilter],
    queryFn: async () => {
      let query = supabase
        .from('v_customer_statement')
        .select('*')
      
      if (repFilter && repFilter !== 'all') {
        const { data: rep } = await supabase
          .from('reps')
          .select('name')
          .eq('id', repFilter)
          .maybeSingle()
        if (rep?.name) {
          query = query.like('reps_list', `%${rep.name}%`)
        }
      }
      
      const { data, error } = await query
      if (error) throw error
      return data || []
    },
  })
}

export type InvoiceType = 'cash' | 'credit'

export interface InvoiceDetailLine {
  id: string
  qty: number
  unit_price: number
  line_total: number
  /** Unit chosen on the invoice line; legacy rows fall back to the product unit. */
  unit: string | null
  /** Explicit unit label stored with the line (package/carton names). */
  unit_label: string | null
  sold_unit_type: 'unit' | 'package'
  conversion_factor: number
  product: {
    name_ar: string | null
    name_en: string | null
    sku: string | null
    unit: string | null
  } | null
}

export interface InvoiceDetailPayment {
  id: string
  date: string
  amount: number
  method: string
  /** Customer payments have no reference column; the linked invoice number is used. */
  reference: string
}

export interface InvoiceDetails {
  id: string
  invoiceType: InvoiceType
  invoice_no: string
  date: string
  due_date: string | null
  customer_name: string
  customer_phone: string | null
  customer_address: string | null
  rep_name: string
  amount: number
  discount_amount: number
  subtotal_amount: number
  down_payment: number
  /** Canonical linked payments, including FIFO-allocated unlinked customer payments. */
  recorded_payments: number
  pooled_payments: number
  total_paid: number
  remaining: number
  status: string | null
  notes: string | null
  item: string | null
  lines: InvoiceDetailLine[]
  payments: InvoiceDetailPayment[]
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function asNumber(value: unknown): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Full invoice header, itemized lines and (for credit) linked payment history.
 * All queries inherit RLS, so managers and assigned-customer reps see the same
 * invoice scope they already see in the sales tabs. Exported so batch printing
 * can load the exact same document data as the single-invoice modal.
 */
export async function fetchInvoiceDetails(
  invoiceId: string,
  invoiceType: InvoiceType
): Promise<InvoiceDetails | null> {
  const headerSelect = invoiceType === 'cash'
    ? 'id,date,invoice_no,amount,discount_amount,status,notes,item,customer_id,rep_id,customers(name,phone,address),reps(name)'
    : 'id,date,invoice_no,amount,discount_amount,status,item,due_date,paid,customer_id,rep_id,customers(name,phone,address),reps(name)'

  const { data: headerRow, error: headerError } = await supabase
    .from(invoiceType === 'cash' ? 'cash_invoices' : 'credit_invoices')
    .select(headerSelect)
    .eq('id', invoiceId)
    .maybeSingle()
  if (headerError) throw headerError
  if (!headerRow) return null

  const header = asRecord(headerRow)
  const customer = asRecord(header.customers)
  const rep = asRecord(header.reps)

  const { data: lineRows, error: linesError } = await supabase
    .from('invoice_lines')
    .select('id,qty,unit_price,line_total,unit,unit_label,sold_unit_type,conversion_factor,products(name_ar,name_en,sku,unit)')
    .eq('invoice_type', invoiceType)
    .eq('invoice_id', invoiceId)
    .order('created_at', { ascending: true })
  if (linesError) throw linesError

  const lines: InvoiceDetailLine[] = (lineRows || []).map((raw) => {
    const row = asRecord(raw)
    const product = asRecord(row.products)
    return {
      id: String(row.id || ''),
      qty: asNumber(row.qty),
      unit_price: asNumber(row.unit_price),
      line_total: asNumber(row.line_total),
      unit: resolveProductUnit(row.unit ? String(row.unit) : product.unit ? String(product.unit) : null),
      unit_label: row.unit_label
        ? String(row.unit_label)
        : row.unit
          ? String(row.unit)
          : product.unit
            ? String(product.unit)
            : null,
      sold_unit_type: row.sold_unit_type === 'package' ? 'package' : 'unit',
      conversion_factor: asNumber(row.conversion_factor) || 1,
      product: Object.keys(product).length
        ? {
            name_ar: product.name_ar ? String(product.name_ar) : null,
            name_en: product.name_en ? String(product.name_en) : null,
            sku: product.sku ? String(product.sku) : null,
            unit: product.unit ? String(product.unit) : null,
          }
        : null,
    }
  })

  const payments: InvoiceDetailPayment[] = []
  let downPayment = 0
  let recordedPayments = 0
  let pooledPayments = 0
  let invoiceAmount = asNumber(header.amount)
  let discountAmount = asNumber(header.discount_amount)
  let totalPaid = invoiceAmount
  let remaining = 0

  if (invoiceType === 'credit') {
    // v_credit_invoices is the canonical source used by CreditTab: it adds
    // FIFO allocation of unlinked customer payments to direct links.
    const { data: summaryRow, error: summaryError } = await supabase
      .from('v_credit_invoices')
      .select('amount,paid,linked_payments,remaining,discount_amount')
      .eq('id', invoiceId)
      .maybeSingle()
    if (summaryError) throw summaryError

    const summary = summaryRow ? asRecord(summaryRow) : null
    downPayment = asNumber(summary?.paid ?? header.paid)
    recordedPayments = asNumber(summary?.linked_payments)
    invoiceAmount = asNumber(summary?.amount ?? header.amount)
    discountAmount = asNumber(summary?.discount_amount ?? header.discount_amount)

    const { data: paymentRows, error: paymentsError } = await supabase
      .from('payments')
      .select('id,date,amount,method,credit_invoices(invoice_no)')
      .eq('credit_invoice_id', invoiceId)
      .order('date', { ascending: true })
    if (paymentsError) throw paymentsError

    let directPaymentTotal = 0
    for (const raw of paymentRows || []) {
      const row = asRecord(raw)
      const linkedInvoice = asRecord(row.credit_invoices)
      const paymentAmount = asNumber(row.amount)
      directPaymentTotal += paymentAmount
      payments.push({
        id: String(row.id || ''),
        date: row.date ? String(row.date) : '',
        amount: paymentAmount,
        method: row.method ? String(row.method) : '-',
        reference: linkedInvoice.invoice_no ? String(linkedInvoice.invoice_no) : '-',
      })
    }

    pooledPayments = Math.max(0, recordedPayments - directPaymentTotal)
    totalPaid = downPayment + recordedPayments
    remaining = summary ? asNumber(summary.remaining) : Math.max(0, invoiceAmount - totalPaid)
  } else {
    totalPaid = invoiceAmount
    remaining = 0
  }

  const amount = invoiceAmount
  const linesSum = lines.reduce((sum, line) => sum + line.line_total, 0)
  const subtotalAmount = lines.length > 0 ? linesSum : amount + discountAmount

  return {
    id: String(header.id || invoiceId),
    invoiceType,
    invoice_no: header.invoice_no ? String(header.invoice_no) : '',
    date: header.date ? String(header.date) : '',
    due_date: header.due_date ? String(header.due_date) : null,
    customer_name: customer.name ? String(customer.name) : '-',
    customer_phone: customer.phone ? String(customer.phone) : null,
    customer_address: customer.address ? String(customer.address) : null,
    rep_name: rep.name ? String(rep.name) : '-',
    amount,
    discount_amount: discountAmount,
    subtotal_amount: subtotalAmount,
    down_payment: downPayment,
    recorded_payments: recordedPayments,
    pooled_payments: pooledPayments,
    total_paid: totalPaid,
    remaining,
    status: header.status ? String(header.status) : null,
    notes: header.notes ? String(header.notes) : null,
    item: header.item ? String(header.item) : null,
    lines,
    payments,
  }
}

export function useInvoiceDetails(invoiceId: string | null, invoiceType: InvoiceType) {
  return useQuery({
    queryKey: ['invoice-details', invoiceType, invoiceId],
    enabled: Boolean(invoiceId),
    queryFn: () => invoiceId ? fetchInvoiceDetails(invoiceId, invoiceType) : Promise.resolve(null),
  })
}

