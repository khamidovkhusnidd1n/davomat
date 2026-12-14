import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { ADMIN_PANEL_ROLES } from '@/lib/roles';
import { getTashkentTodayStr } from '@/lib/academicHours';

export const dynamic = 'force-dynamic';

function isMissingVideochatSchema(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST205' ||
    msg.includes('videochat_sessions') ||
    msg.includes('videochat_logs')
  );
}

export async function GET(req) {
  try {
    const auth = await checkAdminAuth(req, ADMIN_PANEL_ROLES);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const groupId = searchParams.get('groupId') || null;
    const requestedOrgId = searchParams.get('organizationId');
    const orgId = auth.role === 'sysadmin'
      ? (requestedOrgId || auth.organizationId || null)
      : auth.organizationId;
    const isSysAdminGlobal = auth.role === 'sysadmin' && !orgId;

    const supabaseAdmin = getSupabaseAdmin();

    let query = supabaseAdmin
      .from('videochat_sessions')
      .select(`
        id,
        organization_id,
        group_id,
        lesson_id,
        telegram_chat_id,
        status,
        started_at,
        ended_at,
        duration_sec,
        participant_count,
        groups ( id, name, course_name, nazoratchi_id )
      `)
      .order('started_at', { ascending: false })
      .limit(100);

    if (!isSysAdminGlobal && orgId) {
      query = query.eq('organization_id', orgId);
    }
    if (groupId) {
      query = query.eq('group_id', groupId);
    }

    const { data: rawSessions, error } = await query;
    if (error) {
      if (isMissingVideochatSchema(error)) {
        return NextResponse.json({
          migrationPending: true,
          kpi: { liveCount: 0, todayCount: 0, totalSessions: 0, avgAttendancePct: 0 },
          liveSessions: [],
          sessions: [],
        });
      }
      throw error;
    }

    let sessions = rawSessions || [];
    if (auth.role === 'nazoratchi') {
      sessions = sessions.filter((s) => s.groups?.nazoratchi_id === auth.user.id);
    }

    // Fetch group active student counts for ratio display
    const groupIds = Array.from(new Set(sessions.map((s) => s.group_id).filter(Boolean)));
    const groupStudentCount = new Map();
    if (groupIds.length > 0) {
      const { data: stRows } = await supabaseAdmin
        .from('students')
        .select('group_id')
        .in('group_id', groupIds)
        .eq('status', 'active');
      for (const row of stRows || []) {
        groupStudentCount.set(row.group_id, (groupStudentCount.get(row.group_id) || 0) + 1);
      }
    }

    // Fetch live participant counts from logs for active sessions
    const liveIds = sessions.filter((s) => s.status === 'live').map((s) => s.id);
    const liveActiveMap = new Map();
    if (liveIds.length > 0) {
      const { data: liveLogs } = await supabaseAdmin
        .from('videochat_logs')
        .select('session_id, telegram_id')
        .in('session_id', liveIds)
        .is('left_at', null);
      for (const lg of liveLogs || []) {
        if (!liveActiveMap.has(lg.session_id)) liveActiveMap.set(lg.session_id, new Set());
        liveActiveMap.get(lg.session_id).add(lg.telegram_id);
      }
    }

    const todayStr = getTashkentTodayStr();
    const enriched = sessions.map((s) => {
      const totalStudents = groupStudentCount.get(s.group_id) || 0;
      const liveParticipants = s.status === 'live' ? (liveActiveMap.get(s.id)?.size || 0) : s.participant_count;
      const pct = totalStudents > 0
        ? Math.min(100, Math.round((liveParticipants / totalStudents) * 100))
        : 0;
      return {
        ...s,
        group_name: s.groups?.name || 'Guruh',
        course_name: s.groups?.course_name || '',
        total_students: totalStudents,
        active_participants: liveParticipants,
        attendance_pct: pct,
      };
    });

    const liveSessions = enriched.filter((s) => s.status === 'live');
    const todaySessions = enriched.filter((s) => String(s.started_at || '').slice(0, 10) === todayStr);
    const endedWithStudents = enriched.filter((s) => s.status === 'ended' && s.total_students > 0);
    const avgAttendancePct = endedWithStudents.length > 0
      ? Math.round(endedWithStudents.reduce((sum, s) => sum + s.attendance_pct, 0) / endedWithStudents.length)
      : 0;

    return NextResponse.json({
      migrationPending: false,
      kpi: {
        liveCount: liveSessions.length,
        todayCount: todaySessions.length,
        totalSessions: enriched.length,
        avgAttendancePct,
      },
      liveSessions,
      sessions: enriched,
    });
  } catch (err) {
    console.error('GET /api/videochats error:', err);
    return NextResponse.json(
      { error: err.message || 'Videochat sessiyalarini yuklashda xatolik' },
      { status: 500 }
    );
  }
}
