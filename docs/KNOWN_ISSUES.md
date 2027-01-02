# Known Issues & Architecture Review Notes

> Produced during the architecture review / cleanup. These are **findings and recommendations**,
> not changes applied to already-run migrations or live data. Items are ordered by priority.

## 1. Database defects (fix in a NEW additive migration â€” `0074_â€¦` or later, never edit applied files)

**Status (2026-12-28):** migrations through `0068_seven_stage_wave_trip_handover_workflow` are applied on the
remote project (`pswyzpadnicjwdqgwwtd`). The four lifecycle SQL files were restored to the repo as
`0062`â€“`0065` (originally authored as `0059`â€“`0062` and applied remotely on 2026-12-12 under
`six_stage_*` names; they are additive/idempotent, so no remote re-apply is needed). The five duplicate
unposted Cartona orders from 2026-12-12 (`139222007971`, `156794496971`, `234911496971`, `27941107971`,
`474619607971`) were removed by `0068` (scoped by matching confirmed final cash invoices); their
`route_dispatch` stock movements were also deleted so stock is not double-deducted. `0059` added 10
employee profile columns to `public.employees`, count-based `has_sahra` (`Ø³Ù‡Ø±Ø§Øª`) to
`public.attendance_logs`, the per-employee `public.employee_payroll_payouts` table with RLS + audit
trigger, `public.monthly_payroll_summary_v2(int, int)` (count-based Ø³Ù‡Ø±Ø§Øª + paid status), and atomic
`public.settle_monthly_payroll(int, int, date, text, text)`. `0060` explicitly revoked `anon` EXECUTE
privileges on all three payroll RPCs (`monthly_payroll_summary`, `monthly_payroll_summary_v2`,
`settle_monthly_payroll`). `0061` updated `monthly_payroll_summary_v2` to count unlogged Fridays
(within active employment bounds up to `current_date`) as present days without double-counting logged
Fridays. `0066` added `customers.platform` (`cartona` / `maxab` / NULL), tagged 178 Cartona + 11 MaxAB
customers and detached all customers from the deleted pseudo-reps `ÙƒØ±ØªÙˆÙ†Ù‡`/`Ù…ÙƒØ³Ø¨`/`Ø¨Ø¯ÙˆÙ†`,
cleared restricted invoice/payment `rep_id` references, deleted those three `reps` and `employees`
rows (cascading 10 `attendance_logs` rows; `employee_adjustments` also has `ON DELETE CASCADE` but had
0 rows for those three employees), and set `app_settings.tab_names.cartona` to `Ù…Ø¨ÙŠØ¹Ø§Øª Ø§Ù„Ù…Ù†ØµØ§Øª`.
Verified that only the intended tenant held those rep/employee names; future name-based data-fix
migrations should scope by `owner_id`. `0067_kpi_route_cogs_and_platform_audit_prep.sql` is applied
on the remote project (recreates `kpi_summary()` with net marketplace route COGS; see below).
`0068_seven_stage_wave_trip_handover_workflow.sql` is applied: 7-stage lifecycle (`confirming`â€¦
`posted` + `cancelled`), pick waves / delivery trips / cash handovers tables + RLS, audit triggers on
marketplace/custody/wave/trip/handover tables, manager-only `SECURITY DEFINER` RPCs (confirm/cancel/
delete/call/wave/trip/handover + updated loading/delivery/outcome/posting), and the scoped duplicate
cleanup above.
**Status (2026-12-30, staff/unification `0069`):** `0069_marketplace_loading_sequence.sql` (applied
2026-12-29, remote `version = 20261229140022`, `name = 0069_marketplace_loading_sequence`: adds
`marketplace_orders.loading_sequence`, constraint/index, and `reorder_loading_orders(uuid[])`) and
`0069_unify_employees_and_reps.sql` (applied 2026-12-30, remote `version = 20261230115723`,
`name = 0069_unify_employees_and_reps`) are **both applied** on `pswyzpadnicjwdqgwwtd`.
`0069_unify_employees_and_reps` is Phase 1 of merging Â«Ø¥Ø¯Ø§Ø±Ø© Ø§Ù„Ù…Ù†Ø§Ø¯ÙŠØ¨Â» into Â«Ø´Ø¤ÙˆÙ† Ø§Ù„Ù…ÙˆØ¸ÙÙŠÙ† ÙˆØ§Ù„Ø±ÙˆØ§ØªØ¨Â»:
non-destructive metadata backfill (`department = 'Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª'` filled on the 5 NULL-department linked
employee rows, missing-employee rep insert guard `ON CONFLICT DO NOTHING` (0 inserted), empty-notes
backfill (0 changed)); field-scoped, loop-safe bidirectional sync triggers
(`trg_sync_rep_to_employee` `AFTER INSERT OR UPDATE OF name, phone, is_active` and
`trg_sync_employee_to_rep` `AFTER INSERT OR UPDATE OF full_name, phone, is_active`, both skipping
`pg_trigger_depth() > 1` or `app.staff_save_rpc = 'on'`); manager-only `SECURITY DEFINER` atomic RPC
`public.save_employee_profile(...)` (`EXECUTE` revoked from `PUBLIC`/`anon`, granted to
`authenticated, service_role`); and the `validate_marketplace_employee` ACL narrowing below.
`manage-staff-auth` Edge Function redeployed (`version 2`, `ACTIVE`, `verify_jwt = true`):
`MANAGER_ACCOUNT_PROTECTED` (403) blocks `reset_password` and `set_active` for accounts whose
`user_roles.role = 'manager'`, Auth ban runs before DB status writes, and `user_roles.is_active`
(`sales_rep` rows only) is kept aligned with `reps.is_active`. A rolled-back dry-run with 12 behavioral
/RLS/ACL test groups passed before applying, and post-apply checks confirmed zero data drift
(`reps = 5`, `employees = 21`, `attendance_logs = 387`, `employee_loans = 48`, `salary_sum = 93500`,
`loans_sum = 21334`, identical MD5 fingerprints on `(employee id, rep_id, base_salary)` and
`user_roles` roles, and unchanged `user_roles.role` for every user). No new security-advisor findings
were introduced (remaining advisor lints are pre-existing items listed elsewhere).

