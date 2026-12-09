-- ============================================================================
-- DAVOMAT — FIX MUTUAL RLS RECURSION CYCLE (2026-12-09)
-- ============================================================================
-- Sabab: users -> students -> groups -> students zanjirida PostgreSQL 42P17
--       cheksiz RLS rekursiyasi yuzaga kelgani uchun login paytida
--       public.users dan role o'qish xatoga tushgan.
-- Yechim: SECURITY DEFINER helperlar orqali barcha SELECT polisalarini
--         rekursiyasiz qilish.
-- ============================================================================

-- 1) SECURITY DEFINER helper funksiyalar
CREATE OR REPLACE FUNCTION public.get_my_accessible_group_ids()
RETURNS UUID[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid  UUID := auth.uid();
  v_role TEXT;
  v_org  UUID;
  v_ids  UUID[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::uuid[];
  END IF;

  SELECT role, organization_id INTO v_role, v_org
  FROM public.users
  WHERE id = v_uid
  LIMIT 1;

  IF v_role IN ('sysadmin', 'admin', 'director', 'academic') THEN
    SELECT COALESCE(ARRAY_AGG(id), '{}'::uuid[]) INTO v_ids
    FROM public.groups
    WHERE organization_id = v_org;
  ELSIF v_role IN ('nazoratchi', 'monitor') THEN
    SELECT COALESCE(ARRAY_AGG(id), '{}'::uuid[]) INTO v_ids
    FROM public.groups
    WHERE organization_id = v_org
      AND (nazoratchi_id = v_uid OR monitor_id = v_uid);
  ELSIF v_role = 'student' THEN
    SELECT COALESCE(ARRAY_AGG(DISTINCT s.group_id), '{}'::uuid[]) INTO v_ids
    FROM public.students s
    JOIN public.groups g ON g.id = s.group_id
    WHERE s.user_id = v_uid
      AND g.organization_id = v_org;
  ELSE
    v_ids := '{}'::uuid[];
  END IF;

  RETURN COALESCE(v_ids, '{}'::uuid[]);
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_accessible_group_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_accessible_group_ids() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_my_monitored_user_ids()
RETURNS UUID[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(ARRAY_AGG(DISTINCT s.user_id), '{}'::uuid[])
  FROM public.students s
  JOIN public.groups g ON g.id = s.group_id
  WHERE g.monitor_id = auth.uid()
    AND g.organization_id = (
      SELECT organization_id FROM public.users WHERE id = auth.uid() LIMIT 1
    );
$$;

REVOKE ALL ON FUNCTION public.get_my_monitored_user_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_monitored_user_ids() TO authenticated, service_role;

-- 2) Rekursiyasiz SELECT polisalarini qayta yaratish

DROP POLICY IF EXISTS "users_select_scoped" ON public.users;
CREATE POLICY "users_select_scoped"
  ON public.users FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR (
      organization_id = public.get_my_organization_id()
      AND public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic', 'nazoratchi')
    )
    OR (
      organization_id = public.get_my_organization_id()
      AND public.get_my_role() = 'monitor'
      AND id = ANY(public.get_my_monitored_user_ids())
    )
  );

DROP POLICY IF EXISTS "groups_select_scoped" ON public.groups;
CREATE POLICY "groups_select_scoped"
  ON public.groups FOR SELECT TO authenticated
  USING (
    id = ANY(public.get_my_accessible_group_ids())
  );

DROP POLICY IF EXISTS "students_select_scoped" ON public.students;
CREATE POLICY "students_select_scoped"
  ON public.students FOR SELECT TO authenticated
  USING (
    (
      public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic', 'nazoratchi', 'monitor')
      AND group_id = ANY(public.get_my_accessible_group_ids())
    )
    OR (
      public.get_my_role() = 'student'
      AND user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "schedules_select_scoped" ON public.schedules;
CREATE POLICY "schedules_select_scoped"
  ON public.schedules FOR SELECT TO authenticated
  USING (
    group_id = ANY(public.get_my_accessible_group_ids())
  );

DROP POLICY IF EXISTS "lessons_select_scoped" ON public.lessons;
CREATE POLICY "lessons_select_scoped"
  ON public.lessons FOR SELECT TO authenticated
  USING (
    group_id = ANY(public.get_my_accessible_group_ids())
  );

DROP POLICY IF EXISTS "attendance_select_scoped" ON public.attendance;
CREATE POLICY "attendance_select_scoped"
  ON public.attendance FOR SELECT TO authenticated
  USING (
    CASE
      WHEN public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic', 'nazoratchi', 'monitor') THEN
        EXISTS (
          SELECT 1 FROM public.lessons l
          WHERE l.id = attendance.lesson_id
            AND l.group_id = ANY(public.get_my_accessible_group_ids())
        )
      WHEN public.get_my_role() = 'student' THEN
        EXISTS (
          SELECT 1 FROM public.students s
          WHERE s.id = attendance.student_id
            AND s.user_id = auth.uid()
        )
      ELSE false
    END
  );

SELECT '20261209_fix_rls_recursion completed successfully!' AS status;
