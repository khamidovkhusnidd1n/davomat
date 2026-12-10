// Server-only workload computation and transaction ledger synchronization service.
import {
  DEFAULT_TEACHER_MAX_HOURS,
  getAcademicYearForDate,
  getAcademicYearRange,
  getCurrentAcademicYear,
  getLessonDeductedHours,
  getLessonDisplayStatus,
  getLessonEffectiveParas,
  getLessonParaCount,
  getLessonPlannedHours,
  getManualSubjectHours,
  getParaEndTimesMs,
  getTashkentTodayStr,
} from './academicHours';
import { fetchAllRows } from './supabasePagination';

const EDU_TYPE_LABELS = {
  otm: 'OTM',
  malaka_oshirish: 'Malaka oshirish',
  qayta_tayyorlov: 'Qayta tayyorlov',
  ikkalasi: 'Barchasi',
};

function isMissingSchemaError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === '42P01' ||
    code === '42883' ||
    code === 'PGRST202' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('para_count') ||
    msg.includes('cancelled_paras') ||
    msg.includes('status_reason') ||
    msg.includes('workload_reset_at') ||
    msg.includes('status_updated_at') ||
    msg.includes('allocated_field_hours') ||
    msg.includes('teacher_workload_transactions') ||
    msg.includes('sync_lesson_workload_tx')
  );
}

/**
 * Synchronizes a single lesson's workload ledger balance idempotently via PostgreSQL RPC.
 * Never throws when migration hasn't been executed yet.
 */
export async function syncSingleLessonWorkload({
  supabaseAdmin,
  lesson,
  organizationId = null,
  performedBy = null,
  reason = null,
  nowMs = Date.now(),
  resetAtMs = undefined,
}) {
  if (!supabaseAdmin || !lesson?.id || !lesson?.lesson_date) {
    return { delta: 0, expectedHours: 0, skipped: true };
  }

  let orgId = organizationId || lesson.groups?.organization_id || null;
  if (!orgId && lesson.group_id) {
    const { data: gData } = await supabaseAdmin
      .from('groups')
      .select('organization_id')
      .eq('id', lesson.group_id)
      .maybeSingle();
    orgId = gData?.organization_id || null;
  }

  if (!orgId) return { delta: 0, expectedHours: 0, skipped: true };

  let resolvedResetAt = resetAtMs;
  if (resolvedResetAt === undefined && lesson.teacher_id) {
    const { data: tData, error: tErr } = await supabaseAdmin
      .from('teachers')
      .select('workload_reset_at')
      .eq('id', lesson.teacher_id)
      .maybeSingle();
    if (!tErr) {
      resolvedResetAt = tData?.workload_reset_at || null;
    } else if (!isMissingSchemaError(tErr)) {
      console.warn('Teacher workload_reset_at lookup warning:', tErr.message);
    }
  }

  const expectedHours = lesson.teacher_id
    ? getLessonDeductedHours(lesson, nowMs, resolvedResetAt ?? null)
    : 0;
  const paraCount = Math.max(1, getLessonParaCount(lesson) || 1);
  const academicYear = getAcademicYearForDate(lesson.lesson_date);

  const { data, error } = await supabaseAdmin.rpc('sync_lesson_workload_tx', {
    p_lesson_id: lesson.id,
    p_org_id: orgId,
    p_teacher_id: lesson.teacher_id || null,
    p_subject_id: lesson.subject_id || null,
    p_academic_year: academicYear,
    p_expected_hours: expectedHours,
    p_para_count: paraCount,
    p_reason: reason || null,
    p_performed_by: performedBy || null,
  });

  if (error) {
    if (isMissingSchemaError(error)) {
      console.warn('Workload ledger migration pending (syncSingleLessonWorkload):', error.message);
      return { delta: 0, expectedHours, migrationPending: true };
    }
    console.warn('sync_lesson_workload_tx warning:', error.message);
    return { delta: 0, expectedHours, error: error.message };
  }

  return { delta: Number(data) || 0, expectedHours };
}

