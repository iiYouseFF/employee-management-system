# LOG

## 2026-12-28 - Make Makhzoon Discoverable to AI Assistants & Link Previews
- Track: feature ✓ (plan checkpoint approved). No DB/type changes.
- Updated `index.html` metadata:
  - Title: `Makhzoon (مخزون) — FMCG Distribution & Warehouse ERP`
  - Meta description: bilingual Arabic RTL / English LTR description of Makhzoon (المؤسسة المصرية) including perpetual WAC inventory, multi-unit packaging (carton/piece), Cartona & MaxAB order ingestion, 6-stage delivery lifecycle, rep cash custody, treasury, and payroll.
  - Open Graph & Twitter Card tags (`og:type`, `og:title`, `og:description`, `og:image` placeholder pointing to an absolute HTTPS URL with a TODO to add a 1200x630px asset; `twitter:card=summary_large_image`).
  - JSON-LD `SoftwareApplication` script with `name`, `applicationCategory: "BusinessApplication"`, `operatingSystem: "Web"`, and `description`.
  - `<noscript>` fallback with `<h1>` and `<p>` summarizing the app and its 6-stage delivery & custody lifecycle (Preparing → Loading → Delivery → Outcome → Custody → Accountant Posting).
- Created `public/llms.txt` with a concise Markdown overview (app name & purpose, tech stack, core modules).
- Updated `vercel.json` rewrites (identity rewrite for `/llms.txt` before the SPA fallback) and added a headers rule so `/llms.txt` returns `text/plain` HTTP 200, excluding static assets from SPA fallback hijacking.
- Verification Gate: `npm run typecheck` PASS; `npm run lint` PASS (pre-existing warnings only); `npm run build` PASS (pre-existing chunk-size warning only).
- Post-deploy checks: `curl -s https://tawreed-zeta.vercel.app | head -n 50` shows updated `<title>`, meta description, Open Graph/Twitter tags, JSON-LD `SoftwareApplication`, and `<noscript>` content; `curl -s https://tawreed-zeta.vercel.app/llms.txt` returns Markdown with HTTP 200 `Content-Type: text/plain; charset=utf-8`.
- Commits `62dbeb4` (feature) and `7eb1349` (rewrite ordering fix) pushed to `main`; Vercel GitHub check reported `success` / "Deployment has completed" (READY) for `7eb1349` at https://vercel.com/yousefamrdev-2393s-projects/tawreed/HdZHDGbLF6j41tLCH2pTNRhEatWC, aliased to https://tawreed-zeta.vercel.app.
- No SQL changes; no migrations; all work is frontend static assets and routing configuration.
## 2026-12-27 - Merge lifecycle board into Cartona invoices screen
- Track: feature (plan checkpoint approved). No DB/type changes.
- `OrderLifecycleBoardTab.tsx`: added `embedded` prop to omit the outer `app-page` wrapper and
  duplicate `PageHeader` when rendered inside Cartona.
- `CartonaTab.tsx`: added a 4th manager-only sub-tab `دورة الطلبات` (`canManageLifecycle`),
  rendering the 6-stage board with its own live stage counts; badge omitted for that sub-tab.
- `Sheet.tsx`: removed the standalone `order_lifecycle` manager tab (nav, labels, render) and
  passes `canManageLifecycle={isManager}` to `CartonaTab`; role guard on `setActiveTab` kept.
- Existing `نقدي` / `آجل` / `فواتير ذات خصومات` sub-tabs and defaults unchanged.

## 2026-12-27 - Re-land six-stage marketplace delivery lifecycle + rep custody ledger
- Track: feature (plan checkpoint approved). Reverts the earlier code-only revert `64f7f21`
  by restoring the reviewed lifecycle implementation on top of current `main`.
- DB: no new remote DDL — the four lifecycle migrations were already applied remotely on
  2026-12-12 (`six_stage_delivery_custody_lifecycle`, `six_stage_lifecycle_delivered_totals`,
  `six_stage_lifecycle_stock_aggregation`, `six_stage_lifecycle_rpc_hardening`) and all three
  tables, four RPCs and `delivered_*` columns were verified live (5 Cartona orders in `loading`).
  Restored the SQL files to the repo as additive/idempotent `0062`–`0065` (0059–0061 are now HR
  migrations); no remote re-apply needed.
- Frontend: restored `OrderLifecycleBoardTab.tsx`, `DeliveryOutcomeModal.tsx`,
  `loadingSheetPrint.ts`, `useOrderLifecycle.ts`; re-applied lifecycle edits to `Sheet.tsx`
  (manager-only `order_lifecycle` + role guard), `useInvoices.ts`, `MarketplaceImportModal.tsx`,
  `marketplaceImport.ts` (keeping exported `pickDefaultRepId`); additively merged types into the
  current HR-generated `src/shared/types/supabase.ts`.
- Docs: `AGENTS.md`, `docs/workflows/TRACKS.md`, `docs/KNOWN_ISSUES.md`, `PLAN.md`, `LOG.md`
  updated to 0001–0065 applied / next 0066; deferred avg-cost and KPI route-COGS follow-ups
  re-logged for migration `0066` with its own checkpoint.
- Verification Gate: `npm run typecheck` PASS; `npm run lint` PASS (pre-existing warning only);
  `npm run build` PASS. Reviewer history carried forward: final verdict PASS WITH NOTES with all
  scoped majors/minors fixed (orig. 0062 + frontend); no blockers.

