-- 0067_kpi_route_cogs_and_platform_audit_prep.sql
-- Fixes KPI COGS for marketplace route lifecycle movements and documents
-- the Phase-1 data audit required before the 0068 workflow rollout.
--
-- What changes:
--   1. Recreates public.kpi_summary(date, date) from
--      0057_invoice_discounts_and_cartona_view.sql and extends COGS to include
--      marketplace route movements:
--        - route_dispatch counts as COGS (goods left warehouse on a truck)
--        - route_return reduces COGS (undelivered goods came back)
--      Net route COGS = -SUM(sm.qty * cost) across signed route movements
--      (route_dispatch qty < 0 ⇒ positive COGS; route_return qty > 0 ⇒ credit;
--      a negative route_return reconciliation delta ⇒ additional COGS), valued
--      at COALESCE(avg_cost_snapshot, unit_cost, 0). Route movements are scoped
--      to marketplace_orders that reached 'posted' and attributed to the
--      revenue period by COALESCE(outcome_at, posted_at)::date — the same date
--      accountant_post_custody_orders() uses for the generated invoice — so
--      revenue and COGS land in the same KPI period.
--   2. Leaves the existing invoice/out COGS logic intact (cash/credit invoice
--      stock movements + salable sales-return credit). No tables/views/RPCs
--      other than kpi_summary are changed.
--
-- Additive & idempotent: CREATE OR REPLACE FUNCTION only. No data rewrite.
-- Does NOT add 0068 workflow tables.
--
-- Rollback notes (manual, in a NEW migration; never edit this file):
--   Recreate public.kpi_summary(date, date) from
--   0057_invoice_discounts_and_cartona_view.sql.
--   COGS will revert to invoice/out movements only.
BEGIN;

