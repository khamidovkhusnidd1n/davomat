-- ============================================================================
-- DAVOMAT — VARIANT C: PROFESSOR-O'QITUVCHILAR YILLIK YUKLAMASI V3 (2026-12-09)
-- ============================================================================
-- Maqsad:
--   1. Yillik standart limitni 200 akademik soatga o'tkazish (mavjud 120 larni ham 200 ga)
--   2. Darslarga status (5 holat), para_count va cancelled_paras ustunlarini qo'shish
--   3. Jadvallarga ixtiyoriy para_count qo'shish
--   4. teacher_workload_transactions audit va chegirish/qaytarish tarixi jadvalini yaratish
--   5. Idempotent sync_lesson_workload_tx RPC funksiyasini yaratish (takroriy chegirishni oldini olish)
-- ============================================================================

-- 1) O'qituvchilar yillik limiti: standart 200 soat
ALTER TABLE public.teachers
  ALTER COLUMN max_hours SET DEFAULT 200;

UPDATE public.teachers
SET max_hours = 200
WHERE max_hours IS NULL OR max_hours = 120;

-- 2) Darslar (lessons) jadvalini kengaytirish
ALTER TABLE public.lessons
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'scheduled',
  ADD COLUMN IF NOT EXISTS para_count SMALLINT,
  ADD COLUMN IF NOT EXISTS cancelled_paras SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status_reason TEXT,
  ADD COLUMN IF NOT EXISTS status_updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ;

-- Mavjud darslar uchun para_count ni tanaffuslarni hisobga olgan holda bir marta to'ldirish
UPDATE public.lessons
SET para_count = CASE
  WHEN start_time IS NULL OR end_time IS NULL OR end_time <= start_time THEN 1
  WHEN (EXTRACT(EPOCH FROM (end_time - start_time)) / 60.0) <= 145 THEN 1
  WHEN (EXTRACT(EPOCH FROM (end_time - start_time)) / 60.0) <= 245 THEN 2
  WHEN (EXTRACT(EPOCH FROM (end_time - start_time)) / 60.0) <= 345 THEN 3
  ELSE LEAST(12, GREATEST(4, FLOOR(((EXTRACT(EPOCH FROM (end_time - start_time)) / 60.0) + 20.0) / 95.0)::smallint))
END
WHERE para_count IS NULL;

-- Mavjud cancelled_paras qiymatlarini normallashtirish
UPDATE public.lessons
SET cancelled_paras = LEAST(GREATEST(COALESCE(cancelled_paras, 0), 0), COALESCE(para_count, 1))
WHERE cancelled_paras < 0 OR (para_count IS NOT NULL AND cancelled_paras > para_count);

ALTER TABLE public.lessons DROP CONSTRAINT IF EXISTS lessons_status_check;
ALTER TABLE public.lessons
  ADD CONSTRAINT lessons_status_check
  CHECK (status IN ('scheduled', 'completed', 'cancelled', 'not_held'));

ALTER TABLE public.lessons DROP CONSTRAINT IF EXISTS lessons_para_count_check;
ALTER TABLE public.lessons
  ADD CONSTRAINT lessons_para_count_check
  CHECK (para_count IS NULL OR (para_count >= 1 AND para_count <= 12));

ALTER TABLE public.lessons DROP CONSTRAINT IF EXISTS lessons_cancelled_paras_check;
ALTER TABLE public.lessons
  ADD CONSTRAINT lessons_cancelled_paras_check
  CHECK (cancelled_paras >= 0 AND (para_count IS NULL OR cancelled_paras <= para_count));

CREATE INDEX IF NOT EXISTS idx_lessons_teacher_date_status
  ON public.lessons (teacher_id, lesson_date, status);

-- 3) Haftalik jadvallar (schedules) jadvaliga para_count qo'shish
ALTER TABLE public.schedules
  ADD COLUMN IF NOT EXISTS para_count SMALLINT;

ALTER TABLE public.schedules DROP CONSTRAINT IF EXISTS schedules_para_count_check;
ALTER TABLE public.schedules
  ADD CONSTRAINT schedules_para_count_check
  CHECK (para_count IS NULL OR (para_count >= 1 AND para_count <= 12));

