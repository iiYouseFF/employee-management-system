# Known Issues & Architecture Review Notes

> Produced during the architecture review / cleanup. These are **findings and recommendations**,
> not changes applied to already-run migrations or live data. Items are ordered by priority.

## 1. Database defects (fix in a NEW additive migration — `0066_…` or later, never edit applied files)

**Status (2026-12-28):** migrations through `0068_seven_stage_wave_trip_handover_workflow` are applied on the
remote project (`pswyzpadnicjwdqgwwtd`). The four lifecycle SQL files were restored to the repo as
`0062`–`0065` (originally authored as `0059`–`0062` and applied remotely on 2026-12-12 under
`six_stage_*` names; they are additive/idempotent, so no remote re-apply is needed). The five duplicate
unposted Cartona orders from 2026-12-12 (`139222007971`, `156794496971`, `234911496971`, `27941107971`,
`474619607971`) were removed by `0068` (scoped by matching confirmed final cash invoices); their
`route_dispatch` stock movements were also deleted so stock is not double-deducted. `0059` added 10
employee profile columns to `public.employees`, count-based `has_sahra` (`سهرات`) to
`public.attendance_logs`, the per-employee `public.employee_payroll_payouts` table with RLS + audit
trigger, `public.monthly_payroll_summary_v2(int, int)` (count-based سهرات + paid status), and atomic
`public.settle_monthly_payroll(int, int, date, text, text)`. `0060` explicitly revoked `anon` EXECUTE
privileges on all three payroll RPCs (`monthly_payroll_summary`, `monthly_payroll_summary_v2`,
`settle_monthly_payroll`). `0061` updated `monthly_payroll_summary_v2` to count unlogged Fridays
(within active employment bounds up to `current_date`) as present days without double-counting logged
Fridays. `0066` added `customers.platform` (`cartona` / `maxab` / NULL), tagged 178 Cartona + 11 MaxAB
customers and detached all customers from the deleted pseudo-reps `كرتونه`/`مكسب`/`بدون`,
cleared restricted invoice/payment `rep_id` references, deleted those three `reps` and `employees`
rows (cascading 10 `attendance_logs` rows; `employee_adjustments` also has `ON DELETE CASCADE` but had
0 rows for those three employees), and set `app_settings.tab_names.cartona` to `مبيعات المنصات`.
Verified that only the intended tenant held those rep/employee names; future name-based data-fix
migrations should scope by `owner_id`. `0067_kpi_route_cogs_and_platform_audit_prep.sql` is applied
on the remote project (recreates `kpi_summary()` with net marketplace route COGS; see below).
`0068_seven_stage_wave_trip_handover_workflow.sql` is applied: 7-stage lifecycle (`confirming`…
`posted` + `cancelled`), pick waves / delivery trips / cash handovers tables + RLS, audit triggers on
marketplace/custody/wave/trip/handover tables, manager-only `SECURITY DEFINER` RPCs (confirm/cancel/
delete/call/wave/trip/handover + updated loading/delivery/outcome/posting), and the scoped duplicate
cleanup above. **The next free remote number is `0069`.**

### `0068` follow-up (deferred to `0069`, migration track)

- `public.validate_marketplace_employee(uuid, uuid)` (created in `0068`) is `SECURITY DEFINER` and
  granted `EXECUTE` to `authenticated` without a `public.is_manager()` guard, so any signed-in user
  can distinguish valid `(owner_id, employee_id)` pairs from invalid ones by the raised error.
  Fix in `0069` by adding a manager guard (or narrowing EXECUTE to trusted definer contexts / making
  it `SECURITY INVOKER`); never edit applied `0068`.