**Shared `0069_` prefix / next-number rule (same precedent as `0031_`, `0042_`, `0051_` below):**
two applied local files use `0069_` (`0069_marketplace_loading_sequence.sql` and
`0069_unify_employees_and_reps.sql`); remote history distinguishes them by timestamp version and
name. Neither file was edited or renamed after apply. They touch disjoint objects
(`marketplace_orders` / `reorder_loading_orders` vs `reps` / `employees` / staff triggers /
`save_employee_profile` / `validate_marketplace_employee` grants), so fresh-replay order between them
does not change the end state. Subsequently applied on `pswyzpadnicjwdqgwwtd` (remote timestamp
versions): `0070_skip_low_stock_on_start_delivery` (`20261230124959`),
`0072_payroll_attendance_based_salary` (`20261231110047`),
`0071_platform_sales_settings` (`20261231121549`), `merge_duplicate_employees`
(`20270101203821`, local file `0073_merge_duplicate_employees.sql`), and
`marketplace_order_reschedule` (`20270101211640`, local file `0074_marketplace_order_reschedule.sql`).
**The next free local/remote migration number is `0075`.** Never
force-apply local `0038_hr_attendance_loans_payroll.sql` (its remote history row exists via `0043`
without its backfill; force-applying would re-seed HR rows). `docs/KNOWN_ISSUES.md` is the source of
truth for remote migration mapping.

### `0068` follow-up â€” **Resolved by `0069_unify_employees_and_reps`**

- ~~`public.validate_marketplace_employee(uuid, uuid)` is granted `EXECUTE` to `authenticated`
  without an `is_manager()` guard (pair-existence oracle).~~ **Resolved in `0069`** by narrowing
  grants: `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;`
  (function body from `0068` unchanged â€” never edited). All 10 callers (`confirm_marketplace_orders`,
  `start_orders_delivery`, `cancel_marketplace_order`, `record_marketplace_order_call`,
  `create_marketplace_pick_wave`, `create_or_update_delivery_trip`, `create_manager_cash_handover`,
  `assign_orders_to_loading`, `record_delivery_outcome_to_custody`, `accountant_post_custody_orders`)
  were verified in `pg_proc` to be `SECURITY DEFINER` functions owned by `postgres` (and themselves
  manager-gated), so they keep calling it regardless of the narrowed grant. Post-apply ACL check:
  `anon=false`, `authenticated=false`, `service_role=true`. Rollback (if ever needed, in a new
  migration): `GRANT EXECUTE ON FUNCTION public.validate_marketplace_employee(uuid, uuid) TO authenticated;`

### Open staff/HR data items from `0069` (require owner decision / Phase 2 UI â€” intentionally NOT changed in `0069`)

1. **`amr.saber` rep card linked to a `manager` role (security-relevant, awaiting owner decision).**
   Rep Â«Ø¹Ù…Ø±Ùˆ ØµØ§Ø¨Ø±Â» (`reps.id = 20b7ee78-1823-4ae4-a165-c82eb343b7a6`,
   `reps.user_id = 9681d188-1aff-489f-acc5-1976d4b8b109`, `username = amr.saber`) maps in
   `public.user_roles` to **`role = 'manager'`** (owner `3a80520e-8243-4ac5-90dd-b21d7d067d48`), not
   `sales_rep`. `current_role_name()` skips the `reps.is_active` check for `manager` rows, so this
   login has **full manager access even if `reps.is_active` or `employees.is_active` is set to false**
   (only an Auth ban, which `manage-staff-auth` now refuses for managers, or `user_roles` changes would
   block it). `0069` SQL intentionally left `user_roles.role` untouched; `manage-staff-auth` v2 refuses
   ban/password-reset on it (`MANAGER_ACCOUNT_PROTECTED`), and `save_employee_profile` only touches
   `user_roles.is_active` for `role = 'sales_rep'`. **Owner decision needed:** either (a) it is
   intentionally a manager login â†’ keep role and unlink from the rep card, or (b) it should be a sales
   rep â†’ run a separate approved `migration` to set `user_roles.role = 'sales_rep'`. Never auto-change.
