-- Migration 0050: unify customer opening balance as a receivable.
--
-- The canonical live customer balance is now:
--   COALESCE(customers.opening_balance, 0)
--   + confirmed credit invoices
--   - credit-invoice down payments
--   - all customer payments (linked and unlinked, subtracted exactly once)
--   - credit-balance sales returns
--
-- payments.credit_invoice_id is already nullable in 0001_init.sql. NULL is now
-- explicitly treated as a general payment against the opening/running balance:
-- it reduces remaining opening balance first, and only the excess is applied
-- FIFO to credit invoices. This prevents double-counting invoice-linked and
-- unlinked payments.
--
-- Additive/idempotent: one new column, CREATE OR REPLACE for views/functions,
-- no rewrite of existing data, no edit to any applied migration. All functions
-- keep their existing signatures; all replaced views keep their original column
-- order and append new columns only at the end.
--
-- Rollback notes (run manually in a new migration, never edit this file):
--   - ALTER TABLE public.customers DROP COLUMN IF EXISTS credit_limit;
--   - Recreate public.v_credit_invoices from 0002_views.sql /
--     0008_allocate_unlinked_payments.sql (full pooled allocation to invoices).
--   - Recreate public.v_customer_statement from 0049_...sql (opening term in
--     remaining, no credit-returns column).
--   - Recreate public.kpi_summary from 0039_purchase_returns.sql and
--     public.receivables_aging from 0011_rbac_hardening.sql.
--   - Recreate public.save_credit_invoice from 0041_invoice_line_unit.sql
--     (remove the credit-limit validation block).
--   - DROP VIEW IF EXISTS public.v_customer_live_balances;

