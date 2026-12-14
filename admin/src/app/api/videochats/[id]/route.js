import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { ADMIN_PANEL_ROLES } from '@/lib/roles';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ATT_STATUSES = ['present', 'late', 'absent', 'excused'];

export async function GET(req, context) {
  try {
    const auth = await checkAdminAuth(req, ADMIN_PANEL_ROLES);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const params = await Promise.resolve(context?.params);
    const id = params?.id;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "Noto'g'ri sessiya ID" }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    const { data: session, error: sErr } = await supabaseAdmin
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
        groups ( id, name, course_name, nazoratchi_id, videochat_min_pct )
      `)
      .eq('id', id)
      .maybeSingle();

    if (sErr) throw sErr;
    if (!session) {
      return NextResponse.json({ error: 'Videochat sessiyasi topilmadi' }, { status: 404 });
    }

    if (auth.role !== 'sysadmin') {
      if (session.organization_id !== auth.organizationId) {
        return NextResponse.json({ error: "Boshqa tashkilot ma'lumotiga ruxsat yo'q" }, { status: 403 });
      }
      if (auth.role === 'nazoratchi' && session.groups?.nazoratchi_id !== auth.user.id) {
        return NextResponse.json({ error: "Bu guruhga ruxsatingiz yo'q" }, { status: 403 });
      }
    }

    const [{ data: logs }, { data: students }, { data: attendanceRows }] = await Promise.all([
      supabaseAdmin
        .from('videochat_logs')
        .select('id, user_id, telegram_id, participant_name, joined_at, left_at, duration_sec')
        .eq('session_id', id)
        .order('joined_at', { ascending: true }),
      supabaseAdmin
        .from('students')
        .select('id, user_id, users ( id, full_name, phone, telegram_id )')
        .eq('group_id', session.group_id)
        .eq('status', 'active'),
      session.lesson_id
        ? supabaseAdmin
            .from('attendance')
            .select('student_id, status, late_hours, source')
            .eq('lesson_id', session.lesson_id)
        : Promise.resolve({ data: [] }),
    ]);

    const nowMs = session.ended_at ? Date.parse(session.ended_at) : Date.now();
    const startMs = Date.parse(session.started_at);
    const totalCallSec = session.duration_sec > 0
      ? session.duration_sec
      : Math.max(1, Math.floor((nowMs - startMs) / 1000));

    const logsByTg = new Map();
    for (const lg of logs || []) {
      const key = String(lg.telegram_id);
      if (!logsByTg.has(key)) logsByTg.set(key, []);
      const jMs = Date.parse(lg.joined_at);
      const lMs = lg.left_at ? Date.parse(lg.left_at) : nowMs;
      const durSec = lg.duration_sec > 0 ? lg.duration_sec : Math.max(0, Math.floor((lMs - jMs) / 1000));
      logsByTg.get(key).push({
        id: lg.id,
        joined_at: lg.joined_at,
        left_at: lg.left_at,
        duration_sec: durSec,
        participant_name: lg.participant_name,
      });
    }

    const attByStudent = new Map((attendanceRows || []).map((a) => [a.student_id, a]));
    const matchedTgIds = new Set();

    const participants = (students || []).map((st) => {
      const tgId = st.users?.telegram_id ? String(st.users.telegram_id) : null;
      if (tgId) matchedTgIds.add(tgId);
      const intervals = tgId ? (logsByTg.get(tgId) || []) : [];
      const totalSec = intervals.reduce((sum, iv) => sum + (iv.duration_sec || 0), 0);
      const pct = Math.min(100, Number(((totalSec / totalCallSec) * 100).toFixed(1)));
      const att = attByStudent.get(st.id);

      return {
        student_id: st.id,
        user_id: st.user_id,
        telegram_id: tgId,
        full_name: st.users?.full_name || "Noma'lum",
        phone: st.users?.phone || null,
        first_joined_at: intervals[0]?.joined_at || null,
        last_left_at: intervals[intervals.length - 1]?.left_at || null,
        is_currently_in: intervals.some((iv) => !iv.left_at),
        join_count: intervals.length,
        total_sec: totalSec,
        total_min: Math.round(totalSec / 60),
        pct,
        status: att?.status || (totalSec > 0 ? 'present' : 'absent'),
        late_hours: att?.late_hours || 0,
        source: att?.source || 'videochat',
        intervals,
      };
    });

    // Include any guest Telegram participants not yet linked to students table
    for (const [tgKey, intervals] of logsByTg.entries()) {
      if (matchedTgIds.has(tgKey)) continue;
      const totalSec = intervals.reduce((sum, iv) => sum + (iv.duration_sec || 0), 0);
      const pct = Math.min(100, Number(((totalSec / totalCallSec) * 100).toFixed(1)));
      participants.push({
        student_id: null,
        user_id: null,
        telegram_id: tgKey,
        full_name: `${intervals[0]?.participant_name || tgKey} (Bog'lanmagan)`,
        phone: null,
        first_joined_at: intervals[0]?.joined_at || null,
        last_left_at: intervals[intervals.length - 1]?.left_at || null,
        is_currently_in: intervals.some((iv) => !iv.left_at),
        join_count: intervals.length,
        total_sec: totalSec,
        total_min: Math.round(totalSec / 60),
        pct,
        status: 'unlinked',
        late_hours: 0,
        source: 'videochat',
        intervals,
      });
    }

    participants.sort((a, b) => b.total_sec - a.total_sec || a.full_name.localeCompare(b.full_name));

    return NextResponse.json({
      session: {
        ...session,
        group_name: session.groups?.name || 'Guruh',
        course_name: session.groups?.course_name || '',
        min_pct: session.groups?.videochat_min_pct || 70,
        total_call_min: Math.max(1, Math.round(totalCallSec / 60)),
      },
      participants,
    });
  } catch (err) {
    console.error('GET /api/videochats/[id] error:', err);
    return NextResponse.json({ error: err.message || 'Xatolik yuz berdi' }, { status: 500 });
  }
}