/**
 * Computes unified Variant C workload metrics for an organization (or a single teacher)
 * across a specific academic year, optionally synchronizing any due ledger deltas.
 */
export async function computeOrganizationWorkload({
  supabaseAdmin,
  organizationId = null,
  isSysAdmin = false,
  academicYear = null,
  teacherId = null,
  includeDetails = false,
  syncLedger = true,
  nowMs = Date.now(),
}) {
  const validRange = getAcademicYearRange(academicYear);
  const targetYear = validRange ? String(academicYear).trim() : getCurrentAcademicYear(new Date(nowMs));
  const range = validRange || getAcademicYearRange(targetYear);
  const todayStr = getTashkentTodayStr(new Date(nowMs));

  let migrationPending = false;

  // 1. Load teachers with their subject allocations (graceful fallback if workload_reset_at not added yet)
  const buildTeachersQuery = (withResetCol) =>
    fetchAllRows(() => {
      const cols = `
        id,
        full_name,
        phone,
        education_type,
        degree,
        max_hours,
        organization_id${withResetCol ? ',\n        workload_reset_at' : ''},
        teacher_subjects(
          id,
          subject_id,
          academic_year,
          allocated_hours,
          allocated_theory_hours,
          allocated_practice_hours${withResetCol ? ',\n          allocated_field_hours' : ''},
          completed_hours,
          completed_theory_hours,
          completed_practice_hours,
          subjects(id, name)
        )
      `;
      let q = supabaseAdmin
        .from('teachers')
        .select(cols)
        .order('full_name', { ascending: true });

      if (teacherId) q = q.eq('id', teacherId);
      if (!isSysAdmin && organizationId) q = q.eq('organization_id', organizationId);
      return q;
    });

  let rawTeachers = [];
  try {
    rawTeachers = await buildTeachersQuery(true);
  } catch (tErr) {
    if (isMissingSchemaError(tErr)) {
      const legacyTeachers = await buildTeachersQuery(false);
      rawTeachers = legacyTeachers.map((t) => ({ ...t, workload_reset_at: null }));
    } else {
      throw tErr;
    }
  }

  const teacherResetMap = new Map(
    rawTeachers.map((t) => [t.id, t.workload_reset_at || null])
  );

  // 2. Load lessons in target academic year (graceful fallback if migration columns not applied yet)
  const buildLessonsQuery = (withExtendedCols) =>
    fetchAllRows(() => {
      const baseCols = `
        id,
        title,
        teacher_id,
        subject_id,
        group_id,
        lesson_date,
        start_time,
        end_time,
        lesson_type,
        subjects(id, name),
        groups!inner(id, name, organization_id, education_type, status)
      `;
      const extCols = withExtendedCols
        ? ', status, para_count, cancelled_paras, status_reason, status_updated_at'
        : '';

      let q = supabaseAdmin
        .from('lessons')
        .select(baseCols + extCols)
        .gte('lesson_date', range.start)
        .lte('lesson_date', range.end)
        .not('teacher_id', 'is', null)
        .order('lesson_date', { ascending: true })
        .order('id', { ascending: true });

      if (teacherId) q = q.eq('teacher_id', teacherId);
      if (!isSysAdmin && organizationId) q = q.eq('groups.organization_id', organizationId);
      return q;
    });

  let lessons = [];
  try {
    lessons = await buildLessonsQuery(true);
  } catch (lesErr) {
    if (isMissingSchemaError(lesErr)) {
      migrationPending = true;
      const legacyLessons = await buildLessonsQuery(false);
      lessons = legacyLessons.map((l) => ({
        ...l,
        status: 'scheduled',
        para_count: null,
        cancelled_paras: 0,
        status_reason: null,
        status_updated_at: null,
      }));
    } else {
      throw lesErr;
    }
  }

  // 3. Synchronize ledger deltas ONLY for lessons whose net ledger balance differs from expected hours
  if (syncLedger && !migrationPending && lessons.length > 0) {
    try {
      const existingTxRows = await fetchAllRows(() => {
        let q = supabaseAdmin
          .from('teacher_workload_transactions')
          .select('lesson_id, teacher_id, hours_delta')
          .eq('academic_year', targetYear)
          .not('lesson_id', 'is', null)
          .order('id', { ascending: true });

        if (teacherId) q = q.eq('teacher_id', teacherId);
        if (!isSysAdmin && organizationId) q = q.eq('organization_id', organizationId);
        return q;
      });

      const ledgerByLesson = new Map();
      for (const tx of existingTxRows) {
        if (!tx.lesson_id || !tx.teacher_id) continue;
        if (!ledgerByLesson.has(tx.lesson_id)) {
          ledgerByLesson.set(tx.lesson_id, new Map());
        }
        const tMap = ledgerByLesson.get(tx.lesson_id);
        tMap.set(tx.teacher_id, (tMap.get(tx.teacher_id) || 0) + (Number(tx.hours_delta) || 0));
      }

      const lessonsToSync = [];
      for (const l of lessons) {
        const resetAt = teacherResetMap.get(l.teacher_id) || null;
        const expected = getLessonDeductedHours(l, nowMs, resetAt);
        const tMap = ledgerByLesson.get(l.id);
        let needsSync = false;

        if (!tMap) {
          if (expected > 0) needsSync = true;
        } else {
          for (const [prevTeacherId, netVal] of tMap.entries()) {
            if (prevTeacherId !== l.teacher_id && netVal !== 0) {
              needsSync = true;
              break;
            }
          }
          if (!needsSync && (tMap.get(l.teacher_id) || 0) !== expected) {
            needsSync = true;
          }
        }

        if (needsSync) {
          lessonsToSync.push(l);
        }
      }

      const BATCH_SIZE = 10;
      for (let i = 0; i < lessonsToSync.length; i += BATCH_SIZE) {
        const chunk = lessonsToSync.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
          chunk.map((l) =>
            syncSingleLessonWorkload({
              supabaseAdmin,
              lesson: l,
              organizationId: l.groups?.organization_id || organizationId,
              nowMs,
              resetAtMs: teacherResetMap.get(l.teacher_id) || null,
            })
          )
        );
        if (results.some((r) => r?.migrationPending)) {
          migrationPending = true;
          break;
        }
      }
    } catch (syncErr) {
      if (isMissingSchemaError(syncErr)) {
        migrationPending = true;
      } else {
        console.warn('Workload ledger sync warning:', syncErr.message);
      }
    }
  }

  // 4. Group lessons by teacher_id
  const lessonsByTeacher = new Map();
  for (const l of lessons) {
    if (!lessonsByTeacher.has(l.teacher_id)) {
      lessonsByTeacher.set(l.teacher_id, []);
    }
    lessonsByTeacher.get(l.teacher_id).push(l);
  }

  // 5. Compute unified teacher summaries
  const teachers = rawTeachers.map((t) => {
    const resetAt = t.workload_reset_at || null;
    const tLessons = lessonsByTeacher.get(t.id) || [];
    const rawSubjectsThisYear = (t.teacher_subjects || []).filter(
      (ts) => ts.academic_year === targetYear
    );
    const assignedSubjectIds = new Set(
      rawSubjectsThisYear.map((ts) => ts.subject_id).filter(Boolean)
    );

    const enrichedSubjects = rawSubjectsThisYear.map((ts) => {
      const subId = ts.subject_id || ts.subjects?.id;
      const subLessons = tLessons.filter((l) => l.subject_id === subId);

      const sysTheory = subLessons
        .filter((l) => l.lesson_type === 'theory')
        .reduce((sum, l) => sum + getLessonDeductedHours(l, nowMs, resetAt), 0);

      const sysPractice = subLessons
        .filter((l) => l.lesson_type === 'practice' || l.lesson_type === 'field')
        .reduce((sum, l) => sum + getLessonDeductedHours(l, nowMs, resetAt), 0);

      const splitManual = (ts.completed_theory_hours || 0) + (ts.completed_practice_hours || 0) > 0;
      const manualTheory = splitManual ? (ts.completed_theory_hours || 0) : 0;
      const manualPractice = splitManual ? (ts.completed_practice_hours || 0) : (ts.completed_hours || 0);
      const manualBase = getManualSubjectHours(ts);

      return {
        ...ts,
        manual_base_hours: manualBase,
        system_theory_hours: sysTheory,
        system_practice_hours: sysPractice,
        system_total_hours: sysTheory + sysPractice,
        total_theory_completed: manualTheory + sysTheory,
        total_practice_completed: manualPractice + sysPractice,
        total_completed: manualBase + sysTheory + sysPractice,
      };
    });

    // Lessons taught under subjects NOT listed in teacher_subjects (still count toward teacher workload!)
    const extraSubjectTotals = new Map();
    let unassignedHours = 0;
    let systemTaughtHours = 0;
    let todayTaughtHours = 0;
    let scheduledFutureHours = 0;
    let cancelledHours = 0;

    for (const l of tLessons) {
      const deducted = getLessonDeductedHours(l, nowMs, resetAt);
      const planned = getLessonPlannedHours(l);
      systemTaughtHours += deducted;

      if (l.lesson_date === todayStr) {
        todayTaughtHours += deducted;
      }

      if (l.status === 'cancelled' || l.status === 'not_held') {
        const rawTotal = Math.max(1, getLessonParaCount(l)) * 2;
        cancelledHours += rawTotal;
      } else {
        const rawTotal = Math.max(1, getLessonParaCount(l)) * 2;
        if (rawTotal > planned) {
          cancelledHours += rawTotal - planned;
        }
        if (l.status !== 'completed') {
          const effectiveParas = getLessonEffectiveParas(l);
          const unelapsedParas = Math.min(
            effectiveParas,
            getParaEndTimesMs(l).filter((endMs) => endMs > nowMs).length
          );
          scheduledFutureHours += unelapsedParas * 2;
        }
      }

      if (deducted > 0 && (!l.subject_id || !assignedSubjectIds.has(l.subject_id))) {
        unassignedHours += deducted;
        const key = l.subject_id || '__none__';
        if (!extraSubjectTotals.has(key)) {
          extraSubjectTotals.set(key, {
            subjectId: l.subject_id || null,
            subjectName: l.subjects?.name || 'Boshqa fan (Rejasiz)',
            hours: 0,
            theory: 0,
            practice: 0,
          });
        }
        const entry = extraSubjectTotals.get(key);
        entry.hours += deducted;
        if (l.lesson_type === 'theory') entry.theory += deducted;
        else entry.practice += deducted;
      }
    }

    const manualPriorHours = enrichedSubjects.reduce((sum, ts) => sum + ts.manual_base_hours, 0);
    const actualTaughtHours = manualPriorHours + systemTaughtHours;
    const rawLimit = Number(t.max_hours);
    const annualLimit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : DEFAULT_TEACHER_MAX_HOURS;
    const remainingLimit = annualLimit - actualTaughtHours;
    const overLimitHours = Math.max(0, actualTaughtHours - annualLimit);
    const completionPercent = annualLimit > 0
      ? Number(((actualTaughtHours / annualLimit) * 100).toFixed(1))
      : 0;

    let subjectBreakdown = undefined;
    if (includeDetails) {
      const subjectsMap = {};

      for (const ts of enrichedSubjects) {
        const sid = ts.subjects?.id || ts.subject_id;
        if (!sid) continue;
        subjectsMap[sid] = {
          subjectId: sid,
          subjectName: ts.subjects?.name || "Noma'lum fan",
          limits: {
            total: ts.allocated_hours || 0,
            theory: ts.allocated_theory_hours || 0,
            practice: ts.allocated_practice_hours || 0,
          },
          manualBase: ts.manual_base_hours,
          educationTypes: {},
          totalTaught: ts.manual_base_hours,
        };
      }

      for (const l of tLessons) {
        const lessonHours = getLessonDeductedHours(l, nowMs, resetAt);
        if (lessonHours <= 0) continue;

        const sid = l.subject_id || '__none__';
        if (!subjectsMap[sid]) {
          subjectsMap[sid] = {
            subjectId: sid,
            subjectName: l.subjects?.name || 'Boshqa fan (Rejasiz)',
            limits: { total: 0, theory: 0, practice: 0 },
            manualBase: 0,
            educationTypes: {},
            totalTaught: 0,
          };
        }

        const g = l.groups;
        const gId = g?.id || l.group_id || 'unknown';
        const rawEdType = g?.education_type || "Noma'lum";
        const edType = EDU_TYPE_LABELS[rawEdType] || rawEdType;

        if (!subjectsMap[sid].educationTypes[edType]) {
          subjectsMap[sid].educationTypes[edType] = {
            totalHours: 0,
            groups: {},
          };
        }

        const edObj = subjectsMap[sid].educationTypes[edType];
        if (!edObj.groups[gId]) {
          edObj.groups[gId] = {
            groupId: gId,
            groupName: g?.name || "Noma'lum guruh",
            status: g?.status || 'active',
            hours: 0,
          };
        }

        edObj.groups[gId].hours += lessonHours;
        edObj.totalHours += lessonHours;
        subjectsMap[sid].totalTaught += lessonHours;
      }

      subjectBreakdown = Object.values(subjectsMap);
    }

    let todayLessons = undefined;
    let allLessons = undefined;
    let monthlyHours = undefined;
    let typeBreakdown = undefined;
    if (includeDetails) {
      const mapLessonDetail = (l) => ({
        id: l.id,
        title: l.title || l.subjects?.name || 'Dars',
        lesson_date: l.lesson_date,
        start_time: l.start_time,
        end_time: l.end_time,
        lesson_type: l.lesson_type || 'practice',
        status: l.status || 'scheduled',
        para_count: getLessonParaCount(l),
        cancelled_paras: l.cancelled_paras || 0,
        subject_name: l.subjects?.name || 'Fan biriktirilmagan',
        group_name: l.groups?.name || 'Guruh',
        deducted_hours: getLessonDeductedHours(l, nowMs, resetAt),
        display_status: getLessonDisplayStatus(l, nowMs),
      });

      allLessons = [...tLessons]
        .sort((a, b) => {
          const dCmp = String(b.lesson_date || '').localeCompare(String(a.lesson_date || ''));
          if (dCmp !== 0) return dCmp;
          return String(a.start_time || '').localeCompare(String(b.start_time || ''));
        })
        .map(mapLessonDetail);

      todayLessons = tLessons
        .filter((l) => l.lesson_date === todayStr)
        .sort((a, b) => String(a.start_time || '').localeCompare(String(b.start_time || '')))
        .map(mapLessonDetail);

      const MONTH_ORDER = [
        { num: '09', label: 'Sen' },
        { num: '10', label: 'Okt' },
        { num: '11', label: 'Noy' },
        { num: '12', label: 'Dek' },
        { num: '01', label: 'Yan' },
        { num: '02', label: 'Fev' },
        { num: '03', label: 'Mar' },
        { num: '04', label: 'Apr' },
        { num: '05', label: 'May' },
        { num: '06', label: 'Iyun' },
        { num: '07', label: 'Iyul' },
        { num: '08', label: 'Avg' },
      ];
      const monthSums = new Map(MONTH_ORDER.map((m) => [m.num, 0]));
      let theoryHours = 0;
      let practiceHours = 0;
      let fieldHours = 0;

      for (const ts of enrichedSubjects) {
        const splitManual = (ts.completed_theory_hours || 0) + (ts.completed_practice_hours || 0) > 0;
        if (splitManual) {
          theoryHours += ts.completed_theory_hours || 0;
          practiceHours += ts.completed_practice_hours || 0;
        } else {
          practiceHours += ts.completed_hours || 0;
        }
      }

      for (const l of tLessons) {
        const deducted = getLessonDeductedHours(l, nowMs, resetAt);
        if (deducted <= 0) continue;
        const mm = String(l.lesson_date || '').slice(5, 7);
        if (monthSums.has(mm)) {
          monthSums.set(mm, monthSums.get(mm) + deducted);
        }
        if (l.lesson_type === 'theory') theoryHours += deducted;
        else if (l.lesson_type === 'field') fieldHours += deducted;
        else practiceHours += deducted;
      }

      monthlyHours = MONTH_ORDER.map((m) => ({
        month: m.num,
        label: m.label,
        hours: monthSums.get(m.num) || 0,
      }));
      typeBreakdown = {
        theory: theoryHours,
        practice: practiceHours,
        field: fieldHours,
      };
    }

    return {
      id: t.id,
      organization_id: t.organization_id,
      full_name: t.full_name,
      phone: t.phone,
      education_type: t.education_type,
      degree: t.degree,
      workload_reset_at: resetAt,
      max_hours: annualLimit,
      annual_limit: annualLimit,
      manual_prior_hours: manualPriorHours,
      system_taught_hours: systemTaughtHours,
      actual_taught_hours: actualTaughtHours,
      remaining_limit: remainingLimit,
      over_limit_hours: overLimitHours,
      completion_percent: completionPercent,
      limit_reached: actualTaughtHours >= annualLimit,
      today_taught_hours: todayTaughtHours,
      scheduled_future_hours: scheduledFutureHours,
      cancelled_hours: cancelledHours,
      unassigned_hours: unassignedHours,
      extra_taught_subjects: Array.from(extraSubjectTotals.values()),
      teacher_subjects: enrichedSubjects,
      // Legacy-compatible aliases so existing field consumers agree on one number
      completed_hours: actualTaughtHours,
      total_allocated: annualLimit,
      remaining_hours: remainingLimit,
      ...(subjectBreakdown !== undefined ? { subjectBreakdown } : {}),
      ...(todayLessons !== undefined ? { todayLessons } : {}),
      ...(allLessons !== undefined ? { allLessons } : {}),
      ...(monthlyHours !== undefined ? { monthlyHours } : {}),
      ...(typeBreakdown !== undefined ? { typeBreakdown } : {}),
    };
  });

  let transactions = [];
  if (teacherId && !migrationPending) {
    try {
      let txQuery = supabaseAdmin
        .from('teacher_workload_transactions')
        .select(`
          id,
          teacher_id,
          lesson_id,
          subject_id,
          academic_year,
          event_type,
          hours_delta,
          total_hours_after,
          para_count,
          reason,
          created_at,
          subjects ( name ),
          lessons ( lesson_date, start_time, end_time, title, status, para_count, cancelled_paras ),
          users!teacher_workload_transactions_performed_by_fkey ( full_name )
        `)
        .eq('teacher_id', teacherId)
        .eq('academic_year', targetYear)
        .order('created_at', { ascending: false })
        .limit(100);

      if (!isSysAdmin && organizationId) {
        txQuery = txQuery.eq('organization_id', organizationId);
      }

      const { data: txData, error: txErr } = await txQuery;
      if (txErr) {
        if (!isMissingSchemaError(txErr)) {
          console.warn('Workload transactions read warning:', txErr.message);
        }
      } else {
        transactions = txData || [];
      }
    } catch (e) {
      if (!isMissingSchemaError(e)) {
        console.warn('Workload transactions exception:', e.message);
      }
    }
  }

  return {
    academicYear: targetYear,
    teachers,
    ...(teacherId ? { transactions } : {}),
    migrationPending,
  };
}