2. ~~**Duplicate-person pairs with overlapping attendance (must not be auto-merged in SQL).**~~
   **Resolved by `0073_merge_duplicate_employees.sql` (applied `20270101203821` as
   `merge_duplicate_employees`; see subsection below).** Historical detail retained for audit:
   each pair was an unlinked HR `employees` row and a separate rep-linked `employees` row for the same
   person (`UNIQUE(employee_id, work_date)` on overlapping dates; `employee_loans.employee_id` and
   `employee_payroll_payouts.employee_id` are `ON DELETE RESTRICT`; six `marketplace_*.*_employee_id`
   columns are `ON DELETE SET NULL`):
   - **Pair A (same phone `01272778251`):** unlinked HR employee
     `6bdbf2fd-9fc5-4c8c-b237-5880ed666709` (Â«Ø¹Ø¨Ø¯Ù‡ Ø§Ù„Ù„Ù‡Â», `job_title = 'Ù…Ù†Ø¯ÙˆØ¨ Ø§Ù„Ø§Ø¨Ù„ÙŠÙƒØ´ÙŠÙ†'`,
     `base_salary = 7500`, 27 attendance rows `2026-11-30`..`2026-12-29`, 0 loans) â†” linked employee
     `dc9fd08b-cd42-48bd-a02b-f112fdb0eec6` (rep `503031dc-48d5-45f9-aee2-41e6f4347ffa`
     Â«Ø¹Ø¨Ø¯Ø§Ù„Ù„Ù‡ Ù…Ø­Ù…Ø¯Â», `base_salary = 0`, 19 attendance rows, 0 loans) â€” **19 overlapping dates**.
   - **Pair B (same name Â«Ø¹Ù…Ø±Ùˆ Ø§Ø­Ù…Ø¯Â» and phone `01272241885`):** unlinked HR employee
     `1e48af3c-cf56-4527-9944-87672828d166` (Â«Ø¹Ù…Ø±Ùˆ Ø§Ø­Ù…Ø¯Â», `job_title = 'Ù…Ù†Ø¯ÙˆØ¨ Ø§Ù„Ø§Ø¨Ù„ÙŠÙƒØ´ÙŠÙ†'`,
     `base_salary = 0`, 22 attendance rows `2026-12-03`..`2026-12-28`, 0 loans) â†” linked employee
     `7f109439-7089-4007-bcef-02cc8310a551` (rep `78e78e89-1b37-411e-a433-d2b1cb1bd5eb`
     Â«Ø¹Ù…Ø±Ùˆ Ø§Ø­Ù…Ø¯Â», `base_salary = 7000`, 2 loans, 23 attendance rows) â€” **22 overlapping dates**.
   - Also unlinked HR row with rep-like job title and no `reps` record: Â«Ø§Ø¯Ù‡Ù… Ù…Ø¬Ø¯Ù‰Â»
     `293a4926-937d-4c16-9cac-53a1bb678e50` (`job_title = 'Ù…Ù†Ø¯ÙˆØ¨'`, `base_salary = 7500`, `phone` NULL).
   - Historical context for `base_salary = 0` / `department = NULL` on rep-linked rows: `0042` reset +
     `0043` skipping `0038` backfill + `0046` permissions updates firing the old unscoped
     `trg_sync_rep_to_employee` upsert left 4 of the 5 linked employee rows with `base_salary = 0`.
     `0069` scoped that trigger to `UPDATE OF name, phone, is_active` and filled `department`, but
     **deliberately did not guess salaries** (`overtime_hourly_rate` is `0` on all rows). Managers must
     enter salaries explicitly. `save_employee_profile` refuses linking to an already-linked `reps` row
     or unlinking an already-linked employee (`p_is_sales_rep = false`), preventing new accidental splits.

### Duplicate employee merge & one-record-per-person (`0073`, applied 2027-01-01)

`supabase/migrations/0073_merge_duplicate_employees.sql` (remote `version = 20270101203821`,
`name = merge_duplicate_employees`) resolved all 5 duplicate employee pairs found after `0069`
(24 `employees` rows for 19 people â†’ **19 rows, one per person**). Root cause: `RepModal` / `useReps`
created reps without a "link existing employee" option, so `trg_sync_rep_to_employee` inserted a
second `employees` row with `base_salary = 0`.