## 2026-12-09 - Internal username auth + manager-only staff provisioning
- Track: migration → feature → bugfix/refactor → docs (checkpoint approved).
- DB: added additive/idempotent `supabase/migrations/0058_internal_username_auth.sql`.
  - Dropped the anon-callable `get_email_by_phone()` enumeration oracle (KNOWN_ISSUES #6, resolved).
  - Added `reps.username` (format check + unique) and `user_roles.username/is_active`; backfilled both from existing email local-parts with global uniqueness, then rewrote `reps.email`, `auth.users.email` and `auth.identities.identity_data` to `<username>@elmasrya.internal`.
  - Hardened `current_role_name()` (inactive reps/managers lose their role) and removed the empty-DB manager bootstrap from `provision_user_role()`; provision only links confirmed users to active reps.
  - Added `public.auth_events` (manager SELECT, service-role write only).
- Edge Function: added `supabase/functions/manage-staff-auth/index.ts` — verifies caller JWT, requires `is_manager()`, scopes every target to `current_owner_id()`, supports `create_rep`, `reset_password`, `set_active` (admin ban/unban), logs to `auth_events`.
- Frontend: username-only `Login.tsx` (no signup/forgot-password/recovery), shared `src/shared/lib/authValidation.ts` (+ 12 Vitest cases), hardened `useAuth.ts` (deferred boot, `getUser()` validation, background failure preserves role, unified `signOut`), `Sheet.tsx` uses `useAuth().signOut`, `ChangePasswordModal.tsx` uses the 8-char policy, `RepModal.tsx` provisions/resets/deactivates via the Edge Function. Removed `recoveryMode.ts` and the invite-link flow.
- Types/docs: regenerated-shape updates for `reps.username`, `user_roles`, `auth_events`; KNOWN_ISSUES #6 marked resolved.
- Verification Gate: `npm run typecheck` PASS; `npm run lint` PASS (pre-existing warnings only); `npm run build` PASS (pre-existing chunk-size warning only); `npm test` PASS (12 tests).
- Follow-ups: apply `0058` to the remote project (rewrites existing auth emails — back up first), deploy `manage-staff-auth`, and seed/confirm the first manager username.

## 2026-12-08 - Screenshot/PDF marketplace order importer
- Track: feature (checkpoint approved earlier in thread). Kept existing Excel/CSV importer and added a parallel screenshot/PDF batch importer for Cartona/MaxAB/other orders.
- DB: no new migration (requested 0030 name conflicted with existing migration and schema was already applied by 0054/0055). Reused `product_external_aliases`, `source_app`/`external_order_id`, and existing save RPCs.
- Added `supabase/functions/parse-order-document/index.ts` (Supabase Edge Function): verifies JWT + `public.is_manager()`, reads `GEMINI_API_KEY` / optional `GEMINI_MODEL` (default `gemini-3.8-flash`), validates file type/count/size, calls Gemini generateContent with JSON schema, returns normalized orders.
- Added `src/features/sales/OrderDocumentImportModal.tsx`: drag/drop + picker + Ctrl+V paste, client-side image resize/compression (max 1400px / 2MB each, 6 files / 5MB total per batch), Gemini extraction, review with duplicate guard, phone/name customer match or auto-create, product alias/suggestion/manual mapping + package/unit toggle, alias upsert, sequential posting via existing cash/credit save RPCs with progress/errors.
- Wired lazy "استيراد بالصورة / PDF" buttons into CashTab and CreditTab.
- Fixes during rollout: surfaced real Edge Function JSON errors in UI; diagnosed missing `GEMINI_API_KEY` (500) then compute-limit 546 from oversized payloads; redeployed function (v6) with tighter request bounds (max 6 files, ~2MB/file, ~4.5MB total decoded).
- Verification Gate: `npm run typecheck` PASS; `npm run lint` PASS (pre-existing warnings only); `npm run build` PASS (pre-existing chunk-size warning only).
- Remaining manual checks: deploy/set Gemini secret in target env, real screenshot/PDF extraction, mobile/RTL sanity, Vercel deploy confirmation.

## 2026-05-16 - Phase 2 start
- Track: feature - unify design system, reorganize navigation, enforce mobile responsiveness.
- Confirmed by user. Investigated current shell, tokens, modal, tabs, auth, and deployment setup.
- Existing uncommitted work present; will not touch it.
- Decisions: keep Returns in group 1; add ?dir=ltr QA override; no DB changes; authenticated visual QA limited without credentials.
- Restored branded dark-blue gradient header/nav; kept supplier sub-tabs in top-level navigation.
- Added reusable 3-zone primitives (PageHeader, FilterToolbar, ResponsiveDataView), date presets, status/payment badges, mobile cards, and design tokens.
- Migrated CashTab, CreditTab, PaymentsTab and CustomersTab to PageHeader + FilterToolbar + ResponsiveDataView with date presets, loading/empty/error states, sticky desktop totals and mobile cards.
- Added live customer balance on invoice/payment selection and one-click "سداد كامل المتبقي" in customer payments.
- Added sticky modal footers with item count, total quantity and 18px bold tabular Grand Total in cash/credit invoice modals and InvoiceLineEditor.
- Hardened ?dir=ltr override in main.tsx and used border-inline-end for nav cluster dividers.
- Remaining module migrations are running in parallel; gate and reviewer pass pending.
- Batch 2 complete: Products, Expenses, Returns, Supplier Directory/Purchases/Payments/Statement, Statements, Reps, Audit, Inventory, Dashboard (Manager + Monthly) migrated to 3-zone layout with date presets where applicable, loading/empty/error states and mobile cards.
- Supplier payments now show live outstanding balance with one-click "سداد كامل المتبقي" (excludes the payment being edited).
- Fixed migration-induced JSX breakage in InventoryTab and TypeScript errors in StatementTab/SupplierPaymentsTab; cleaned new lint findings in PaymentsTab, AuditLogsTab, and quick-action context (context split into a store module to avoid react-refresh warning).
- Verification Gate: npm run typecheck PASS; npm run lint PASS (warnings only, no new blockers); npm run build PASS (chunk-size/ineffective-dynamic-import warnings only).
- Reviewer subagent returned PASS WITH NOTES. Fixed all five major findings: quick-action signals now survive tab switches and are consumed by the target tab; Customers pagination moved to ResponsiveDataView footer; supplier statement debit/credit signs follow the accounting model; role-gated stored tabs are validated before render; KPI dashboard shows error banner, em-dash placeholders and chart empty/error states.
- Root app direction now follows the ?dir override instead of being hard-coded RTL.
- Committed in two steps: supplier-purchase feature dependencies first (1171bf2), then the Phase 2 UI/UX migration (b850b75). docs/* and tmp_* left uncommitted per scope.
- Pushed main to origin. Vercel production deployment dpl_6QJcu91UCMvF8tUfo5qbLHYZa4kP (commit b850b75) reached READY at https://tawreed-zeta.vercel.app.

## 2026-11-24 - Supplier purchase migrations verification
- Track: migration. User confirmed applying supplier-purchase migrations 0026–0029.
- Inspected remote `schema_migrations`: 0026–0029 were already recorded as applied; no re-application was needed (files are additive/idempotent regardless).
- Verified live schema/privileges: `supplier_purchase_lines` exists with RLS + 1 policy; `save_supplier_purchase(jsonb,jsonb)` and `delete_supplier_purchase(uuid)` exist; anon EXECUTE revoked; authenticated EXECUTE granted; both RPC bodies include `supplier_purchase_history` archiving.
- Regenerated types with Supabase MCP and compared: all four objects present; retained the stricter hand-tuned local typings (MCP output alphabetizes and widens enums). No type file change required.
- Verification Gate: npm run typecheck PASS; npm run lint PASS (warnings only); npm run build PASS (chunk-size warnings only).
- Reviewer subagent returned PASS WITH NOTES: RLS, tenant scoping, privileges, idempotency, money types and archive/reversal logic all verified OK; no blockers. Two non-blocking follow-ups logged: restore `search_path = public, pg_temp` on the three RPC definitions, and drop the redundant `OR owner_id = auth.uid()` tenant escape in existence checks. Both belong in a new additive migration (plan checkpoint required), not in this verification.
- Updated docs/KNOWN_ISSUES.md with applied-status and follow-up notes; no new migration created.

## 2026-11-26 - Unpaid & Overdue Credit Invoices
- Track: migration → feature → docs. User confirmed the Phase 2 plan including migration
  number 0031 (0022–0030 already exist), the trigger-based 15-day rule, extending
  InvoiceDetailsModal, scoped commit, and remote migration application.
- No `WORKFLOW.md` exists in the repo; used docs/workflows/TRACKS.md with the requested
  plan checkpoint (workflow discrepancy confirmed by user).
- Created `supabase/migrations/0031_unpaid_overdue_invoices.sql`: backfill/default
  `due_date`, BEFORE INSERT/UPDATE trigger `credit_invoices_set_due_date`, and
  SECURITY INVOKER RPC `unpaid_credit_invoices_list()` returning 14 columns,
  ordered most-overdue first; anon EXECUTE revoked, authenticated granted.
- Applied migration to Supabase project `pswyzpadnicjwdqgwwtd` via MCP (`apply_migration`);
  regenerated types via MCP and added the RPC return type to `src/shared/types/supabase.ts`
  while retaining existing hand-tuned local typings.
- Added `useUnpaidCreditInvoices()` (`['unpaid-credit-invoices']`) and invalidations on
  credit invoice save/delete, payments add/edit/delete, and customer mutations.
- `CreditTab`: invoice date changes now auto-set `due_date = date + 15` via `addDays`;
  new invoices start with today + 15; due date remains manually editable.
- Added `src/features/sales/OverdueInvoicesTab.tsx` with KPI strip, status pills,
  search (invoice/customer/phone), manager rep filter, CSV export, unified-template
  WhatsApp PDF, desktop `.app-table` + mobile cards, and click-through to
  `InvoiceDetailsModal`; registered `overdue_invoices` for reps and managers in
  `Sheet.tsx` with a live red badge in `AppNavigation`.
- Extended `InvoiceDetailsModal` with A4 print, CSV export and WhatsApp PDF actions.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only, no new
  findings in changed files); build PASS (pre-existing chunk-size warnings).
- Reviewer subagent: PASS WITH NOTES, no blockers. Fixed in code: KPI strip and PDF header
  now derive totals from the same filtered rows as the table/CSV; rep add/update/delete
  invalidates `['unpaid-credit-invoices']`; CSV/print buttons and company fallback are
  bilingual; generated RPC type uses `Record<string, never>` and nullable `customer_id`;
  zero-day invoices read "مستحقة اليوم" / "Due today".
- Reviewer SQL follow-up (user-approved): created and applied
  `supabase/migrations/0032_unpaid_credit_invoices_fix.sql`. It reports the invoice's own
  `rep_id`/`rep_name` (instead of coalescing with the customer's rep, which disagreed with
  RLS and other sales tabs) while keeping the exact 14-column RPC contract, and updates
  `credit_invoices_set_due_date()` so an invoice-date change moves `due_date` to `date + 15`
  unless the statement explicitly changed `due_date`. Regenerated types: RPC signature
  unchanged; live smoke test shows 18 unpaid rows with no null reps.
- Both `0031_*` files remain applied under distinct remote timestamp versions; they were
  not renamed. `docs/KNOWN_ISSUES.md` records the duplicate-prefix note and next free `0033`.
- Verification Gate re-run on the isolated commit (HEAD + task files only): typecheck PASS;
  lint PASS (pre-existing warnings only); build PASS (pre-existing chunk-size warnings).
  The shared working tree has unrelated concurrent edits; those were not touched.

## 2026-11-26 - Product consumption analytics
- Track: feature (+ migration layer). User confirmed migration `0030`, shared hook path, local bilingual labels, and commit scope.
- Investigation: requested `0021_product_consumption_analytics.sql` conflicted with existing applied `0021_reservations_and_returns.sql`; local migrations run through `0029`. Verified the three RPC names did not exist remotely, then created additive/idempotent `0030_product_consumption_analytics.sql` and applied it via Supabase MCP to `pswyzpadnicjwdqgwwtd`.
- RPCs `product_consumption_summary(uuid,date,date)`, `product_customer_breakdown(uuid,date,date)` and `product_sales_history(uuid,date,date)` are `SECURITY INVOKER`, `STABLE`, `search_path = public, pg_temp`, return numeric(14,4)/numeric(14,2)/bigint, and inherit RLS from invoice_lines + cash/credit invoices + customers + reps. Verified live: `prosecdef=false`, `proconfig` set, grantees = authenticated/postgres/service_role only (no anon/PUBLIC).
- Regenerated remote types via Supabase MCP and merged the three signatures into `src/shared/types/supabase.ts` (retaining the local hand-tuned precision).
- Added `src/shared/hooks/useProductAnalytics.ts` (three React Query calls, `enabled: Boolean(productId)`, null date bounds normalized, `friendlyError`), `src/shared/lib/bilingual.ts` (`t(ar,en)`, `ar-EG`/`en-US` formatting from `?dir`), and `src/features/reporting/productAnalyticsReport.ts` (unified-template PDF + WhatsApp share).
- Added `src/features/products/ProductConsumptionModal.tsx`: near-fullscreen modal with AR/EN identity header, stock badge, four presets, CSV + PDF actions, four KPIs, customer table/mobile cards with share bars and statement drill-down, day/week/month Recharts trend, and collapsible invoice-line log.
- Wired analytics entry points (clickable product name + "تحليل المبيعات" button) into both `ProductsTab.tsx` and `InventoryTab.tsx` for managers and reps.
- Verification Gate: npm run typecheck PASS; npm run lint PASS (pre-existing warnings only, no new findings); npm run build PASS (chunk-size / ineffective-dynamic-import warnings only).
- Reviewer subagent returned PASS WITH NOTES (no blockers). Two majors fixed: (1) rep-facing Products tab no longer calls manager-only `product_stock_summary_v3()` — `useProductStock` now accepts `enabled` and ProductsTab passes `!isReadOnly`; (2) user approved additive `0031_product_customer_breakdown_fix.sql`, applied via MCP — customers now group by a stable key with `rep_name` from the latest line; live smoke test shows share_pct sums to 100.00 and privileges/SECURITY INVOKER unchanged.
- Also addressed reviewer minors: nullable customer ids typed as nullable and excluded from statement drill-down, all three query errors aggregated with skeleton suppressed on error, CSV invoice type localized, week buckets start Saturday, money formatting keeps two decimals. Deferred to a future migration track: `customer_statement()` / `v_customer_transactions` non-`security_invoker`, and the narrower rep `invoice_lines` policy on invoices assigned by customer.
- Re-ran Verification Gate after fixes. Final push / Vercel verification pending this entry's completion.

## 2026-11-26 - Invoice details: click-to-open, print, WhatsApp and CSV
- Track: migration (✋ approved) → feature (✋ approved). User chose additive migration
  `0033_rep_invoice_lines_assigned_customers.sql`, the `src/hooks/useInvoices.ts` barrel
  re-export, and a feature-files-only commit.
- Remote `schema_migrations` confirmed applied versions through `0032`; `docs/KNOWN_ISSUES.md`
  was stale and is now updated to next free `0034`.
- Created and applied `supabase/migrations/0033_rep_invoice_lines_assigned_customers.sql`
  via Supabase MCP to `pswyzpadnicjwdqgwwtd`. It recreates `rep_read_invoice_lines` with the
  assigned-customer branch for cash and credit, keeps manager exclusion and tenant filters,
  and includes exact rollback notes. `pg_policies` verification confirmed the new expression.
- Reviewer SQL pass: no blockers; only a non-blocking note that the inherited gate is
  `NOT is_manager()` rather than `is_sales_rep()`, to be handled in a future migration if a
  third role is ever introduced.
- Added `useInvoiceDetails(invoiceId, invoiceType)` in `src/features/sales/useInvoices.ts`
  and re-exported it from `src/hooks/useInvoices.ts`. Credit totals now come from
  `v_credit_invoices` (`paid`, `linked_payments`, `remaining`) so FIFO-allocated unlinked
  payments match CreditTab instead of being silently omitted.
- Added `src/features/sales/InvoiceDetailsModal.tsx`: responsive near-fullscreen modal with
  header info, line items, direct payments plus pooled allocation, status, A4 print,
  WhatsApp PDF and UTF-8 CSV. `src/features/statements/InvoiceDetailsModal.tsx` is now a
  compatibility re-export, so statement and overdue drill-downs share the new implementation.
- `Modal.tsx` gained optional `panelClassName` and a `ReactNode` title without changing
  existing modal sizing. `CashTab.tsx` / `CreditTab.tsx` now expose clickable rows/cards,
  linked invoice numbers and "عرض / طباعة" for managers and reps; edit/delete are still
  restricted and stop propagation.
- `pdfGenerators.ts` gained `buildInvoicePdfHtml`, `printInvoice` and
  `shareInvoiceWhatsApp`, all built on `buildUnifiedReportTemplate` with normalized
  Egyptian phone numbers handled by `sharePdfBlobViaWhatsApp`.
- Relevant customer/payment/invoice save/delete mutations invalidate `['invoice-details']`
  to avoid stale reopened modals.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only, none in changed
  files); build PASS (pre-existing chunk-size / ineffective-dynamic-import warnings only).
- Reviewer pass on the implementation returned PASS WITH NOTES with two majors and three
  minors; all were fixed in scope (canonical credit totals, cache invalidation, PDF payment
  history, keyboard/nested-interactive cleanup, phrasing-level modal title). The follow-up
  re-review returned PASS WITH NOTES; its two cosmetic notes (duplicate PDF totals and
  row-order mismatch) were also fixed.
- Authenticated RTL/LTR 375px/1440px visual QA was offered but skipped by user (no login
  credentials supplied); recorded as a limitation in PLAN.md.
- Commit scope: only this feature's files plus its PLAN/LOG/known-issues updates. Other
  pre-existing uncommitted work (Phase 2/3 files, `Personal/`, `tmp_*`) was left untouched.
- Feature commit `b04c6ee` was pushed to `main`; Vercel production deployment
  `dpl_DEGVpv5HpoYNGGhhHDNzGeXep1fv` reported READY for that SHA. A docs-only follow-up
  records the deployment status; no application code changed after verification.

## 2026-11-27 - System Alerts: live notifications and نواقص purchase list
- Track: feature ✋ (plan checkpoint approved) with its migration layer. User confirmed
  migration number `0037` (requested `0025` was already applied), defaulted override argument,
  10,000 EGP high-custody default, drawer path, remote application/type sync, push and Vercel
  verification. `WORKFLOW.md` is absent; `docs/workflows/TRACKS.md` was followed.
- Created `supabase/migrations/0037_notifications_and_low_stock_10.sql`: tenant thresholds,
  effective-threshold `product_stock_summary_v3()`, `notifications` table + RLS/index, rep
  activity triggers, `save_credit_invoice(jsonb,jsonb,boolean DEFAULT false)` with override
  notification, SECURITY INVOKER `get_operational_alerts()` and SECURITY DEFINER
  `mark_notifications_read(uuid[])`. Applied via Supabase MCP; live checks confirmed the
  migration version, RLS, policy, index, triggers, signatures, `search_path` and grants.
- Regenerated types via Supabase MCP and merged the new table/RPCs/threshold columns and the
  third `save_credit_invoice` argument into `src/shared/types/supabase.ts` while retaining the
  hand-tuned local typings.
- Added `src/hooks/useNotifications.ts` (React Query 15s polling, unread and critical counts,
  mark-read mutation) and
  `src/features/notifications/NotificationsDrawer.tsx` (severity groups, direct navigation,
  notification log with unread dots and mark-all-read, "طباعة النواقص").
- `Sheet.tsx` header now has a bell with a live rose badge; drawer navigation switches tabs and
  preselects the inventory low-stock filter; the drawer is mounted from the shell.
- `InventoryTab.tsx` gained "طباعة النواقص (N)" and "مشاركة النواقص واتساب", a low-stock KPI
  label and filter renamed to نواقص (≤10); `InvoiceLineEditor.tsx` now warns at ≤10.
- `pdfGenerators.ts` gained `buildLowStockReportHtml`, `printLowStockReport` and
  `shareLowStockWhatsApp` on `buildUnifiedReportTemplate`, with 7 columns and a blank
  `الكمية المطلوبة (Order Qty)` box (`min-width: 90px`); `report.ts` routes low-stock reports
  through the same template. `lowStock.ts` fetches rows for the drawer.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only, none new);
  build PASS (pre-existing chunk-size warning only).
- Reviewer returned PASS WITH NOTES; all actionable in-scope notes were addressed: alert
  navigation now remounts Inventory with the correct filter (stock/expiry → alerts view), the
  global `N` shortcut ignores key repeat and open dialogs, low-stock print/share are gated by
  `export_print`, the notification log has its own loading state, and new products default to
  the 10-unit threshold. Realtime publication was not enabled by a second migration; the
  15-second poll keeps the badge live without another schema change.
- Docs updated: canonical `INVENTORY_AND_STOCK_REPORT.md` + `docs/docs.md` snapshot, README
  structure, `SYSTEM_ARCHITECTURE.md`, and `KNOWN_ISSUES.md` next migration (`0038`).
- Reviewer follow-up returned PASS WITH NOTES (no blockers); the remaining snapshot drift was
  already fixed before this log entry.
- Feature commit `3d6f486` was pushed to `main`; Vercel production deployment
  `dpl_4Gp1U8xP4GdRK88rKA3EnNUsSzRv` reported READY for that SHA. This docs-only follow-up
  records the deployment status; no application code changed after verification.

## 2026-11-28 - Physical stock count sheet (print + WhatsApp)

- `WORKFLOW.md` is absent; `docs/workflows/TRACKS.md` governed the `feature` track. The Phase 2
  plan checkpoint was presented and confirmed before implementation.
- Appended `StockCountRow`/`StockCountReportInput`, `STOCK_COUNT_REPORT_CSS`,
  `buildStockCountReportHtml`, `printStockCountReport` and `shareStockCountWhatsApp` to
  `src/features/reporting/pdfGenerators.ts` using `buildUnifiedReportTemplate`, `printHtml`
  (A4/12mm) and `generatePdfFromHtml` + `sharePdfBlobViaWhatsApp`. `report.ts` was inspected but
  unchanged.
- `InventoryTab.tsx` gained `طباعة جرد` and `مشاركة كشف الجرد واتساب` buttons plus an
  all-active/filtered scope toggle, gated by `canExportPrint && can('view_inventory')`. Rows are
  sorted by category → product `sort_order` → Arabic name, with the products-query error surfaced.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only, none new); build PASS
  (pre-existing chunk-size warning only).
- Reviewer returned PASS WITH NOTES; all notes were fixed (centered index/write-in cells via
  higher-specificity selectors, bold English product name, and `productsError` wired into the
  data view). Re-verified: computed styles show centered cells, 700-weight English name,
  `text-align: end` + tabular numerals for system stock.
- Static A4 QA in both `rtl` and `ltr`: blank boxes measured 126×30px and 94×30px, `thead`
  computed `table-header-group`, rows `break-inside: avoid`, sign-off flex/space-between with
  28px top margin at 14px/700, and no SKU repeated across generated PDF pages. Arabic PDF text
  extraction is unreliable with Persian-form shaping, so header repetition was confirmed on the
  LTR PDF and via computed styles for RTL; authenticated in-app preview remains unverified.
- Commit scope: only `pdfGenerators.ts`, `InventoryTab.tsx`, `PLAN.md` and `LOG.md`. Pre-existing
  uncommitted catalog-grouping work in `pdfGenerators.ts` plus all docs/supplier-return/`tmp_*`
  work was left untouched.
- Feature commit `deb634a` was pushed to `main`, but its Vercel build (and the earlier `6df2d61`
  build) failed: committed `Sheet.tsx` imports `SupplierReturnsTab`, which existed only as
  untracked local work. With user approval, `85af098` committed the supplier-return components,
  hook, regenerated types and migrations `0039`/`0040` as source only (not applied). Vercel
  production deployment `dpl_J85HwWTP8sCGJxe6cCUCcdawb7Uu` then reported READY for `85af098`,
  which includes the stock count sheet.

## 2026-11-28 - A5 print/PDF default + printable documents

- Tracks: `refactor` (A5 defaults, approved Phase 2 checkpoint) then `feature` (printable
  documents, approved plan). `docs/workflows/TRACKS.md` governed both; `WORKFLOW.md` is absent.
- No schema/RLS changes; no applied migration edited. All work is additive frontend code.
- `pdfShare.ts`: added `PaperSize = 'a4' | 'a5'`; default `a5` with 559px html2canvas width,
  `jsPDF('p','mm','a5')`; A4 still 794px/`a4`. `printHtml` now emits A5
  `size: A5 portrait; margin: 8mm` (A4 → `A4 portrait; 12mm`), sets the print window `dir`,
  makes `.pdf-root` fluid for print, and injects central A4 geometry overrides so explicit
  A4 exports keep their original 794px layout and typography.
- `pdfGenerators.ts` / `productAnalyticsReport.ts`: compact A5 `UNIFIED_REPORT_CSS` (the brief's
  `UNIFIED_STYLES`), low-stock/stock-count CSS, statement/catalog/invoice widths and the
  8-column analytics table rebuilt with fixed percentage widths; direction propagated through
  print and WhatsApp helpers.
- `OverdueInvoicesTab.tsx`: 10-column overdue table given an A5 fixed layout with wrapped
  numeric cells; direction derived from UI language. Labels still advertising A4 were
  corrected in `ProductsTab.tsx` and `InvoiceDetailsModal.tsx`.
- New `src/features/reporting/printableDocuments.ts`: customer/supplier payment receipts,
  expense voucher, monthly payroll register and generic tabular list builders + `printHtml`
  wrappers on the unified A5 template.
- Print buttons wired into `PaymentsTab`, `SupplierPaymentsTab`, `ExpensesTab` (header list +
  per-row receipt) and `PayrollSection` (per-slip + full monthly register), all gated by
  `can('export_print')`.
- First reviewer pass FAILED on three blockers: explicit A4 did not restore A4 geometry,
  fixed 559px root conflicted with 8mm print margins, and wide tables could clip. Fixed centrally
  in `pdfShare.ts` (`A4_OVERRIDE_CSS`, `A5_PRINT_CSS`) plus the compact overdue table; stale A4
  labels/comments corrected. Re-verification: A5 MediaBox 419.53×595.28 in RTL and LTR for
  unified/stock/low-stock/invoice/salary/analytics/overdue/receipt/payroll/generic, root 559px
  with 523px tables and no scroll overflow; A4 override renders 794px at 15px and MediaBox
  595.28×841.89. Authenticated in-app print preview remains unverified (no credentials).
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only); build PASS
  (pre-existing chunk-size warning only). Final reviewer re-pass pending.
- Final reviewer returned FAIL on one major and two minor findings; all were fixed: A4 browser
  print now uses `A4_PRINT_CSS` (A4 typography with a fluid root) so a 794px canvas cannot exceed
  the 12mm page margins; salary-slip print/WhatsApp actions are gated by `export_print`; and
  `catch (err: unknown)` replaces `any` in `pdfShare.ts`. Re-verified in an iframe sized to the
  printable area: A4 renders 703px/15px with `size: A4 portrait; margin: 12mm;`, A5 renders
  499px/13px with `size: A5 portrait; margin: 8mm;`.
- Commit, push, Vercel READY and bulk-selection feature still pending at this point.

## 2026-11-28 - Bulk checkbox selection with print/delete

- Track: `feature`; plan checkpoint presented and approved by the user before edits.
- Added `src/shared/hooks/useRowSelection.ts`: id-set selection, `toggle`, `toggleCurrentPage`,
  `isSelected`, `clear`; `selectedRows` is derived only from currently visible rows, so a filter
  or page change cannot cause stale records to be printed or deleted.
- Added `src/shared/ui/BulkActionBar.tsx`: sticky RTL toolbar with selected count, print/delete
  (rendered only when the corresponding action is permitted) and clear-selection button.
- Wired checkboxes into CashTab, CreditTab, OverdueInvoicesTab, PaymentsTab, ExpensesTab and
  SupplierPaymentsTab for both desktop tables and mobile cards. Clicking a checkbox stops row
  propagation so details modals do not open; overdue mobile cards changed from `<button>` to a
  keyboard-accessible `div` (no nested interactive ARIA role) to avoid nested interactive elements.
- Bulk print calls `printGenericDocument` once for the checked rows (one A5 document, not one
  print dialog per row). Bulk delete uses each view's existing mutation sequentially with a
  native confirmation, aggregates failures into one toast and clears selection at the end.
- Print is gated by `can('export_print')`; delete keeps each view's existing `isReadOnly` rule.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only, no new warnings from
  new files); build PASS (pre-existing chunk-size warning only).
- Combined-diff reviewer returned PASS WITH NOTES. All six notes fixed: CashTab footer colSpan
  corrected (`canSelect ? 8 : 7`); overdue mobile card keyboard handler scoped to the card itself
  and its invalid `role="button"` removed; new `any` removed from Payments/Expenses selection code
  via `Record<string, unknown>`; `useRowSelection` now keys selection to the visible row-id set so
  page/filter changes cannot restore stale selections (without a lint-new setState-in-effect);
  supplier-payment dates formatted consistently with `ar-EG`; selection is cleared only when bulk
  print succeeds. Final re-review pending.
- Verification Gate re-run after fixes: typecheck PASS; lint PASS (pre-existing warnings only);
  build PASS (pre-existing chunk-size warning only).
- Reviewer re-pass returned FAIL on one remaining blocker: revisiting a previously seen page/filter
  key restored ids stored for that key. Fixed by resetting the keyed selection during render when
  `viewKey` changes (React's supported derived-state adjustment), so leaving a page discards the
  selection immediately. Lint remains clean of new warnings.

## 2026-11-28 - Bulk invoice print: full details, one invoice per A5 page

- Track: `feature`; Phase 2 plan checkpoint presented and approved by the user before edits.
- User reported that bulk print emitted only a summary table. Cash, Credit and Overdue invoice
  views now call the new `printInvoicesBatch()` instead of `printGenericDocument()`.
- `src/features/sales/useInvoices.ts`: extracted the query body into exported
  `fetchInvoiceDetails(id, type)`; `useInvoiceDetails()` keeps the same query key/cache and reuses
  it. RLS scope and totals logic are unchanged.
- New `src/features/sales/invoicePdfInput.ts`: one `buildInvoicePdfInput()` mapper shared by
  `InvoiceDetailsModal`, `PostSaveInvoicePrintPrompt` and the batch printer, so bulk pages exactly
  match the existing single-invoice print.
- New `src/features/reporting/bulkInvoicePrint.ts`: loads all selected invoices in parallel with
  per-invoice error isolation, builds each `buildInvoicePdfHtml()` document inside a
  `.pdf-print-page` section, appends print-only `break-after: page` CSS (last page resets to auto),
  and calls `printHtml(..., 'a5')` once. Returns printed/loaded/failed counts; partial failures
  show one toast, all failures or a blocked popup show the appropriate message, and selection is
  cleared only after a successful print.
- `BulkActionBar` gained an optional `busy` prop; the three invoice views disable print/delete/
  clear while details are being fetched.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only); build PASS
  (pre-existing chunk-size warning only).
- Static print QA of a two-invoice combined document: `@page size: A5 portrait; margin: 8mm;`,
  2 sections/2 `.pdf-root` elements at fluid 499px with 0 overflow, and both page-break rules
  present.
- Reviewer returned PASS WITH NOTES on failure-state handling; fixed in all three handlers:
  selection is cleared only when printing succeeds with zero failed loads, the popup-blocked toast
  is always shown on failure, partial failures keep the selection for retry, and all-failure cases
  no longer claim anything was printed (Overdue messages are bilingual). Gate re-run after the fix:
  typecheck PASS; lint PASS (pre-existing warnings only); build PASS (pre-existing chunk warning).
  Final reviewer verdict: PASS.
- Commit `153d525` (22 task files only; no `a5-qa.html`, `tmp_*` or `Personal/`) pushed to `main`.
  Vercel production deployment `dpl_4ZXFg8L9iRAfznbL2ddZbnzeyP2A` reached READY for that SHA and is
  aliased to https://tawreed-zeta.vercel.app, which responded successfully. This docs-only
  follow-up records the deployment status; no application code changed after verification.

## 2026-11-28 - Clickable supplier-purchase invoices with details and print

- Track: `feature`; plan checkpoint presented and approved by the user before edits.
- New `src/features/suppliers/SupplierPurchaseDetailsModal.tsx`: read-only RTL modal built on
  `Modal`, showing supplier, date, invoice no., payment type, notes, total, and every item line
  (product, SKU, batch, expiry, qty, unit cost, line total). Uses the RLS-scoped
  `useSupplierPurchaseLines()` hook with loading/empty/error+retry states and never mutates data.
- The modal's print button calls `printSupplierPurchase()` with the already-loaded lines, so the
  global A4/A5 preference and the compact document template are reused. It is shown only when
  `can('export_print')`; a popup-blocked or failed print is reported in the modal footer.
- `SupplierPurchasesTab.tsx`: desktop rows and mobile cards now open the details modal; checkbox
  cells and the action group call `stopPropagation`, and an explicit «تفاصيل» button was added
  to both views. The actions column was widened to fit four buttons. Edit/delete/bulk-print flows
  and their guards are unchanged.
- No schema, migration or RLS changes; no service-role access, no new `any`, money via
  `formatMoney`/`formatNumber`, logical Tailwind utilities only.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only, no new warnings from
  the new file); build PASS (pre-existing chunk-size warning only).
- Reviewer verdict: PASS WITH NOTES — no blockers or majors. Both nits were accepted as-is: the
  whole row/card is a mouse convenience while keyboard users have the explicit «تفاصيل» buttons,
  and printing a zero-line purchase matches the existing tab print behavior (the document shows
  «لا توجد أصناف مسجلة»). No code changes were needed after the review.
- Commit `3afc40a` pushed to `main`. Vercel production deployment
  `dpl_8FSRBwCcGBKDSyYWDVjD7ooRJUFN` reached READY for that SHA and is aliased to
  https://tawreed-zeta.vercel.app, which responded successfully. This docs-only follow-up records
  the deployment status; no application code changed after verification.

## 2026-11-28 - Global paper size, compact print layout, supplier-purchase printing

- Track: `feature`; plan checkpoint approved (global header selector, all printable documents).
- `src/shared/lib/pdfShare.ts`: added localStorage-backed `getPreferredPaperSize()` /
  `setPreferredPaperSize()` and `PAPER_SIZE_STORAGE_KEY`. `printHtml()` and
  `generatePdfFromHtml()` now use `explicit ?? preference` (A5 default). `A4_OVERRIDE_CSS` was
  reduced to geometry only (794px root, meta min-width, table-layout); the old large-font and
  large-padding overrides were removed. Exported `PRINT_PAGE_BREAK_CSS` for shared batch use.
- `src/shared/ui/PaperSizeSelect.tsx`: compact RTL A5/A4 toggle with `aria-pressed`, rendered in
  `Sheet.tsx` header only for users with `export_print`; cross-tab storage sync included.
- `src/features/reporting/pdfGenerators.ts`: `UNIFIED_REPORT_CSS` compacted (root padding
  16/18 → 10/12, company 19 → 16px, header/banner/section spacing halved, table cells 8/7 →
  4/3px, fonts 13/12.5 → 11/10.5px, footer 11 → 10px). Low-stock table, stock-count boxes,
  category rows, signoff and rep-summary spacing tightened. Hard-coded A4 label buttons changed
  in `InvoiceDetailsModal.tsx` and `ProductsTab.tsx`; `bulkInvoicePrint.ts` no longer forces A5
  and imports the shared page-break CSS.
- `src/features/reporting/printableDocuments.ts` and `productAnalyticsReport.ts`: receipt,
  payroll, wide-table and analytics typography/padding tightened for denser pages.
- `src/features/suppliers/useSuppliers.ts`: extracted RLS-scoped `fetchSupplierPurchaseLines()`
  so the hook and the print builder share the same anon query.
- New `src/features/reporting/supplierPurchasePrint.ts`: builds a full purchase document on the
  unified template (supplier, date, invoice no., payment type, notes, item lines with SKU/batch/
  expiry/qty/cost/total) and prints single or batch documents; batch loads lines in parallel,
  isolates failures, and emits one print job with one document per sheet.
- `SupplierPurchasesTab.tsx`: header list-print, per-row print (desktop + mobile cards),
  checkbox selection and `BulkActionBar` bulk print, all gated by `export_print`; company name
  comes from settings; partial/all failure states show explicit toasts and keep selection.
- Verification Gate: typecheck PASS; lint PASS (pre-existing warnings only, no new warnings from
  the new files); build PASS (pre-existing chunk-size warning only).
- Static QA using `a5-qa.html` (RTL + LTR): 559px root, 0 overflow, 47px header, 34px rows for
  the unified table; supplier document 8 rows/0 overflow; preference A4 emitted A4/12mm print
  rule plus 794px override and no old inflation CSS; preference A5 emitted A5/8mm with no A4
  override; both A4 and A5 PDF blobs generated successfully.
- Reviewer verdict: PASS WITH NOTES — no blockers, majors or minors. Two nits: the supplier list
  print omits the currency suffix (kept intentionally to match the other tabular list prints such
  as Supplier Payments) and LTR dates used `en-GB` in `fmtDate`; the latter was changed to `en-US`
  for consistency with the other generators. Verification Gate re-run after the fix: typecheck
  PASS; lint PASS (pre-existing warnings only); build PASS.
- Commit `696b8e7` pushed to `main`. Vercel production deployment
  `dpl_9E73w7NKRYLJESiDwHsPGzMaQgN5` reached READY for that SHA and is aliased to
  https://tawreed-zeta.vercel.app, which responded successfully. This docs-only follow-up records
  the deployment status; no application code changed after verification.
## 2026-12-02 - Customer opening balance unification (Option A)
- Track: migration/feature (approved) - unify opening balance as receivable across balances, payments, credit limits, statements, dashboard.
- Applied 0050_customer_opening_balance_ledger.sql: added customers.credit_limit; created v_customer_live_balances (opening + confirmed credit - down payments - linked/unlinked payments - credit_balance returns, opening cleared before FIFO invoice allocation); replaced v_credit_invoices, v_customer_statement, kpi_summary receivables, receivables_aging; added projected-balance credit-limit validation in save_credit_invoice.
- Applied 0051_fix_credit_limit_lookup.sql: appended credit_limit to v_customer_live_balances (0050 omitted it, breaking limit lookup).
- Regenerated/merged supabase types. Added useCustomerLiveBalances; invalidated customer-live/kpi/statement queries on customer/payment/invoice/return mutations.
- CustomersTab: opening balance label/helper, credit limit field, current due column/card with MoneyText highlight. PaymentsTab: remaining opening + unpaid invoices = total breakdown, general/opening-balance payment option, full-settle handles selected invoice/opening/total. CreditTab: live balance banner includes opening balance, projected balance, credit-limit meter and manager override prompt.
- FormModal: optional field help text. save_credit_invoice hook accepts p_manager_override.
- Verification: typecheck pass, lint pre-existing warnings only, build pass.
- Known issue: 0050 view omitted credit_limit column; fixed by 0051. Future migrations start at 0052.

## 2026-12-03 - Multi-unit packaging (package/carton + single unit)
- Track: migration → feature. Plan checkpoint approved; `WORKFLOW.md` still absent, governed by docs/workflows/TRACKS.md.
- Created and applied `supabase/migrations/0051_product_packaging_units.sql` to project `pswyzpadnicjwdqgwwtd` (recorded as `0051_product_packaging_units` alongside the earlier `0051_fix_credit_limit_lookup`). Re-used the number after user selection; no applied file was edited.
- Added `products.has_package/package_unit/units_per_package/package_price/package_cost` and `sold_unit_type/unit_label/conversion_factor/base_qty` on invoice_lines, sales_return_lines and supplier_purchase_lines; backfilled `base_qty = qty`. Added `resolve_line_packaging()` and trigger `set_packaging_line_fields()`; replaced save_cash_invoice, save_credit_invoice, save_sales_return and save_supplier_purchase so `base_qty = ROUND(qty × conversion_factor, 4)` drives stock while `line_total` stays `qty × unit_price`. Widened `product_stock_summary_v3` and revoked anon/PUBLIC from stock helpers.
- Live verification: schema_migrations contains 0051_product_packaging_units; all new columns exist on all four tables with expected types/nullability.
- Merged generated types into src/shared/types/supabase.ts (products, three line tables, stock summary v3, resolve_line_packaging RPC).
- Shared helpers: formatPackagedStock/splitPackagedStock/formatQtyWithUnit in src/shared/lib/format.ts; package unit options and selector labels in src/shared/lib/productUnits.ts.
- ProductsTab: packaging toggle "يباع بالعبوة / الكرتونة وبالوحدة الفردية", package unit/count/price inputs, automatic unit price via integer-piastre division with manual override, both prices in desktop/mobile lists.
- InvoiceLineEditor + bulk matrix: package vs single-unit options (`باكتة (12 كيس)` / `كيس (فردي)`), auto price on unit switch, base-unit conversion hint, packaged stock display, validation on `qty × conversion_factor`; cash/credit/returns payloads carry unit_label/sold_unit_type/conversion_factor.
- InventoryTab and low-stock/A5 PDFs show full packages + loose units with the base-unit total; invoice details modal and A5 invoice PDF show the stored unit label with quantity; product catalog PDF shows both prices.
- Verification Gate: npm run typecheck PASS; npm run lint PASS (pre-existing warnings only, no new blockers); npm run build PASS (pre-existing chunk-size warning).
- Reviewer subagent pass pending at time of writing; append verdict after it returns.

## 2026-12-04 - Unified Arabic-aware search across tabs and pickers
- Track: feature. Plan checkpoint approved; governed by `docs/workflows/TRACKS.md` (`WORKFLOW.md` absent). User chose to commit the search work together with the in-progress packaging changes, convert the two unused pickers instead of deleting them, and include audit-log search.
- `searchableSelectUtils.ts`: `normalizeSearchText` now also strips bidi/zero-width marks and maps Arabic-Indic/Persian digits to ASCII; added `normalizePhoneDigits` (digits only, `00` stripped, `201…`→`01…`); `scoreOption` also matches token digits against phone digits so pickers find `+201012345678` from `010 1234`.
- New `src/shared/hooks/useTextFilter.ts`: pure `filterByText` (empty query returns items unchanged; whitespace tokens; every token matches normalized text or, when it has ≥2 digits, a normalized phone) + memoized `useTextFilter`.
- Migrated 15 list tabs off inline `toLowerCase().includes`: Customers, SupplierDirectory, Statement, Cash, Credit, Payments, SupplierPayments, SupplierPurchases, SupplierReturns, Products, Inventory, Expenses, OverdueInvoices, Returns, Reps. Existing date/rep/status/category/balance filters run first; the text filter runs on the scoped array before pagination.
- Customer/supplier/invoice lookups are now `useMemo` maps in Cash, Credit, Payments, Returns and the three supplier tabs, removing repeated `.find` scans and letting name/phone be searched in one pass.
- Pickers: `SearchableCustomer` and `SearchableProductCombobox` rewritten as `SearchableSelect` wrappers (balance, price and on-hand stock display kept); `BulkProductMatrixModal` product filter uses `useTextFilter`; `useAuditLogs` uses `filterByText` within its existing 500-row window.
- Logic check (throwaway compile via esbuild, deleted afterwards): all Arabic-variant, Arabic-Indic digit, phone-format (`010 1234`, `+20…`, `00 20…`), multi-token AND, empty-query and picker-ranking assertions passed.
- Verification Gate: `npm run typecheck` PASS; `npm run lint` PASS (pre-existing warnings only, no new ones); `npm run build` PASS (pre-existing chunk-size warning only).
- Reviewer subagent (read-only): PASS WITH NOTES. Fixed actionable notes: Cash/Credit/Returns row serials now use filtered counts; removed searchable `'-'` supplier fallback in supplier tabs; Payments search now matches displayed payment-method label; `SearchableCustomer` accepts/forwards `disabled`; `SearchableSelect` follows document LTR/RTL dir. Accepted notes: inline field callbacks defeat `useMemo` but keep Map lookups fresh; some pre-existing `any` remains outside the search-specific changes.
- No SQL/RLS changes. `PLAN.md` section appended.
- Commit `64e5b2c` pushed to `main`; Vercel production deployment `dpl_KymujUt6qJnFbQUMXod9naPZDKPe` reached READY and is aliased to https://tawreed-zeta.vercel.app (HTTP 200). This docs-only follow-up records the status; no application code changed after verification.

## 2026-12-05 - Cartona/MaxAB marketplace batch importer
- Track: feature. Plan checkpoint approved; governed by `docs/workflows/TRACKS.md`. Migration `0054` was applied to project `pswyzpadnicjwdqgwwtd` before this entry.
- DB (migration `0054`, additive/idempotent): `product_external_aliases` (per-owner alias of an external product title -> `products.id`, RLS enabled with a manager policy, unique on `owner_id, source_app, normalized_external_name`); `source_app` + `external_order_id` on `cash_invoices` and `credit_invoices` with partial unique indexes (`WHERE external_order_id IS NOT NULL`) so re-uploading a file cannot double-import an order; `save_cash_invoice` / `save_credit_invoice` recreated with identical signatures to persist the two new fields from the `p_invoice` JSON. No applied migration edited, no data rewritten.
- Parser `src/features/sales/marketplaceImport.ts`: SheetJS in-browser read (`.xlsx` / `.xls` / `.csv`), Arabic/English header detection with manual remap, Excel serial + DMY/ISO date normalization, order grouping by external order id (synthetic `ROW-n` when absent), phone/name customer matching, and three-tier product matching (exact alias -> token overlap >= 60% -> manual).
- Modal `src/features/sales/MarketplaceImportModal.tsx`: three steps (source/file -> review/mapping -> result). Per-order include toggle, duplicate badge, customer selection or auto-create, rep selection, per-line product picker + package/unit toggle, ready counter, sequential posting with progress and per-order failure count. Aliases are upserted when a product is mapped or the unit is changed. Batch customer creation is deduped by normalized phone/name.
- Duplicate lookup now uses a dedicated `useImportedExternalOrderKeys` hook reading the base invoice tables, because `v_credit_invoices` predates `source_app` / `external_order_id`; the DB partial unique index remains the hard guard.
- CashTab and CreditTab each render the modal behind an import button (`initialType` `cash` / `credit`), hidden when the tab is read-only.
- Types merged into `src/shared/types/supabase.ts`; `xlsx` added to dependencies.
- Verification Gate: `npm run typecheck` PASS; `npm run lint` PASS (pre-existing warnings only, no new ones); `npm run build` PASS (pre-existing chunk-size warning only).
- Reviewer subagent pass pending at time of writing; append the verdict after it returns.
- Manual sample-file verification (25 orders, remap one product, re-upload to confirm duplicate prevention + alias auto-match) still pending.


## 2026-12-05 - Fix 0054 packaging regression + marketplace importer hardening
- Track: migration then bugfix (approved). Reviewer returned FAIL: 0054 rebuilt save_cash_invoice/save_credit_invoice from the pre-0051 bodies, dropping multi-unit packaging (resolve_line_packaging, sold_unit_type/unit_label/conversion_factor/base_qty, base-unit ATP/on-hand checks, zero-qty guard, base-qty stock movements). Live impact was zero only because no product had has_package = true.
- Applied new additive migration \ 055_restore_packaging_invoice_rpcs.sql\ to \pswyzpadnicjwdqgwwtd\: both RPCs recreated from the 0051 packaging bodies with source_app/external_order_id still persisted; UPDATE now uses COALESCE(NULLIF(new,''), existing) so editing an imported invoice keeps its duplicate guard; source_app CHECKs added to both invoice tables; reps get a read-only SELECT policy on product_external_aliases. Signatures unchanged. Live verification: both functions contain packaging + external branches and preserve provenance; constraints and rep policy present.
- Importer bugfix pass: per-order DB error reasons shown in step 3; auto-created customers are deleted when their invoice fails (and removed from the batch cache); representative_id is passed on auto-create (0035 rep policy); header detection is exact-first then whole-word with no generic-word stealing (Order Date no longer becomes order id); unitPrice included in the manual-mapping gate; zero qty/price orders are counted as invalid and blocked; synthetic ids use a per-file prefix (name+size+first row hash); due dates use local-time addDays from shared format; suggested matches are unchecked until confirmed; fuzzy matching uses whole words (with Arabic ال tolerance); alias cache has loading/error state and refreshes after an upsert; empty-file review state added; duplicate-key fetch pages past 1000 rows.
- Lazy-loaded the import modal (React.lazy + Suspense) and excluded SheetJS from the eager vendor chunk in vite.config.ts: vendor 1,146 kB -> 816 kB, importer chunk 353 kB loaded on demand.
- Docs: README feature/structure updated; docs/KNOWN_ISSUES.md documents 0054->0055, updates the next free number to 0056 and notes the SheetJS advisory.
- Verification Gate (re-run after final edits): npm run typecheck PASS; npm run lint PASS (pre-existing warnings only, no new ones); npm run build PASS (pre-existing chunk-size warning only). Independent reviewer subagent could not run this turn (provider usage limit); manual code/SQL spot-check confirmed 0055 restores packaging + preserves provenance + adds constraints/policies, and importer UI has no RTL/logical-utility/any violations in new code.
- Manual sample-file verification still pending (real Cartona/MaxAB CSV/XLSX: 25 orders, remap one product, re-upload to confirm duplicate prevention + alias auto-match).