**Status (2026-12-02):** migrations through `0051_fix_credit_limit_lookup` are applied on the
remote project. The local `0038_hr_attendance_loans_payroll.sql` file remains on disk but is now
recorded as applied in remote migration history (see `0043`), so its backfill must not be run.
`0039` added manager-only supplier purchase returns with stock movements, ledger/KPI/cashflow
integration and fixed the `kpi_summary()` expense-date defect below.
`0037` added the notifications table/RLS, live operational-alerts RPC, rep-activity
triggers, the `save_credit_invoice()` override flag, and the effective 10-unit low-stock threshold.
`0031` added the 15-day credit due-date trigger and the
`unpaid_credit_invoices_list()` RPC; `0032` corrected the report's rep attribution and due-date
trigger behavior; `0033` fixed sales-rep visibility of invoice lines for assigned customers;
`0034` added the granular per-rep permission flags, RLS guards and helper RPCs; `0035` hardened
that implementation (statement isolation, ACLs, reference validation and `search_path`);
`0036` closed the legacy stock RPC bypass. `0040` hardened the supplier-return functions, ledger view and
statement ACLs (details below). `0041` added invoice-line units. `0042` performed the one-way production
data reset described below. `0043` fixed the expenses audit trigger and repaired the `0038` history
entry. `0044` re-applied the products catalog import after the reset, `0045` seeded the customers
from `seed/customers_clean.xlsx`, `0046` added the rep `call_customers` permission; `0047`
temporarily inverted the customer opening balance before `0048` restored the receivable
convention; `0049` included that opening balance in the statements-list current receivable.
`0050` unified the live receivable as `opening + confirmed credit invoices - down payments - all payments - credit-balance returns`, added `customers.credit_limit`, added `v_customer_live_balances`, made `v_credit_invoices`/`v_customer_statement`/`kpi_summary`/`receivables_aging` use that canonical balance, and added projected-balance credit-limit validation in `save_credit_invoice()`. `0051` fixed `v_customer_live_balances` to append `credit_limit` at the end (0050 accidentally omitted it, breaking the new validation lookup), and `0051_product_packaging_units` added multi-unit packaging (`sold_unit_type`, `unit_label`, `conversion_factor`, `base_qty`) to invoice/supplier/purchase lines and the invoice RPCs. `0052` added the customer address, `0053` hardened the supplier-purchase edit delta check, `0054` added the marketplace import columns, `0055` restored the packaging-aware invoice RPCs that `0054` had overwritten, `0056` added 25 missing supplier catalog products to `public.products`, `0057` renamed the 240 matched products to match the supplier CSV names (splitting `0106-0100` for Pepsi Star 355ml and assigning `0136-0002` to the tissue product), and `0058` replaced phone/fake-email auth with internal usernames (drops `get_email_by_phone()`, adds `reps.username`/`user_roles.username`/`is_active` + `auth_events`). Followed by the HR migrations `0059`–`0061` and the lifecycle parity files `0062`–`0065`; see the status at the top of this section.

### Six-stage lifecycle follow-ups (deferred to a new approved migration `0066_…`)

Two final-review majors were deliberately **not** folded into the lifecycle hardening because they
redefine global valuation/reporting for every product (migration track, plan checkpoint required):
- `product_avg_cost` / `product_stock_summary_v3` average `unit_cost` over all `qty > 0`
  movements. Restricting the average to `movement_type = 'in'` (purchases) would stop any
  non-purchase positive movement with a selling-price `unit_cost` from inflating avg cost.
  The lifecycle hardening already makes route returns store avg cost, so this is now a consistency
  hardening, not a marketplace blocker. Assess impact on manual `adjustment` movements first.
- ~~KPI COGS counts only `movement_type = 'out'` invoice references, so marketplace
  (`route_*`) deliveries post revenue with zero COGS.~~ **Fixed in
  `0067_kpi_route_cogs_and_platform_audit_prep.sql` (applied):** `kpi_summary`
  now adds signed net route movements (`-SUM(sm.qty * cost)` across `route_dispatch` and
  `route_return` valued at `COALESCE(avg_cost_snapshot, unit_cost, 0)`) for
  `marketplace_order` references on `stage = 'posted'`, attributed to
  `COALESCE(outcome_at, posted_at)::date` — the invoice date used by posting — so revenue
  and COGS share the KPI period. No backfill is needed while no marketplace order is
  posted. The other two
  follow-ups below remain open.
- `rep_custody_entries.amount` has `CHECK (amount > 0)`, so manual `adjustment` entries can only
  increase a rep's custody balance, never reduce it. The board counts `adjustment` as `cash_in`.
  If downward manual corrections are needed, add an additive migration relaxing the check and
  make the balance sign-aware (or introduce a separate `adjustment_out` entry type).

### Marketplace import + packaging RPC restore (`0054` → `0055`, applied 2026-12-05)