Canonical row for each pair = the rep-linked employee (preserving `rep_id`, Auth/customer/invoice/
marketplace links). Chosen HR metadata was copied onto the canonical row, then `employee_loans`,
`employee_adjustments` and `marketplace_*.*_employee_id` references were re-pointed, non-overlapping
`attendance_logs` were moved (`ON CONFLICT (employee_id, work_date) DO NOTHING`), redundant Dec-2026
`0.00` payouts were removed (non-zero payout kept on canonical), and the 5 unlinked duplicates were
deleted. Pairs (`canonical â† deleted duplicate`):

| Canonical (rep-linked) | Deleted duplicate | Final name / role |
|---|---|---|
| `18968e6a-733d-4d34-bb02-dba6c5337a02` | `293a4926-937d-4c16-9cac-53a1bb678e50` | Ø§Ø¯Ù‡Ù… Ù…Ø¬Ø¯Ù‰ â€” Ù…Ù†Ø¯ÙˆØ¨, 7500.00 |
| `29cb7447-cdd7-4278-a8f8-b12f69e3bbb1` | `9e2b8a92-f8d3-483d-b0a4-99e60e74ff1c` | Ø­Ø¨ÙŠØ´Ù‡ â€” Ø³Ø§Ø¦Ù‚ ÙˆÙ…Ù†Ø¯ÙˆØ¨ ØªÙˆØµÙŠÙ„ (Ø§Ù„ØªØ´ØºÙŠÙ„), 7500.00 |
| `c744c31f-cb41-4bff-9f36-da0d6600e63e` | `0662c1c5-fd34-4fa5-961d-1ced44220829` | Ù…Ø­Ù…Ø¯ Ø§Ø­Ù…Ø¯ Ø¯Ø¨Ø´Ù‡ â€” Ø¹Ø§Ù…Ù„ Ù…Ø®Ø²Ù† ÙˆÙ…Ù†Ø¯ÙˆØ¨ ØªÙˆØµÙŠÙ„ (Ø§Ù„Ù…Ø®Ø²Ù†), 6500.00; 6 loans re-pointed |
| `dc9fd08b-cd42-48bd-a02b-f112fdb0eec6` | `6bdbf2fd-9fc5-4c8c-b237-5880ed666709` | Ø¹Ø¨Ø¯Ø§Ù„Ù„Ù‡ Ù…Ø­Ù…Ø¯ â€” Ù…Ù†Ø¯ÙˆØ¨ Ø§Ù„Ø§Ø¨Ù„ÙŠÙƒØ´ÙŠÙ†, 7500.00 |
| `7f109439-7089-4007-bcef-02cc8310a551` | `1e48af3c-cf56-4527-9944-87672828d166` | Ø¹Ù…Ø±Ùˆ Ø§Ø­Ù…Ø¯ â€” Ù…Ù†Ø¯ÙˆØ¨ Ù…Ø¨ÙŠØ¹Ø§Øª, 7000.00 |

Role model: one person = one `employees` row (optionally linked to one `reps` row). Sales capability
comes from the rep/login/permissions; delivery capability comes from
`platform_delivery_rep_settings.is_delivery_enabled` â€” a person can be both. Both target delivery reps
(`ae7a5685-c657-4f1c-8f30-bbd5fcf3f7a7`, `89ae8a61-6d72-4c3b-ac34-b89545962a10`) were confirmed
delivery-enabled. `0073` also cleared the bogus `phone = 'Ù…Ø­Ù…Ø¯ Ø´Ø±ÙŠÙ'` on Â«Ù…Ø­Ù…Ø¯ Ø´Ø±ÙŠÙÂ» and added the
partial unique index `idx_employees_owner_phone_digits_active` on normalized active phone digits.
Post-apply verification: 19 employees (8 rep-linked, all under the single tenant
`3a80520e-8243-4ac5-90dd-b21d7d067d48`), Dec-2026 payroll still 19 payout rows totalling `49095.33`
(18 rows on expense `b3e23e55-d74b-4114-93f2-4f1e40b70f93` totalling `49095.33`, plus one
pre-existing `0.00` row with `expense_id = NULL`), and zero orphan refs to deleted IDs across
`employee_loans`, `employee_adjustments`, `attendance_logs`, `employee_payroll_payouts`, and all six
`marketplace_*.*_employee_id` FK columns. Transaction assertions roll back the whole migration on
any assertion mismatch; idempotent guard skips the data merge if duplicates are already gone.
Rollback requires a new migration (drop the phone index; merged employee rows cannot be reconstructed
by SQL â€” restore from backup).

**Post-apply `reviewer` notes on `0073` (PASS WITH NOTES, 0 blockers; latent risks in an applied
file â€” never edit `0073`, route any hardening to a new `0074` additive migration):**
1. **Unscoped name-based phone cleanup (`0073:391-394`).** `UPDATE employees SET phone = NULL WHERE
   full_name = 'Ù…Ø­Ù…Ø¯ Ø´Ø±ÙŠÙ' AND phone = 'Ù…Ø­Ù…Ø¯ Ø´Ø±ÙŠÙ'` has no `owner_id`/ID predicate and sits outside
   the duplicate guard. Safe on today's single-tenant DB, but on a replay against another tenant it
   would null that tenant's matching phone (and via `trg_sync_employee_to_rep`, the linked rep phone).
   Future name-based data fixes must scope by `owner_id`.
