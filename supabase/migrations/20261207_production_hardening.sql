-- ============================================================================
-- DAVOMAT — PRODUCTION HARDENING & UNIFICATION MIGRATION (2026-12-07)
-- ============================================================================
-- Xususiyatlari:
--   * Idempotent (qayta ishga tushirilganda ham xavfsiz)
--   * Multi-tenant (organization_id bo'yicha qat'iy ajratilgan)
--   * Asia/Tashkent vaqt zonasi bilan to'liq mos
--   * SECURITY DEFINER funksiyalar search_path va rol tekshiruvlari bilan himoyalangan
--   * Rekursiv RLS va eskidan qolgan ochiq polisalar tozalanadi
-- ============================================================================


-- ============================================================================
-- SECTION 1: security_event_type va security_events ni kengaytirish
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'security_event_type') THEN
    CREATE TYPE public.security_event_type AS ENUM (
      'login_success',
      'login_failed',
      'brute_force_detected',
      'suspicious_activity',
      'password_reset',
      'unauthorized_access',
      'user_created',
      'user_updated',
      'user_deleted',
      'role_changed',
      'profile_updated'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'security_severity') THEN
    CREATE TYPE public.security_severity AS ENUM (
      'INFO',
      'LOW',
      'MEDIUM',
      'HIGH',
      'CRITICAL'
    );
  END IF;
END $$;

ALTER TYPE public.security_event_type ADD VALUE IF NOT EXISTS 'unauthorized_access';
ALTER TYPE public.security_event_type ADD VALUE IF NOT EXISTS 'user_created';
ALTER TYPE public.security_event_type ADD VALUE IF NOT EXISTS 'user_updated';
ALTER TYPE public.security_event_type ADD VALUE IF NOT EXISTS 'user_deleted';
ALTER TYPE public.security_event_type ADD VALUE IF NOT EXISTS 'role_changed';
ALTER TYPE public.security_event_type ADD VALUE IF NOT EXISTS 'profile_updated';

CREATE TABLE IF NOT EXISTS public.security_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type public.security_event_type NOT NULL,
  username   TEXT,
  ip_address TEXT,
  user_agent TEXT,
  severity   public.security_severity NOT NULL DEFAULT 'INFO',
  details    JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_security_events_created_at ON public.security_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_type ON public.security_events(event_type);


-- ============================================================================
-- SECTION 2: Yetishmayotgan ustunlar, jadvallar va constraint-larni rasmiylashtirish
-- ============================================================================

-- 2.1 public.users (telegram_id + rol chegarasi)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS telegram_id TEXT;

CREATE INDEX IF NOT EXISTS idx_users_telegram_id ON public.users(telegram_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.users
    WHERE telegram_id IS NOT NULL
    GROUP BY telegram_id
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_id_unique
      ON public.users(telegram_id)
      WHERE telegram_id IS NOT NULL;
  ELSE
    RAISE NOTICE 'Duplicate telegram_id rows detected; skipped creating idx_users_telegram_id_unique until resolved.';
  END IF;
END $$;

UPDATE public.users
SET role = 'nazoratchi'
WHERE role IN ('teacher', 'tutor');

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('sysadmin', 'admin', 'director', 'academic', 'nazoratchi', 'monitor', 'student')) NOT VALID;

-- 2.2 public.groups
ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS total_hours INTEGER NOT NULL DEFAULT 144,
  ADD COLUMN IF NOT EXISTS start_date DATE,
  ADD COLUMN IF NOT EXISTS end_date DATE,
  ADD COLUMN IF NOT EXISTS education_type TEXT NOT NULL DEFAULT 'qayta_tayyorlov',
  ADD COLUMN IF NOT EXISTS nazoratchi_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS monitor_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.groups DROP CONSTRAINT IF EXISTS groups_education_type_check;
ALTER TABLE public.groups
  ADD CONSTRAINT groups_education_type_check
  CHECK (education_type IN ('malaka_oshirish', 'qayta_tayyorlov', 'otm')) NOT VALID;

ALTER TABLE public.groups DROP CONSTRAINT IF EXISTS groups_status_check;
ALTER TABLE public.groups
  ADD CONSTRAINT groups_status_check
  CHECK (status IN ('active', 'archived', 'completed', 'inactive', 'arxiv')) NOT VALID;

-- 2.3 public.teachers & public.teacher_subjects
ALTER TABLE public.teachers
  ADD COLUMN IF NOT EXISTS degree TEXT,
  ADD COLUMN IF NOT EXISTS max_hours INTEGER NOT NULL DEFAULT 120;

ALTER TABLE public.teachers DROP CONSTRAINT IF EXISTS teachers_education_type_check;
ALTER TABLE public.teachers
  ADD CONSTRAINT teachers_education_type_check
  CHECK (btrim(education_type) <> '') NOT VALID;

ALTER TABLE public.teacher_subjects
  ADD COLUMN IF NOT EXISTS allocated_theory_hours INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS allocated_practice_hours INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed_hours INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed_theory_hours INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed_practice_hours INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS academic_year TEXT NOT NULL DEFAULT '2025-2026';

