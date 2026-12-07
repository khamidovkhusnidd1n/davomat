export const TASHKENT_TZ = 'Asia/Tashkent';
export const DEFAULT_TEACHER_MAX_HOURS = 120;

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
 * Academic hours formula:
 * - Each 80-minute para = 2 academic hours (10-min break between paras)
 * - 80 min -> 2h, 170 min -> 4h, 260 min -> 6h
 * - Single short block (< 80 min): 40-45 min -> 1h
 */
export function calculateAcademicHours(startTime, endTime, fallbackHours = 2) {
  if (!startTime || !endTime) return fallbackHours;

  const startStr = String(startTime).trim().substring(0, 5);
  const endStr = String(endTime).trim().substring(0, 5);
  const [sh, sm] = startStr.split(':').map(Number);
  const [eh, em] = endStr.split(':').map(Number);

  if ([sh, sm, eh, em].some(Number.isNaN)) return fallbackHours;

  const totalMinutes = (eh * 60 + em) - (sh * 60 + sm);
  if (totalMinutes <= 0) return 0;

  if (totalMinutes < 80) {
    return Math.max(1, Math.round(totalMinutes / 45));
  }

  return Math.floor((totalMinutes + 10) / 90) * 2;
}

export function getTashkentTodayStr(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TASHKENT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function isLessonDeducted(lessonDate, startTime = '09:00', nowMs = Date.now()) {
  if (!lessonDate) return false;
  const cleanDate = String(lessonDate).substring(0, 10);
  const rawTime = String(startTime || '09:00').trim();
  const [rawH = '09', rawM = '00'] = rawTime.substring(0, 5).split(':');
  const hhmm = `${rawH.padStart(2, '0')}:${rawM.padStart(2, '0')}`;
  const startEpochMs = Date.parse(`${cleanDate}T${hhmm}:00+05:00`);
  if (Number.isNaN(startEpochMs)) return false;
  return nowMs >= startEpochMs + 60 * 60 * 1000;
}

export function isLessonFinished(lessonDate, endTime = '13:50', nowMs = Date.now()) {
  if (!lessonDate) return false;
  const cleanDate = String(lessonDate).substring(0, 10);
  const rawTime = String(endTime || '13:50').trim();
  const [rawH = '13', rawM = '50'] = rawTime.substring(0, 5).split(':');
  const hhmm = `${rawH.padStart(2, '0')}:${rawM.padStart(2, '0')}`;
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
