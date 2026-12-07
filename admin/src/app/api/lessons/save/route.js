import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { getIsoDayOfWeek, normalizeDateStr, timesOverlap } from '@/lib/academicHours';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export async function POST(req) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin', 'academic']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const {
      id,
      group_id,
      lesson_date,
      title,
      start_time,
      end_time,
      subject_id,
      teacher_id,
      custom_subject_name,
      lesson_type,
    } = body || {};

    if (!group_id || !lesson_date || !start_time || !end_time) {
      return NextResponse.json({ error: "Barcha maydonlar to'ldirilishi shart" }, { status: 400 });
    }

    const cleanDate = normalizeDateStr(lesson_date);
    if (!cleanDate) {
      return NextResponse.json({ error: "Noto'g'ri sana formati" }, { status: 400 });
    }

    const startShort = String(start_time).trim().substring(0, 5);
    const endShort = String(end_time).trim().substring(0, 5);
    if (!TIME_RE.test(startShort) || !TIME_RE.test(endShort)) {
      return NextResponse.json({ error: "Vaqt formati noto'g'ri (HH:MM)" }, { status: 400 });
    }
    if (startShort >= endShort) {
      return NextResponse.json({ error: "Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak" }, { status: 400 });
    }

    const validType = ['theory', 'practice', 'field'].includes(lesson_type) ? lesson_type : 'practice';
    const supabaseAdmin = getSupabaseAdmin();

    // Verify group exists and belongs to caller's organization
    const { data: groupData, error: groupErr } = await supabaseAdmin
      .from('groups')
      .select('id, organization_id, name')
      .eq('id', group_id)
      .single();

    if (groupErr || !groupData) {
      return NextResponse.json({ error: 'Guruh topilmadi' }, { status: 404 });
    }

    if (auth.role !== 'sysadmin' && groupData.organization_id !== auth.organizationId) {
      return NextResponse.json({ error: "Boshqa tashkilot guruhiga ruxsat yo'q" }, { status: 403 });
    }

    if (id) {
      const { data: existingLesson, error: exErr } = await supabaseAdmin
        .from('lessons')
        .select('id, groups(organization_id)')
        .eq('id', id)
        .single();

      if (exErr || !existingLesson) {
        return NextResponse.json({ error: 'Dars topilmadi' }, { status: 404 });
      }

      if (auth.role !== 'sysadmin' && existingLesson.groups?.organization_id !== auth.organizationId) {
        return NextResponse.json({ error: "Ruxsat yo'q" }, { status: 403 });
      }
    }

    // Conflict check 1: same group overlapping time on cleanDate
    let groupLessonsQuery = supabaseAdmin
      .from('lessons')
      .select('id, start_time, end_time, title')
      .eq('group_id', group_id)
      .eq('lesson_date', cleanDate);
    if (id) groupLessonsQuery = groupLessonsQuery.neq('id', id);

    const { data: sameGroupLessons, error: sgErr } = await groupLessonsQuery;
    if (sgErr) throw sgErr;

    if ((sameGroupLessons || []).some(l => timesOverlap(startShort, endShort, l.start_time, l.end_time))) {
      return NextResponse.json(
        { error: "Bu guruhda ushbu vaqt oralig'ida boshqa dars mavjud" },
        { status: 409 }
      );
    }

    // Conflict check 2: same teacher overlapping time on cleanDate across all groups
    if (teacher_id) {
      let teacherLessonsQuery = supabaseAdmin
        .from('lessons')
        .select('id, start_time, end_time, group_id')
        .eq('teacher_id', teacher_id)
        .eq('lesson_date', cleanDate);
      if (id) teacherLessonsQuery = teacherLessonsQuery.neq('id', id);

      const { data: sameTeacherLessons, error: stErr } = await teacherLessonsQuery;
      if (stErr) throw stErr;

      if ((sameTeacherLessons || []).some(l => timesOverlap(startShort, endShort, l.start_time, l.end_time))) {
        return NextResponse.json(
          { error: "Tanlangan o'qituvchining ushbu vaqtda boshqa guruhda darsi mavjud" },
          { status: 409 }
        );
      }
    }

    let finalSubjectId = subject_id || null;

    if (custom_subject_name && String(custom_subject_name).trim() !== '') {
      const orgId = groupData.organization_id;
      const trimmedName = String(custom_subject_name).trim();
      const escapedName = trimmedName.replace(/[\\%_]/g, '\\$&');

      const { data: existingSub } = await supabaseAdmin
        .from('subjects')
        .select('id')
        .eq('organization_id', orgId)
        .ilike('name', escapedName)
        .maybeSingle();

      if (existingSub) {
        finalSubjectId = existingSub.id;
      } else {
        const { data: newSub, error: subErr } = await supabaseAdmin
          .from('subjects')
          .insert({
            organization_id: orgId,
            name: trimmedName,
          })
          .select('id')
          .single();
        if (subErr) throw subErr;
        finalSubjectId = newSub.id;
      }
    }

    const dayOfWeek = getIsoDayOfWeek(cleanDate);
    const start = `${startShort}:00`;
    const end = `${endShort}:00`;

    // Link existing schedule if one matches; only create a slot if a 2nd manual lesson on same Mon-Sat date needs uniqueness
    let scheduleId = null;
    if (dayOfWeek >= 1 && dayOfWeek <= 6) {
      const { data: existingSchedule } = await supabaseAdmin
        .from('schedules')
        .select('id')
        .eq('group_id', group_id)
        .eq('day_of_week', dayOfWeek)
        .eq('start_time', start)
        .maybeSingle();

      if (existingSchedule) {
        scheduleId = existingSchedule.id;
      } else {
        let nullCheckQuery = supabaseAdmin
          .from('lessons')
          .select('id')
          .eq('group_id', group_id)
          .eq('lesson_date', cleanDate)
          .is('schedule_id', null)
          .limit(1);
        if (id) nullCheckQuery = nullCheckQuery.neq('id', id);

        const { data: existingNullLessons } = await nullCheckQuery;

        if (existingNullLessons && existingNullLessons.length > 0) {
          const { data: newSchedule, error: schErr } = await supabaseAdmin
            .from('schedules')
            .insert({
              group_id,
              day_of_week: dayOfWeek,
              start_time: start,
              end_time: end,
              subject_id: finalSubjectId,
              teacher_id: teacher_id || null,
              lesson_type: validType,
            })
            .select('id')
            .single();

          if (schErr) {
            throw new Error("Ko'p darsli kun uchun jadval slotini yaratishda xatolik: " + schErr.message);
          }
          scheduleId = newSchedule.id;
        }
      }
    }

    const cleanTitle = title ? String(title).trim() : '';
    const finalTitle = cleanTitle
      ? `${startShort}-${endShort} | ${cleanTitle}`
      : `${startShort}-${endShort}`;

    if (id) {
      const { error: updateErr } = await supabaseAdmin
        .from('lessons')
        .update({
          group_id,
          lesson_date: cleanDate,
          title: finalTitle,
          start_time: start,
          end_time: end,
          schedule_id: scheduleId,
          subject_id: finalSubjectId,
          teacher_id: teacher_id || null,
          lesson_type: validType,
        })
        .eq('id', id);

      if (updateErr) throw updateErr;
    } else {
      const { error: insertErr } = await supabaseAdmin
        .from('lessons')
        .insert({
          group_id,
          lesson_date: cleanDate,
          title: finalTitle,
          start_time: start,
          end_time: end,
          schedule_id: scheduleId,
          created_by: auth.user.id,
          subject_id: finalSubjectId,
          teacher_id: teacher_id || null,
          lesson_type: validType,
        });

      if (insertErr) throw insertErr;
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Error saving lesson:', err);
    return NextResponse.json({ error: err.message || 'Xatolik yuz berdi' }, { status: 500 });
  }
}
