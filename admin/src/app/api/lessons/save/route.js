import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import {
  getIsoDayOfWeek,
  inferParaCount,
  normalizeDateStr,
  timesOverlap,
} from '@/lib/academicHours';
import { syncSingleLessonWorkload } from '@/lib/workloadService';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ALLOWED_STATUSES = ['scheduled', 'completed', 'cancelled', 'not_held'];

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
      para_count,
      status,
      cancelled_paras,
      status_reason,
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

    let finalParaCount = Math.max(1, inferParaCount(startShort, endShort, 1));
    if (para_count !== undefined && para_count !== null && para_count !== '') {
      const parsedParas = parseInt(para_count, 10);
      if (!Number.isInteger(parsedParas) || parsedParas < 1 || parsedParas > 12) {
        return NextResponse.json({ error: "Paralar soni 1 dan 12 gacha bo'lishi kerak" }, { status: 400 });
      }
      finalParaCount = parsedParas;
    }

    if (status !== undefined && !ALLOWED_STATUSES.includes(status)) {
      return NextResponse.json({ error: "Noto'g'ri dars holati" }, { status: 400 });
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

    let existingLesson = null;
    if (id) {
      let { data: exData, error: exErr } = await supabaseAdmin
        .from('lessons')
        .select('id, status, cancelled_paras, groups(organization_id)')
        .eq('id', id)
        .single();

      if (exErr && exErr.code === '42703') {
        const legacyRes = await supabaseAdmin
          .from('lessons')
          .select('id, groups(organization_id)')
          .eq('id', id)
          .single();
        exData = legacyRes.data;
        exErr = legacyRes.error;
      }

      if (exErr || !exData) {
        return NextResponse.json({ error: 'Dars topilmadi' }, { status: 404 });
      }

      if (auth.role !== 'sysadmin' && exData.groups?.organization_id !== auth.organizationId) {
        return NextResponse.json({ error: "Ruxsat yo'q" }, { status: 403 });
      }
      existingLesson = exData;
    }

    const willBeInactive = status === 'cancelled' || status === 'not_held';

    // Conflict checks apply only when the saved lesson is active (not cancelled/not_held)
    if (!willBeInactive) {
      // Conflict check 1: same group overlapping time on cleanDate (ignoring cancelled/not_held lessons)
      let groupLessonsQuery = supabaseAdmin
        .from('lessons')
        .select('id, start_time, end_time, title, status')
        .eq('group_id', group_id)
        .eq('lesson_date', cleanDate);
      if (id) groupLessonsQuery = groupLessonsQuery.neq('id', id);

      let { data: sameGroupLessons, error: sgErr } = await groupLessonsQuery;
      if (sgErr && sgErr.code === '42703') {
        let fallbackQ = supabaseAdmin
          .from('lessons')
          .select('id, start_time, end_time, title')
          .eq('group_id', group_id)
          .eq('lesson_date', cleanDate);
        if (id) fallbackQ = fallbackQ.neq('id', id);
        const fbRes = await fallbackQ;
        sameGroupLessons = fbRes.data;
        sgErr = fbRes.error;
      }
      if (sgErr) throw sgErr;

      if (
        (sameGroupLessons || [])
          .filter((l) => l.status !== 'cancelled' && l.status !== 'not_held')
          .some((l) => timesOverlap(startShort, endShort, l.start_time, l.end_time))
      ) {
        return NextResponse.json(
          { error: "Bu guruhda ushbu vaqt oralig'ida boshqa dars mavjud" },
          { status: 409 }
        );
      }

      // Conflict check 2: same teacher overlapping time on cleanDate across all groups (ignoring cancelled/not_held)
      if (teacher_id) {
        let teacherLessonsQuery = supabaseAdmin
          .from('lessons')
          .select('id, start_time, end_time, group_id, status')
          .eq('teacher_id', teacher_id)
          .eq('lesson_date', cleanDate);
        if (id) teacherLessonsQuery = teacherLessonsQuery.neq('id', id);

        let { data: sameTeacherLessons, error: stErr } = await teacherLessonsQuery;
        if (stErr && stErr.code === '42703') {
          let fallbackQ = supabaseAdmin
            .from('lessons')
            .select('id, start_time, end_time, group_id')
            .eq('teacher_id', teacher_id)
            .eq('lesson_date', cleanDate);
          if (id) fallbackQ = fallbackQ.neq('id', id);
          const fbRes = await fallbackQ;
          sameTeacherLessons = fbRes.data;
          stErr = fbRes.error;
        }
        if (stErr) throw stErr;

        if (
          (sameTeacherLessons || [])
            .filter((l) => l.status !== 'cancelled' && l.status !== 'not_held')
            .some((l) => timesOverlap(startShort, endShort, l.start_time, l.end_time))
        ) {
          return NextResponse.json(
            { error: "Tanlangan o'qituvchining ushbu vaqtda boshqa guruhda darsi mavjud" },
            { status: 409 }
          );
        }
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
          let { data: newSchedule, error: schErr } = await supabaseAdmin
            .from('schedules')
            .insert({
              group_id,
              day_of_week: dayOfWeek,
              start_time: start,
              end_time: end,
              subject_id: finalSubjectId,
              teacher_id: teacher_id || null,
              lesson_type: validType,
              para_count: finalParaCount,
            })
            .select('id')
            .single();

          if (schErr && schErr.code === '42703') {
            const fbSch = await supabaseAdmin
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
            newSchedule = fbSch.data;
            schErr = fbSch.error;
          }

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

    let nextCancelledParas = 0;
    if (willBeInactive) {
      nextCancelledParas = finalParaCount;
    } else if (cancelled_paras !== undefined && cancelled_paras !== null && cancelled_paras !== '') {
      nextCancelledParas = Math.max(0, Math.min(finalParaCount, parseInt(cancelled_paras, 10) || 0));
    } else if (existingLesson) {
      const prevStatus = existingLesson.status;
      if (status && (prevStatus === 'cancelled' || prevStatus === 'not_held') && !willBeInactive) {
        nextCancelledParas = 0;
      } else {
        nextCancelledParas = Math.max(0, Math.min(finalParaCount, parseInt(existingLesson.cancelled_paras, 10) || 0));
      }
    }

    const basePayload = {
      group_id,
      lesson_date: cleanDate,
      title: finalTitle,
      start_time: start,
      end_time: end,
      schedule_id: scheduleId,
      subject_id: finalSubjectId,
      teacher_id: teacher_id || null,
      lesson_type: validType,
    };

    const extendedPayload = {
      ...basePayload,
      para_count: finalParaCount,
      cancelled_paras: nextCancelledParas,
      ...(status !== undefined ? {
        status,
        status_updated_by: auth.user.id,
        status_updated_at: new Date().toISOString(),
      } : {}),
      ...(status_reason !== undefined ? {
        status_reason: String(status_reason || '').trim().slice(0, 300) || null,
      } : {}),
    };

    let savedLesson = null;
    if (id) {
      let { data: updData, error: updateErr } = await supabaseAdmin
        .from('lessons')
        .update(extendedPayload)
        .eq('id', id)
        .select('id, group_id, teacher_id, subject_id, lesson_date, start_time, end_time, lesson_type, status, para_count, cancelled_paras')
        .single();

      if (updateErr && updateErr.code === '42703') {
        const fbUpd = await supabaseAdmin
          .from('lessons')
          .update(basePayload)
          .eq('id', id)
          .select('id, group_id, teacher_id, subject_id, lesson_date, start_time, end_time, lesson_type')
          .single();
        updData = fbUpd.data;
        updateErr = fbUpd.error;
      }

      if (updateErr) throw updateErr;
      savedLesson = updData;
    } else {
      let { data: insData, error: insertErr } = await supabaseAdmin
        .from('lessons')
        .insert({ ...extendedPayload, created_by: auth.user.id })
        .select('id, group_id, teacher_id, subject_id, lesson_date, start_time, end_time, lesson_type, status, para_count, cancelled_paras')
        .single();

      if (insertErr && insertErr.code === '42703') {
        const fbIns = await supabaseAdmin
          .from('lessons')
          .insert({ ...basePayload, created_by: auth.user.id })
          .select('id, group_id, teacher_id, subject_id, lesson_date, start_time, end_time, lesson_type')
          .single();
        insData = fbIns.data;
        insertErr = fbIns.error;
      }

      if (insertErr) throw insertErr;
      savedLesson = insData;
    }

    if (savedLesson) {
      await syncSingleLessonWorkload({
        supabaseAdmin,
        lesson: savedLesson,
        organizationId: groupData.organization_id,
        performedBy: auth.user.id,
        reason: id ? 'Dars tahrirlandi' : 'Yangi dars yaratildi',
      });
    }

    return NextResponse.json({ success: true, lesson: savedLesson });
  } catch (err) {
    console.error('Error saving lesson:', err);
    return NextResponse.json({ error: err.message || 'Xatolik yuz berdi' }, { status: 500 });
  }
}