-- get_or_create_today_lesson funksiyasini para_count bilan moslashtirish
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
  v_para_count SMALLINT;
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

    SELECT start_time, end_time, teacher_id, subject_id, lesson_type, para_count
    INTO v_start, v_end, v_teacher, v_subject, v_type, v_para_count
    FROM public.schedules
    WHERE id = p_schedule_id AND group_id = p_group_id
    LIMIT 1;
  END IF;

  IF v_lesson_id IS NULL THEN
    IF v_para_count IS NULL THEN
      v_para_count := CASE
        WHEN v_start IS NULL OR v_end IS NULL OR v_end <= v_start THEN 1
        WHEN (EXTRACT(EPOCH FROM (v_end - v_start)) / 60.0) <= 145 THEN 1
        WHEN (EXTRACT(EPOCH FROM (v_end - v_start)) / 60.0) <= 245 THEN 2
        WHEN (EXTRACT(EPOCH FROM (v_end - v_start)) / 60.0) <= 345 THEN 3
        ELSE LEAST(12, GREATEST(4, FLOOR(((EXTRACT(EPOCH FROM (v_end - v_start)) / 60.0) + 20.0) / 95.0)::smallint))
      END;
    END IF;

    BEGIN
      INSERT INTO public.lessons (
        group_id, lesson_date, title, schedule_id,
        start_time, end_time, teacher_id, subject_id, lesson_type, para_count, created_by
      ) VALUES (
        p_group_id, v_today, p_lesson_title, p_schedule_id,
        v_start, v_end, v_teacher, v_subject, COALESCE(v_type, 'practice'), v_para_count, v_caller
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

-- 4) O'qituvchilar yuklama tranzaksiyalari (audit va chegirish/qaytarish tarixi)
CREATE TABLE IF NOT EXISTS public.teacher_workload_transactions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  teacher_id        UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  lesson_id         UUID REFERENCES public.lessons(id) ON DELETE SET NULL,
  subject_id        UUID REFERENCES public.subjects(id) ON DELETE SET NULL,
  academic_year     TEXT NOT NULL,
  event_type        TEXT NOT NULL CHECK (event_type IN ('deduct', 'adjust', 'reverse', 'manual_base')),
  hours_delta       INTEGER NOT NULL CHECK (hours_delta <> 0),
  total_hours_after INTEGER,
  para_count        SMALLINT,
  reason            TEXT,
  performed_by      UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workload_tx_teacher_year_created
  ON public.teacher_workload_transactions (teacher_id, academic_year, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workload_tx_lesson_teacher
  ON public.teacher_workload_transactions (lesson_id, teacher_id);

CREATE INDEX IF NOT EXISTS idx_workload_tx_org_year
  ON public.teacher_workload_transactions (organization_id, academic_year);

ALTER TABLE public.teacher_workload_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workload_tx_select_scoped" ON public.teacher_workload_transactions;
CREATE POLICY "workload_tx_select_scoped"
  ON public.teacher_workload_transactions FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'sysadmin'
    OR (
      organization_id = public.get_my_organization_id()
      AND public.get_my_role() IN ('admin', 'director', 'academic', 'nazoratchi')
    )
  );

DROP POLICY IF EXISTS "workload_tx_service_role_all" ON public.teacher_workload_transactions;
CREATE POLICY "workload_tx_service_role_all"
  ON public.teacher_workload_transactions FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- 5) Idempotent tranzaksiya sinxronizatsiyasi RPC (takroriy chegirishni oldini oladi)
