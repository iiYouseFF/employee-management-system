-- 0052_add_customer_address.sql
-- Add an optional customer address (string) for display/contact context.
--
-- Additive/idempotent: safe to re-run. No existing data is rewritten.
--
-- Rollback notes (manual):
--   - ALTER TABLE public.customers DROP COLUMN IF EXISTS address;
--   - No dependent views/functions/policies reference this column.

BEGIN;

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS address text;

COMMIT;