`0054_external_marketplace_import.sql` added `product_external_aliases`, `source_app`/`external_order_id` on both invoice tables, partial unique indexes on `(owner_id, source_app, external_order_id)`, and recreated `save_cash_invoice`/`save_credit_invoice`. It rebuilt those functions from the **pre-`0051`** bodies, silently dropping `resolve_line_packaging()`, `sold_unit_type`/`unit_label`/`conversion_factor`/`base_qty` persistence, base-unit ATP/on-hand checks, the zero-quantity guard and base-qty stock movements. The live data impact was zero only because no product was marked as packaged yet.

`0055_restore_packaging_invoice_rpcs.sql` recreates both RPCs from the `0051` packaging bodies **and** keeps `source_app`/`external_order_id` (signatures unchanged). On invoice edits it preserves the existing provenance when the caller omits those keys (`COALESCE(NULLIF(new,''), existing)`), so editing an imported invoice no longer wipes its duplicate guard. It also adds `source_app` domain CHECKs on both invoice tables and a read-only rep `SELECT` policy on `product_external_aliases` (writes stay manager-only). Live verification: both functions contain the packaging and external-field branches, preserve provenance on UPDATE, the two CHECK constraints exist, and the rep policy is present.

**Migration filename note:** both applied migrations use the `0031_` prefix locally
(`0031_unpaid_overdue_invoices.sql` and `0031_product_customer_breakdown_fix.sql`); the remote
tracks them under distinct timestamp versions. They are applied files and must not be renamed;
use `0058_` or later for the next remote migration. Never force-apply the local `0038` file after
the `0042` reset; its history row now records it as applied. The products import file also uses
the `0042_` prefix; see the duplicate-version hazard below.

### Production data reset (`0042`, applied 2026-11-29)

One-way data fix requested before real-life use. Kept untouched: `auth.users`, `user_roles`, `reps`,
`app_settings`, `suppliers`, `supplier_purchases`, `supplier_payments`. Deleted: every other business
row and all logs (`audit_logs`, `notifications`). Per explicit instruction, `supplier_purchase_lines`
were deleted while the purchase/payment headers survive — item-level detail of old purchases is gone,
but supplier balances are preserved. No schema changes were made, so generated types are unchanged.
There is no SQL rollback; recovery requires an external backup/PITR. A pre-reset row-count/MD5
fingerprint was saved locally before applying (verification only, not restorable).

Review follow-ups from `0042`:
- ~~The `expenses` audit-trigger defect remains open.~~ **Resolved by `0043`** — the reset succeeded
  because `expenses` was empty, but a later re-run would have failed on `OLD.title`. Verified with a
  rolled-back INSERT/UPDATE/DELETE test after the fix.
- ~~Do not apply the pending local `0038`.~~ **History repaired by `0043`**: a row
  (`version = 20261127150000`, `name = 0038_hr_attendance_loans_payroll`) was inserted into
  `supabase_migrations.schema_migrations` without running the backfill, so the retained reps (4 rows)
  do not re-seed employees. The local file still exists; force-applying it would undo the HR reset.
- Retained `supplier_purchases` headers have no line detail; treat their totals as immutable unless
  line items are re-entered, since later edits recalculate totals from new lines.

### Expenses audit trigger fix & history repair (`0043`, applied 2026-11-29)

Recreated `public.fn_audit_log_trigger()` with the three `expenses` branches using `description`
instead of the non-existent `title` column; no signature, grant or other behavior changed. Also
inserted a `0038_hr_attendance_loans_payroll` row into `supabase_migrations.schema_migrations`
(`version = 20261127150000`, `created_by = migration-repair`) so the pending local file is recorded
as applied without executing its employee backfill. The `0038` HR tables/objects were already
present remotely (confirmed by `0042` successfully deleting from them), so recording the version
does not skip any missing schema. Supplier rows and balances were not modified. No schema change,
so generated types remain unchanged.

### Products catalog import (`0042`/`0044`, applied 2026-11-29)

Imported `seed/products_import.xlsx` (sheet `products`, 883 data rows) for manager
`yousefamr.dev@gmail.com` (`3a80520e-8243-4ac5-90dd-b21d7d067d48`) after the `0042` reset had
already emptied `products` and `product_categories`. Both inserts use idempotent guards on
`(owner_id, sku)` and `(owner_id, name)`; there is no schema or RLS change, so generated types are
unchanged. Live verification: 883 products, 883 distinct SKUs, 38 categories, 3 uncategorized rows,
and all prices `0.00` (confirmed intentional — selling prices can be filled in the UI later).
Three source rows have very short Arabic names (`عص`, `ط`, `س`) with clarifying English names and
were left exactly as in the source sheet. There is no DB-level unique constraint on
`products(owner_id, sku)`, so the guards protect sequential re-runs but not concurrent ones; add
one in a future migration if duplicate SKUs become a real risk.