2. **Overlapping attendance conflict fields not asserted (`0073:273-284`).** `ON CONFLICT ... DO
   NOTHING` dropped duplicate-date rows without comparing `check_in_time`/`check_out_time`/
   `overtime_hours`/`late_minutes`/`notes` (`late_minutes` feeds `monthly_payroll_summary_v2`). The
   migration header's "only `2026-12-31` overlaps" refers to *differing* values; the historical audit
   above records 19 and 22 overlapping dates for Pairs A and B. Future merge migrations should assert
   zero conflicting payroll-relevant fields before discarding rows.
3. **Global assertions & no canonical/duplicate owner equality check (`0073:86-89, 170-175, 320-323,
   347-355`).** Employee count and Dec-2026 payout totals are computed across all `owner_id`s, so
   adding any employee or second tenant before running this file would abort the merge; the loop never
   asserts `v_canonical.owner_id = v_dup.owner_id`. Scope assertions/pair checks by `owner_id` in
   future data-fix migrations.
4. **CASCADE / SET NULL dependents omitted from assertions (`0073:177-208, 325-344`).** All ten
   employee FKs were re-pointed (verified zero orphans post-apply), but the in-transaction assertions
   cover only loans/payouts/attendance; `employee_adjustments` (`ON DELETE CASCADE`) and the six
   `marketplace_*` columns (`ON DELETE SET NULL`) would fail silently if missed. Historical
   `audit_logs` JSONB snapshots still mention deleted employee UUIDs (immutable log entries).
5. **Index expression nit (`0073:401-404`).** The key uses bare `regexp_replace(phone, ...)` while
   the `WHERE` clause uses `coalesce(phone, '')`; safe today but use `coalesce` consistently in
   future indexes. Two active employees with identical normalized phone digits now raise `23505`;
   ensure HR/rep save paths surface that error cleanly.

### Post-apply `reviewer` follow-ups on `0069` / `manage-staff-auth` v2 (non-blocking for Phase 1; must be routed before Phase 2 ships)

Reviewed after remote apply and Edge deploy (verdict: PASS WITH NOTES, 0 Critical / 0 blockers;
RLS, tenant isolation, `search_path`, GUC subtransaction safety, grants, and rollback signature all
verified clean). Open follow-ups, intentionally **not** patched by editing applied `0069`:

1. **M1 â€” Reactivation desync on login-bearing reps (`bugfix` now + `feature` Phase 2 acceptance criterion).**
   `set_active` deactivation sets Auth `ban_duration = '876000h'` and `user_roles.is_active = false`
   (`supabase/functions/manage-staff-auth/index.ts:391-420`). Reactivating from the live HR form
   (`src/features/hr/EmployeeFormModal.tsx:230-231`, `src/features/hr/useHr.ts:84-87`) writes only
   `employees.is_active = true` (mirrored to `reps.is_active` by `trg_sync_employee_to_rep`), and
   calling `save_employee_profile(..., p_is_active => true)` (`0069` lines 325-333) updates
   `reps`/`employees`/`user_roles` but **cannot clear Auth `ban_duration`**. Result: UI shows Â«Ù†Ø´Ø·Â»
   while login is still blocked (fail-closed, no unauthorized access; current workaround: toggle
   offâ†’on in Â«Ø¥Ø¯Ø§Ø±Ø© Ø§Ù„Ù…Ù†Ø§Ø¯ÙŠØ¨Â» via `set_active`). **Fix:** route activation of any rep with
   `reps.user_id IS NOT NULL` through `manage-staff-auth` `set_active` (clears Auth ban) â€” small
   `bugfix` on HR save path now, and mandatory Phase 2 rule for the unified Active toggle.
2. **m1 â€” `save_employee_profile` notes/omitted-field overwrite semantics (`0070` migration + Phase 2 caller contract).**
   `0069` lines 308-322 write `reps.notes = v_notes` (`NULL` when `p_notes` omitted), although `notes`
   is not trigger-synced and is also edited independently in Reps (`src/features/reps/useReps.ts:66`);
   `p_base_salary` rejects NULL and defaults to `0` (`0069` lines 178, 222). The RPC has **zero frontend
   callers today**. Before Phase 2 wires it, either run a small `0070` migration (`CREATE OR REPLACE`
   only: omit `notes` from `reps` update or `COALESCE(v_notes, r.notes)`) and have Phase 2 callers always
   pass full form state (including `p_is_sales_rep: true` for already-linked employees and
   `p_base_salary` from the form, never relying on defaults). Also in Phase 2: treat returned `rep_id`
   as `string | null` (RPC returns NULL for non-reps although codegen types it `string`) and map
   non-`unique_violation` errors through `friendlyError`.
