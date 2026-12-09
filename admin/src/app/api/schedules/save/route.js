import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { inferParaCount } from '@/lib/academicHours';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

export async function POST(req) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin', 'academic']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const { action, schedule, lessons } = body || {};

    if (!['insert', 'update'].includes(action)) {
      return NextResponse.json({ error: 'Noto\'g\'ri amal (action)' }, { status: 400 });
    }

    if (!schedule || typeof schedule !== 'object' || !schedule.group_id) {
      return NextResponse.json({ error: 'schedule va group_id majburiy' }, { status: 400 });
    }

    const dayOfWeek = parseInt(schedule.day_of_week, 10);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 6) {
      return NextResponse.json({ error: 'Hafta kuni 1 dan 6 gacha bo\'lishi kerak' }, { status: 400 });
    }

    const startTime = String(schedule.start_time || '').trim();
    const endTime = String(schedule.end_time || '').trim();
    if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) {
      return NextResponse.json({ error: 'Vaqt formati noto\'g\'ri (HH:MM)' }, { status: 400 });
    }
    if (startTime.substring(0, 5) >= endTime.substring(0, 5)) {
      return NextResponse.json({ error: 'Tugash vaqti boshlanish vaqtidan keyin bo\'lishi kerak' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Verify group belongs to caller's organization
    const { data: groupData, error: groupErr } = await supabaseAdmin
      .from('groups')
      .select('id, organization_id')
      .eq('id', schedule.group_id)
      .single();

    if (groupErr || !groupData) {
      return NextResponse.json({ error: 'Guruh topilmadi' }, { status: 404 });
    }

    if (auth.role !== 'sysadmin' && groupData.organization_id !== auth.organizationId) {
      return NextResponse.json({ error: 'Boshqa tashkilot guruhiga ruxsat yo\'q' }, { status: 403 });
    }

    let scheduleParaCount = Math.max(1, inferParaCount(startTime, endTime, 1));
    if (schedule.para_count !== undefined && schedule.para_count !== null && schedule.para_count !== '') {
      const parsedParas = parseInt(schedule.para_count, 10);
      if (!Number.isInteger(parsedParas) || parsedParas < 1 || parsedParas > 12) {
        return NextResponse.json({ error: "Paralar soni 1 dan 12 gacha bo'lishi kerak" }, { status: 400 });
      }
      scheduleParaCount = parsedParas;
    }

    const whitelistedSchedule = {
      group_id: schedule.group_id,
      day_of_week: dayOfWeek,
      start_time: startTime,
      end_time: endTime,
      teacher_id: schedule.teacher_id || null,
      subject_id: schedule.subject_id || null,
      para_count: scheduleParaCount,
      lesson_type: ['theory', 'practice', 'field'].includes(schedule.lesson_type)
        ? schedule.lesson_type
        : undefined,
    };

    if (whitelistedSchedule.lesson_type === undefined) {
      delete whitelistedSchedule.lesson_type;
    }

    let savedScheduleId;

    if (action === 'insert') {
      let { data, error } = await supabaseAdmin
        .from('schedules')
        .insert(whitelistedSchedule)
        .select('id');
      if (error && error.code === '42703') {
        const { para_count: _ignored, ...legacySchedule } = whitelistedSchedule;
        const fb = await supabaseAdmin.from('schedules').insert(legacySchedule).select('id');
        data = fb.data;
        error = fb.error;
      }
      if (error) throw error;
      savedScheduleId = data[0]?.id;
    } else {
      if (!schedule.id) {
        return NextResponse.json({ error: 'Tahrirlash uchun schedule.id kerak' }, { status: 400 });
      }

      const { data: existingSchedule, error: exErr } = await supabaseAdmin
        .from('schedules')
        .select('id, groups(organization_id)')
        .eq('id', schedule.id)
        .single();

      if (exErr || !existingSchedule) {
        return NextResponse.json({ error: 'Jadval topilmadi' }, { status: 404 });
      }

      if (
        auth.role !== 'sysadmin' &&
        existingSchedule.groups?.organization_id !== auth.organizationId
      ) {
        return NextResponse.json({ error: 'Ruxsat yo\'q' }, { status: 403 });
      }

      let { error } = await supabaseAdmin
        .from('schedules')
        .update(whitelistedSchedule)
        .eq('id', schedule.id);
      if (error && error.code === '42703') {
        const { para_count: _ignored, ...legacySchedule } = whitelistedSchedule;
        const fb = await supabaseAdmin.from('schedules').update(legacySchedule).eq('id', schedule.id);
        error = fb.error;
      }
      if (error) throw error;
      savedScheduleId = schedule.id;
    }

    if (Array.isArray(lessons) && lessons.length > 0 && savedScheduleId) {
      const lessonsToInsert = lessons.map((l) => ({
        group_id: whitelistedSchedule.group_id,
        lesson_date: l.lesson_date,
        title: l.title || null,
        start_time: l.start_time || whitelistedSchedule.start_time,
        end_time: l.end_time || whitelistedSchedule.end_time,
        teacher_id: l.teacher_id ?? whitelistedSchedule.teacher_id,
        subject_id: l.subject_id ?? whitelistedSchedule.subject_id,
        para_count: l.para_count ?? scheduleParaCount,
        schedule_id: savedScheduleId,
      }));

      const { data: existing } = await supabaseAdmin
        .from('lessons')
        .select('lesson_date')
        .eq('group_id', whitelistedSchedule.group_id)
        .eq('schedule_id', savedScheduleId);

      const existingDates = new Set((existing || []).map((l) => l.lesson_date));
      const toInsert = lessonsToInsert.filter((l) => !existingDates.has(l.lesson_date));

      if (toInsert.length > 0) {
        let { error: lesErr } = await supabaseAdmin
          .from('lessons')
          .upsert(toInsert, { onConflict: 'group_id,lesson_date,schedule_id' });
        if (lesErr && lesErr.code === '42703') {
          const legacyToInsert = toInsert.map(({ para_count: _ignored, ...rest }) => rest);
          const fb = await supabaseAdmin
            .from('lessons')
            .upsert(legacyToInsert, { onConflict: 'group_id,lesson_date,schedule_id' });
          lesErr = fb.error;
        }
        if (lesErr) throw lesErr;
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