export async function PATCH(req, context) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin', 'academic', 'nazoratchi']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const params = await Promise.resolve(context?.params);
    const id = params?.id;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "Noto'g'ri sessiya ID" }, { status: 400 });
    }

    const { student_id, status } = (await req.json()) || {};
    if (!student_id || !UUID_RE.test(student_id) || !ALLOWED_ATT_STATUSES.includes(status)) {
      return NextResponse.json({ error: "Noto'g'ri ma'lumot yuborildi" }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: session } = await supabaseAdmin
      .from('videochat_sessions')
      .select('id, organization_id, lesson_id, groups(nazoratchi_id)')
      .eq('id', id)
      .maybeSingle();

    if (!session || !session.lesson_id) {
      return NextResponse.json({ error: 'Sessiya yoki dars topilmadi' }, { status: 404 });
    }
    if (auth.role !== 'sysadmin') {
      if (session.organization_id !== auth.organizationId) {
        return NextResponse.json({ error: "Ruxsat yo'q" }, { status: 403 });
      }
      if (auth.role === 'nazoratchi' && session.groups?.nazoratchi_id !== auth.user.id) {
        return NextResponse.json({ error: "Ruxsat yo'q" }, { status: 403 });
      }
    }

    const { error: upErr } = await supabaseAdmin
      .from('attendance')
      .upsert(
        {
          lesson_id: session.lesson_id,
          student_id,
          status,
          late_hours: status === 'late' ? 1 : 0,
          marked_by: auth.user.id,
          source: 'manual',
        },
        { onConflict: 'lesson_id,student_id' }
      );

    if (upErr) throw upErr;

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('PATCH /api/videochats/[id] error:', err);
    return NextResponse.json({ error: err.message || 'Xatolik yuz berdi' }, { status: 500 });
  }
}