-- 2.4 public.schedules & public.lessons
ALTER TABLE public.schedules
  ADD COLUMN IF NOT EXISTS teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS lesson_type VARCHAR(20) NOT NULL DEFAULT 'practice';

ALTER TABLE public.schedules DROP CONSTRAINT IF EXISTS check_lesson_type;
ALTER TABLE public.schedules
  ADD CONSTRAINT check_lesson_type
  CHECK (lesson_type IN ('theory', 'practice', 'field')) NOT VALID;

ALTER TABLE public.schedules DROP CONSTRAINT IF EXISTS schedules_group_day_unique;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'schedules_group_day_time_unique'
  ) THEN
    ALTER TABLE public.schedules
      ADD CONSTRAINT schedules_group_day_time_unique UNIQUE (group_id, day_of_week, start_time);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not add schedules_group_day_time_unique: %', SQLERRM;
END $$;

ALTER TABLE public.lessons
  ADD COLUMN IF NOT EXISTS schedule_id UUID REFERENCES public.schedules(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subject_id UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS start_time TIME,
  ADD COLUMN IF NOT EXISTS end_time TIME,
  ADD COLUMN IF NOT EXISTS lesson_type VARCHAR(20) NOT NULL DEFAULT 'practice';

ALTER TABLE public.lessons DROP CONSTRAINT IF EXISTS check_lesson_type;
ALTER TABLE public.lessons
  ADD CONSTRAINT check_lesson_type
  CHECK (lesson_type IN ('theory', 'practice', 'field')) NOT VALID;

ALTER TABLE public.lessons DROP CONSTRAINT IF EXISTS lessons_time_order_check;
ALTER TABLE public.lessons
  ADD CONSTRAINT lessons_time_order_check
  CHECK (start_time IS NULL OR end_time IS NULL OR start_time < end_time) NOT VALID;

ALTER TABLE public.lessons DROP CONSTRAINT IF EXISTS lessons_group_date_unique;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lessons_group_date_schedule_unique'
  ) THEN
    ALTER TABLE public.lessons
      ADD CONSTRAINT lessons_group_date_schedule_unique UNIQUE (group_id, lesson_date, schedule_id);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not add lessons_group_date_schedule_unique: %', SQLERRM;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS lessons_group_date_schedule_null_idx
  ON public.lessons (group_id, lesson_date)
  WHERE schedule_id IS NULL;

-- 2.5 public.attendance
ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS late_hours INTEGER DEFAULT 0;

ALTER TABLE public.attendance DROP CONSTRAINT IF EXISTS attendance_status_check;
ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_status_check
  CHECK (status IN ('present', 'absent', 'late', 'excused', 'unexcused')) NOT VALID;

ALTER TABLE public.attendance DROP CONSTRAINT IF EXISTS attendance_late_hours_check;
ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_late_hours_check
  CHECK (late_hours IS NULL OR (late_hours >= 0 AND late_hours <= 6)) NOT VALID;