3. **m2 â€” `manage-staff-auth` `create_rep` cleanup ignores `deleteUser` error result (`bugfix`, Edge v3).**
   `supabase/functions/manage-staff-auth/index.ts:230-234` uses
   `await admin.auth.admin.deleteUser(newUserId).catch(() => undefined)`, but supabase-js resolves
   `{ data, error }` instead of throwing, so a failed cleanup is silently ignored; retrying the same
   username can then fail `createUser` and return `USERNAME_TAKEN` (misleading message). Requires both
   link failure and cleanup failure (low probability, no role attached â†’ no privilege). Fix: check
   `const { error: delErr } = await admin.auth.admin.deleteUser(...)` and surface a specific message.
4. **m3 â€” `create_rep` on an inactive rep returns `BAN_UPDATE_FAILED` after linking (`bugfix`, Edge v3, or Phase 2).**
   `index.ts:225-233,266-273`: linking succeeds first, then ban failure returns HTTP 400; retrying
   `create_rep` hits `REP_ALREADY_LINKED` (409). Fail-closed (`reps.is_active=false` and
   `user_roles.is_active=false` block `current_role_name()`). Fix: treat post-link ban failure on an
   already-inactive rep as non-fatal (success with warning, matching the DB-level block).
5. **m4 â€” Cross-feature React Query caches not invalidated after sync (`bugfix` or Phase 2 `feature`).**
   `useHr.ts:94-97` invalidates only `['hr', 'employees']` / `['hr', 'payroll']`; `useReps.ts`
   invalidates `['reps']` / `['rep_directory']` but not `['hr', ...]`. With `staleTime: 60s`
   (`src/shared/lib/query.ts:6-7`), the other tab can show stale name/phone/active for up to 60s
   (DB state is correct). Invalidate both key families after saves in either hook (Phase 2 already
   plans `['hr']`, `['reps']`, `['rep_directory']`).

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
`0050` unified the live receivable as `opening + confirmed credit invoices - down payments - all payments - credit-balance returns`, added `customers.credit_limit`, added `v_customer_live_balances`, made `v_credit_invoices`/`v_customer_statement`/`kpi_summary`/`receivables_aging` use that canonical balance, and added projected-balance credit-limit validation in `save_credit_invoice()`. `0051` fixed `v_customer_live_balances` to append `credit_limit` at the end (0050 accidentally omitted it, breaking the new validation lookup), and `0051_product_packaging_units` added multi-unit packaging (`sold_unit_type`, `unit_label`, `conversion_factor`, `base_qty`) to invoice/supplier/purchase lines and the invoice RPCs. `0052` added the customer address, `0053` hardened the supplier-purchase edit delta check, `0054` added the marketplace import columns, `0055` restored the packaging-aware invoice RPCs that `0054` had overwritten, `0056` added 25 missing supplier catalog products to `public.products`, `0057` renamed the 240 matched products to match the supplier CSV names (splitting `0106-0100` for Pepsi Star 355ml and assigning `0136-0002` to the tissue product), and `0058` replaced phone/fake-email auth with internal usernames (drops `get_email_by_phone()`, adds `reps.username`/`user_roles.username`/`is_active` + `auth_events`). Followed by the HR migrations `0059`â€“`0061` and the lifecycle parity files `0062`â€“`0065`; see the status at the top of this section.

### Six-stage lifecycle follow-ups (deferred to a new approved migration `0066_â€¦`)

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
  `COALESCE(outcome_at, posted_at)::date` â€” the invoice date used by posting â€” so revenue
  and COGS share the KPI period. No backfill is needed while no marketplace order is
  posted. The other two
  follow-ups below remain open.
- `rep_custody_entries.amount` has `CHECK (amount > 0)`, so manual `adjustment` entries can only
  increase a rep's custody balance, never reduce it. The board counts `adjustment` as `cash_in`.
  If downward manual corrections are needed, add an additive migration relaxing the check and
  make the balance sign-aware (or introduce a separate `adjustment_out` entry type).

### Marketplace import + packaging RPC restore (`0054` â†’ `0055`, applied 2026-12-05)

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
were deleted while the purchase/payment headers survive â€” item-level detail of old purchases is gone,
but supplier balances are preserved. No schema changes were made, so generated types are unchanged.
There is no SQL rollback; recovery requires an external backup/PITR. A pre-reset row-count/MD5
fingerprint was saved locally before applying (verification only, not restorable).

Review follow-ups from `0042`:
- ~~The `expenses` audit-trigger defect remains open.~~ **Resolved by `0043`** â€” the reset succeeded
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
and all prices `0.00` (confirmed intentional â€” selling prices can be filled in the UI later).
Three source rows have very short Arabic names (`Ø¹Øµ`, `Ø·`, `Ø³`) with clarifying English names and
were left exactly as in the source sheet. There is no DB-level unique constraint on
`products(owner_id, sku)`, so the guards protect sequential re-runs but not concurrent ones; add
one in a future migration if duplicate SKUs become a real risk.

