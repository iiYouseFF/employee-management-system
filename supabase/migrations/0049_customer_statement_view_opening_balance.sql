-- Migration 0049: include the customer opening balance in the current receivable.
--
-- The statements list (كشف أرصدة وحسابات العملاء المجمعة) reads
-- public.v_customer_statement, whose `remaining` column previously ignored
-- customers.opening_balance. A customer who only had an opening balance (e.g.
-- 71819.06 owed from the old ERP) therefore showed 0 and a "مسدد" badge.
--
-- `remaining` is now:
--   Opening balance + credit invoices - (payments + invoice down payments)
--
-- New credit invoices automatically increase this displayed balance through the
-- existing `credit_tot` aggregate; cash invoices stay paid-immediately. This is
-- the same convention as public.customer_statement() after 0048.
--
-- Additive/idempotent: CREATE OR REPLACE VIEW with the exact same column names,
-- order and types as 0007_fix_customer_statement_view.sql, and the same
-- `security_invoker = true` option. No schema/RLS/data change and no signature
-- change means generated types stay valid. No applied migration is edited.
--
-- Rollback notes (run manually in a new migration, never edit this file):
--   - Recreate public.v_customer_statement from
--     0007_fix_customer_statement_view.sql (drop the opening balance term from
--     the `remaining` expression). No data changes.

CREATE OR REPLACE VIEW public.v_customer_statement WITH (security_invoker = true) AS
select
  c.id as customer_id,
  c.name as customer,
  c.phone,
  c.owner_id,
  coalesce(cash.cash_tot, 0) as cash_tot,
  coalesce(credit.credit_tot, 0) as credit_tot,
  coalesce(pay.pay_tot, 0) + coalesce(credit.paid_tot, 0) as pay_tot,
  coalesce(c.opening_balance, 0)
    + coalesce(credit.credit_tot, 0)
    - (coalesce(pay.pay_tot, 0) + coalesce(credit.paid_tot, 0)) as remaining,
  rp.reps as reps_list
from customers c
left join (
  select customer_id, sum(amount) as cash_tot
  from cash_invoices
  where customer_id is not null
  group by customer_id
) cash on cash.customer_id = c.id
left join (
  select customer_id, sum(amount) as credit_tot, sum(paid) as paid_tot
  from credit_invoices
  where customer_id is not null
  group by customer_id
) credit on credit.customer_id = c.id
left join (
  select customer_id, sum(amount) as pay_tot
  from payments
  where customer_id is not null
  group by customer_id
) pay on pay.customer_id = c.id
left join (
  select customer_id, string_agg(distinct name, '، ') as reps
  from (
    select ci.customer_id, r.name
    from cash_invoices ci
    join reps r on r.id = ci.rep_id
    union all
    select ci.customer_id, r.name
    from credit_invoices ci
    join reps r on r.id = ci.rep_id
    union all
    select p.customer_id, r.name
    from payments p
    join reps r on r.id = p.rep_id
  ) all_reps
  group by customer_id
) rp on rp.customer_id = c.id;
