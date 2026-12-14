-- ============================================================================
-- DAVOMAT — TELEGRAM VIDEOCHAT AVTOMATIK DAVOMAT TIZIMI (2026-12-14)
-- ============================================================================
-- 1. groups jadvaliga Telegram guruh ID va videochat kuzatuvi sozlamalari
-- 2. videochat_sessions — jonli va tugagan videochat sessiyalari
-- 3. videochat_logs — tinglovchilarning kirish/chiqish intervallari
-- 4. attendance.source — 'manual' (nazoratchi) yoki 'videochat' (AI agent)
-- ============================================================================

-- 1) Guruh sozlamalari
ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS telegram_chat_id BIGINT,
  ADD COLUMN IF NOT EXISTS videochat_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS videochat_min_pct SMALLINT NOT NULL DEFAULT 70;

ALTER TABLE public.groups DROP CONSTRAINT IF EXISTS groups_videochat_min_pct_check;
ALTER TABLE public.groups
  ADD CONSTRAINT groups_videochat_min_pct_check
  CHECK (videochat_min_pct >= 1 AND videochat_min_pct <= 100);

CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_telegram_chat_id_unique
  ON public.groups (telegram_chat_id)
  WHERE telegram_chat_id IS NOT NULL;

-- 2) Videochat sessiyalari
CREATE TABLE IF NOT EXISTS public.videochat_sessions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  group_id          UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  lesson_id         UUID REFERENCES public.lessons(id) ON DELETE SET NULL,
  telegram_call_id  BIGINT,
  telegram_chat_id  BIGINT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  started_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at          TIMESTAMPTZ,
  duration_sec      INTEGER NOT NULL DEFAULT 0,
  participant_count INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vc_sessions_org_started
  ON public.videochat_sessions (organization_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_vc_sessions_group_status
  ON public.videochat_sessions (group_id, status);

ALTER TABLE public.videochat_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vc_sessions_select_scoped" ON public.videochat_sessions;
CREATE POLICY "vc_sessions_select_scoped"
  ON public.videochat_sessions FOR SELECT TO authenticated
  USING (
    public.get_my_role() = 'sysadmin'
    OR (
      organization_id = public.get_my_organization_id()
      AND public.get_my_role() IN ('admin', 'director', 'academic', 'nazoratchi')
    )
  );

DROP POLICY IF EXISTS "vc_sessions_service_role_all" ON public.videochat_sessions;
CREATE POLICY "vc_sessions_service_role_all"
  ON public.videochat_sessions FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- 3) Videochat kirish-chiqish jurnali
CREATE TABLE IF NOT EXISTS public.videochat_logs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id       UUID NOT NULL REFERENCES public.videochat_sessions(id) ON DELETE CASCADE,
  user_id          UUID REFERENCES public.users(id) ON DELETE SET NULL,
  telegram_id      BIGINT NOT NULL,
  participant_name TEXT,
  joined_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at          TIMESTAMPTZ,
  duration_sec     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_vc_logs_session_tg
  ON public.videochat_logs (session_id, telegram_id);

ALTER TABLE public.videochat_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vc_logs_select_scoped" ON public.videochat_logs;
CREATE POLICY "vc_logs_select_scoped"
  ON public.videochat_logs FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.videochat_sessions s
      WHERE s.id = session_id
        AND (
          public.get_my_role() = 'sysadmin'
          OR (
            s.organization_id = public.get_my_organization_id()
            AND public.get_my_role() IN ('admin', 'director', 'academic', 'nazoratchi')
          )
        )
    )
  );

DROP POLICY IF EXISTS "vc_logs_service_role_all" ON public.videochat_logs;
CREATE POLICY "vc_logs_service_role_all"
  ON public.videochat_logs FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- 4) Attendance manbaini ajratish ('manual' vs 'videochat')
ALTER TABLE public.attendance
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';

ALTER TABLE public.attendance DROP CONSTRAINT IF EXISTS attendance_source_check;
ALTER TABLE public.attendance
  ADD CONSTRAINT attendance_source_check
  CHECK (source IN ('manual', 'videochat'));

SELECT '20261214_videochat_attendance completed successfully!' AS status;