**Duplicate-version hazard:** the applied local file `0042_import_products_catalog.sql` shares its
version prefix with `0042_production_data_reset.sql`. Remote history applied them under distinct
timestamps in the safe order (reset → `0043` → import → `0044`), but a fresh replay ordered by
filename would run the import before the reset and lose the catalog. `0044_replay_safe_products_import.sql`
re-applies the same idempotent import after the reset, so replayed environments end with the same
883 products and 38 categories. Neither applied file was edited or renamed.

**Same hazard, `0051`:** `0051_fix_credit_limit_lookup.sql` and
`0051_product_packaging_units.sql` share a prefix but are independent fixes applied under distinct
remote timestamps, so ordering between them is not guaranteed on a fresh replay (the packaging
migration recreates the invoice RPCs, the lookup fix recreates a view). `0055` rebuilds both RPCs
from the `0051` packaging body, so a replay that runs the RPC-related files in any order still lands
on the packaging-aware functions; keep that in mind when adding further RPC overrides and never
assume one `0051_` file implies the other. Do not rename applied files.
Rollback: `seed/rollback_0042_import_products.sql` deletes the imported SKUs and category names in
one transaction; do not run it after creating new products or categories with those same values.

### Customers import (`0045`, applied 2026-11-30)

Seeded `public.customers` with the 163 unique names from `seed/customers_clean.xlsx`
(sheet `customers_import`) for manager `yousefamr.dev@gmail.com`
(`3a80520e-8243-4ac5-90dd-b21d7d067d48`). The source has no phone numbers, balances or sales reps,
so all rows use the documented placeholder phone `غير متوفر`, `opening_balance = 0.00`, and NULL
`representative_id` / `representative_name`. The migration is idempotent via the existing
`(owner_id, name)` unique key; no schema, RLS or function changes were made, so generated types are
unchanged. Live verification: 163 rows, 163 distinct names, 163 placeholder phones, 0 non-zero
balances, 0 assigned reps, 0 rows for other owners, and an MD5 of the sorted name set matching the
source exactly (`d75280e2d7615cb904923d5f04ccf156`). Re-running the migration body inserted 0 rows
and left the count at 163.

The `غير متوفر` phone is the placeholder explicitly specified by the workbook's README; it differs
from the UI/legacy fallback `غير مسجل` and should be replaced with real numbers in the customers UI.
No DB-level check enforces either wording — only a non-blank phone (`0022`).

Rollback: `seed/rollback_0045_seed_customers.sql` deletes those exact names for this owner only,
and only while they still carry the original placeholder phone, zero balance and no assigned rep.
Rows skipped by the migration's `ON CONFLICT` guard, and seeded rows later edited, are preserved.
Because invoices/payments reference customers with `ON DELETE RESTRICT`, one matching customer with
transactions aborts the entire rollback; resolve those references before running it.

### Rep direct-call permission (`0046`, applied 2026-11-30)

Added `call_customers: true` as the 16th key in the default `public.reps.permissions` jsonb object and
additively backfilled existing reps missing that key. No RLS policy, function or structural
column/type change was made — only the column default and row data changed. This is a UI-facing
capability (tappable `tel:` links in the customers mobile card view), not a database security
boundary. Live verification: 4 reps before the migration all lacked the key; after applying it all 4
had the full 16-key object with `call_customers = true`. Current state is 4/4 with the key present,
3 allowed and 1 explicitly denied — the UI honors the denied rep. Generated types are unchanged.

Rollback: restore the 15-key default documented in `supabase/migrations/0046_rep_direct_call_permission.sql`.
Deleting the key with `permissions - 'call_customers'` is **not sufficient by itself**: the frontend
normalizer falls back to the default (`true`) for a missing `call_customers`, so tappable links would
remain enabled. To fully revert, also revert the `call_customers` key/group/default in
`src/features/reps/repPermissions.ts` and have clients refresh, or set the key to `false` for all
reps instead of deleting it. Do not edit the applied migration file itself.