-- 2.6 public.syllabuses
CREATE TABLE IF NOT EXISTS public.syllabuses (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  group_id    UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  day_number  INTEGER NOT NULL,
  topic_title TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.syllabuses ENABLE ROW LEVEL SECURITY;

-- 2.7 public.attendance_audit_logs + trigger
CREATE TABLE IF NOT EXISTS public.attendance_audit_logs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id  UUID,
  lesson_id      UUID,
  student_id     UUID,
  action         TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  old_status     TEXT,
  new_status     TEXT,
  old_late_hours INTEGER,
  new_late_hours INTEGER,
  changed_by     UUID,
  changed_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.attendance_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.audit_attendance_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.attendance_audit_logs (
      attendance_id, lesson_id, student_id, action,
      old_status, new_status, old_late_hours, new_late_hours, changed_by
    ) VALUES (
      NEW.id, NEW.lesson_id, NEW.student_id, 'INSERT',
      NULL, NEW.status, NULL, NEW.late_hours, COALESCE(auth.uid(), NEW.marked_by)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status IS DISTINCT FROM NEW.status
       OR OLD.late_hours IS DISTINCT FROM NEW.late_hours
       OR OLD.marked_by IS DISTINCT FROM NEW.marked_by THEN
      INSERT INTO public.attendance_audit_logs (
        attendance_id, lesson_id, student_id, action,
        old_status, new_status, old_late_hours, new_late_hours, changed_by
      ) VALUES (
        NEW.id, NEW.lesson_id, NEW.student_id, 'UPDATE',
        OLD.status, NEW.status, OLD.late_hours, NEW.late_hours, COALESCE(auth.uid(), NEW.marked_by)
      );
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.attendance_audit_logs (
      attendance_id, lesson_id, student_id, action,
      old_status, new_status, old_late_hours, new_late_hours, changed_by
    ) VALUES (
      OLD.id, OLD.lesson_id, OLD.student_id, 'DELETE',
      OLD.status, NULL, OLD.late_hours, NULL, COALESCE(auth.uid(), OLD.marked_by)
    );
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_attendance_changes ON public.attendance;
CREATE TRIGGER trg_audit_attendance_changes
AFTER INSERT OR UPDATE OR DELETE ON public.attendance
FOR EACH ROW
EXECUTE FUNCTION public.audit_attendance_changes();


-- ============================================================================
-- SECTION 3: Ziddiyatli sync_teacher_hours triggerini olib tashlash
-- (Soatlar faqat frontend/backend academicHours.js da dars boshlanganidan 1 soat o'tgach hisoblanadi)
-- ============================================================================
DROP TRIGGER IF EXISTS trg_update_teacher_completed_hours ON public.lessons;
DROP FUNCTION IF EXISTS public.update_teacher_completed_hours();


-- ============================================================================
-- SECTION 4: SECURITY DEFINER funksiyalarni qattiqlashtirish (search_path + Tashkent TZ + auth checks)
-- ============================================================================

-- 4.1 get_my_organization_id()
CREATE OR REPLACE FUNCTION public.get_my_organization_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT organization_id
  FROM public.users
  WHERE id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_organization_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_organization_id() TO authenticated, service_role;

-- 4.2 get_my_role()
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role
  FROM public.users
  WHERE id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_role() TO authenticated, service_role;

-- 4.3 get_or_create_today_lesson (3-param)
CREATE OR REPLACE FUNCTION public.get_or_create_today_lesson(
  p_group_id UUID,
  p_lesson_title TEXT,
  p_schedule_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lesson_id UUID;
  v_today DATE := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  v_caller UUID := auth.uid();
  v_caller_role TEXT;
  v_caller_org UUID;
  v_authorized BOOLEAN := false;
  v_start TIME;
  v_end TIME;
  v_teacher UUID;
  v_subject UUID;
  v_type VARCHAR(20) := 'practice';
BEGIN
  IF v_caller IS NOT NULL THEN
    SELECT role, organization_id INTO v_caller_role, v_caller_org
    FROM public.users
    WHERE id = v_caller;

    SELECT EXISTS (
      SELECT 1
      FROM public.groups g
      WHERE g.id = p_group_id
        AND g.organization_id = v_caller_org
        AND (
          v_caller_role IN ('sysadmin', 'admin', 'academic')
          OR (v_caller_role IN ('nazoratchi', 'monitor') AND (g.nazoratchi_id = v_caller OR g.monitor_id = v_caller))
        )
    ) INTO v_authorized;

    IF NOT v_authorized THEN
      RAISE EXCEPTION 'Ruxsat berilmagan';
    END IF;
  END IF;

  IF p_schedule_id IS NULL THEN
    SELECT id INTO v_lesson_id
    FROM public.lessons
    WHERE group_id = p_group_id AND lesson_date = v_today AND schedule_id IS NULL
    LIMIT 1;
  ELSE
    SELECT id INTO v_lesson_id
    FROM public.lessons
    WHERE group_id = p_group_id AND lesson_date = v_today AND schedule_id = p_schedule_id
    LIMIT 1;

    SELECT start_time, end_time, teacher_id, subject_id, lesson_type
    INTO v_start, v_end, v_teacher, v_subject, v_type
    FROM public.schedules
    WHERE id = p_schedule_id AND group_id = p_group_id
    LIMIT 1;
  END IF;

  IF v_lesson_id IS NULL THEN
    BEGIN
      INSERT INTO public.lessons (
        group_id, lesson_date, title, schedule_id,
        start_time, end_time, teacher_id, subject_id, lesson_type, created_by
      ) VALUES (
        p_group_id, v_today, p_lesson_title, p_schedule_id,
        v_start, v_end, v_teacher, v_subject, COALESCE(v_type, 'practice'), v_caller
      )
      RETURNING id INTO v_lesson_id;
    EXCEPTION WHEN unique_violation THEN
      IF p_schedule_id IS NULL THEN
        SELECT id INTO v_lesson_id
        FROM public.lessons
        WHERE group_id = p_group_id AND lesson_date = v_today AND schedule_id IS NULL
        LIMIT 1;
      ELSE
        SELECT id INTO v_lesson_id
        FROM public.lessons
        WHERE group_id = p_group_id AND lesson_date = v_today AND schedule_id = p_schedule_id
        LIMIT 1;
      END IF;
    END;
  END IF;

  RETURN v_lesson_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_or_create_today_lesson(UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_today_lesson(UUID, TEXT, UUID) TO authenticated, service_role;

-- 4.4 get_or_create_today_lesson (2-param overload)
CREATE OR REPLACE FUNCTION public.get_or_create_today_lesson(
  p_group_id UUID,
  p_lesson_title TEXT
)
RETURNS UUID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.get_or_create_today_lesson(p_group_id, p_lesson_title, NULL::uuid);
$$;

REVOKE ALL ON FUNCTION public.get_or_create_today_lesson(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_today_lesson(UUID, TEXT) TO authenticated, service_role;

-- 4.5 generate_lessons(p_group_id, p_created_by)
CREATE OR REPLACE FUNCTION public.generate_lessons(
  p_group_id UUID DEFAULT NULL,
  p_created_by UUID DEFAULT NULL
)
RETURNS TABLE (
  lesson_id   UUID,
  group_id    UUID,
  group_name  TEXT,
  lesson_date DATE,
  day_name    TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today      DATE := (now() AT TIME ZONE 'Asia/Tashkent')::date;
  v_week_start DATE;
  v_caller     UUID := auth.uid();
  v_caller_role TEXT;
  v_caller_org  UUID;
  v_created_by UUID;
BEGIN
  IF v_caller IS NOT NULL THEN
    SELECT role, organization_id INTO v_caller_role, v_caller_org
    FROM public.users
    WHERE id = v_caller;

    IF v_caller_role IS DISTINCT FROM 'sysadmin'
       AND v_caller_role IS DISTINCT FROM 'admin'
       AND v_caller_role IS DISTINCT FROM 'academic' THEN
      RAISE EXCEPTION 'Ruxsat berilmagan';
    END IF;
  END IF;

  v_week_start := date_trunc('week', v_today::timestamp)::date;
  v_created_by := COALESCE(p_created_by, v_caller);

  RETURN QUERY
  WITH schedule_dates AS (
    SELECT
      s.id AS schedule_id,
      s.group_id,
      g.name AS group_name,
      g.course_name,
      s.day_of_week,
      s.start_time,
      s.end_time,
      s.teacher_id,
      s.subject_id,
      COALESCE(s.lesson_type, 'practice') AS lesson_type,
      (v_week_start + (s.day_of_week - 1)) AS target_date
    FROM public.schedules s
    JOIN public.groups g ON g.id = s.group_id
    WHERE (p_group_id IS NULL OR s.group_id = p_group_id)
      AND (g.status IS NULL OR g.status <> 'archived')
      AND (v_caller IS NULL OR g.organization_id = v_caller_org)
  ),
  inserted AS (
    INSERT INTO public.lessons (
      group_id, title, lesson_date, schedule_id,
      start_time, end_time, teacher_id, subject_id, lesson_type, created_by
    )
    SELECT
      sd.group_id,
      COALESCE(sd.course_name, sd.group_name, 'Dars') || ' (' || to_char(sd.start_time, 'HH24:MI') || ' - ' || to_char(sd.end_time, 'HH24:MI') || ')',
      sd.target_date,
      sd.schedule_id,
      sd.start_time,
      sd.end_time,
      sd.teacher_id,
      sd.subject_id,
      sd.lesson_type,
      v_created_by
    FROM schedule_dates sd
    WHERE sd.target_date >= v_today
    ON CONFLICT (group_id, lesson_date, schedule_id) DO NOTHING
    RETURNING
      lessons.id,
      lessons.group_id,
      lessons.lesson_date,
      lessons.schedule_id
  )
  SELECT
    ins.id          AS lesson_id,
    ins.group_id    AS group_id,
    sd.group_name   AS group_name,
    ins.lesson_date AS lesson_date,
    CASE EXTRACT(ISODOW FROM ins.lesson_date)::int
      WHEN 1 THEN 'Dushanba'
      WHEN 2 THEN 'Seshanba'
      WHEN 3 THEN 'Chorshanba'
      WHEN 4 THEN 'Payshanba'
      WHEN 5 THEN 'Juma'
      WHEN 6 THEN 'Shanba'
      WHEN 7 THEN 'Yakshanba'
    END AS day_name
  FROM inserted ins
  JOIN schedule_dates sd ON sd.schedule_id = ins.schedule_id
                        AND sd.target_date = ins.lesson_date;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_lessons(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_lessons(UUID, UUID) TO authenticated, service_role;

-- 4.6 generate_lessons_for_week(p_week_start, p_group_id, p_created_by)
CREATE OR REPLACE FUNCTION public.generate_lessons_for_week(
  p_week_start DATE,
  p_group_id   UUID DEFAULT NULL,
  p_created_by UUID DEFAULT NULL
)
RETURNS TABLE (
  lesson_id   UUID,
  group_id    UUID,
  group_name  TEXT,
  lesson_date DATE,
  day_name    TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_week_start  DATE;
  v_caller      UUID := auth.uid();
  v_caller_role TEXT;
  v_caller_org  UUID;
  v_created_by  UUID;
BEGIN
  IF v_caller IS NOT NULL THEN
    SELECT role, organization_id INTO v_caller_role, v_caller_org
    FROM public.users
    WHERE id = v_caller;

    IF v_caller_role IS DISTINCT FROM 'sysadmin'
       AND v_caller_role IS DISTINCT FROM 'admin'
       AND v_caller_role IS DISTINCT FROM 'academic' THEN
      RAISE EXCEPTION 'Ruxsat berilmagan';
    END IF;
  END IF;

  v_week_start := date_trunc('week', p_week_start::timestamp)::date;
  v_created_by := COALESCE(p_created_by, v_caller);

  RETURN QUERY
  WITH schedule_dates AS (
    SELECT
      s.id AS schedule_id,
      s.group_id,
      g.name AS group_name,
      g.course_name,
      s.day_of_week,
      s.start_time,
      s.end_time,
      s.teacher_id,
      s.subject_id,
      COALESCE(s.lesson_type, 'practice') AS lesson_type,
      (v_week_start + (s.day_of_week - 1)) AS target_date
    FROM public.schedules s
    JOIN public.groups g ON g.id = s.group_id
    WHERE (p_group_id IS NULL OR s.group_id = p_group_id)
      AND (g.status IS NULL OR g.status <> 'archived')
      AND (v_caller IS NULL OR g.organization_id = v_caller_org)
  ),
  inserted AS (
    INSERT INTO public.lessons (
      group_id, title, lesson_date, schedule_id,
      start_time, end_time, teacher_id, subject_id, lesson_type, created_by
    )
    SELECT
      sd.group_id,
      COALESCE(sd.course_name, sd.group_name, 'Dars') || ' (' || to_char(sd.start_time, 'HH24:MI') || ' - ' || to_char(sd.end_time, 'HH24:MI') || ')',
      sd.target_date,
      sd.schedule_id,
      sd.start_time,
      sd.end_time,
      sd.teacher_id,
      sd.subject_id,
      sd.lesson_type,
      v_created_by
    FROM schedule_dates sd
    ON CONFLICT (group_id, lesson_date, schedule_id) DO NOTHING
    RETURNING
      lessons.id,
      lessons.group_id,
      lessons.lesson_date,
      lessons.schedule_id
  )
  SELECT
    ins.id          AS lesson_id,
    ins.group_id    AS group_id,
    sd.group_name   AS group_name,
    ins.lesson_date AS lesson_date,
    CASE EXTRACT(ISODOW FROM ins.lesson_date)::int
      WHEN 1 THEN 'Dushanba'
      WHEN 2 THEN 'Seshanba'
      WHEN 3 THEN 'Chorshanba'
      WHEN 4 THEN 'Payshanba'
      WHEN 5 THEN 'Juma'
      WHEN 6 THEN 'Shanba'
      WHEN 7 THEN 'Yakshanba'
    END AS day_name
  FROM inserted ins
  JOIN schedule_dates sd ON sd.schedule_id = ins.schedule_id
                        AND sd.target_date = ins.lesson_date;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_lessons_for_week(DATE, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_lessons_for_week(DATE, UUID, UUID) TO authenticated, service_role;

-- 4.7 log_security_event (faqat service_role orqali chaqiriladi)
CREATE OR REPLACE FUNCTION public.log_security_event(
  p_event_type text,
  p_username text,
  p_ip text,
  p_user_agent text,
  p_severity text,
  p_details jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.security_events (event_type, username, ip_address, user_agent, severity, details)
  VALUES (
    p_event_type::public.security_event_type,
    p_username,
    p_ip,
    p_user_agent,
    p_severity::public.security_severity,
    COALESCE(p_details, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.log_security_event(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_security_event(text, text, text, text, text, jsonb) TO service_role;


-- ============================================================================
-- SECTION 5: Toza, rekursiyasiz va multi-tenant RLS polisalarini tiklash
-- ============================================================================

-- 5.1 Barcha jadvallardagi eski/tasodifiy polisalarni to'liq tozalash
DO $$
DECLARE
  pol RECORD;
  v_tables TEXT[] := ARRAY[
    'organizations', 'users', 'groups', 'schedules', 'students',
    'lessons', 'attendance', 'subjects', 'teachers', 'teacher_subjects',
    'syllabuses', 'attendance_audit_logs', 'security_events',
    'test_questions', 'test_results'
  ];
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY(v_tables)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- RLS barcha jadvallarda yoqilganligiga ishonch hosil qilish
ALTER TABLE public.organizations         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedules             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lessons               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teachers              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_subjects      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.syllabuses            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events       ENABLE ROW LEVEL SECURITY;

-- 5.2 ORGANIZATIONS
CREATE POLICY "org_select_own"
  ON public.organizations FOR SELECT TO authenticated
  USING (id = public.get_my_organization_id());

CREATE POLICY "org_update_admin"
  ON public.organizations FOR UPDATE TO authenticated
  USING (
    id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin')
  )
  WITH CHECK (
    id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin')
  );

-- 5.3 USERS (shaxsiy ma'lumotlarni himoyalash + sysadmin vakolatlari)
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
      AND EXISTS (
        SELECT 1
        FROM public.students s
        JOIN public.groups g ON g.id = s.group_id
        WHERE s.user_id = public.users.id
          AND g.monitor_id = auth.uid()
          AND g.organization_id = public.get_my_organization_id()
      )
    )
  );

CREATE POLICY "users_insert_admin"
  ON public.users FOR INSERT TO authenticated
  WITH CHECK (
    organization_id = public.get_my_organization_id()
    AND (
      public.get_my_role() = 'sysadmin'
      OR (
        public.get_my_role() IN ('admin', 'academic')
        AND role NOT IN ('sysadmin', 'admin', 'director', 'academic')
      )
    )
  );

CREATE POLICY "users_update_admin"
  ON public.users FOR UPDATE TO authenticated
  USING (
    organization_id = public.get_my_organization_id()
    AND (
      public.get_my_role() = 'sysadmin'
      OR (
        public.get_my_role() IN ('admin', 'academic')
        AND role NOT IN ('sysadmin', 'admin', 'director', 'academic')
      )
    )
  )
  WITH CHECK (
    organization_id = public.get_my_organization_id()
    AND (
      public.get_my_role() = 'sysadmin'
      OR (
        public.get_my_role() IN ('admin', 'academic')
        AND role NOT IN ('sysadmin', 'admin', 'director', 'academic')
      )
    )
  );

CREATE POLICY "users_delete_admin"
  ON public.users FOR DELETE TO authenticated
  USING (
    id <> auth.uid()
    AND organization_id = public.get_my_organization_id()
    AND (
      public.get_my_role() = 'sysadmin'
      OR (
        public.get_my_role() IN ('admin', 'academic')
        AND role NOT IN ('sysadmin', 'admin', 'director', 'academic')
      )
    )
  );

-- 5.4 GROUPS
CREATE POLICY "groups_select_scoped"
  ON public.groups FOR SELECT TO authenticated
  USING (
    organization_id = public.get_my_organization_id()
    AND (
      public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic')
      OR (public.get_my_role() IN ('nazoratchi', 'monitor') AND (nazoratchi_id = auth.uid() OR monitor_id = auth.uid()))
      OR (
        public.get_my_role() = 'student'
        AND EXISTS (
          SELECT 1 FROM public.students s
          WHERE s.group_id = public.groups.id AND s.user_id = auth.uid()
        )
      )
    )
  );

CREATE POLICY "groups_insert_staff"
  ON public.groups FOR INSERT TO authenticated
  WITH CHECK (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  );

CREATE POLICY "groups_update_staff"
  ON public.groups FOR UPDATE TO authenticated
  USING (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  )
  WITH CHECK (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  );

CREATE POLICY "groups_delete_staff"
  ON public.groups FOR DELETE TO authenticated
  USING (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  );

-- 5.5 SCHEDULES
CREATE POLICY "schedules_select_scoped"
  ON public.schedules FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = schedules.group_id
        AND g.organization_id = public.get_my_organization_id()
        AND (
          public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic')
          OR (public.get_my_role() IN ('nazoratchi', 'monitor') AND (g.nazoratchi_id = auth.uid() OR g.monitor_id = auth.uid()))
          OR (
            public.get_my_role() = 'student'
            AND EXISTS (SELECT 1 FROM public.students s WHERE s.group_id = g.id AND s.user_id = auth.uid())
          )
        )
    )
  );

CREATE POLICY "schedules_insert_staff"
  ON public.schedules FOR INSERT TO authenticated
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = schedules.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "schedules_update_staff"
  ON public.schedules FOR UPDATE TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = schedules.group_id AND g.organization_id = public.get_my_organization_id()
    )
  )
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = schedules.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "schedules_delete_staff"
  ON public.schedules FOR DELETE TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = schedules.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

-- 5.6 STUDENTS (rekursiyasiz: student faqat o'z yozuvini ko'radi)
CREATE POLICY "students_select_scoped"
  ON public.students FOR SELECT TO authenticated
  USING (
    CASE
      WHEN public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic') THEN
        EXISTS (
          SELECT 1 FROM public.groups g
          WHERE g.id = students.group_id AND g.organization_id = public.get_my_organization_id()
        )
      WHEN public.get_my_role() IN ('nazoratchi', 'monitor') THEN
        EXISTS (
          SELECT 1 FROM public.groups g
          WHERE g.id = students.group_id
            AND g.organization_id = public.get_my_organization_id()
            AND (g.nazoratchi_id = auth.uid() OR g.monitor_id = auth.uid())
        )
      WHEN public.get_my_role() = 'student' THEN
        students.user_id = auth.uid()
      ELSE false
    END
  );

CREATE POLICY "students_insert_staff"
  ON public.students FOR INSERT TO authenticated
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = students.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "students_update_staff"
  ON public.students FOR UPDATE TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = students.group_id AND g.organization_id = public.get_my_organization_id()
    )
  )
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = students.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "students_delete_staff"
  ON public.students FOR DELETE TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = students.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

-- 5.7 LESSONS (nazoratchi faqat o'z guruhining darslarini yoza oladi)
CREATE POLICY "lessons_select_scoped"
  ON public.lessons FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = lessons.group_id
        AND g.organization_id = public.get_my_organization_id()
        AND (
          public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic')
          OR (public.get_my_role() IN ('nazoratchi', 'monitor') AND (g.nazoratchi_id = auth.uid() OR g.monitor_id = auth.uid()))
          OR (
            public.get_my_role() = 'student'
            AND EXISTS (SELECT 1 FROM public.students s WHERE s.group_id = g.id AND s.user_id = auth.uid())
          )
        )
    )
  );

CREATE POLICY "lessons_insert_scoped"
  ON public.lessons FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = lessons.group_id
        AND g.organization_id = public.get_my_organization_id()
        AND (
          public.get_my_role() IN ('sysadmin', 'admin', 'academic')
          OR (public.get_my_role() = 'nazoratchi' AND g.nazoratchi_id = auth.uid())
        )
    )
  );

CREATE POLICY "lessons_update_scoped"
  ON public.lessons FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = lessons.group_id
        AND g.organization_id = public.get_my_organization_id()
        AND (
          public.get_my_role() IN ('sysadmin', 'admin', 'academic')
          OR (public.get_my_role() = 'nazoratchi' AND g.nazoratchi_id = auth.uid())
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = lessons.group_id
        AND g.organization_id = public.get_my_organization_id()
        AND (
          public.get_my_role() IN ('sysadmin', 'admin', 'academic')
          OR (public.get_my_role() = 'nazoratchi' AND g.nazoratchi_id = auth.uid())
        )
    )
  );

CREATE POLICY "lessons_delete_staff"
  ON public.lessons FOR DELETE TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = lessons.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

-- 5.8 ATTENDANCE (Asia/Tashkent sana chegarasi + student guruhga tegishliligi + WITH CHECK)
CREATE POLICY "attendance_select_scoped"
  ON public.attendance FOR SELECT TO authenticated
  USING (
    CASE
      WHEN public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic') THEN
        EXISTS (
          SELECT 1 FROM public.lessons l
          JOIN public.groups g ON g.id = l.group_id
          WHERE l.id = attendance.lesson_id AND g.organization_id = public.get_my_organization_id()
        )
      WHEN public.get_my_role() IN ('nazoratchi', 'monitor') THEN
        EXISTS (
          SELECT 1 FROM public.lessons l
          JOIN public.groups g ON g.id = l.group_id
          WHERE l.id = attendance.lesson_id
            AND g.organization_id = public.get_my_organization_id()
            AND (g.nazoratchi_id = auth.uid() OR g.monitor_id = auth.uid())
        )
      WHEN public.get_my_role() = 'student' THEN
        EXISTS (
          SELECT 1 FROM public.students s
          WHERE s.id = attendance.student_id AND s.user_id = auth.uid()
        )
      ELSE false
    END
  );

CREATE POLICY "attendance_insert_staff"
  ON public.attendance FOR INSERT TO authenticated
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1
      FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      JOIN public.students s ON s.id = attendance.student_id AND s.group_id = l.group_id
      WHERE l.id = attendance.lesson_id
        AND g.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "attendance_insert_nazoratchi"
  ON public.attendance FOR INSERT TO authenticated
  WITH CHECK (
    public.get_my_role() IN ('nazoratchi', 'monitor')
    AND EXISTS (
      SELECT 1
      FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      JOIN public.students s ON s.id = attendance.student_id AND s.group_id = l.group_id
      WHERE l.id = attendance.lesson_id
        AND g.organization_id = public.get_my_organization_id()
        AND (g.nazoratchi_id = auth.uid() OR g.monitor_id = auth.uid())
        AND l.lesson_date BETWEEN ((now() AT TIME ZONE 'Asia/Tashkent')::date - 2)
                              AND (now() AT TIME ZONE 'Asia/Tashkent')::date
    )
  );

CREATE POLICY "attendance_update_staff"
  ON public.attendance FOR UPDATE TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      WHERE l.id = attendance.lesson_id AND g.organization_id = public.get_my_organization_id()
    )
  )
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1
      FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      JOIN public.students s ON s.id = attendance.student_id AND s.group_id = l.group_id
      WHERE l.id = attendance.lesson_id AND g.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "attendance_update_nazoratchi"
  ON public.attendance FOR UPDATE TO authenticated
  USING (
    public.get_my_role() IN ('nazoratchi', 'monitor')
    AND EXISTS (
      SELECT 1
      FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      WHERE l.id = attendance.lesson_id
        AND g.organization_id = public.get_my_organization_id()
        AND (g.nazoratchi_id = auth.uid() OR g.monitor_id = auth.uid())
        AND l.lesson_date BETWEEN ((now() AT TIME ZONE 'Asia/Tashkent')::date - 2)
                              AND (now() AT TIME ZONE 'Asia/Tashkent')::date
    )
  )
  WITH CHECK (
    public.get_my_role() IN ('nazoratchi', 'monitor')
    AND EXISTS (
      SELECT 1
      FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      JOIN public.students s ON s.id = attendance.student_id AND s.group_id = l.group_id
      WHERE l.id = attendance.lesson_id
        AND g.organization_id = public.get_my_organization_id()
        AND (g.nazoratchi_id = auth.uid() OR g.monitor_id = auth.uid())
        AND l.lesson_date BETWEEN ((now() AT TIME ZONE 'Asia/Tashkent')::date - 2)
                              AND (now() AT TIME ZONE 'Asia/Tashkent')::date
    )
  );

CREATE POLICY "attendance_delete_staff"
  ON public.attendance FOR DELETE TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      WHERE l.id = attendance.lesson_id AND g.organization_id = public.get_my_organization_id()
    )
  );