**Duplicate-version hazard:** the applied local file `0042_import_products_catalog.sql` shares its
version prefix with `0042_production_data_reset.sql`. Remote history applied them under distinct
timestamps in the safe order (reset â†’ `0043` â†’ import â†’ `0044`), but a fresh replay ordered by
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
so all rows use the documented placeholder phone `ØºÙŠØ± Ù…ØªÙˆÙØ±`, `opening_balance = 0.00`, and NULL
`representative_id` / `representative_name`. The migration is idempotent via the existing
`(owner_id, name)` unique key; no schema, RLS or function changes were made, so generated types are
unchanged. Live verification: 163 rows, 163 distinct names, 163 placeholder phones, 0 non-zero
balances, 0 assigned reps, 0 rows for other owners, and an MD5 of the sorted name set matching the
source exactly (`d75280e2d7615cb904923d5f04ccf156`). Re-running the migration body inserted 0 rows
and left the count at 163.

The `ØºÙŠØ± Ù…ØªÙˆÙØ±` phone is the placeholder explicitly specified by the workbook's README; it differs
from the UI/legacy fallback `ØºÙŠØ± Ù…Ø³Ø¬Ù„` and should be replaced with real numbers in the customers UI.
No DB-level check enforces either wording â€” only a non-blank phone (`0022`).

Rollback: `seed/rollback_0045_seed_customers.sql` deletes those exact names for this owner only,
and only while they still carry the original placeholder phone, zero balance and no assigned rep.
Rows skipped by the migration's `ON CONFLICT` guard, and seeded rows later edited, are preserved.
Because invoices/payments reference customers with `ON DELETE RESTRICT`, one matching customer with
transactions aborts the entire rollback; resolve those references before running it.

### Rep direct-call permission (`0046`, applied 2026-11-30)

Added `call_customers: true` as the 16th key in the default `public.reps.permissions` jsonb object and
additively backfilled existing reps missing that key. No RLS policy, function or structural
column/type change was made â€” only the column default and row data changed. This is a UI-facing
capability (tappable `tel:` links in the customers mobile card view), not a database security
boundary. Live verification: 4 reps before the migration all lacked the key; after applying it all 4
had the full 16-key object with `call_customers = true`. Current state is 4/4 with the key present,
3 allowed and 1 explicitly denied â€” the UI honors the denied rep. Generated types are unchanged.

Rollback: restore the 15-key default documented in `supabase/migrations/0046_rep_direct_call_permission.sql`.
Deleting the key with `permissions - 'call_customers'` is **not sufficient by itself**: the frontend
normalizer falls back to the default (`true`) for a missing `call_customers`, so tappable links would
remain enabled. To fully revert, also revert the `call_customers` key/group/default in
`src/features/reps/repPermissions.ts` and have clients refresh, or set the key to `false` for all
reps instead of deleting it. Do not edit the applied migration file itself.

### Customer opening balance convention (`0047` â†’ `0048`, applied 2026-12-01)

`0047` briefly negated the stored `customers.opening_balance` in `public.customer_statement()`.
Business clarification reversed that: the opening balance is the amount the **customer has to pay
us** (receivable/debit on their ledger), usually carried over from the old ERP, so a positive value
must *increase* the running balance. Applied `0048` restores the pre-`0047` opening CTE
(`Opening + SUM(debit - credit)`). Nothing else changed: signature, return shape, opening-row date,
tenant/rep scope guards, `SECURITY DEFINER`, `search_path = public, pg_temp`, and grants are intact.

Only one customer has a non-zero value. The audit trail shows the manager set `FLAIR`
(`83a6dec7-fb21-4154-b9b2-4b47a723064a`) to `+71819.06` in the UI at 13:11:59 UTC, after an earlier
`-71819.00` state; `0048`'s guarded UPDATE (matching only `-71819.00`) therefore affected **zero
rows**. Live verification: stored `71819.06` â†’ statement opening balance `71819.06`. No other
customer row was touched and the migration rewrote no data. There is no live SQL outside
`customer_statement()` that uses customer `opening_balance` â€” KPI, receivables and payables RPCs
derive from invoices/payments/supplier balances â€” so those were not touched (historical migrations
and the seed rollback script still reference the column). Supplier opening balances keep their
existing convention; `v_customer_statement` has no separate opening-balance column (its `remaining`
includes it after `0049`). No signature change, so generated types were not regenerated. `EXECUTE` remains `authenticated`/`service_role` only
(anon/PUBLIC revoked), and migration history records `0047` then `0048`.

Rollback: recreate `public.customer_statement` from `0047_customer_opening_balance_credit.sql`
(negated opening term). Do not edit the applied migration files themselves.

### Statements-list balance includes opening balance (`0049`, applied 2026-12-01)