### Customer opening balance convention (`0047` → `0048`, applied 2026-12-01)

`0047` briefly negated the stored `customers.opening_balance` in `public.customer_statement()`.
Business clarification reversed that: the opening balance is the amount the **customer has to pay
us** (receivable/debit on their ledger), usually carried over from the old ERP, so a positive value
must *increase* the running balance. Applied `0048` restores the pre-`0047` opening CTE
(`Opening + SUM(debit - credit)`). Nothing else changed: signature, return shape, opening-row date,
tenant/rep scope guards, `SECURITY DEFINER`, `search_path = public, pg_temp`, and grants are intact.

Only one customer has a non-zero value. The audit trail shows the manager set `FLAIR`
(`83a6dec7-fb21-4154-b9b2-4b47a723064a`) to `+71819.06` in the UI at 13:11:59 UTC, after an earlier
`-71819.00` state; `0048`'s guarded UPDATE (matching only `-71819.00`) therefore affected **zero
rows**. Live verification: stored `71819.06` → statement opening balance `71819.06`. No other
customer row was touched and the migration rewrote no data. There is no live SQL outside
`customer_statement()` that uses customer `opening_balance` — KPI, receivables and payables RPCs
derive from invoices/payments/supplier balances — so those were not touched (historical migrations
and the seed rollback script still reference the column). Supplier opening balances keep their
existing convention; `v_customer_statement` has no separate opening-balance column (its `remaining`
includes it after `0049`). No signature change, so generated types were not regenerated. `EXECUTE` remains `authenticated`/`service_role` only
(anon/PUBLIC revoked), and migration history records `0047` then `0048`.

Rollback: recreate `public.customer_statement` from `0047_customer_opening_balance_credit.sql`
(negated opening term). Do not edit the applied migration files themselves.

### Statements-list balance includes opening balance (`0049`, applied 2026-12-01)

`public.v_customer_statement` is the source for the `كشف أرصدة وحسابات العملاء المجمعة` list and its
`إجمالي الرصيد المتبقي` KPI. Its `remaining` column previously computed only
`credit_tot − (pay_tot + paid_tot)`, so a customer with just an opening balance showed `0` and a
`مسدد` badge. `0049` recreates the view with the same nine columns, order, types and
`security_invoker = true`, changing only `remaining` to:

`COALESCE(c.opening_balance, 0) + credit_tot − (pay_tot + paid_tot)`

Live verification: FLAIR (`83a6dec7-fb21-4154-b9b2-4b47a723064a`) went from `remaining = 0` to
`71819.06`, matching `customer_statement()`. New credit invoices raise `remaining` automatically
via the existing `credit_tot` aggregate; cash invoices remain paid-immediately and do not affect it.
No schema, RLS or data change; generated types were not regenerated. Note that the historical
comment in applied `0008_allocate_unlinked_payments.sql` claiming `sum(v_credit_invoices.remaining)`
matches this view's `remaining` no longer holds — the two now differ by the total customer opening
balance, which is intended.

Rollback: recreate `public.v_customer_statement` from
`0007_fix_customer_statement_view.sql` (drop the opening balance term from `remaining`). Do not
edit the applied migration file itself.

### Supplier purchase returns hardening (`0040`, applied 2026-11-28)

Applied migration `0040_purchase_returns_hardening.sql` closes the two blocking findings from the
post-`0039` review; no applied file was edited:

- **Double stock reversal (blocking).** Both `save_supplier_return(jsonb, jsonb)` and
  `delete_supplier_return(uuid)` now skip an original `supplier_return` stock movement when a
  `reversal` row already references it. Repeated edits/deletes no longer inflate `products.on_hand`.
  Both functions lock the return header and all touched products in a consistent order.
- **Ledger/view isolation (blocking).** `v_supplier_transactions` has `security_invoker = true`
  restored; `supplier_statement(uuid, date, date)` now requires `public.is_manager()` and filters
  `s.owner_id = public.get_manager_id()` in both CTEs, so rep/cross-tenant callers see no transaction
  rows (only the zero-balance opening placeholder, with null debit/credit/reference).
- **Direct DML.** `authenticated` has only `SELECT` on `supplier_returns`/`supplier_return_lines`;
  `INSERT`/`UPDATE`/`DELETE` and all `anon` privileges were revoked, forcing writes through the
  guarded RPCs. EXECUTE on the touched RPCs remains `authenticated`-only.
