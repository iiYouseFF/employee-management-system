-- Migration 0043: Expenses audit trigger fix + migration history repair
--
-- Purpose:
--   1. Fix known defect #2 (docs/KNOWN_ISSUES.md): the generic audit trigger
--      referenced NEW.title / OLD.title on `expenses`, but the real column is
--      `description`. Any INSERT/UPDATE/DELETE on expenses raised
--      `record "new" has no field "title"` (or OLD) and rolled back.
--   2. Mark the pending local `0038_hr_attendance_loans_payroll` as applied in
--      remote migration history without running its body. Its employee backfill
--      would recreate HR rows from the retained reps and undo the 0042 reset.
--      Supabase CLI `migration repair` is unavailable for this project (CLI
--      account lacks access), so the equivalent history row is inserted here.
--
-- Scope: no table rows are modified by this migration. Supplier data, balances,
-- and all retained/deleted datasets from 0042 are left exactly as they are.
--
-- Idempotent: CREATE OR REPLACE plus INSERT ... ON CONFLICT DO NOTHING.
-- No schema/signature changes: no type regeneration required.
--
-- Rollback notes:
--   - Restore the previous fn_audit_log_trigger() body from 0019_audit_logs.sql.
--   - Delete the repair row:
--       delete from supabase_migrations.schema_migrations
--       where version = '20261127150000' and name = '0038_hr_attendance_loans_payroll';
--   Do not re-run the 0038 body after the 0042 reset; it would re-seed employees.

-- ---------------------------------------------------------------------------
-- 1. Recreate the audit trigger function with the correct expenses column
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_audit_log_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_id uuid;
  v_actor_id uuid;
  v_actor_email text;
  v_actor_name text;
  v_actor_role text;
  v_table text;
  v_record_id text;
  v_action text;
  v_old jsonb;
  v_new jsonb;
  v_changed text[] := '{}';
  v_desc text := '';
  k text;