CREATE OR REPLACE FUNCTION public.sync_lesson_workload_tx(
  p_lesson_id     UUID,
  p_org_id        UUID,
  p_teacher_id    UUID,
  p_subject_id    UUID,
  p_academic_year TEXT,
  p_expected_hours INTEGER,
  p_para_count    SMALLINT DEFAULT NULL,
  p_reason        TEXT DEFAULT NULL,
  p_performed_by  UUID DEFAULT NULL
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current  INTEGER := 0;
  v_expected INTEGER := GREATEST(0, COALESCE(p_expected_hours, 0));
  v_delta    INTEGER := 0;
  r          RECORD;
BEGIN
  IF p_lesson_id IS NULL THEN
    RETURN 0;
  END IF;

  -- Bir vaqtda kelgan parallel so'rovlarni navbatga qo'yish (ikki marta chegirishning oldini olish)
  PERFORM pg_advisory_xact_lock(hashtext('workload_tx:' || p_lesson_id::text));

  -- Agar darsning o'qituvchisi yoki o'quv yili o'zgargan yoxud olib tashlangan bo'lsa, avvalgi balansni qaytarish
  FOR r IN
    SELECT
      teacher_id,
      academic_year,
      COALESCE(SUM(hours_delta), 0)::integer AS net_hours,
      (ARRAY_AGG(organization_id ORDER BY created_at DESC))[1] AS prev_org_id,
      (ARRAY_AGG(subject_id ORDER BY created_at DESC))[1] AS prev_subject_id
    FROM public.teacher_workload_transactions
    WHERE lesson_id = p_lesson_id
      AND (p_teacher_id IS NULL OR teacher_id <> p_teacher_id OR academic_year <> p_academic_year)
    GROUP BY teacher_id, academic_year
    HAVING COALESCE(SUM(hours_delta), 0) <> 0
  LOOP
    INSERT INTO public.teacher_workload_transactions (
      organization_id, teacher_id, lesson_id, subject_id, academic_year,
      event_type, hours_delta, total_hours_after, para_count, reason, performed_by
    ) VALUES (
      COALESCE(p_org_id, r.prev_org_id),
      r.teacher_id,
      p_lesson_id,
      COALESCE(r.prev_subject_id, p_subject_id),
      r.academic_year,
      'reverse',
      -r.net_hours,
      0,
      p_para_count,
      COALESCE(p_reason, 'Dars o''qituvchisi yoki sanasi o''zgartirildi'),
      p_performed_by
    );
  END LOOP;

  -- Joriy o'qituvchi va joriy o'quv yili uchun jami tranzaksiya balansini hisoblash
  IF p_teacher_id IS NOT NULL THEN
    SELECT COALESCE(SUM(hours_delta), 0)::integer
    INTO v_current
    FROM public.teacher_workload_transactions
    WHERE lesson_id = p_lesson_id
      AND teacher_id = p_teacher_id
      AND academic_year = p_academic_year;

    v_delta := v_expected - v_current;

    IF v_delta <> 0 THEN
      INSERT INTO public.teacher_workload_transactions (
        organization_id, teacher_id, lesson_id, subject_id, academic_year,
        event_type, hours_delta, total_hours_after, para_count, reason, performed_by
      ) VALUES (
        p_org_id,
        p_teacher_id,
        p_lesson_id,
        p_subject_id,
        p_academic_year,
        CASE
          WHEN v_expected = 0 THEN 'reverse'
          WHEN v_current = 0 AND v_delta > 0 THEN 'deduct'
          ELSE 'adjust'
        END,
        v_delta,
        v_expected,
        p_para_count,
        COALESCE(
          p_reason,
          CASE
            WHEN v_expected = 0 THEN 'Dars bekor qilindi yoki o''tkazilmadi'
            WHEN v_current = 0 AND v_delta > 0 THEN 'Para yakunlangani uchun avtomatik chegirildi'
            ELSE 'Dars parametrlari yangilangani sababli qayta hisoblandi'
          END
        ),
        p_performed_by
      );
    END IF;
  END IF;

  RETURN v_delta;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_lesson_workload_tx(UUID, UUID, UUID, UUID, TEXT, INTEGER, SMALLINT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_lesson_workload_tx(UUID, UUID, UUID, UUID, TEXT, INTEGER, SMALLINT, TEXT, UUID) TO service_role;

-- Dars bazadan to'g'ridan-to'g'ri o'chirilsa ham tranzaksiyani avtomatik qaytarish triggeri
CREATE OR REPLACE FUNCTION public.reverse_workload_tx_on_lesson_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r RECORD;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('workload_tx:' || OLD.id::text));

  FOR r IN
    SELECT
      teacher_id,
      COALESCE(SUM(hours_delta), 0)::integer AS net_hours,
      (ARRAY_AGG(organization_id ORDER BY created_at DESC))[1] AS prev_org_id,
      (ARRAY_AGG(subject_id ORDER BY created_at DESC))[1] AS prev_subject_id,
      (ARRAY_AGG(academic_year ORDER BY created_at DESC))[1] AS prev_year
    FROM public.teacher_workload_transactions
    WHERE lesson_id = OLD.id
    GROUP BY teacher_id
    HAVING COALESCE(SUM(hours_delta), 0) <> 0
  LOOP
    INSERT INTO public.teacher_workload_transactions (
      organization_id, teacher_id, lesson_id, subject_id, academic_year,
      event_type, hours_delta, total_hours_after, para_count, reason, performed_by
    ) VALUES (
      r.prev_org_id,
      r.teacher_id,
      NULL,
      r.prev_subject_id,
      r.prev_year,
      'reverse',
      -r.net_hours,
      0,
      OLD.para_count,
      'Dars o''chirildi (' || COALESCE(OLD.lesson_date::text, '') || ')',
      auth.uid()
    );
  END LOOP;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_reverse_workload_on_lesson_delete ON public.lessons;
CREATE TRIGGER trg_reverse_workload_on_lesson_delete
BEFORE DELETE ON public.lessons
FOR EACH ROW
EXECUTE FUNCTION public.reverse_workload_tx_on_lesson_delete();

SELECT '20261209_teacher_workload_v3 completed successfully!' AS status;