- **Frontend nit.** The return quantity input now uses `step="0.0001"` instead of `step="any"` to
  match the DB's 4-decimal quantity precision.

Verified remotely: view `reloptions = ["security_invoker=true"]`; both reversal guards present in
the RPC bodies; manager/tenant filters present in `supplier_statement()`; ACLs as above; migrations
ordered `0039 → 0040`. A rolled-back live transaction exercised create → edit → edit → delete with
quantities 1 → 2 → 3 → deleted: on-hand moved 13 → 12 → 11 → 10 → 13, exactly three reversal rows
were written, and all return lines were removed. As `authenticated`, direct `DELETE` on
`supplier_returns` was denied; a rep and a different-tenant manager each received only the
zero-balance opening placeholder (no transaction rows) from `supplier_statement()`. No data was
persisted by the test. No signatures changed, so type regeneration was not required.

**Operational note:** the guards prevent future double reversals but do not repair stock already
inflated by repeated edit/delete cycles performed before `0040` was applied (the migration does not
rewrite stock rows). Reconcile affected products manually if such cycles occurred.

| # | Issue | Evidence | Recommended fix |
|---|---|---|---|
| 1 | ~~`kpi_summary()` references `expenses.expense_date`, but the column is `date`~~ **Resolved by `0039`** — the recreated function uses `expenses.date`. | `0021_reservations_and_returns.sql:877`; schema in `0010_all_features_management.sql:194` | No further action |
| 2 | ~~Audit trigger reads `NEW.title` / `OLD.title` on `expenses`~~ **Resolved by `0043`** — uses `NEW.description` / `OLD.description` now | `0019_audit_logs.sql:162,212,243`; `0043_expenses_audit_trigger_fix.sql` | No further action |
| 3 | ~~App calls `product_stock_summary_v3()` but no migration defines it~~ **Resolved by `0035`** — the function is now created explicitly with authenticated-only EXECUTE. |
| 4 | `DROP FUNCTION product_stock_summary()` may be blocked by `stock_valuation()` dependency | `0020_expiry_and_stock_alerts.sql:76`; `0018_inventory.sql:588-605` | Drop/recreate both functions together in a new migration |
| 5 | SECURITY DEFINER functions recreated with `search_path = public` (loses `pg_temp` hardening from `0014`) — **partially resolved**: `0035` covered the statement, invoice/return write, v3 stock and permission functions; `0036` covered the legacy stock functions; supplier-purchase functions from `0026`–`0029` remain open | `0018`, `0020`, `0021`, `0026`–`0029` | Re-apply `SET search_path = public, pg_temp` to the remaining supplier-purchase functions |
| 6 | ~~`get_email_by_phone()` granted to `anon` allows phone→email enumeration~~ **Resolved by `0058`** — the function is dropped and username-only login replaces phone lookups. | `0016_phone_login_lookup.sql:10-23`; `0058_internal_username_auth.sql` | No further action |
| 7 | ~~`v_customer_transactions` lost `security_invoker = true`~~ **Resolved by `0035`**; `customer_statement()` additionally filters `owner_id` and assigned-customer scope, with anon/PUBLIC EXECUTE revoked. | `0011_rbac_hardening.sql:481` vs `0022_customer_phone_payment_methods_and_statement_invoice_link.sql:90`, `0024_statement_reference_links.sql:19` | No further action; verify rep isolation if the view is recreated again |

**Resolved (2026-11-26): sales reps could not read invoice lines for assigned customers.**
`0018_inventory.sql:41-53` only checked the invoice header `rep_id`, while the header policies
in `0014_rbac_hardening_v2.sql:287-315` also allow invoices whose customer is assigned to the
rep. Applied migration `0033_rep_invoice_lines_assigned_customers.sql` recreates
`rep_read_invoice_lines` with the same assigned-customer branch for both cash and credit lines,
keeping the manager exclusion and tenant boundary. Verified via `pg_policies`.

### Granular permission hardening (0034/0035/0036 review, 2026-11-27)

Applied migrations `0034_rep_granular_permissions.sql` and `0035_permissions_hardening.sql`
close the reviewer findings for the per-rep permission feature:

- `v_customer_transactions` has `security_invoker = true`; `customer_statement()` and
  `unpaid_credit_invoices_list()` are `SECURITY DEFINER` but explicitly filter by
  `owner_id` and the caller's assigned-customer/rep scope.
- `customer_statement()`, the stock/statement RPCs, all write RPCs and every permission
  helper now revoke anon/PUBLIC EXECUTE and grant `authenticated` (plus `service_role`).
- Payment/invoice-line visibility no longer depends on `view_customers`/`view_credit`:
  `rep_can_reference_customer`, `rep_can_reference_credit_invoice` and `rep_can_read_invoice`
  are `SECURITY DEFINER` helpers that carry tenant scope only; the `view_*`/`record_*`
  flag is checked separately in each policy.
- `save_cash_invoice`, `save_credit_invoice`, `process_sales_return` and `save_sales_return`
  validate that all referenced products belong to the manager's tenant and that a rep may
  reference the referenced invoice; `rep_can_write_for()` no longer returns true for a
  non-rep caller with arbitrary IDs.
- `export_print` is enforced in the UI only (no server-side print endpoint exists).
- Applied `0036_legacy_stock_rpc_guard.sql` adds the `view_inventory` guard to the still-callable
  legacy `product_stock_summary()` / `product_stock_summary_v2()` RPCs, restores
  `search_path = public, pg_temp`, and revokes anon/PUBLIC EXECUTE. Their live return shapes are
  older than the local `0020`/`0021` text, so `0036` preserves the live signatures;
  `CREATE OR REPLACE` cannot change an OUT row type.

**Deferred (not fixed in 0035/0036):** product/invoice reference checks rely on validated
`rep_id`/`customer_id` payloads; a rep with a write grant can still submit an invoice
whose lines reference products outside their assigned customer's own history. Tighten
this in a later migration if reps receive broad write grants. Supplier-purchase
`search_path` hardening and the other supplier follow-ups below remain unchanged.

### Supplier purchase follow-ups (from the 0026–0029 review)

**Status (2026-11-24):** migrations `0026`–`0029` are applied on the remote project
(`pswyzpadnicjwdqgwwtd`). Verified: `supplier_purchase_lines` exists with RLS enabled and one
policy; both `save_supplier_purchase(jsonb,jsonb)` and `delete_supplier_purchase(uuid)` exist;
`anon` has no EXECUTE and `authenticated` does; both RPC bodies contain the
`supplier_purchase_history` archive step. Types regenerated via Supabase MCP and compared —
all four objects are present in `src/shared/types/supabase.ts` (the stricter hand-tuned local
typings were retained). No new migration is needed for these items.

- **Edit guard uses gross reversal qty, not net effect.** `save_supplier_purchase()` requires
  `on_hand >= original_movement_qty` before reversing, so an edit that would still leave positive stock
  (e.g. bought 10, sold 5, edit to 6) is rejected. Rework to validate the net result after applying new
  lines if this becomes a real workflow; the current behavior is conservative and never corrupts stock.
- **Reversal rows use the original `unit_cost` as `avg_cost_snapshot`.** As with the existing invoice
  reversal pattern, `product_avg_cost()` ignores negative-qty rows, so deleting an older cheaper purchase
  can leave the remaining valuation on a stale average. Low practical impact.
- **Deleting a purchase does not handle linked payments.** `supplier_payments.purchase_id` is
  `ON DELETE SET NULL`, so a linked payment would survive as an unlinked debit. No current UI sets this
  column; block or reassign it in a future migration if supplier-purchase-linked payments are added.
- **Edit/delete concurrency race.** The edit RPC locks the purchase header early, but the delete RPC does
  not take a row lock before archiving/reversing movements. A concurrent edit and delete could both
  reverse the same `in` rows. Rare in this manager-only workflow; add `FOR UPDATE` on the header in the
  delete RPC if concurrent edits become realistic.
- **Follow-up migration: `search_path` hardening (minor).** `save_supplier_purchase()` and
  `delete_supplier_purchase()` are recreated in 0026/0027/0029 with `SET search_path = public` rather than
  the project pattern `public, pg_temp`. All references are schema-qualified, so no escalation was found;
  recreate the three function definitions in a new additive migration to restore the temp-schema hardening.
