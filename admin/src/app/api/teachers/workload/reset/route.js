import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { fetchAllRows } from '@/lib/supabasePagination';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingResetColumnError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('workload_reset_at');
}

function isMissingLedgerTableError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || msg.includes('teacher_workload_transactions');
}

export async function POST(req) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let body = {};
    try {
      const text = await req.text();
      if (text) body = JSON.parse(text);
    } catch {
      body = {};
    }

    const teacherId = body?.teacherId || null;
    if (teacherId && !UUID_RE.test(teacherId)) {
      return NextResponse.json({ error: "Noto'g'ri o'qituvchi ID" }, { status: 400 });
    }

    const orgId = auth.role === 'sysadmin'
      ? (body?.organizationId || auth.organizationId || null)
      : auth.organizationId;
    const isSysAdminGlobal = auth.role === 'sysadmin' && !orgId;

    const supabaseAdmin = getSupabaseAdmin();

    const matchedTeachers = await fetchAllRows(() => {
      let q = supabaseAdmin.from('teachers').select('id').order('id', { ascending: true });
      if (teacherId) q = q.eq('id', teacherId);
      if (!isSysAdminGlobal && orgId) q = q.eq('organization_id', orgId);
      return q;
    });

    const resetAt = new Date().toISOString();
    const teacherIds = matchedTeachers.map((t) => t.id).filter(Boolean);

    if (teacherIds.length === 0) {
      return NextResponse.json({ success: true, resetCount: 0, resetAt });
    }

    const CHUNK_SIZE = 200;
    for (let i = 0; i < teacherIds.length; i += CHUNK_SIZE) {
      const chunk = teacherIds.slice(i, i + CHUNK_SIZE);

      const { error: tErr } = await supabaseAdmin
        .from('teachers')
        .update({ workload_reset_at: resetAt })
        .in('id', chunk);

      if (tErr) {
        if (isMissingResetColumnError(tErr)) {
          return NextResponse.json(
            { error: "Avval Supabase SQL Editor'da 20261209_reset_workload_to_zero.sql migratsiyasini ishga tushiring." },
            { status: 409 }
          );
        }
        throw tErr;
      }

      const { error: tsErr } = await supabaseAdmin
        .from('teacher_subjects')
        .update({
          completed_hours: 0,
          completed_theory_hours: 0,
          completed_practice_hours: 0,
        })
        .in('teacher_id', chunk);

      if (tsErr) throw tsErr;

      const { error: txErr } = await supabaseAdmin
        .from('teacher_workload_transactions')
        .delete()
        .in('teacher_id', chunk);

      if (txErr && !isMissingLedgerTableError(txErr)) {
        throw txErr;
      }
    }

    return NextResponse.json({
      success: true,
      resetCount: teacherIds.length,
      resetAt,
    });
  } catch (err) {
    console.error('POST /api/teachers/workload/reset error:', err);
    return NextResponse.json(
      { error: err.message || "O'qituvchilar yuklamasini 0 ga tushirishda xatolik yuz berdi" },
      { status: 500 }
    );
  }
}
