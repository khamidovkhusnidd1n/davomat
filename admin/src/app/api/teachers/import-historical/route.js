import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { fetchAllRows } from '@/lib/supabasePagination';

export async function POST(request) {
  try {
    const auth = await checkAdminAuth(request, ['sysadmin', 'admin', 'academic']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await request.json();
    const { historicalData, academicYear = '2025-2026' } = body || {};

    if (!Array.isArray(historicalData) || historicalData.length === 0) {
      return NextResponse.json({ message: "Fayl bo'sh", success: [], errors: [] }, { status: 400 });
    }

    if (historicalData.length > 500) {
      return NextResponse.json(
        { message: "Bir vaqtda ko'pi bilan 500 ta qator import qilish mumkin", success: [], errors: [] },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const orgId = auth.organizationId;

    const [teachers, subjects] = await Promise.all([
      fetchAllRows(() => {
        let q = supabaseAdmin.from('teachers').select('id, full_name, organization_id');
        if (orgId && auth.role !== 'sysadmin') q = q.eq('organization_id', orgId);
        return q;
      }),
      fetchAllRows(() => {
        let q = supabaseAdmin.from('subjects').select('id, name');
        if (orgId && auth.role !== 'sysadmin') q = q.eq('organization_id', orgId);
        return q;
      }),
    ]);

    const success = [];
    const errors = [];

    for (const row of historicalData) {
      const tName = String(row["O'qituvchi F.I.Sh"] || '').trim();
      const sName = String(row["Fan nomi"] || '').trim();
      const rawTheory = parseInt(row["Nazariy soat"], 10);
      const rawPractice = parseInt(row["Amaliy soat"], 10);
      const theoryHours = Number.isFinite(rawTheory) ? rawTheory : 0;
      const practiceHours = Number.isFinite(rawPractice) ? rawPractice : 0;

      if (!tName) continue;

      if (theoryHours < 0 || theoryHours > 1000 || practiceHours < 0 || practiceHours > 1000) {
        errors.push({ teacher: tName, reason: "Soat qiymati 0 dan 1000 gacha bo'lishi kerak" });
        continue;
      }

      if (theoryHours === 0 && practiceHours === 0) {
        errors.push({ teacher: tName, reason: "Soat kiritilmagan" });
        continue;
      }

      const teacher = teachers.find(t => t.full_name.trim().toLowerCase() === tName.toLowerCase());
      if (!teacher) {
        errors.push({ teacher: tName, reason: "O'qituvchi bazadan topilmadi" });
        continue;
      }

      const subject = subjects.find(s => s.name.trim().toLowerCase() === sName.toLowerCase());
      if (!subject) {
        errors.push({ teacher: tName, reason: `Fan topilmadi: ${sName}` });
        continue;
      }

      const { data: existingTs, error: fetchTsErr } = await supabaseAdmin
        .from('teacher_subjects')
        .select('id, completed_theory_hours, completed_practice_hours, completed_hours')
        .eq('teacher_id', teacher.id)
        .eq('subject_id', subject.id)
        .eq('academic_year', academicYear)
        .maybeSingle();

      if (fetchTsErr) {
        errors.push({ teacher: tName, reason: fetchTsErr.message });
        continue;
      }

      if (existingTs) {
        const newTheory = (existingTs.completed_theory_hours || 0) + theoryHours;
        const newPractice = (existingTs.completed_practice_hours || 0) + practiceHours;
        const newTotal = newTheory + newPractice;

        const { error: updErr } = await supabaseAdmin
          .from('teacher_subjects')
          .update({
            completed_theory_hours: newTheory,
            completed_practice_hours: newPractice,
            completed_hours: newTotal,
          })
          .eq('id', existingTs.id);

        if (updErr) {
          errors.push({ teacher: tName, reason: updErr.message });
          continue;
        }
      } else {
        const { error: insErr } = await supabaseAdmin
          .from('teacher_subjects')
          .insert({
            teacher_id: teacher.id,
            subject_id: subject.id,
            academic_year: academicYear,
            allocated_hours: 0,
            allocated_theory_hours: 0,
            allocated_practice_hours: 0,
            completed_theory_hours: theoryHours,
            completed_practice_hours: practiceHours,
            completed_hours: theoryHours + practiceHours,
          });

        if (insErr) {
          errors.push({ teacher: tName, reason: insErr.message });
          continue;
        }
      }

      try {
        const addedHours = theoryHours + practiceHours;
        const txOrgId = teacher.organization_id || orgId;
        if (addedHours > 0 && txOrgId) {
          await supabaseAdmin.from('teacher_workload_transactions').insert({
            organization_id: txOrgId,
            teacher_id: teacher.id,
            subject_id: subject.id,
            academic_year: academicYear,
            event_type: 'manual_base',
            hours_delta: addedHours,
            reason: `Tarixiy soatlar Excel importi (Nazariy: ${theoryHours}, Amaliy: ${practiceHours})`,
            performed_by: auth.user.id,
          });
        }
      } catch (txErr) {
        console.warn('Historical import transaction log skipped:', txErr.message);
      }

      success.push({ teacher: tName, subject: subject.name });
    }

    return NextResponse.json({
      success,
      errors,
      message: `${success.length} ta yozuv bazaga kiritildi (${academicYear}). Xatolik: ${errors.length} ta`,
    });
  } catch (error) {
    console.error('Import error:', error);
    return NextResponse.json({ message: 'Xatolik yuz berdi' }, { status: 500 });
  }
}