-- ---------------------------------------------------------------------------
-- 1. Customer credit limit (0 = unlimited)
-- ---------------------------------------------------------------------------
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS credit_limit numeric(14,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.customers.credit_limit IS
  'Maximum allowed live receivable for the customer; 0 means unlimited.';

-- ---------------------------------------------------------------------------
-- 2. Canonical live-balance view
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_customer_live_balances WITH (security_invoker = true) AS
WITH customer_payments AS (
  SELECT
    customer_id,
    COALESCE(sum(amount) FILTER (WHERE credit_invoice_id IS NULL), 0) AS unlinked_payments,
    COALESCE(sum(amount) FILTER (WHERE credit_invoice_id IS NOT NULL), 0) AS linked_payments
  FROM public.payments
  WHERE customer_id IS NOT NULL
  GROUP BY customer_id
),
credit_totals AS (
  SELECT
    customer_id,
    COALESCE(sum(amount), 0) AS credit_invoices,
    COALESCE(sum(paid), 0) AS down_payments
  FROM public.credit_invoices
  WHERE customer_id IS NOT NULL
    AND status = 'confirmed'
  GROUP BY customer_id
),
return_totals AS (
  SELECT
    customer_id,
    COALESCE(sum(total_amount), 0) AS credit_returns
  FROM public.sales_returns
  WHERE customer_id IS NOT NULL
    AND refund_method = 'credit_balance'
  GROUP BY customer_id
)
SELECT
  c.id AS customer_id,
  c.owner_id,
  COALESCE(c.opening_balance, 0)::numeric(14,2) AS opening_balance,
  GREATEST(0, COALESCE(c.opening_balance, 0) - COALESCE(p.unlinked_payments, 0))::numeric(14,2) AS remaining_opening_balance,
  GREATEST(0, COALESCE(p.unlinked_payments, 0) - COALESCE(c.opening_balance, 0))::numeric(14,2) AS pooled_after_opening,
  COALESCE(ct.credit_invoices, 0)::numeric(14,2) AS credit_invoices,
  COALESCE(ct.down_payments, 0)::numeric(14,2) AS down_payments,
  COALESCE(p.linked_payments, 0)::numeric(14,2) AS linked_payments,
  COALESCE(p.unlinked_payments, 0)::numeric(14,2) AS unlinked_payments,
  COALESCE(rt.credit_returns, 0)::numeric(14,2) AS credit_returns,
  (
    COALESCE(c.opening_balance, 0)
    + COALESCE(ct.credit_invoices, 0)
    - COALESCE(ct.down_payments, 0)
    - COALESCE(p.linked_payments, 0)
    - COALESCE(p.unlinked_payments, 0)
    - COALESCE(rt.credit_returns, 0)
  )::numeric(14,2) AS live_balance
FROM public.customers c
LEFT JOIN customer_payments p ON p.customer_id = c.id
LEFT JOIN credit_totals ct ON ct.customer_id = c.id
LEFT JOIN return_totals rt ON rt.customer_id = c.id;

REVOKE ALL ON public.v_customer_live_balances FROM PUBLIC, anon;
GRANT SELECT ON public.v_customer_live_balances TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Invoice-level view: opening cleared first, returns reflected once
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_credit_invoices WITH (security_invoker = true) AS
WITH base AS (
  SELECT
    ci.id,
    ci.owner_id,
    ci.date,
    ci.invoice_no,
    ci.customer_id,
    ci.rep_id,
    ci.item,
    ci.amount,
    ci.due_date,
    ci.paid,
    ci.created_at,
    CASE WHEN ci.status = 'confirmed' THEN GREATEST(ci.amount - ci.paid, 0) ELSE 0 END AS open_amount
  FROM public.credit_invoices ci
),
cum AS (
  SELECT
    b.id,
    b.owner_id,
    b.date,
    b.invoice_no,
    b.customer_id,
    b.rep_id,
    b.item,
    b.amount,
    b.due_date,
    b.paid,
    b.created_at,
    b.open_amount,
    COALESCE(sum(b.open_amount) OVER (
      PARTITION BY b.customer_id ORDER BY b.date, b.created_at, b.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ), 0) AS cum_after,
    COALESCE(sum(b.open_amount) OVER (
      PARTITION BY b.customer_id ORDER BY b.date, b.created_at, b.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ), 0) AS cum_before
  FROM base b
),
direct AS (
  SELECT credit_invoice_id, COALESCE(sum(amount), 0) AS amount
  FROM public.payments
  WHERE credit_invoice_id IS NOT NULL
  GROUP BY credit_invoice_id
),
pooled AS (
  SELECT customer_id, pooled_after_opening AS amount
  FROM public.v_customer_live_balances
  WHERE pooled_after_opening > 0
),
returns AS (
  SELECT invoice_type, invoice_id, COALESCE(sum(total_amount), 0) AS amount
  FROM public.sales_returns
  WHERE refund_method = 'credit_balance'
    AND invoice_id IS NOT NULL
  GROUP BY invoice_type, invoice_id
),
allocated AS (
  SELECT
    c.*,
    COALESCE(d.amount, 0) AS direct_payments,
    CASE
      WHEN c.customer_id IS NULL THEN 0
      ELSE GREATEST(0, LEAST(c.cum_after, COALESCE(pl.amount, 0)) - c.cum_before)
    END AS pooled_payments,
    COALESCE(r.amount, 0) AS credit_returns
  FROM cum c
  LEFT JOIN direct d ON d.credit_invoice_id = c.id
  LEFT JOIN pooled pl ON pl.customer_id = c.customer_id
  LEFT JOIN returns r ON r.invoice_type = 'credit' AND r.invoice_id = c.id
)
SELECT
  a.id,
  a.owner_id,
  a.date,
  a.invoice_no,
  a.customer_id,
  a.rep_id,
  a.item,
  a.amount,
  a.due_date,
  a.paid,
  a.created_at,
  (a.direct_payments + a.pooled_payments) AS linked_payments,
  CASE WHEN EXISTS (SELECT 1 FROM base b WHERE b.id = a.id AND b.open_amount > 0)
    THEN a.amount - a.paid - a.direct_payments - a.pooled_payments - a.credit_returns
    ELSE 0
  END AS remaining,
  CASE WHEN NOT EXISTS (SELECT 1 FROM base b WHERE b.id = a.id AND b.open_amount > 0)
    THEN 'مسدد'
  WHEN a.amount - a.paid - a.direct_payments - a.pooled_payments - a.credit_returns <= 0
    THEN 'مسدد'
  WHEN a.paid + a.direct_payments + a.pooled_payments + a.credit_returns > 0
    THEN 'جزئي'
  ELSE 'غير مسدد'
  END AS status
FROM allocated a;

-- ---------------------------------------------------------------------------
-- 4. Statements list: canonical remaining + opening/returns breakdown
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_customer_statement WITH (security_invoker = true) AS
SELECT
  c.id AS customer_id,
  c.name AS customer,
  c.phone,
  c.owner_id,
  COALESCE(cash.cash_tot, 0) AS cash_tot,
  COALESCE(lb.credit_invoices, 0) AS credit_tot,
  COALESCE(lb.down_payments, 0) + COALESCE(lb.linked_payments, 0) + COALESCE(lb.unlinked_payments, 0) AS pay_tot,
  COALESCE(lb.live_balance, 0) AS remaining,
  rp.reps AS reps_list,
  COALESCE(lb.opening_balance, 0) AS opening_balance,
  COALESCE(lb.remaining_opening_balance, 0) AS remaining_opening_balance,
  COALESCE(lb.credit_returns, 0) AS credit_returns
FROM public.customers c
LEFT JOIN (
  SELECT customer_id, COALESCE(sum(amount), 0) AS cash_tot
  FROM public.cash_invoices
  WHERE customer_id IS NOT NULL
  GROUP BY customer_id
) cash ON cash.customer_id = c.id
LEFT JOIN public.v_customer_live_balances lb ON lb.customer_id = c.id
LEFT JOIN (
  SELECT customer_id, string_agg(DISTINCT name, '، ') AS reps
  FROM (
    SELECT ci.customer_id, r.name
    FROM public.cash_invoices ci
    JOIN public.reps r ON r.id = ci.rep_id
    UNION ALL
    SELECT ci.customer_id, r.name
    FROM public.credit_invoices ci
    JOIN public.reps r ON r.id = ci.rep_id
    UNION ALL
    SELECT p.customer_id, r.name
    FROM public.payments p
    JOIN public.reps r ON r.id = p.rep_id
  ) all_reps
  GROUP BY customer_id
) rp ON rp.customer_id = c.id;

-- ---------------------------------------------------------------------------
-- 5. KPI receivables: include remaining opening balance, never as income
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kpi_summary(
  p_from date DEFAULT (date_trunc('month', CURRENT_DATE::timestamp with time zone))::date,
  p_to date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id           uuid := public.get_manager_id();
  v_income             numeric;
  v_outcome            numeric;
  v_cash_sales         numeric;
  v_credit_sales       numeric;
  v_receivables        numeric;
  v_payables           numeric;
  v_dso                numeric;
  v_days               int;
  v_avg_coll           numeric;
  v_rate_30            numeric;
  v_cogs               numeric;
  v_gross_margin       numeric;
  v_returns_cash       numeric;
  v_returns_credit     numeric;
  v_purchase_ret_cash  numeric;
  v_purchase_ret_credit numeric;
BEGIN
  IF NOT public.is_manager() THEN RAISE EXCEPTION 'forbidden'; END IF;

  v_days := (p_to - p_from) + 1;

  SELECT COALESCE(SUM(CASE WHEN refund_method = 'cash_refund' THEN total_amount ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN refund_method = 'credit_balance' THEN total_amount ELSE 0 END), 0)
  INTO v_returns_cash, v_returns_credit
  FROM public.sales_returns
  WHERE owner_id = v_owner_id AND return_date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(CASE WHEN settlement_method = 'cash_refund' THEN total_amount ELSE 0 END), 0),
         COALESCE(SUM(CASE WHEN settlement_method = 'reduce_payable' THEN total_amount ELSE 0 END), 0)
  INTO v_purchase_ret_cash, v_purchase_ret_credit
  FROM public.supplier_returns
  WHERE owner_id = v_owner_id AND return_date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(
    CASE
      WHEN EXISTS (SELECT 1 FROM public.invoice_lines il
                   WHERE il.invoice_type='cash' AND il.invoice_id=ci.id AND il.owner_id=v_owner_id)
      THEN (SELECT SUM(line_total) FROM public.invoice_lines il
            WHERE il.invoice_type='cash' AND il.invoice_id=ci.id AND il.owner_id=v_owner_id)
      ELSE ci.amount
    END
  ), 0)
  INTO v_cash_sales
  FROM public.cash_invoices ci
  WHERE ci.owner_id = v_owner_id AND ci.status = 'confirmed' AND ci.date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(
    CASE
      WHEN EXISTS (SELECT 1 FROM public.invoice_lines il
                   WHERE il.invoice_type='credit' AND il.invoice_id=cr.id AND il.owner_id=v_owner_id)
      THEN (SELECT SUM(line_total) FROM public.invoice_lines il
            WHERE il.invoice_type='credit' AND il.invoice_id=cr.id AND il.owner_id=v_owner_id)
      ELSE cr.amount
    END
  ), 0)
  INTO v_credit_sales
  FROM public.credit_invoices cr
  WHERE cr.owner_id = v_owner_id AND cr.status = 'confirmed' AND cr.date BETWEEN p_from AND p_to;

  SELECT (v_cash_sales + COALESCE(SUM(p.amount), 0) - v_returns_cash)
  INTO v_income
  FROM public.payments p
  WHERE p.owner_id = v_owner_id AND p.date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(sp.amount), 0)
  INTO v_outcome
  FROM public.supplier_payments sp
  WHERE sp.owner_id = v_owner_id AND sp.payment_date BETWEEN p_from AND p_to;

  v_outcome := v_outcome + COALESCE((
    SELECT SUM(total_amount)
    FROM public.supplier_purchases
    WHERE owner_id = v_owner_id
      AND payment_type = 'cash'
      AND purchase_date BETWEEN p_from AND p_to
  ), 0);

  -- The expenses column is `date` (not `expense_date`).
  v_outcome := v_outcome + COALESCE((
    SELECT SUM(amount)
    FROM public.expenses
    WHERE owner_id = v_owner_id AND date BETWEEN p_from AND p_to
  ), 0);

  -- Cash refunded by suppliers is a cash inflow: net it off cash outflows.
  v_outcome := v_outcome - v_purchase_ret_cash;

  -- Canonical receivables: opening + credit - down payments - payments - credit returns.
  -- Sales and income above are intentionally untouched: opening balance is not income.
  SELECT COALESCE(SUM(lb.live_balance), 0)
  INTO v_receivables
  FROM public.v_customer_live_balances lb
  WHERE lb.owner_id = v_owner_id;

  SELECT COALESCE(SUM(
    sp.opening_balance
    + COALESCE((SELECT SUM(total_amount) FROM public.supplier_purchases pu
                WHERE pu.supplier_id=sp.id AND pu.payment_type='credit'), 0)
    - COALESCE((SELECT SUM(amount) FROM public.supplier_payments pa
                WHERE pa.supplier_id=sp.id), 0)
    - COALESCE((SELECT SUM(total_amount) FROM public.supplier_returns sr
                WHERE sr.supplier_id=sp.id AND sr.settlement_method='reduce_payable'), 0)
  ), 0)
  INTO v_payables
  FROM public.suppliers sp
  WHERE sp.owner_id = v_owner_id;

  v_dso := CASE WHEN (v_credit_sales - v_returns_credit) > 0
    THEN ROUND(v_receivables / (v_credit_sales - v_returns_credit) * v_days, 1)
    ELSE 0 END;

  SELECT COALESCE(AVG(p.date - cr.date), 0)
  INTO v_avg_coll
  FROM public.payments p
  JOIN public.credit_invoices cr ON cr.id = p.credit_invoice_id
  WHERE p.owner_id = v_owner_id AND p.date BETWEEN p_from AND p_to AND p.credit_invoice_id IS NOT NULL;

  SELECT CASE WHEN COUNT(*) = 0 THEN 0
    ELSE ROUND(100.0 * COUNT(*) FILTER (
      WHERE COALESCE((
        SELECT MIN(pp.date) FROM public.payments pp WHERE pp.credit_invoice_id = cr.id
      ), p_to + 1) - cr.date <= 30
    ) / COUNT(*), 1)
  END
  INTO v_rate_30
  FROM public.credit_invoices cr
  WHERE cr.owner_id = v_owner_id AND cr.status = 'confirmed' AND cr.date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(ABS(sm.qty) * COALESCE(sm.avg_cost_snapshot, sm.unit_cost)), 0)
  INTO v_cogs
  FROM public.stock_movements sm
  WHERE sm.owner_id = v_owner_id
    AND sm.movement_type = 'out'
    AND sm.created_at::date BETWEEN p_from AND p_to
    AND sm.reference_type IN ('cash_invoice','credit_invoice');

  v_cogs := GREATEST(0, v_cogs - COALESCE((
    SELECT SUM(srl.qty * srl.avg_cost_snapshot)
    FROM public.sales_return_lines srl
    JOIN public.sales_returns sr ON sr.id = srl.return_id
    WHERE sr.owner_id = v_owner_id
      AND sr.return_date BETWEEN p_from AND p_to
      AND srl.condition = 'salable'
  ), 0));

  v_gross_margin := ((v_cash_sales + v_credit_sales) - (v_returns_cash + v_returns_credit)) - v_cogs;

  RETURN jsonb_build_object(
    'income',               v_income,
    'outcome',              v_outcome,
    'net_profit',           v_income - v_outcome,
    'cash_sales',           v_cash_sales,
    'credit_sales',         v_credit_sales,
    'returns_total',        v_returns_cash + v_returns_credit,
    'purchase_returns_total', v_purchase_ret_cash + v_purchase_ret_credit,
    'receivables',          v_receivables,
    'payables',             v_payables,
    'dso',                  v_dso,
    'avg_collection_days',  v_avg_coll,
    'collection_rate_30d',  v_rate_30,
    'cogs',                 v_cogs,
    'gross_margin',         v_gross_margin
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.kpi_summary(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_summary(date, date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Aging: remaining opening balance belongs to the oldest bucket
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receivables_aging(p_as_of date DEFAULT CURRENT_DATE)
RETURNS TABLE(bucket text, amount numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'forbidden: managers only';
  END IF;

  RETURN QUERY
  SELECT
    b.bucket,
    (
      COALESCE(SUM(r.remaining), 0)
      + CASE WHEN b.bucket = '90+ يوم' THEN COALESCE(op.opening_remaining, 0) ELSE 0 END
    )::numeric AS amount
  FROM (
    VALUES
      (1, '0-30 يوم'),
      (2, '31-60 يوم'),
      (3, '61-90 يوم'),
      (4, '90+ يوم')
  ) AS b(sort_order, bucket)
  LEFT JOIN (
    SELECT
      vci.remaining,
      CASE
        WHEN (p_as_of - ci.date) <= 30 THEN '0-30 يوم'
        WHEN (p_as_of - ci.date) <= 60 THEN '31-60 يوم'
        WHEN (p_as_of - ci.date) <= 90 THEN '61-90 يوم'
        ELSE '90+ يوم'
      END AS bucket
    FROM public.credit_invoices ci
    JOIN public.v_credit_invoices vci ON vci.id = ci.id
    WHERE ci.owner_id = public.current_owner_id()
      AND ci.status = 'confirmed'
      AND vci.remaining > 0
  ) r ON r.bucket = b.bucket
  CROSS JOIN (
    SELECT COALESCE(SUM(lb.remaining_opening_balance), 0) AS opening_remaining
    FROM public.v_customer_live_balances lb
    WHERE lb.owner_id = public.current_owner_id()
  ) op
  GROUP BY b.sort_order, b.bucket, op.opening_remaining
  ORDER BY b.sort_order;
END
$function$;

REVOKE ALL ON FUNCTION public.receivables_aging(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivables_aging(date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Credit-limit validation in save_credit_invoice()
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_credit_invoice(
  p_invoice jsonb,
  p_lines jsonb,
  p_manager_override boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id      uuid := public.get_manager_id();
  v_invoice_id    uuid;
  v_customer_id   uuid;
  v_allow_neg     boolean;
  v_line          jsonb;
  v_product_id    uuid;
  v_qty           numeric(14,4);
  v_unit_price    numeric(14,2);
  v_on_hand       numeric(14,4);
  v_avg_cost      numeric(14,2);
  v_product_name  text;
  v_pids          uuid[];
  v_amount        numeric(14,2);
  v_new_amount    numeric(14,2);
  v_down_payment  numeric(14,2);
  v_old_amount    numeric(14,2) := 0;
  v_old_paid      numeric(14,2) := 0;
  v_credit_limit  numeric(14,2);
  v_live_balance  numeric;
  v_projected     numeric;
  v_actor         text;
BEGIN
  IF NOT (public.is_manager() OR public.rep_has_permission('create_credit_invoice')) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF public.is_sales_rep() THEN
    IF NOT public.rep_can_write_for(
      NULLIF(p_invoice->>'rep_id', '')::uuid,
      NULLIF(p_invoice->>'customer_id', '')::uuid
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    p_invoice := jsonb_set(p_invoice, '{rep_id}', to_jsonb(public.get_current_rep_id()::text));
  END IF;

  v_customer_id := NULLIF(p_invoice->>'customer_id', '')::uuid;
  v_down_payment := COALESCE((p_invoice->>'paid')::numeric, 0);

  SELECT COALESCE(SUM((l->>'qty')::numeric * (l->>'unit_price')::numeric), 0)
  INTO v_new_amount
  FROM jsonb_array_elements(p_lines) l
  WHERE (l->>'product_id') IS NOT NULL AND (l->>'product_id') != ''
    AND (l->>'qty') IS NOT NULL AND (l->>'unit_price') IS NOT NULL;

  IF p_invoice->>'id' IS NOT NULL AND p_invoice->>'id' != '' THEN
    SELECT COALESCE(amount, 0), COALESCE(paid, 0)
    INTO v_old_amount, v_old_paid
    FROM public.credit_invoices
    WHERE id = (p_invoice->>'id')::uuid AND owner_id = v_owner_id;
  END IF;

  -- Projected balance includes the opening balance via v_customer_live_balances.
  -- For edits, replace the current invoice contribution rather than adding it twice.
  IF v_customer_id IS NOT NULL THEN
    SELECT credit_limit, live_balance
    INTO v_credit_limit, v_live_balance
    FROM public.v_customer_live_balances
    WHERE customer_id = v_customer_id AND owner_id = v_owner_id;

    v_projected := COALESCE(v_live_balance, 0)
      - COALESCE(v_old_amount, 0) + COALESCE(v_old_paid, 0)
      + COALESCE(v_new_amount, 0) - COALESCE(v_down_payment, 0);

    IF COALESCE(v_credit_limit, 0) > 0
       AND v_projected > v_credit_limit
       AND NOT (p_manager_override AND public.is_manager()) THEN
      RAISE EXCEPTION
        'الرصيد المتوقع بعد الفاتورة (%) يتجاوز حد الائتمان المسموح (%) للعميل. استخدم تجاوز المدير إذا لزم.',
        v_projected, v_credit_limit;
    END IF;
  END IF;

  SELECT allow_negative_stock INTO v_allow_neg
  FROM public.app_settings WHERE owner_id = v_owner_id;
  v_allow_neg := COALESCE(v_allow_neg, false);

  SELECT array_agg(DISTINCT (l->>'product_id')::uuid)
  INTO v_pids
  FROM jsonb_array_elements(p_lines) l
  WHERE (l->>'product_id') IS NOT NULL AND (l->>'product_id') != '';

  IF v_pids IS NOT NULL AND array_length(v_pids, 1) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = ANY(v_pids) AND p.owner_id IS DISTINCT FROM v_owner_id
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    PERFORM id FROM public.products
    WHERE id = ANY(v_pids) AND owner_id = v_owner_id
    ORDER BY id FOR UPDATE;
  END IF;

  IF p_invoice->>'id' IS NOT NULL AND p_invoice->>'id' != '' THEN
    v_invoice_id := (p_invoice->>'id')::uuid;

    IF public.is_sales_rep() AND NOT EXISTS (
      SELECT 1 FROM public.credit_invoices ci
      WHERE ci.id = v_invoice_id AND ci.owner_id = v_owner_id
        AND ci.rep_id = public.get_current_rep_id()
    ) THEN
      RAISE EXCEPTION 'forbidden';
    END IF;

    UPDATE public.credit_invoices SET
      date       = (p_invoice->>'date')::date,
      invoice_no = p_invoice->>'invoice_no',
      customer_id= NULLIF(p_invoice->>'customer_id','')::uuid,
      rep_id     = NULLIF(p_invoice->>'rep_id','')::uuid,
      item       = COALESCE(p_invoice->>'item', ''),
      due_date   = NULLIF(p_invoice->>'due_date','')::date,
      amount     = 0
    WHERE id = v_invoice_id AND owner_id = v_owner_id;

    INSERT INTO public.stock_movements
      (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
       reference_type, reference_id, notes, created_by)
    SELECT
      owner_id, product_id, 'adjustment', -1 * qty, unit_cost, unit_cost,
      'reversal', id,
      'تصحيح تعديل فاتورة آجلة ' || v_invoice_id::text,
      auth.uid()
    FROM public.stock_movements
    WHERE reference_type = 'credit_invoice'
      AND reference_id = v_invoice_id
      AND owner_id = v_owner_id
      AND movement_type = 'out';

    DELETE FROM public.invoice_lines
    WHERE invoice_type = 'credit' AND invoice_id = v_invoice_id AND owner_id = v_owner_id;

  ELSE
    INSERT INTO public.credit_invoices
      (owner_id, date, invoice_no, customer_id, rep_id, item, due_date, amount, paid)
    VALUES (
      v_owner_id,
      (p_invoice->>'date')::date,
      p_invoice->>'invoice_no',
      NULLIF(p_invoice->>'customer_id','')::uuid,
      NULLIF(p_invoice->>'rep_id','')::uuid,
      COALESCE(p_invoice->>'item', ''),
      NULLIF(p_invoice->>'due_date','')::date,
      0,
      COALESCE((p_invoice->>'paid')::numeric, 0)
    )
    RETURNING id INTO v_invoice_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_product_id := (v_line->>'product_id')::uuid;
    v_qty        := (v_line->>'qty')::numeric;
    v_unit_price := (v_line->>'unit_price')::numeric;

    v_on_hand := public.product_on_hand(v_owner_id, v_product_id);
    IF NOT v_allow_neg AND v_on_hand < v_qty THEN
      SELECT name_ar INTO v_product_name FROM public.products WHERE id = v_product_id;
      RAISE EXCEPTION 'الكمية المتاحة من "%" هي % فقط ولا تكفي لإتمام الفاتورة',
        COALESCE(v_product_name, v_product_id::text), v_on_hand;
    END IF;

    v_avg_cost := public.product_avg_cost(v_owner_id, v_product_id);

    INSERT INTO public.invoice_lines
      (owner_id, invoice_type, invoice_id, product_id, qty, unit_price, unit)
    VALUES (
      v_owner_id, 'credit', v_invoice_id, v_product_id, v_qty, v_unit_price,
      NULLIF(btrim(v_line->>'unit'), '')
    );

    INSERT INTO public.stock_movements
      (owner_id, product_id, movement_type, qty, unit_cost, avg_cost_snapshot,
       reference_type, reference_id, notes, created_by)
    VALUES (
      v_owner_id, v_product_id, 'out', -v_qty,
      v_unit_price, v_avg_cost,
      'credit_invoice', v_invoice_id,
      'فاتورة آجلة ' || (p_invoice->>'invoice_no'),
      auth.uid()
    );
  END LOOP;

  UPDATE public.credit_invoices
  SET amount = COALESCE((
    SELECT SUM(line_total)
    FROM public.invoice_lines
    WHERE invoice_type = 'credit' AND invoice_id = v_invoice_id
  ), 0)
  WHERE id = v_invoice_id
  RETURNING amount INTO v_amount;

  IF p_manager_override THEN
    SELECT COALESCE(email, 'مستخدم') INTO v_actor
    FROM auth.users WHERE id = auth.uid();
    v_actor := COALESCE(v_actor, 'مستخدم');

    INSERT INTO public.notifications (
      owner_id, recipient_user_id, category, severity, title, message, target_tab, target_id
    ) VALUES (
      v_owner_id, NULL, 'override', 'warning',
      'تجاوز حد الائتمان',
      format('تم حفظ فاتورة آجل %s بقيمة %s ج.م مع تجاوز حد الائتمان بواسطة %s.',
        COALESCE(p_invoice->>'invoice_no', '-'), COALESCE(v_amount, 0)::text, v_actor),
      'credit', v_invoice_id
    );
  END IF;

  RETURN v_invoice_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_credit_invoice(jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_credit_invoice(jsonb, jsonb, boolean) TO authenticated, service_role;
