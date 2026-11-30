-- Migration 0046: add the direct-calling permission to reps.
--
-- Adds `call_customers` to the default `public.reps.permissions` jsonb object and
-- backfills existing reps who do not yet have the key. The key is additive: every
-- other permission value is left untouched. This is a UI-facing capability (the
-- tappable tel: links in the customers mobile view), not an RLS/security boundary,
-- so no policies, functions or schema columns change.
--
-- Rollback notes (run in a new migration / manually, never edit this file):
--   ALTER TABLE public.reps ALTER COLUMN permissions SET DEFAULT '{
--     "view_customers": true, "view_cash": true, "view_credit": true,
--     "view_overdue": true, "view_payments": true, "view_statement": true,
--     "view_returns": true, "view_products": true, "view_inventory": false,
--     "view_monthly": false, "create_cash_invoice": false,
--     "create_credit_invoice": false, "record_payment": false,
--     "create_return": false, "export_print": true
--   }'::jsonb;
--   UPDATE public.reps
--      SET permissions = permissions - 'call_customers'
--    WHERE permissions ? 'call_customers';
-- The UPDATE removes the granted state; omit it if you only want to restore the default.

ALTER TABLE public.reps
  ALTER COLUMN permissions SET DEFAULT '{
    "view_customers": true,
    "view_cash": true,
    "view_credit": true,
    "view_overdue": true,
    "view_payments": true,
    "view_statement": true,
    "view_returns": true,
    "view_products": true,
    "view_inventory": false,
    "view_monthly": false,
    "create_cash_invoice": false,
    "create_credit_invoice": false,
    "record_payment": false,
    "create_return": false,
    "export_print": true,
    "call_customers": true
  }'::jsonb;

UPDATE public.reps
   SET permissions = jsonb_set(permissions, '{call_customers}', 'true'::jsonb, true)
 WHERE NOT (permissions ? 'call_customers');