CREATE OR REPLACE FUNCTION public.kpi_summary(
  p_from date DEFAULT (date_trunc('month', CURRENT_DATE::timestamp with time zone))::date,
  p_to date DEFAULT CURRENT_DATE
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_owner_id            uuid := public.get_manager_id();
  v_income              numeric;
  v_outcome             numeric;
  v_cash_sales          numeric;
  v_credit_sales        numeric;
  v_receivables         numeric;
  v_payables            numeric;
  v_dso                 numeric;
  v_days                int;
  v_avg_coll            numeric;
  v_rate_30             numeric;
  v_cogs                numeric;
  v_gross_margin        numeric;
  v_returns_cash        numeric;
  v_returns_credit      numeric;
  v_purchase_ret_cash   numeric;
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
      THEN GREATEST(0, (SELECT SUM(line_total) FROM public.invoice_lines il
                        WHERE il.invoice_type='cash' AND il.invoice_id=ci.id AND il.owner_id=v_owner_id) - COALESCE(ci.discount_amount, 0))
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
      THEN GREATEST(0, (SELECT SUM(line_total) FROM public.invoice_lines il
                        WHERE il.invoice_type='credit' AND il.invoice_id=cr.id AND il.owner_id=v_owner_id) - COALESCE(cr.discount_amount, 0))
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

  v_outcome := v_outcome + COALESCE((
    SELECT SUM(amount)
    FROM public.expenses
    WHERE owner_id = v_owner_id AND date BETWEEN p_from AND p_to
  ), 0);

  v_outcome := v_outcome - v_purchase_ret_cash;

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

  -- COGS: direct invoice stock movements (out) + net marketplace route movements.
  -- Route dispatch qty is negative (goods left warehouse ⇒ positive COGS);
  -- route_return qty is signed (+ for returned goods ⇒ COGS credit, − when an
  -- edited outcome sends previously returned goods back out ⇒ extra COGS).
  -- Route movements are attributed to COALESCE(outcome_at, posted_at)::date,
  -- the same date accountant_post_custody_orders() assigns to the posted
  -- invoice, so revenue and COGS align. Pre-posting route movements do not
  -- affect COGS (and no marketplace order is posted yet as of 0067).
  SELECT COALESCE(SUM(ABS(sm.qty) * COALESCE(sm.avg_cost_snapshot, sm.unit_cost, 0)), 0)
  INTO v_cogs
  FROM public.stock_movements sm
  WHERE sm.owner_id = v_owner_id
    AND sm.movement_type = 'out'
    AND sm.created_at::date BETWEEN p_from AND p_to
    AND sm.reference_type IN ('cash_invoice','credit_invoice');

  v_cogs := v_cogs + COALESCE((
    SELECT SUM(-sm.qty * COALESCE(sm.avg_cost_snapshot, sm.unit_cost, 0))
    FROM public.stock_movements sm
    JOIN public.marketplace_orders mo
      ON mo.id = sm.reference_id
     AND mo.owner_id = sm.owner_id
    WHERE sm.owner_id = v_owner_id
      AND sm.reference_type = 'marketplace_order'
      AND sm.movement_type IN ('route_dispatch', 'route_return')
      AND mo.stage = 'posted'
      AND COALESCE(mo.outcome_at, mo.posted_at)::date BETWEEN p_from AND p_to
  ), 0);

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
    'income',                 v_income,
    'outcome',                v_outcome,
    'net_profit',             v_income - v_outcome,
    'cash_sales',             v_cash_sales,
    'credit_sales',           v_credit_sales,
    'returns_total',          v_returns_cash + v_returns_credit,
    'purchase_returns_total', v_purchase_ret_cash + v_purchase_ret_credit,
    'receivables',            v_receivables,
    'payables',               v_payables,
    'dso',                    v_dso,
    'avg_collection_days',    v_avg_coll,
    'collection_rate_30d',    v_rate_30,
    'cogs',                   v_cogs,
    'gross_margin',           v_gross_margin
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.kpi_summary(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_summary(date, date) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────────────────────
-- Phase-1 READ-ONLY DATA AUDIT (commented out; no rows are mutated by 0067).
-- Run manually against the live database before approving 0068 and before any
-- decision to void/reassign the stuck orders, retag mismatched channels, or
-- correct the extreme-discount invoices.
--
-- A. Unposted marketplace orders (incl. 5 Cartona cash orders totalling
--    54,327.99 EGP with NULL rep_id) + matching final cash invoices:
--
-- SELECT mo.id, mo.source_app, mo.external_order_id, mo.order_date,
--        mo.invoice_type, mo.stage, mo.total_amount, mo.discount_amount,
--        mo.driver_cash_amount, mo.app_settled_amount, mo.customer_id,
--        c.name AS customer_name, c.platform AS customer_platform,
--        mo.rep_id, mo.assigned_at, mo.shipped_at,
--        ci.id AS cash_invoice_id, ci.invoice_no, ci.date, ci.amount,
--        ci.status, ci.source_app, ci.external_order_id, ci.discount_amount
-- FROM public.marketplace_orders mo
-- LEFT JOIN public.customers c ON c.id = mo.customer_id
-- LEFT JOIN public.cash_invoices ci
--   ON ci.owner_id = mo.owner_id
--  AND ci.source_app = mo.source_app
--  AND ci.external_order_id = mo.external_order_id
-- WHERE mo.stage <> 'posted'
-- ORDER BY mo.order_date, mo.external_order_id;
--
-- B. Channel / platform mismatches (treat invoices.source_app as the reporting
--    source of truth; do NOT auto-retag or force a 1:1 lock with customers.platform):
--
-- SELECT 'platform_customer__null_source__cash' AS bucket, count(*) AS n,
--        sum(ci.amount) AS total_amount, sum(COALESCE(ci.discount_amount, 0)) AS total_discount
-- FROM public.cash_invoices ci JOIN public.customers c ON c.id = ci.customer_id
-- WHERE c.platform IN ('cartona', 'maxab') AND ci.source_app IS NULL
-- UNION ALL
-- SELECT 'platform_customer__null_source__credit', count(*), sum(cr.amount), sum(COALESCE(cr.discount_amount, 0))
-- FROM public.credit_invoices cr JOIN public.customers c ON c.id = cr.customer_id
-- WHERE c.platform IN ('cartona', 'maxab') AND cr.source_app IS NULL
-- UNION ALL
-- SELECT 'regular_customer__cartona_source__cash', count(*), sum(ci.amount), sum(COALESCE(ci.discount_amount, 0))
-- FROM public.cash_invoices ci LEFT JOIN public.customers c ON c.id = ci.customer_id
-- WHERE ci.source_app = 'cartona' AND COALESCE(c.platform, '') NOT IN ('cartona', 'maxab')
-- UNION ALL
-- SELECT 'maxab_customer__cartona_source__cash', count(*), sum(ci.amount), sum(COALESCE(ci.discount_amount, 0))
-- FROM public.cash_invoices ci JOIN public.customers c ON c.id = ci.customer_id
-- WHERE ci.source_app = 'cartona' AND c.platform = 'maxab';
--
-- C. Extreme-discount invoices CARTONA-573310976971 (100%) and
--    CARTONA-758349386971 (82%): header totals, discount, source metadata,
--    customer platform, and line items:
--
-- SELECT ci.id, ci.date, ci.invoice_no, ci.customer_id, ci.rep_id, ci.amount,
--        ci.discount_amount, ci.source_app, ci.external_order_id, ci.notes,
--        ci.status, c.name AS customer_name, c.platform AS customer_platform,
--        (SELECT COALESCE(sum(il.line_total), 0) FROM public.invoice_lines il
--          WHERE il.invoice_id = ci.id AND il.invoice_type = 'cash') AS lines_total,
--        (SELECT json_agg(json_build_object('product_id', il.product_id, 'qty', il.qty,
--                'unit_price', il.unit_price, 'line_total', il.line_total,
--                'sold_unit_type', il.sold_unit_type, 'base_qty', il.base_qty) ORDER BY il.id)
--           FROM public.invoice_lines il
--          WHERE il.invoice_id = ci.id AND il.invoice_type = 'cash') AS lines,
--        mo.stage AS marketplace_stage, mo.total_amount AS marketplace_total_amount
-- FROM public.cash_invoices ci
-- LEFT JOIN public.customers c ON c.id = ci.customer_id
-- LEFT JOIN public.marketplace_orders mo
--   ON mo.owner_id = ci.owner_id AND mo.source_app = ci.source_app
--  AND mo.external_order_id = ci.external_order_id
-- WHERE ci.invoice_no IN ('CARTONA-573310976971', 'CARTONA-758349386971');

