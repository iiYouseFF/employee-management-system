-- Migration 0048: restore the customer opening balance as an amount owed by the customer.
--
-- Following the business clarification, a positive `customers.opening_balance` means
-- "this customer has to pay us this amount" (debit/مدين on the customer ledger),
-- which was the convention before 0047. This migration restores the original
-- `customer_statement()` opening CTE:
--
--   Running balance = Opening + SUM(debit - credit)
--
-- It also flips the sign of the one imported old-ERP value that was entered as
-- -71819.00 so the amount owed (71819.00) is preserved under the restored
-- convention. The UPDATE is guarded by exact id, owner and previous value, so it
-- is idempotent and cannot touch any other customer row.
--
-- Additive/idempotent: CREATE OR REPLACE for the function, a guarded UPDATE for
-- the single row. No applied migration is edited. No signature change means
-- generated types stay valid.
--
-- Rollback notes (run manually in a new migration, never edit this file):
--   - Recreate public.customer_statement from
--     0047_customer_opening_balance_credit.sql (restore the negated opening term).
--   - UPDATE public.customers SET opening_balance = -71819.00
--       WHERE id = '83a6dec7-fb21-4154-b9b2-4b47a723064a'
--         AND owner_id = '3a80520e-8243-4ac5-90dd-b21d7d067d48'
--         AND opening_balance = 71819.00;
--   - Restore the docs wording and UI labels if desired.

CREATE OR REPLACE FUNCTION public.customer_statement(
  p_customer_id uuid,
  p_from date DEFAULT '2000-01-01'::date,
  p_to date DEFAULT '2099-12-31'::date
)
RETURNS TABLE(
  row_no bigint, tx_date date, tx_type text, ref text, description text,
  debit numeric, credit numeric, balance numeric,
  invoice_id uuid, invoice_type text, payment_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH opening AS (
    SELECT COALESCE(c.opening_balance, 0)
         + COALESCE(SUM(CASE WHEN t.kind = 'invoice' THEN t.amount ELSE -t.amount END), 0) AS bal
    FROM public.customers c
    LEFT JOIN public.v_customer_transactions t
      ON t.customer_id = c.id
     AND t.owner_id = c.owner_id
     AND t.tx_date < p_from
    WHERE c.id = p_customer_id
      AND c.owner_id = public.current_owner_id()
    GROUP BY c.id, c.opening_balance
  ),
  period AS (
    SELECT
      t.id,
      t.tx_date,
      t.kind,
      t.ref,
      t.description,
      t.created_at,
      CASE WHEN t.kind = 'invoice' THEN t.amount ELSE 0 END AS debit,
      CASE WHEN t.kind <> 'invoice' THEN t.amount ELSE 0 END AS credit,
      t.invoice_id,
      t.invoice_type,
      t.payment_id
    FROM public.v_customer_transactions t
    WHERE t.customer_id = p_customer_id
      AND t.owner_id = public.current_owner_id()
      AND t.tx_date BETWEEN p_from AND p_to
  )
  SELECT * FROM (
    SELECT
      0::bigint AS row_no,
      CASE
        WHEN p_from = DATE '2000-01-01'
          THEN COALESCE(
            (SELECT c.created_at::date FROM public.customers c
             WHERE c.id = p_customer_id AND c.owner_id = public.current_owner_id()),
            p_from
          )
        ELSE p_from
      END AS tx_date,
      'opening'::text AS tx_type,
      NULL::text AS ref,
      'رصيد أول المدة'::text AS description,
      NULL::numeric AS debit,
      NULL::numeric AS credit,
      COALESCE((SELECT bal FROM opening), 0) AS balance,
      NULL::uuid AS invoice_id,
      NULL::text AS invoice_type,
      NULL::uuid AS payment_id
    UNION ALL
    SELECT
      row_number() OVER (ORDER BY tx_date, created_at, id) AS row_no,
      tx_date,
      kind AS tx_type,
      ref,
      description,
      debit,
      credit,
      COALESCE((SELECT bal FROM opening), 0)
        + SUM(debit - credit) OVER (ORDER BY tx_date, created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS balance,
      invoice_id,
      invoice_type,
      payment_id
    FROM period
  ) AS stmt
  WHERE (
    NOT public.is_sales_rep()
    OR (
      public.rep_has_permission('view_statement')
      AND public.rep_can_reference_customer(p_customer_id)
    )
  )
  ORDER BY row_no;
$function$;

UPDATE public.customers
   SET opening_balance = 71819.00
 WHERE id = '83a6dec7-fb21-4154-b9b2-4b47a723064a'::uuid
   AND owner_id = '3a80520e-8243-4ac5-90dd-b21d7d067d48'::uuid
   AND opening_balance = -71819.00;

REVOKE ALL ON FUNCTION public.customer_statement(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_statement(uuid, date, date) TO authenticated, service_role;
