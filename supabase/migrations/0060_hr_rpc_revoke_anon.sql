-- 0060_hr_rpc_revoke_anon.sql
-- Hardens HR payroll RPC EXECUTE privileges by explicitly revoking anon
-- (Supabase default privileges grant EXECUTE to anon independently of PUBLIC).
-- Additive and idempotent.
--
-- Rollback notes:
--   Not recommended to restore anon EXECUTE on manager-only payroll RPCs.

REVOKE ALL ON FUNCTION public.monthly_payroll_summary_v2(int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.monthly_payroll_summary_v2(int, int) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.settle_monthly_payroll(int, int, date, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_monthly_payroll(int, int, date, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.monthly_payroll_summary(int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.monthly_payroll_summary(int, int) TO authenticated, service_role;