-- 5.9 SUBJECTS, TEACHERS, TEACHER_SUBJECTS (qat'iy organization_id izolyatsiyasi)
CREATE POLICY "subjects_select_org"
  ON public.subjects FOR SELECT TO authenticated
  USING (organization_id = public.get_my_organization_id());

CREATE POLICY "subjects_write_staff"
  ON public.subjects FOR ALL TO authenticated
  USING (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  )
  WITH CHECK (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  );

CREATE POLICY "teachers_select_org"
  ON public.teachers FOR SELECT TO authenticated
  USING (organization_id = public.get_my_organization_id());

CREATE POLICY "teachers_write_staff"
  ON public.teachers FOR ALL TO authenticated
  USING (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  )
  WITH CHECK (
    organization_id = public.get_my_organization_id()
    AND public.get_my_role() IN ('sysadmin', 'admin', 'academic')
  );

CREATE POLICY "teacher_subjects_select_org"
  ON public.teacher_subjects FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.teachers t
      WHERE t.id = teacher_subjects.teacher_id AND t.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "teacher_subjects_write_staff"
  ON public.teacher_subjects FOR ALL TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.teachers t
      WHERE t.id = teacher_subjects.teacher_id AND t.organization_id = public.get_my_organization_id()
    )
  )
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.teachers t
      WHERE t.id = teacher_subjects.teacher_id AND t.organization_id = public.get_my_organization_id()
    )
  );

