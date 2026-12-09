import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { getIsoDayOfWeek, inferParaCount, normalizeDateStr } from '@/lib/academicHours';
import { fetchAllRows } from '@/lib/supabasePagination';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseTimeHHMM(raw, defaultVal) {
  if (!raw) return defaultVal;
  const normalized = String(raw).trim().replace('-', ':');
  const match = normalized.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hh = match[1].padStart(2, '0');
  const mm = match[2];
  const candidate = `${hh}:${mm}`;
  return TIME_RE.test(candidate) ? candidate : null;
}

export async function POST(req) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin', 'academic']);
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });

    const body = await req.json();
    const { lessonsData } = body || {};

    if (!Array.isArray(lessonsData) || lessonsData.length === 0) {
      return NextResponse.json({ error: "Noma'lum yoki bo'sh ma'lumot formati" }, { status: 400 });
    }

    if (lessonsData.length > 1000) {
      return NextResponse.json({ error: "Bir vaqtda ko'pi bilan 1000 ta qator import qilish mumkin" }, { status: 400 });
    }

    const adminSupabase = getSupabaseAdmin();

    // 1. Fetch org-scoped groups via pagination (no fuzzy auto-creation of phantom groups)
    const allGroups = await fetchAllRows(() => {
      let q = adminSupabase.from('groups').select('id, name, organization_id');
      if (auth.role !== 'sysadmin' && auth.organizationId) {
        q = q.eq('organization_id', auth.organizationId);
      }
      return q;
    });

    const groupByNormName = new Map();
    for (const g of allGroups) {
      const norm = String(g.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (norm && !groupByNormName.has(norm)) {
        groupByNormName.set(norm, g);
      }
    }

    const success = [];
    const failed = [];
    const schedulesMap = new Map();
    const rowsToProcess = [];

    // 2. Validate & prepare rows
    for (const row of lessonsData) {
      const guruhName = row.Guruh || row.guruh;
      const sana = row.Sana || row.sana;
      const boshlanish = row.Boshlanish || row.boshlanish;
      const tugash = row.Tugash || row.tugash;
      const mavzu = row.Mavzu || row.mavzu || 'Mavzusiz';
      const oqituvchi = row.Oqituvchi || row.oqituvchi;

      if (!guruhName || !sana) {
        failed.push({ row, reason: "Guruh nomi yoki sana yo'q" });
        continue;
      }

      const normGroup = String(guruhName).trim().toLowerCase().replace(/\s+/g, ' ');
      const matchedGroup = groupByNormName.get(normGroup);
      if (!matchedGroup) {
        failed.push({ row, reason: `Guruh bazadan topilmadi: ${guruhName}` });
        continue;
      }

      const cleanDate = normalizeDateStr(sana);
      if (!cleanDate) {
        failed.push({ row, reason: `Sana formati noto'g'ri: ${sana}` });
        continue;
      }

      const start = parseTimeHHMM(boshlanish, '15:00');
      const end = parseTimeHHMM(tugash, '16:00');
      if (!start || !end) {
        failed.push({ row, reason: "Vaqt formati noto'g'ri (HH:MM)" });
        continue;
      }
      if (start >= end) {
        failed.push({ row, reason: "Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak" });
        continue;
      }

      const rawParas = parseInt(row.Paralar || row.paralar || row.para_count, 10);
      const paraCount = Number.isInteger(rawParas) && rawParas >= 1 && rawParas <= 12
        ? rawParas
        : Math.max(1, inferParaCount(start, end, 1));

      const dayOfWeek = getIsoDayOfWeek(cleanDate);
      if (dayOfWeek >= 1 && dayOfWeek <= 6) {
        const skey = `${matchedGroup.id}_${dayOfWeek}_${start}`;
        if (!schedulesMap.has(skey)) {
          schedulesMap.set(skey, {
            group_id: matchedGroup.id,
            day_of_week: dayOfWeek,
            start_time: `${start}:00`,
            end_time: `${end}:00`,
            para_count: paraCount,
          });
        }
      }

      rowsToProcess.push({
        row,
        groupId: matchedGroup.id,
        sana: cleanDate,
        start,
        end,
        paraCount,
        mavzu: String(mavzu).trim() || 'Mavzusiz',
        oqituvchi: oqituvchi ? String(oqituvchi).trim() : '',
        dayOfWeek,
      });
    }

    // 3. Upsert schedules (Mon-Sat) and normalize HH:MM map keys
    const schedulesToInsert = Array.from(schedulesMap.values());
    const scheduleIdMap = new Map();

    if (schedulesToInsert.length > 0) {
      let { data: insertedSchedules, error: schErr } = await adminSupabase
        .from('schedules')
        .upsert(schedulesToInsert, { onConflict: 'group_id,day_of_week,start_time' })
        .select('id, group_id, day_of_week, start_time');

      if (schErr && schErr.code === '42703') {
        const legacySchedules = schedulesToInsert.map(({ para_count: _ignored, ...rest }) => rest);
        const fbSch = await adminSupabase
          .from('schedules')
          .upsert(legacySchedules, { onConflict: 'group_id,day_of_week,start_time' })
          .select('id, group_id, day_of_week, start_time');
        insertedSchedules = fbSch.data;
        schErr = fbSch.error;
      }

      if (schErr) {
        console.error('Schedules upsert error:', schErr);
        return NextResponse.json({ error: 'Jadvallarni saqlashda xato: ' + schErr.message }, { status: 500 });
      }

      if (insertedSchedules) {
        for (const s of insertedSchedules) {
          const hhmm = String(s.start_time || '').substring(0, 5);
          const skey = `${s.group_id}_${s.day_of_week}_${hhmm}`;
          scheduleIdMap.set(skey, s.id);
        }
      }
    }

    // 4. Map lessons to schedule IDs and deduplicate by (groupId, sana, scheduleId)
    const lessonsMap = new Map();
    for (const item of rowsToProcess) {
      const skey = `${item.groupId}_${item.dayOfWeek}_${item.start}`;
      const scheduleId = item.dayOfWeek >= 1 && item.dayOfWeek <= 6
        ? (scheduleIdMap.get(skey) || null)
        : null;

      const timeStr = `${item.start}-${item.end} | `;
      const tutorStr = item.oqituvchi ? ` (${item.oqituvchi})` : '';
      const title = `${timeStr}${item.mavzu}${tutorStr}`;

      const lessonKey = `${item.groupId}_${item.sana}_${scheduleId || 'null'}`;
      if (lessonsMap.has(lessonKey)) {
        const existing = lessonsMap.get(lessonKey);
        existing.lesson.title += ` /// ${title}`;
        existing.rows.push(item.row);
      } else {
        lessonsMap.set(lessonKey, {
          lesson: {
            group_id: item.groupId,
            lesson_date: item.sana,
            title,
            start_time: `${item.start}:00`,
            end_time: `${item.end}:00`,
            schedule_id: scheduleId,
            created_by: auth.user.id,
            lesson_type: 'practice',
            para_count: item.paraCount,
          },
          rows: [item.row],
        });
      }
    }

    const withSchedule = [];
    const withoutSchedule = [];
    for (const entry of lessonsMap.values()) {
      if (entry.lesson.schedule_id) {
        withSchedule.push(entry);
      } else {
        withoutSchedule.push(entry);
      }
    }

    // 5A. Bulk upsert lessons that have a non-null schedule_id
    if (withSchedule.length > 0) {
      const CHUNK_SIZE = 200;
      for (let i = 0; i < withSchedule.length; i += CHUNK_SIZE) {
        const chunkEntries = withSchedule.slice(i, i + CHUNK_SIZE);
        const chunkPayload = chunkEntries.map(x => x.lesson);

        let { data, error } = await adminSupabase
          .from('lessons')
          .upsert(chunkPayload, { onConflict: 'group_id,lesson_date,schedule_id' })
          .select('id, group_id, lesson_date, schedule_id');

        if (error && error.code === '42703') {
          const legacyPayload = chunkPayload.map(({ para_count: _ignored, ...rest }) => rest);
          const fb = await adminSupabase
            .from('lessons')
            .upsert(legacyPayload, { onConflict: 'group_id,lesson_date,schedule_id' })
            .select('id, group_id, lesson_date, schedule_id');
          data = fb.data;
          error = fb.error;
        }

        if (error) {
          console.error('Chunk upsert error:', error);
          return NextResponse.json({ error: 'Saqlashda xato: ' + error.message }, { status: 500 });
        }

        const returnedByKey = new Map();
        for (const d of (data || [])) {
          returnedByKey.set(`${d.group_id}_${d.lesson_date}_${d.schedule_id}`, d.id);
        }

        for (const entry of chunkEntries) {
          const key = `${entry.lesson.group_id}_${entry.lesson.lesson_date}_${entry.lesson.schedule_id}`;
          const savedId = returnedByKey.get(key) || null;
          for (const r of entry.rows) {
            success.push({ row: r, id: savedId });
          }
        }
      }
    }

    // 5B. Handle schedule_id IS NULL rows cleanly against partial unique index
    for (const entry of withoutSchedule) {
      const les = entry.lesson;
      const { data: existingNull } = await adminSupabase
        .from('lessons')
        .select('id')
        .eq('group_id', les.group_id)
        .eq('lesson_date', les.lesson_date)
        .is('schedule_id', null)
        .maybeSingle();

      if (existingNull) {
        let { error: updErr } = await adminSupabase
          .from('lessons')
          .update({
            title: les.title,
            start_time: les.start_time,
            end_time: les.end_time,
            lesson_type: les.lesson_type,
            para_count: les.para_count,
          })
          .eq('id', existingNull.id);

        if (updErr && updErr.code === '42703') {
          const fbUpd = await adminSupabase
            .from('lessons')
            .update({
              title: les.title,
              start_time: les.start_time,
              end_time: les.end_time,
              lesson_type: les.lesson_type,
            })
            .eq('id', existingNull.id);
          updErr = fbUpd.error;
        }

        if (updErr) {
          for (const r of entry.rows) {
            failed.push({ row: r, reason: updErr.message });
          }
        } else {
          for (const r of entry.rows) {
            success.push({ row: r, id: existingNull.id });
          }
        }
      } else {
        let { data: insertedNull, error: insErr } = await adminSupabase
          .from('lessons')
          .insert(les)
          .select('id')
          .single();

        if (insErr && insErr.code === '42703') {
          const { para_count: _ignored, ...legacyLes } = les;
          const fbIns = await adminSupabase
            .from('lessons')
            .insert(legacyLes)
            .select('id')
            .single();
          insertedNull = fbIns.data;
          insErr = fbIns.error;
        }

        if (insErr) {
          for (const r of entry.rows) {
            failed.push({ row: r, reason: insErr.message });
          }
        } else {
          for (const r of entry.rows) {
            success.push({ row: r, id: insertedNull.id });
          }
        }
      }
    }

    return NextResponse.json({ success, failed });
  } catch (err) {
    console.error('Lesson import xatosi:', err);
    return NextResponse.json({ error: 'Server xatosi: ' + err.message }, { status: 500 });
  }
}