- **Follow-up migration: redundant tenant escape (nit).** The supplier/product existence checks accept
  `(owner_id = v_owner_id OR owner_id = auth.uid())` while all writes use `get_manager_id()`. Harmless while
  `user_roles.user_id` is a primary key, but drop the `OR auth.uid()` branch in the same follow-up migration
  to keep the tenant boundary strict.

**Migration numbering:** versions `0004`–`0006` were skipped historically (present since the first
commit). The accidental duplicate `006_reservations_and_returns.sql` was removed; `0021_…` is canonical.
Before applying, confirm `supabase_migrations.schema_migrations` on the remote DB does not already
record version `006`; if it does, use `supabase migration repair` instead of re-running the body.

**Types drift:** `src/shared/types/supabase.ts` was regenerated after `0039` and now includes the
supplier-return tables and RPCs. `0040` changed no signatures, so regeneration was not needed.
The newer generator changed no-arg RPC `Args` from `Record<PropertyKey, never>` to `never`; the
prior convention was retained to avoid unrelated churn. Regenerate again after applying pending
`0038` or any future migration.

## 2. Configuration / quality

- **`xlsx@0.18.5` advisory.** The marketplace importer parses user-supplied workbooks in-browser with SheetJS 0.18.5, which carries known prototype-pollution / ReDoS advisories. It is lazy-loaded into the importer chunk only (removed from the eager vendor bundle), so it does not affect normal page loads, but migrating to the maintained SheetJS distribution is recommended before exposing the importer broadly.
- **TypeScript `strict` is OFF** (`tsconfig.app.json`, `tsconfig.node.json`). Enabling it is recommended
  but will surface many `strictNullChecks` / implicit-any errors (~159 explicit `any` usages exist).
  Do this as a dedicated, staged effort.
- **No test runner / `test` script.** Add Vitest + running-balance/KPI unit tests and at least one RLS
  test per role (required by `AGENTS.md`).
- **No `supabase/config.toml`.** Add it if local Supabase CLI development is intended; otherwise keep the
  README's manual "apply in filename order" instructions.
- **Hardcoded RTL/Arabic root** in `index.html` (`lang="ar" dir="rtl"`); nothing updates it at runtime.

## 3. Frontend architecture

- **No i18n layer.** ~1,278 Arabic-text lines across 39 files; `dir="rtl"` hardcoded in ~25 places;
  locale fixed to `ar-EG`; currency label `ج.م` and company-name fallbacks repeated. Introduce a language
  provider + translation files before adding English.
- **Loading / error states:** 8/15 tabs lack a top-level loading state; 14/15 lack an explicit query
  error state. Standardize on a shared query-state wrapper.
- **Oversized files:** `InventoryTab.tsx` (~1,278 lines) embeds 3 sub-modals; split into feature components.
  `CreditTab`, `ProductsTab`, `CashTab`, `Login`, `Sheet` are also large.
- **Duplicated logic to consolidate:** customer vs supplier statement modals (~90% overlap); Cash vs Credit
  invoice scaffolding; CSV export (`csv.ts` vs `report.ts`); local `formatDate` helpers (centralize in
  `shared/lib/format.ts`); pagination boilerplate (extract `usePagination`).
- **Two `useCustomerStatement` hooks** with different semantics: view-based in `features/sales/useInvoices.ts`
  vs RPC/cumulative in `features/statements/useStatements.ts`. Rename the summary one to avoid confusion.
- **Native `confirm`/`alert` dialogs** (~10 call sites) are untranslated/unstyled; replace with a shared modal.
- **Remaining oxlint warnings** are pre-existing React purity / effect / memoization issues (see `npm run lint`).

## 4. Done in this cleanup

- Removed byte-identical doc duplicates; consolidated documentation under `docs/` (one canonical copy each).
- Removed duplicate migration `006_reservations_and_returns.sql`.
- Deleted dead code: `CustomerStatementModal.tsx`, `useRole.ts`, `hooks/index.ts`, dead invoice mutations,
  `useSalesReturnLines`, `useUpdateSettings`.
- Restructured `src/` into `app/` + `features/*` + `shared/*` with the `@/` alias; split `useData` into
  `reps`/`settings`; split entry into `App.tsx` + `main.tsx`.
- Declared `html2canvas` explicitly; removed unused deps (`clsx`, `tailwind-merge`, `date-fns`,
  `lucide-react`, `jspdf-autotable`).
- Fixed build-breaking bugs in the bulk-matrix modal; corrected stale facts in README/docs.
