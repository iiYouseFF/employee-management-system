-- Migration 0051: fix credit-limit lookup in save_credit_invoice.
-- 0050 created v_customer_live_balances without credit_limit column but
-- save_credit_invoice selected it. This additive fix appends credit_limit at
-- the end (preserving existing column order) so dependents are not broken.
--
-- Rollback: recreate v_customer_live_balances from 0050.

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
  )::numeric(14,2) AS live_balance,
  COALESCE(c.credit_limit, 0)::numeric(14,2) AS credit_limit
FROM public.customers c
LEFT JOIN customer_payments p ON p.customer_id = c.id
LEFT JOIN credit_totals ct ON ct.customer_id = c.id
LEFT JOIN return_totals rt ON rt.customer_id = c.id;

REVOKE ALL ON public.v_customer_live_balances FROM PUBLIC, anon;
GRANT SELECT ON public.v_customer_live_balances TO authenticated, service_role;