-- 5.10 SYLLABUSES
CREATE POLICY "syllabuses_select_org"
  ON public.syllabuses FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = syllabuses.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

CREATE POLICY "syllabuses_write_staff"
  ON public.syllabuses FOR ALL TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = syllabuses.group_id AND g.organization_id = public.get_my_organization_id()
    )
  )
  WITH CHECK (
    public.get_my_role() IN ('sysadmin', 'admin', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = syllabuses.group_id AND g.organization_id = public.get_my_organization_id()
    )
  );

-- 5.11 ATTENDANCE_AUDIT_LOGS (faqat o'qish: rahbariyat va o'quv bo'limi)
CREATE POLICY "attendance_audit_select_mgmt"
  ON public.attendance_audit_logs FOR SELECT TO authenticated
  USING (
    public.get_my_role() IN ('sysadmin', 'admin', 'director', 'academic')
    AND EXISTS (
      SELECT 1 FROM public.lessons l
      JOIN public.groups g ON g.id = l.group_id
      WHERE l.id = attendance_audit_logs.lesson_id
        AND g.organization_id = public.get_my_organization_id()
    )
  );

-- 5.12 SECURITY_EVENTS (service_role to'liq + sysadmin o'qish)
CREATE POLICY "security_events_service_role_all"
  ON public.security_events FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "security_events_sysadmin_select"
  ON public.security_events FOR SELECT TO authenticated
  USING (public.get_my_role() = 'sysadmin');

-- 5.13 TEST_QUESTIONS & TEST_RESULTS (mavjud bo'lsa RLS bilan yopish)
DO $$
BEGIN
  IF to_regclass('public.test_questions') IS NOT NULL THEN
    ALTER TABLE public.test_questions ENABLE ROW LEVEL SECURITY;

    EXECUTE '
      CREATE POLICY "test_questions_staff_all"
        ON public.test_questions FOR ALL TO authenticated
        USING (public.get_my_role() IN (''sysadmin'', ''admin'', ''academic''))
        WITH CHECK (public.get_my_role() IN (''sysadmin'', ''admin'', ''academic''))
    ';
  END IF;

  IF to_regclass('public.test_results') IS NOT NULL THEN
    ALTER TABLE public.test_results ENABLE ROW LEVEL SECURITY;

    EXECUTE '
      CREATE POLICY "test_results_select_scoped"
        ON public.test_results FOR SELECT TO authenticated
        USING (
          user_id = auth.uid()
          OR (
            public.get_my_role() IN (''sysadmin'', ''admin'', ''director'', ''academic'')
            AND EXISTS (
              SELECT 1 FROM public.groups g
              WHERE g.id = test_results.group_id
                AND g.organization_id = public.get_my_organization_id()
            )
          )
        )
    ';

    EXECUTE '
      CREATE POLICY "test_results_write_staff"
        ON public.test_results FOR ALL TO authenticated
        USING (
          public.get_my_role() IN (''sysadmin'', ''admin'', ''academic'')
          AND EXISTS (
            SELECT 1 FROM public.groups g
            WHERE g.id = test_results.group_id
              AND g.organization_id = public.get_my_organization_id()
          )
        )
        WITH CHECK (
          public.get_my_role() IN (''sysadmin'', ''admin'', ''academic'')
          AND EXISTS (
            SELECT 1 FROM public.groups g
            WHERE g.id = test_results.group_id
              AND g.organization_id = public.get_my_organization_id()
          )
        )
    ';
  END IF;
END $$;


-- ============================================================================
-- SECTION 6: Ishlash tezligi uchun indekslar
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_lessons_teacher_id ON public.lessons(teacher_id);
CREATE INDEX IF NOT EXISTS idx_lessons_subject_id ON public.lessons(subject_id);
CREATE INDEX IF NOT EXISTS idx_lessons_group_date ON public.lessons(group_id, lesson_date);

CREATE INDEX IF NOT EXISTS idx_schedules_teacher_id ON public.schedules(teacher_id);
CREATE INDEX IF NOT EXISTS idx_schedules_group_day  ON public.schedules(group_id, day_of_week);

CREATE INDEX IF NOT EXISTS idx_groups_nazoratchi_id ON public.groups(nazoratchi_id);
CREATE INDEX IF NOT EXISTS idx_groups_status        ON public.groups(status);

CREATE INDEX IF NOT EXISTS idx_teacher_subjects_year ON public.teacher_subjects(academic_year);

CREATE INDEX IF NOT EXISTS idx_attendance_audit_lesson_student ON public.attendance_audit_logs(lesson_id, student_id);
CREATE INDEX IF NOT EXISTS idx_attendance_audit_changed_at     ON public.attendance_audit_logs(changed_at DESC);

-- Barcha jadval/ustun kommentlari
SELECT '20261207_production_hardening migration completed successfully!' AS status;