`public.v_customer_statement` is the source for the `ÙƒØ´Ù Ø£Ø±ØµØ¯Ø© ÙˆØ­Ø³Ø§Ø¨Ø§Øª Ø§Ù„Ø¹Ù…Ù„Ø§Ø¡ Ø§Ù„Ù…Ø¬Ù…Ø¹Ø©` list and its
`Ø¥Ø¬Ù…Ø§Ù„ÙŠ Ø§Ù„Ø±ØµÙŠØ¯ Ø§Ù„Ù…ØªØ¨Ù‚ÙŠ` KPI. Its `remaining` column previously computed only
`credit_tot âˆ’ (pay_tot + paid_tot)`, so a customer with just an opening balance showed `0` and a
`Ù…Ø³Ø¯Ø¯` badge. `0049` recreates the view with the same nine columns, order, types and
`security_invoker = true`, changing only `remaining` to:

`COALESCE(c.opening_balance, 0) + credit_tot âˆ’ (pay_tot + paid_tot)`

Live verification: FLAIR (`83a6dec7-fb21-4154-b9b2-4b47a723064a`) went from `remaining = 0` to
`71819.06`, matching `customer_statement()`. New credit invoices raise `remaining` automatically
via the existing `credit_tot` aggregate; cash invoices remain paid-immediately and do not affect it.
No schema, RLS or data change; generated types were not regenerated. Note that the historical
comment in applied `0008_allocate_unlinked_payments.sql` claiming `sum(v_credit_invoices.remaining)`
matches this view's `remaining` no longer holds â€” the two now differ by the total customer opening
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
ordered `0039 â†’ 0040`. A rolled-back live transaction exercised create â†’ edit â†’ edit â†’ delete with
quantities 1 â†’ 2 â†’ 3 â†’ deleted: on-hand moved 13 â†’ 12 â†’ 11 â†’ 10 â†’ 13, exactly three reversal rows
were written, and all return lines were removed. As `authenticated`, direct `DELETE` on
`supplier_returns` was denied; a rep and a different-tenant manager each received only the
zero-balance opening placeholder (no transaction rows) from `supplier_statement()`. No data was
persisted by the test. No signatures changed, so type regeneration was not required.

**Operational note:** the guards prevent future double reversals but do not repair stock already
inflated by repeated edit/delete cycles performed before `0040` was applied (the migration does not
rewrite stock rows). Reconcile affected products manually if such cycles occurred.

| # | Issue | Evidence | Recommended fix |
|---|---|---|---|
| 1 | ~~`kpi_summary()` references `expenses.expense_date`, but the column is `date`~~ **Resolved by `0039`** â€” the recreated function uses `expenses.date`. | `0021_reservations_and_returns.sql:877`; schema in `0010_all_features_management.sql:194` | No further action |
| 2 | ~~Audit trigger reads `NEW.title` / `OLD.title` on `expenses`~~ **Resolved by `0043`** â€” uses `NEW.description` / `OLD.description` now | `0019_audit_logs.sql:162,212,243`; `0043_expenses_audit_trigger_fix.sql` | No further action |
| 3 | ~~App calls `product_stock_summary_v3()` but no migration defines it~~ **Resolved by `0035`** â€” the function is now created explicitly with authenticated-only EXECUTE. |
| 4 | `DROP FUNCTION product_stock_summary()` may be blocked by `stock_valuation()` dependency | `0020_expiry_and_stock_alerts.sql:76`; `0018_inventory.sql:588-605` | Drop/recreate both functions together in a new migration |
| 5 | SECURITY DEFINER functions recreated with `search_path = public` (loses `pg_temp` hardening from `0014`) â€” **partially resolved**: `0035` covered the statement, invoice/return write, v3 stock and permission functions; `0036` covered the legacy stock functions; supplier-purchase functions from `0026`â€“`0029` remain open | `0018`, `0020`, `0021`, `0026`â€“`0029` | Re-apply `SET search_path = public, pg_temp` to the remaining supplier-purchase functions |
| 6 | ~~`get_email_by_phone()` granted to `anon` allows phoneâ†’email enumeration~~ **Resolved by `0058`** â€” the function is dropped and username-only login replaces phone lookups. | `0016_phone_login_lookup.sql:10-23`; `0058_internal_username_auth.sql` | No further action |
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

### Supplier purchase follow-ups (from the 0026â€“0029 review)

**Status (2026-11-24):** migrations `0026`â€“`0029` are applied on the remote project
(`pswyzpadnicjwdqgwwtd`). Verified: `supplier_purchase_lines` exists with RLS enabled and one
policy; both `save_supplier_purchase(jsonb,jsonb)` and `delete_supplier_purchase(uuid)` exist;
`anon` has no EXECUTE and `authenticated` does; both RPC bodies contain the
`supplier_purchase_history` archive step. Types regenerated via Supabase MCP and compared â€”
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

**Migration numbering:** versions `0004`â€“`0006` were skipped historically (present since the first
commit). The accidental duplicate `006_reservations_and_returns.sql` was removed; `0021_â€¦` is canonical.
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
  locale fixed to `ar-EG`; currency label `Ø¬.Ù…` and company-name fallbacks repeated. Introduce a language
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


