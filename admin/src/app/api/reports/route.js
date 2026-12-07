import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function GET(req) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin', 'director', 'academic']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const month = searchParams.get('month');

    if (month && !MONTH_RE.test(month)) {
      return NextResponse.json({ error: 'Noto\'g\'ri oy formati (YYYY-MM)' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Scope groups to caller's organization
    let groupsQuery = supabaseAdmin
      .from('groups')
      .select('id, name, course_name');

    if (auth.role !== 'sysadmin' || auth.organizationId) {
      groupsQuery = groupsQuery.eq('organization_id', auth.organizationId);
    }

    const { data: groups, error: gErr } = await groupsQuery;
    if (gErr) throw gErr;

    const groupIds = (groups || []).map((g) => g.id);
    if (groupIds.length === 0) {
      return NextResponse.json({
        groups: [],
        students: [],
        lessons: [],
        attendance: [],
      });
    }

    // Fetch students only for those groups
    const { data: students, error: sErr } = await supabaseAdmin
      .from('students')
      .select(`
        id, 
        group_id, 
        users ( full_name, phone )
      `)
      .in('group_id', groupIds);

    if (sErr) throw sErr;

    // Fetch lessons scoped to org groups and optional valid month range
    let lessonsQuery = supabaseAdmin
      .from('lessons')
      .select('id, group_id, lesson_date, title')
      .in('group_id', groupIds)
      .order('lesson_date', { ascending: true });

    if (month) {
      const [y, m] = month.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      const startDate = `${month}-01`;
      const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;
      lessonsQuery = lessonsQuery.gte('lesson_date', startDate).lte('lesson_date', endDate);
    }

    const { data: lessons, error: lErr } = await lessonsQuery;
    if (lErr) throw lErr;

    const lessonIds = (lessons || []).map((l) => l.id);

    let attendance = [];
    if (lessonIds.length > 0) {
      const { data: attData, error: aErr } = await supabaseAdmin
        .from('attendance')
        .select('id, lesson_id, student_id, status')
        .in('lesson_id', lessonIds);

      if (aErr) throw aErr;
      attendance = attData || [];
    }

    return NextResponse.json({
      groups: groups || [],
      students: students || [],
      lessons: lessons || [],
      attendance,
    });
  } catch (err) {
    console.error('Reports API error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
