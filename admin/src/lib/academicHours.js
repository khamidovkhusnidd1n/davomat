export const TASHKENT_TZ = 'Asia/Tashkent';
export const DEFAULT_TEACHER_MAX_HOURS = 200;

export function parseTimeToMinutes(timeStr) {
  if (!timeStr) return NaN;
  const match = String(timeStr).trim().match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  if (!match) return NaN;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

export function timesOverlap(startA, endA, startB, endB) {
  const aStart = parseTimeToMinutes(startA);
  const aEnd = parseTimeToMinutes(endA);
  const bStart = parseTimeToMinutes(startB);
  const bEnd = parseTimeToMinutes(endB);
  if ([aStart, aEnd, bStart, bEnd].some(Number.isNaN)) return false;
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Tanaffuslarni (10 va 30 daqiqa) inobatga olgan holda dars vaqtidan paralar sonini aniqlash:
 * - <= 145 min  -> 1 para (masalan 80 min, 90 min, 120 min)
 * - 146..245    -> 2 para (170 min [10m tanaffus] va 190 min [30m tanaffus])
 * - 246..345    -> 3 para (260 min [10+10] va 280 min [10+30])
 * - >= 346 min  -> 4+ para
 */
export function inferParaCount(startTime, endTime, fallbackParas = 1) {
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (Number.isNaN(startMin) || Number.isNaN(endMin)) return fallbackParas;

  const totalMinutes = endMin - startMin;
  if (totalMinutes <= 0) return 0;

  if (totalMinutes <= 145) return 1;
  if (totalMinutes <= 245) return 2;
  if (totalMinutes <= 345) return 3;
  return Math.max(4, Math.floor((totalMinutes + 20) / 95));
}

/**
 * Akademik soat formulasi:
 * - 1 para = 80 daqiqa = 2 akademik soat
 * - 2 para = 4 akademik soat
 * - 3 para = 6 akademik soat
 * - Agar paraCount aniq berilgan bo'lsa, faqat paraCount * 2 olinadi
 */
export function calculateAcademicHours(startTime, endTime, fallbackHours = 2, paraCount = null) {
  const explicitParas = paraCount !== null && paraCount !== undefined ? Number(paraCount) : NaN;
  if (Number.isInteger(explicitParas) && explicitParas >= 1) {
    return explicitParas * 2;
  }

  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (Number.isNaN(startMin) || Number.isNaN(endMin)) return fallbackHours;

  const totalMinutes = endMin - startMin;
  if (totalMinutes <= 0) return 0;

  if (totalMinutes < 80) {
    return Math.max(1, Math.round(totalMinutes / 45));
  }

  const fallbackParas = Math.max(1, Math.round(fallbackHours / 2));
  return inferParaCount(startTime, endTime, fallbackParas) * 2;
}

export function getLessonParaCount(lesson) {
  const raw = lesson?.para_count;
  if (raw !== null && raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1) {
      return parsed;
    }
  }
  return inferParaCount(lesson?.start_time, lesson?.end_time, 1);
}

export function getLessonEffectiveParas(lesson) {
  if (!lesson) return 0;
  if (lesson.status === 'cancelled' || lesson.status === 'not_held') {
    return 0;
  }
  const totalParas = getLessonParaCount(lesson);
  if (totalParas <= 0) return 0;
  const cancelledParas = Math.max(
    0,
    Math.min(totalParas, parseInt(lesson.cancelled_paras, 10) || 0)
  );
  return Math.max(0, totalParas - cancelledParas);
}

export function getLessonPlannedHours(lesson) {
  return getLessonEffectiveParas(lesson) * 2;
}

function toHHMM(timeStr, defaultVal) {
  if (!timeStr) return defaultVal;
  const match = String(timeStr).trim().match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  if (!match) return defaultVal;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

/**
 * Har bir paraning tugash vaqtini (epoch ms, Asia/Tashkent +05:00) qaytaradi.
 * 10 va 30 daqiqalik tanaffuslarni avtomatik ajratadi.
 */
export function getParaEndTimesMs(lesson) {
  if (!lesson?.lesson_date) return [];
  const cleanDate = String(lesson.lesson_date).substring(0, 10);
  const totalParas = getLessonParaCount(lesson);
  if (totalParas <= 0) return [];

  const startHHMM = toHHMM(lesson.start_time, '09:00');
  const startEpochMs = Date.parse(`${cleanDate}T${startHHMM}:00+05:00`);
  if (Number.isNaN(startEpochMs)) return [];

  let endEpochMs = NaN;
  const endHHMM = toHHMM(lesson.end_time, null);
  if (endHHMM) {
    endEpochMs = Date.parse(`${cleanDate}T${endHHMM}:00+05:00`);
  }
  if (Number.isNaN(endEpochMs)) {
    const standardBreaks = (totalParas - 1) * 10 + (totalParas >= 3 ? 20 : 0);
    endEpochMs = startEpochMs + (totalParas * 80 + standardBreaks) * 60000;
  }

  if (endEpochMs <= startEpochMs) return [];

  if (totalParas === 1) {
    return [endEpochMs];
  }

  const spanMin = Math.round((endEpochMs - startEpochMs) / 60000);
  const extraMin = spanMin - totalParas * 80;
  const endTimes = [];

  if (extraMin < 0) {
    for (let i = 0; i < totalParas; i++) {
      if (i === totalParas - 1) {
        endTimes.push(endEpochMs);
      } else {
        endTimes.push(startEpochMs + Math.round((spanMin * (i + 1)) / totalParas) * 60000);
      }
    }
    return endTimes;
  }

  const breakCount = totalParas - 1;
  const breaks = new Array(breakCount).fill(0);

  if (totalParas === 3 && extraMin >= 35 && extraMin <= 45) {
    // Standart 3 para jadval: 10 min kichik + 30 min katta tanaffus (09:00-13:40)
    breaks[0] = 10;
    breaks[1] = extraMin - 10;
  } else if (totalParas >= 4 && extraMin >= breakCount * 10 + 20) {
    breaks[1] = 30;
    const remExtra = extraMin - 30;
    const otherCount = breakCount - 1;
    const base = Math.floor(remExtra / otherCount);
    let rem = remExtra % otherCount;
    for (let i = 0; i < breakCount; i++) {
      if (i === 1) continue;
      breaks[i] = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
    }
  } else {
    const base = Math.floor(extraMin / breakCount);
    let rem = extraMin % breakCount;
    for (let i = 0; i < breakCount; i++) {
      breaks[i] = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
    }
  }

  let cumMin = 0;
  for (let i = 0; i < totalParas; i++) {
    cumMin += 80;
    if (i === totalParas - 1) {
      endTimes.push(endEpochMs);
    } else {
      endTimes.push(startEpochMs + cumMin * 60000);
      cumMin += breaks[i];
    }
  }

  return endTimes;
}

/**
 * Variant C: har bir para yakunlangandan keyin 1 para sifatida hisobga olinadi.
 * - Kelajakdagi darslar: 0
 * - Bekor qilingan / O'tkazilmagan darslar: 0
 * - Davomat olingan-olinmaganligi chegirishni to'xtatmaydi
 * - resetAtMs berilgan bo'lsa, faqat o'sha vaqtdan KEYIN yakunlangan paralar hisoblanadi
 */
export function getCompletedParasForLesson(lesson, nowMs = Date.now(), resetAtMs = null) {
  if (!lesson?.lesson_date) return 0;
  if (lesson.status === 'cancelled' || lesson.status === 'not_held') return 0;

  const effectiveParas = getLessonEffectiveParas(lesson);
  if (effectiveParas <= 0) return 0;

  const resetMs = typeof resetAtMs === 'number'
    ? resetAtMs
    : (resetAtMs ? Date.parse(resetAtMs) : NaN);
  const hasReset = Number.isFinite(resetMs);

  const endTimes = getParaEndTimesMs(lesson);

  if (lesson.status === 'completed') {
    if (!hasReset) return effectiveParas;

    const lastEndMs = endTimes.length > 0 ? endTimes[endTimes.length - 1] : NaN;
    const statusUpdMs = lesson.status_updated_at ? Date.parse(lesson.status_updated_at) : NaN;

    if (Number.isFinite(statusUpdMs) && statusUpdMs > resetMs) {
      return effectiveParas;
    }
    if (Number.isFinite(lastEndMs) && lastEndMs > resetMs) {
      const postResetCount = endTimes.filter((t) => t > resetMs).length;
      return Math.min(postResetCount, effectiveParas);
    }
    return 0;
  }

  if (endTimes.length === 0) return 0;

  const finishedCount = endTimes.filter((t) => nowMs >= t && (!hasReset || t > resetMs)).length;
  return Math.min(finishedCount, effectiveParas);
}

export function getLessonDeductedHours(lesson, nowMs = Date.now(), resetAtMs = null) {
  return getCompletedParasForLesson(lesson, nowMs, resetAtMs) * 2;
}

/**
 * 5 ta holatni jonli (Asia/Tashkent) va saqlangan status asosida qaytaradi:
 * - cancelled    -> Bekor qilindi
 * - not_held     -> O'tkazilmadi
 * - completed    -> O'tkazildi
 * - in_progress  -> Jarayonda
 * - scheduled    -> Rejalashtirilgan
 */
export function getLessonDisplayStatus(lesson, nowMs = Date.now()) {
  if (lesson?.status === 'cancelled') {
    return {
      code: 'cancelled',
      label: 'Bekor qilindi',
      color: '#dc2626',
      bg: 'rgba(239, 68, 68, 0.12)',
    };
  }
  if (lesson?.status === 'not_held') {
    return {
      code: 'not_held',
      label: "O'tkazilmadi",
      color: '#d97706',
      bg: 'rgba(245, 158, 11, 0.14)',
    };
  }
  if (lesson?.status === 'completed') {
    return {
      code: 'completed',
      label: "O'tkazildi",
      color: '#16a34a',
      bg: 'rgba(34, 197, 94, 0.12)',
    };
  }

  const cleanDate = lesson?.lesson_date ? String(lesson.lesson_date).substring(0, 10) : '';
  if (!cleanDate) {
    return {
      code: 'scheduled',
      label: 'Rejalashtirilgan',
      color: '#64748b',
      bg: 'rgba(100, 116, 139, 0.14)',
    };
  }

  const startHHMM = toHHMM(lesson.start_time, '09:00');
  const startEpochMs = Date.parse(`${cleanDate}T${startHHMM}:00+05:00`);
  const endTimes = getParaEndTimesMs(lesson);
  const endEpochMs = endTimes.length > 0
    ? endTimes[endTimes.length - 1]
    : Date.parse(`${cleanDate}T${toHHMM(lesson.end_time, '13:50')}:00+05:00`);

  if (!Number.isNaN(endEpochMs) && nowMs >= endEpochMs) {
    return {
      code: 'completed',
      label: "O'tkazildi",
      color: '#16a34a',
      bg: 'rgba(34, 197, 94, 0.12)',
    };
  }
  if (!Number.isNaN(startEpochMs) && nowMs >= startEpochMs) {
    return {
      code: 'in_progress',
      label: 'Jarayonda',
      color: '#2563eb',
      bg: 'rgba(59, 130, 246, 0.14)',
    };
  }
  return {
    code: 'scheduled',
    label: 'Rejalashtirilgan',
    color: '#64748b',
    bg: 'rgba(100, 116, 139, 0.14)',
  };
}

export function getTashkentTodayStr(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TASHKENT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function isLessonFinished(lessonDate, endTime = '13:50', nowMs = Date.now()) {
  if (!lessonDate) return false;
  const cleanDate = String(lessonDate).substring(0, 10);
  const hhmm = toHHMM(endTime, '13:50');
  const endEpochMs = Date.parse(`${cleanDate}T${hhmm}:00+05:00`);
  if (Number.isNaN(endEpochMs)) return false;
  return nowMs > endEpochMs;
}

export function getIsoDayOfWeek(dateStr) {
  if (!dateStr) return NaN;
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return NaN;
  const y = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const d = parseInt(match[3], 10);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  if (
    utcDate.getUTCFullYear() !== y ||
    utcDate.getUTCMonth() !== m - 1 ||
    utcDate.getUTCDate() !== d
  ) {
    return NaN;
  }
  const day = utcDate.getUTCDay();
  return day === 0 ? 7 : day;
}

export function teacherMatchesEducationType(teacherEduType, groupEduType) {
  if (!groupEduType) return true;
  if (!teacherEduType) return false;
  const target = String(groupEduType).trim().toLowerCase();
  const types = String(teacherEduType)
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  return types.includes('ikkalasi') || types.includes(target);
}

export function getAcademicYearRange(academicYear) {
  const match = String(academicYear || '').trim().match(/^(\d{4})-(\d{4})$/);
  if (!match) return null;
  return {
    start: `${match[1]}-09-01`,
    end: `${match[2]}-08-31`,
  };
}

export function getAcademicYearForDate(dateStr) {
  const match = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return getCurrentAcademicYear();
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  return month >= 9 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

export function getCurrentAcademicYear(date = new Date()) {
  const todayStr = getTashkentTodayStr(date);
  const match = todayStr.match(/^(\d{4})-(\d{2})-/);
  if (!match) return '2025-2026';
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  return month >= 9 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

export function isLessonInAcademicYear(lessonDate, academicYear) {
  if (!academicYear || !lessonDate) return true;
  const range = getAcademicYearRange(academicYear);
  if (!range) return true;
  const cleanDate = String(lessonDate).substring(0, 10);
  return cleanDate >= range.start && cleanDate <= range.end;
}

export function getManualSubjectHours(ts) {
  if (!ts) return 0;
  const splitSum = (ts.completed_theory_hours || 0) + (ts.completed_practice_hours || 0);
  return splitSum > 0 ? splitSum : (ts.completed_hours || 0);
}

export function normalizeDateStr(raw) {
  if (!raw) return null;
  const str = String(raw).trim();

  let year;
  let month;
  let day;

  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmyMatch = str.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);

  if (isoMatch) {
    year = parseInt(isoMatch[1], 10);
    month = parseInt(isoMatch[2], 10);
    day = parseInt(isoMatch[3], 10);
  } else if (dmyMatch) {
    day = parseInt(dmyMatch[1], 10);
    month = parseInt(dmyMatch[2], 10);
    year = parseInt(dmyMatch[3], 10);
  } else {
    return null;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatDateUz(dateStr) {
  if (!dateStr) return '-';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(dateStr);
  return `${match[3]}.${match[2]}.${match[1]}`;
}
