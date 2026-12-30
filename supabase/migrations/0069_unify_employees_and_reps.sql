-- 0069_unify_employees_and_reps.sql
-- Unifies the Employees & Sales Reps data/sync foundation ahead of the unified
-- "الموظفون والمناديب" UI (Phase 2):
--
--   1. Non-destructive metadata backfill only:
--      - Inserts an employees row for any rep lacking one (ON CONFLICT DO NOTHING).
--      - Sets department = 'المبيعات' on linked employee rows where department IS NULL.
--      - Copies non-empty reps.notes to employees.notes only where employees.notes is empty.
--      - NEVER touches base_salary, monthly_target (except RPC caller intent), attendance,
--        loans, adjustments, or payouts. NEVER merges or deletes duplicate people.
--   2. Bidirectional, loop-safe, field-scoped sync triggers:
--      - trg_sync_rep_to_employee: AFTER INSERT OR UPDATE OF name, phone, is_active ON reps
--        -> upserts employees (full_name, phone, is_active only on conflict; never overwrites
--           salary/HR fields, and no longer fires on permissions or monthly_target updates).
--      - trg_sync_employee_to_rep: AFTER INSERT OR UPDATE OF full_name, phone, is_active ON employees
--        -> mirrors full_name/phone/is_active to reps (name, phone, is_active) when rep_id IS NOT NULL.
--      - Both skip recursion (pg_trigger_depth() > 1) and RPC-managed writes
--        (current_setting('app.staff_save_rpc', true) = 'on').
--   3. Manager-only atomic RPC public.save_employee_profile(...) that creates/updates an
--      employee row and optionally creates/links/updates its 1:1 reps row in one transaction.
--      Never deletes reps, never unlinks an already-linked rep, never modifies user_id or
--      user_roles.role. Keeps user_roles.is_active in sync for non-manager sales_rep logins.
--   4. Resolves the 0068 deferred follow-up: narrows EXECUTE on
--      public.validate_marketplace_employee(uuid, uuid) to service_role only (all 10 internal
--      callers are SECURITY DEFINER functions owned by postgres, which bypass this grant).
--
-- Additive and idempotent. Does not edit any applied migration and changes no RLS policy.
--
-- Rollback notes (manual; not auto-applied):
--   DROP TRIGGER IF EXISTS trg_sync_employee_to_rep ON public.employees;
--   DROP FUNCTION IF EXISTS public.fn_sync_employee_to_rep();
--   DROP TRIGGER IF EXISTS trg_sync_rep_to_employee ON public.reps;
--   CREATE OR REPLACE FUNCTION public.fn_sync_rep_to_employee()
--   RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
--   AS $fn$ BEGIN
--     INSERT INTO public.employees (owner_id, rep_id, full_name, phone, job_title, is_active)
--     VALUES (NEW.owner_id, NEW.id, NEW.name, NEW.phone, 'مندوب مبيعات', COALESCE(NEW.is_active, true))
--     ON CONFLICT (rep_id) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, is_active = EXCLUDED.is_active;
--     RETURN NEW;
--   END; $fn$;
--   CREATE TRIGGER trg_sync_rep_to_employee AFTER INSERT OR UPDATE ON public.reps
--     FOR EACH ROW EXECUTE FUNCTION public.fn_sync_rep_to_employee();
--   DROP FUNCTION IF EXISTS public.save_employee_profile(text, uuid, text, text, text, text, date, date, text, text, text, text, text, text, numeric, time, time, boolean, boolean, uuid, numeric);
--   REVOKE ALL ON FUNCTION public.validate_marketplace_employee(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
--   GRANT EXECUTE ON FUNCTION public.validate_marketplace_employee(uuid, uuid) TO authenticated, service_role;
--   (The metadata backfill in section 1 only fills NULL department / empty notes and is safe to keep.)

-- ---------------------------------------------------------------------------
-- 1. Bidirectional sync functions & triggers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_sync_rep_to_employee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF pg_trigger_depth() > 1 OR current_setting('app.staff_save_rpc', true) = 'on' THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.employees (owner_id, rep_id, full_name, phone, job_title, department, is_active)
  VALUES (
    NEW.owner_id,
    NEW.id,
    NEW.name,
    NEW.phone,
    'مندوب مبيعات',
    'المبيعات',
    COALESCE(NEW.is_active, true)
  )
  ON CONFLICT (rep_id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        phone = EXCLUDED.phone,
        is_active = EXCLUDED.is_active
    WHERE employees.owner_id = EXCLUDED.owner_id
      AND (
        employees.full_name IS DISTINCT FROM EXCLUDED.full_name
        OR employees.phone IS DISTINCT FROM EXCLUDED.phone
        OR employees.is_active IS DISTINCT FROM EXCLUDED.is_active
      );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_sync_employee_to_rep()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF pg_trigger_depth() > 1 OR current_setting('app.staff_save_rpc', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.rep_id IS NOT NULL THEN
    UPDATE public.reps r
    SET name = NEW.full_name,
        phone = NEW.phone,
        is_active = NEW.is_active
    WHERE r.id = NEW.rep_id
      AND r.owner_id = NEW.owner_id
      AND (
        r.name IS DISTINCT FROM NEW.full_name
        OR r.phone IS DISTINCT FROM NEW.phone
        OR r.is_active IS DISTINCT FROM NEW.is_active
      );
  END IF;

  RETURN NEW;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'تعذر مزامنة بيانات المندوب: يوجد مندوب آخر بنفس الاسم في هذه المؤسسة.'
      USING ERRCODE = '23505';
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sync_rep_to_employee() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_sync_employee_to_rep() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_rep_to_employee ON public.reps;
CREATE TRIGGER trg_sync_rep_to_employee
  AFTER INSERT OR UPDATE OF name, phone, is_active ON public.reps
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_rep_to_employee();

DROP TRIGGER IF EXISTS trg_sync_employee_to_rep ON public.employees;
CREATE TRIGGER trg_sync_employee_to_rep
  AFTER INSERT OR UPDATE OF full_name, phone, is_active ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_employee_to_rep();

-- ---------------------------------------------------------------------------
-- 2. Non-destructive metadata backfill
-- ---------------------------------------------------------------------------

INSERT INTO public.employees (owner_id, rep_id, full_name, phone, job_title, department, is_active)
SELECT r.owner_id, r.id, r.name, r.phone, 'مندوب مبيعات', 'المبيعات', COALESCE(r.is_active, true)
FROM public.reps r
WHERE NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.rep_id = r.id)
ON CONFLICT (rep_id) DO NOTHING;

UPDATE public.employees e
SET department = 'المبيعات'
FROM public.reps r
WHERE e.rep_id = r.id
  AND e.owner_id = r.owner_id
  AND e.department IS NULL;

UPDATE public.employees e
SET notes = r.notes
FROM public.reps r
WHERE e.rep_id = r.id
  AND e.owner_id = r.owner_id
  AND NULLIF(btrim(r.notes), '') IS NOT NULL
  AND NULLIF(btrim(e.notes), '') IS NULL;

-- ---------------------------------------------------------------------------
-- 3. Atomic manager-only save RPC for employee + optional sales-rep role
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.save_employee_profile(
  p_full_name text,
  p_employee_id uuid DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_job_title text DEFAULT 'موظف',
  p_department text DEFAULT NULL,
  p_employment_type text DEFAULT 'full_time',
  p_hire_date date DEFAULT NULL,
  p_termination_date date DEFAULT NULL,
  p_national_id text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_emergency_contact_name text DEFAULT NULL,
  p_emergency_contact_phone text DEFAULT NULL,
  p_payment_method text DEFAULT 'نقدي',
  p_notes text DEFAULT NULL,
  p_base_salary numeric(14,2) DEFAULT 0,
  p_shift_start time DEFAULT '09:00:00',
  p_shift_end time DEFAULT '17:00:00',
  p_is_active boolean DEFAULT true,
  p_is_sales_rep boolean DEFAULT false,
  p_rep_id uuid DEFAULT NULL,
  p_monthly_target numeric(14,2) DEFAULT NULL
)
RETURNS TABLE (employee_id uuid, rep_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id uuid;
  v_emp public.employees%ROWTYPE;
  v_has_emp boolean := false;
  v_target_rep_id uuid;
  v_employee_id uuid;
  v_full_name text;
  v_phone text;
  v_job_title text;
  v_department text;
  v_employment_type text;
  v_payment_method text;
  v_notes text;
  v_is_active boolean;
  v_other_emp_id uuid;
  v_prev_staff_rpc text;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'هذه العملية متاحة للمدير فقط.' USING ERRCODE = '42501';
  END IF;

  v_owner_id := public.current_owner_id();
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'تعذر تحديد المؤسسة الحالية.' USING ERRCODE = '42501';
  END IF;

  v_full_name := btrim(COALESCE(p_full_name, ''));
  IF v_full_name = '' THEN
    RAISE EXCEPTION 'الاسم الكامل مطلوب.';
  END IF;

  IF p_base_salary IS NULL OR p_base_salary < 0 THEN
    RAISE EXCEPTION 'الراتب الأساسي يجب أن يكون صفراً أو أكثر.';
  END IF;
  IF p_monthly_target IS NOT NULL AND p_monthly_target < 0 THEN
    RAISE EXCEPTION 'الهدف الشهري يجب أن يكون صفراً أو أكثر.';
  END IF;

  v_employment_type := COALESCE(p_employment_type, 'full_time');
  IF v_employment_type NOT IN ('full_time', 'part_time', 'contractor', 'daily') THEN
    RAISE EXCEPTION 'نوع العمل غير صالح.';
  END IF;

  IF p_termination_date IS NOT NULL AND p_hire_date IS NOT NULL AND p_termination_date < p_hire_date THEN
    RAISE EXCEPTION 'تاريخ انتهاء الخدمة لا يمكن أن يكون قبل تاريخ التعيين.';
  END IF;

  v_phone := NULLIF(btrim(p_phone), '');
  v_job_title := COALESCE(NULLIF(btrim(p_job_title), ''), 'موظف');
  v_department := NULLIF(btrim(p_department), '');
  v_payment_method := COALESCE(NULLIF(btrim(p_payment_method), ''), 'نقدي');
  v_notes := NULLIF(btrim(p_notes), '');
  v_is_active := COALESCE(p_is_active, true);

  IF p_employee_id IS NOT NULL THEN
    SELECT * INTO v_emp
    FROM public.employees e
    WHERE e.id = p_employee_id AND e.owner_id = v_owner_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الموظف غير موجود أو لا يتبع هذه المؤسسة.' USING ERRCODE = '22023';
    END IF;
    v_has_emp := true;
  END IF;

  -- Resolve target rep linkage (never unlink an existing rep, never steal a rep from another employee)
  IF v_has_emp AND v_emp.rep_id IS NOT NULL THEN
    IF p_rep_id IS NOT NULL AND p_rep_id <> v_emp.rep_id THEN
      RAISE EXCEPTION 'هذا الموظف مرتبط بالفعل بسجل مندوب آخر ولا يمكن ربطه بمندوب مختلف.';
    END IF;
    IF NOT COALESCE(p_is_sales_rep, false) THEN
      RAISE EXCEPTION 'لا يمكن إلغاء صفة المندوب عن موظف مرتبط بسجل مبيعات. يمكنك إيقاف تفعيله بدلاً من ذلك.';
    END IF;
    v_target_rep_id := v_emp.rep_id;
  ELSIF COALESCE(p_is_sales_rep, false) THEN
    IF p_rep_id IS NOT NULL THEN
      PERFORM 1 FROM public.reps r WHERE r.id = p_rep_id AND r.owner_id = v_owner_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'سجل المندوب غير موجود أو لا يتبع هذه المؤسسة.' USING ERRCODE = '22023';
      END IF;

      v_other_emp_id := NULL;
      SELECT e.id INTO v_other_emp_id
      FROM public.employees e
      WHERE e.rep_id = p_rep_id
        AND (NOT v_has_emp OR e.id <> v_emp.id)
      LIMIT 1;

      IF v_other_emp_id IS NOT NULL THEN
        RAISE EXCEPTION 'هذا المندوب مرتبط بالفعل بسجل موظف آخر. عدّل بيانات ذلك الموظف بدلاً من إنشاء ربط مكرر.';
      END IF;
      v_target_rep_id := p_rep_id;
    ELSE
      IF EXISTS (SELECT 1 FROM public.reps r WHERE r.owner_id = v_owner_id AND r.name = v_full_name) THEN
        RAISE EXCEPTION 'يوجد مندوب مسجل بنفس الاسم (%). اختر ربطه من القائمة أو استخدم اسماً مختلفاً.', v_full_name;
      END IF;
      v_target_rep_id := NULL; -- created below inside the guarded write block
    END IF;
  ELSE
    IF p_rep_id IS NOT NULL THEN
      RAISE EXCEPTION 'لا يمكن تحديد سجل مندوب مع إيقاف خيار مندوب المبيعات.';
    END IF;
    v_target_rep_id := NULL;
  END IF;

  -- Suppress sync triggers while inside this block; the RPC writes both sides
  -- explicitly. Subtransaction rollback restores the prior GUC value on error.
  v_prev_staff_rpc := COALESCE(current_setting('app.staff_save_rpc', true), '');

  BEGIN
    PERFORM set_config('app.staff_save_rpc', 'on', true);

    IF COALESCE(p_is_sales_rep, false) THEN
      IF v_target_rep_id IS NULL THEN
        INSERT INTO public.reps (owner_id, name, phone, notes, monthly_target, is_active)
        VALUES (v_owner_id, v_full_name, v_phone, v_notes, COALESCE(p_monthly_target, 0), v_is_active)
        RETURNING id INTO v_target_rep_id;
      ELSE
        UPDATE public.reps r
        SET name = v_full_name,
            phone = v_phone,
            notes = v_notes,
            monthly_target = COALESCE(p_monthly_target, r.monthly_target),
            is_active = v_is_active
        WHERE r.id = v_target_rep_id
          AND r.owner_id = v_owner_id
          AND (
            r.name IS DISTINCT FROM v_full_name
            OR r.phone IS DISTINCT FROM v_phone
            OR r.notes IS DISTINCT FROM v_notes
            OR r.monthly_target IS DISTINCT FROM COALESCE(p_monthly_target, r.monthly_target)
            OR r.is_active IS DISTINCT FROM v_is_active
          );

        -- Keep user_roles.is_active aligned for sales_rep accounts only (never touch manager rows).
        UPDATE public.user_roles ur
        SET is_active = v_is_active
        FROM public.reps r
        WHERE r.id = v_target_rep_id
          AND r.user_id IS NOT NULL
          AND ur.user_id = r.user_id
          AND ur.role = 'sales_rep'::public.app_role
          AND ur.owner_id = v_owner_id
          AND COALESCE(ur.is_active, true) IS DISTINCT FROM v_is_active;
      END IF;
    END IF;

    IF v_has_emp THEN
      UPDATE public.employees e
      SET rep_id = v_target_rep_id,
          full_name = v_full_name,
          phone = v_phone,
          job_title = v_job_title,
          department = v_department,
          employment_type = v_employment_type,
          hire_date = p_hire_date,
          termination_date = p_termination_date,
          national_id = NULLIF(btrim(p_national_id), ''),
          address = NULLIF(btrim(p_address), ''),
          emergency_contact_name = NULLIF(btrim(p_emergency_contact_name), ''),
          emergency_contact_phone = NULLIF(btrim(p_emergency_contact_phone), ''),
          payment_method = v_payment_method,
          notes = v_notes,
          base_salary = p_base_salary,
          shift_start = COALESCE(p_shift_start, e.shift_start),
          shift_end = COALESCE(p_shift_end, e.shift_end),
          is_active = v_is_active
      WHERE e.id = v_emp.id
        AND e.owner_id = v_owner_id;
      v_employee_id := v_emp.id;
    ELSE
      INSERT INTO public.employees (
        owner_id, rep_id, full_name, phone, job_title, department, employment_type,
        hire_date, termination_date, national_id, address,
        emergency_contact_name, emergency_contact_phone, payment_method, notes,
        base_salary, shift_start, shift_end, is_active
      ) VALUES (
        v_owner_id, v_target_rep_id, v_full_name, v_phone, v_job_title,
        COALESCE(v_department, CASE WHEN COALESCE(p_is_sales_rep, false) THEN 'المبيعات' ELSE NULL END),
        v_employment_type,
        p_hire_date, p_termination_date, NULLIF(btrim(p_national_id), ''), NULLIF(btrim(p_address), ''),
        NULLIF(btrim(p_emergency_contact_name), ''), NULLIF(btrim(p_emergency_contact_phone), ''),
        v_payment_method, v_notes,
        p_base_salary, COALESCE(p_shift_start, '09:00:00'::time), COALESCE(p_shift_end, '17:00:00'::time), v_is_active
      )
      RETURNING id INTO v_employee_id;
    END IF;

    PERFORM set_config('app.staff_save_rpc', v_prev_staff_rpc, true);
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'تعذر الحفظ: الاسم مستخدم لمندوب آخر في نفس المؤسسة أو سجل المندوب مرتبط بموظف آخر.'
        USING ERRCODE = '23505';
  END;

  RETURN QUERY SELECT v_employee_id, v_target_rep_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_employee_profile(text, uuid, text, text, text, text, date, date, text, text, text, text, text, text, numeric, time, time, boolean, boolean, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_employee_profile(text, uuid, text, text, text, text, date, date, text, text, text, text, text, text, numeric, time, time, boolean, boolean, uuid, numeric) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Narrow validate_marketplace_employee EXECUTE to service_role (0068 follow-up)
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.validate_marketplace_employee(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_marketplace_employee(uuid, uuid) TO service_role;