BEGIN
  v_table := TG_TABLE_NAME;
  v_action := TG_OP;
  v_actor_id := auth.uid();

  -- Determine owner_id
  IF v_action = 'DELETE' THEN
    BEGIN
      v_owner_id := OLD.owner_id;
    EXCEPTION WHEN undefined_column THEN
      v_owner_id := public.current_owner_id();
    END;
  ELSE
    BEGIN
      v_owner_id := NEW.owner_id;
    EXCEPTION WHEN undefined_column THEN
      v_owner_id := public.current_owner_id();
    END;
  END IF;

  -- Fallback owner_id if not found on record
  IF v_owner_id IS NULL THEN
    v_owner_id := public.current_owner_id();
  END IF;

  -- If still null (e.g. system background job without auth context), try get_manager_id
  IF v_owner_id IS NULL THEN
    BEGIN
      v_owner_id := public.get_manager_id();
    EXCEPTION WHEN OTHERS THEN
      v_owner_id := NULL;
    END;
  END IF;

  -- Extract Actor metadata
  IF v_actor_id IS NOT NULL THEN
    SELECT email INTO v_actor_email FROM auth.users WHERE id = v_actor_id;

    -- Role
    SELECT role::text INTO v_actor_role FROM public.user_roles WHERE user_id = v_actor_id;
    IF v_actor_role IS NULL THEN
      IF public.is_manager() THEN
        v_actor_role := 'manager';
      ELSE
        v_actor_role := 'sales_rep';
      END IF;
    END IF;

    -- Name
    SELECT name INTO v_actor_name FROM public.reps WHERE user_id = v_actor_id LIMIT 1;
    IF v_actor_name IS NULL THEN
      v_actor_name := coalesce(v_actor_email, 'مدير النظام');
    END IF;
  ELSE
    v_actor_name := 'النظام التلقائي';
    v_actor_role := 'system';
  END IF;

  -- Build OLD and NEW data, record ID, and human description
  IF v_action = 'INSERT' THEN
    v_new := to_jsonb(NEW);
    v_record_id := COALESCE(NEW.id::text, '');

    -- Specific descriptive summaries based on table
    CASE v_table
      WHEN 'customers' THEN
        v_desc := 'إضافة عميل جديد: ' || COALESCE(NEW.name, '');
      WHEN 'cash_invoices' THEN
        v_desc := 'إنشاء فاتورة نقدية رقم ' || COALESCE(NEW.invoice_no, '') || ' بمبلغ ' || COALESCE(NEW.amount::text, '0');
      WHEN 'credit_invoices' THEN
        v_desc := 'إنشاء فاتورة آجلة رقم ' || COALESCE(NEW.invoice_no, '') || ' بمبلغ ' || COALESCE(NEW.amount::text, '0');
      WHEN 'payments' THEN
        v_desc := 'تسجيل دفعة نقدية بقيمة ' || COALESCE(NEW.amount::text, '0');
      WHEN 'suppliers' THEN
        v_desc := 'إضافة مورد جديد: ' || COALESCE(NEW.name, '');
      WHEN 'supplier_purchases' THEN
        v_desc := 'تسجيل فاتورة مشتريات من مورد بقيمة ' || COALESCE(NEW.total_amount::text, '0');
      WHEN 'supplier_payments' THEN
        v_desc := 'تسديد دفعة للمورد بقيمة ' || COALESCE(NEW.amount::text, '0');
      WHEN 'products' THEN
        v_desc := 'إضافة صنف/منتج جديد: ' || COALESCE(NEW.name_ar, '');
      WHEN 'product_categories' THEN
        v_desc := 'إضافة تصنيف منتجات: ' || COALESCE(NEW.name, '');
      WHEN 'expenses' THEN
        v_desc := 'تسجيل مصروف: ' || COALESCE(NEW.description, '') || ' بقيمة ' || COALESCE(NEW.amount::text, '0');
      WHEN 'stock_movements' THEN
        v_desc := 'حركة مخزون (' || COALESCE(NEW.movement_type, '') || ') كمية ' || COALESCE(NEW.qty::text, '0');
      WHEN 'reps' THEN
        v_desc := 'إضافة مندوب: ' || COALESCE(NEW.name, '');
      WHEN 'invoice_lines' THEN
        v_desc := 'إضافة بند فاتورة كمية ' || COALESCE(NEW.qty::text, '0');
      ELSE
        v_desc := 'إضافة سجل جديد في ' || v_table;
    END CASE;

  ELSIF v_action = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_record_id := COALESCE(NEW.id::text, OLD.id::text, '');

    -- Find changed keys
    FOR k IN SELECT jsonb_object_keys(v_new)
    LOOP
      -- Ignore volatile timestamp columns from being marked as key changes
      IF k NOT IN ('updated_at', 'created_at') AND (v_old -> k) IS DISTINCT FROM (v_new -> k) THEN
        v_changed := array_append(v_changed, k);
      END IF;
    END LOOP;

    -- If no substantial column changed (only updated_at), we can skip logging
    IF array_length(v_changed, 1) IS NULL THEN
      RETURN NEW;
    END IF;

    CASE v_table
      WHEN 'customers' THEN
        v_desc := 'تعديل بيانات العميل: ' || COALESCE(NEW.name, OLD.name, '');
      WHEN 'cash_invoices' THEN
        v_desc := 'تعديل فاتورة نقدية رقم ' || COALESCE(NEW.invoice_no, OLD.invoice_no, '');
      WHEN 'credit_invoices' THEN
        v_desc := 'تعديل فاتورة آجلة رقم ' || COALESCE(NEW.invoice_no, OLD.invoice_no, '');
      WHEN 'payments' THEN
        v_desc := 'تعديل دفعة بمبلغ ' || COALESCE(NEW.amount::text, OLD.amount::text, '');
      WHEN 'suppliers' THEN
        v_desc := 'تعديل بيانات المورد: ' || COALESCE(NEW.name, OLD.name, '');
      WHEN 'supplier_purchases' THEN
        v_desc := 'تعديل مشتريات مورد بقيمة ' || COALESCE(NEW.total_amount::text, OLD.total_amount::text, '');
      WHEN 'supplier_payments' THEN
        v_desc := 'تعديل دفعة مورد بقيمة ' || COALESCE(NEW.amount::text, OLD.amount::text, '');
      WHEN 'products' THEN
        v_desc := 'تعديل الصنف: ' || COALESCE(NEW.name_ar, OLD.name_ar, '');
      WHEN 'product_categories' THEN
        v_desc := 'تعديل تصنيف: ' || COALESCE(NEW.name, OLD.name, '');
      WHEN 'expenses' THEN
        v_desc := 'تعديل مصروف: ' || COALESCE(NEW.description, OLD.description, '');
      WHEN 'reps' THEN
        v_desc := 'تعديل بيانات المندوب: ' || COALESCE(NEW.name, OLD.name, '');
      ELSE
        v_desc := 'تعديل سجل في ' || v_table;
    END CASE;

  ELSIF v_action = 'DELETE' THEN
    v_old := to_jsonb(OLD);
    v_record_id := COALESCE(OLD.id::text, '');

    CASE v_table
      WHEN 'customers' THEN
        v_desc := 'حذف العميل: ' || COALESCE(OLD.name, '');
      WHEN 'cash_invoices' THEN
        v_desc := 'حذف فاتورة نقدية رقم ' || COALESCE(OLD.invoice_no, '') || ' بقيمة ' || COALESCE(OLD.amount::text, '0');
      WHEN 'credit_invoices' THEN
        v_desc := 'حذف فاتورة آجلة رقم ' || COALESCE(OLD.invoice_no, '') || ' بقيمة ' || COALESCE(OLD.amount::text, '0');
      WHEN 'payments' THEN
        v_desc := 'حذف دفعة بقيمة ' || COALESCE(OLD.amount::text, '0');
      WHEN 'suppliers' THEN
        v_desc := 'حذف المورد: ' || COALESCE(OLD.name, '');
      WHEN 'supplier_purchases' THEN
        v_desc := 'حذف مشتريات مورد بقيمة ' || COALESCE(OLD.total_amount::text, '0');
      WHEN 'supplier_payments' THEN
        v_desc := 'حذف دفعة مورد بقيمة ' || COALESCE(OLD.amount::text, '0');
      WHEN 'products' THEN
        v_desc := 'حذف الصنف: ' || COALESCE(OLD.name_ar, '');
      WHEN 'product_categories' THEN
        v_desc := 'حذف تصنيف: ' || COALESCE(OLD.name, '');
      WHEN 'expenses' THEN
        v_desc := 'حذف مصروف: ' || COALESCE(OLD.description, '') || ' بقيمة ' || COALESCE(OLD.amount::text, '0');
      WHEN 'stock_movements' THEN
        v_desc := 'حذف حركة مخزون كمية ' || COALESCE(OLD.qty::text, '0');
      WHEN 'reps' THEN
        v_desc := 'حذف المندوب: ' || COALESCE(OLD.name, '');
      WHEN 'invoice_lines' THEN
        v_desc := 'حذف بند فاتورة كمية ' || COALESCE(OLD.qty::text, '0');
      ELSE
        v_desc := 'حذف سجل من ' || v_table;
    END CASE;
  END IF;

  -- Insert audit entry if we have an owner_id
  IF v_owner_id IS NOT NULL THEN
    INSERT INTO public.audit_logs (
      owner_id,
      actor_id,
      actor_email,
      actor_name,
      actor_role,
      table_name,
      record_id,
      action,
      old_data,
      new_data,
      changed_fields,
      description
    ) VALUES (
      v_owner_id,
      v_actor_id,
      v_actor_email,
      v_actor_name,
      v_actor_role,
      v_table,
      v_record_id,
      v_action,
      v_old,
      v_new,
      v_changed,
      v_desc
    );
  END IF;

  IF v_action = 'DELETE' THEN
    RETURN OLD;
  ELSE
    RETURN NEW;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Repair migration history for pending local 0038 (no body execution)
-- ---------------------------------------------------------------------------
INSERT INTO supabase_migrations.schema_migrations (version, name, created_by)
VALUES ('20261127150000', '0038_hr_attendance_loans_payroll', 'migration-repair')
ON CONFLICT (version) DO NOTHING;
