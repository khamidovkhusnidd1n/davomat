import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { syncSingleLessonWorkload } from '@/lib/workloadService';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(req, context) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const params = await Promise.resolve(context?.params);
    const id = params?.id;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "Noto'g'ri dars ID" }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('lessons')
      .select('id, group_id, teacher_id, subject_id, lesson_date, start_time, end_time, title, groups!inner(id, organization_id)')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existing) {
      return NextResponse.json({ error: 'Dars topilmadi' }, { status: 404 });
    }

    if (auth.role !== 'sysadmin' && existing.groups?.organization_id !== auth.organizationId) {
      return NextResponse.json({ error: "Boshqa tashkilot darsiga ruxsat yo'q" }, { status: 403 });
    }

    // Reverse any deducted workload balance cleanly before deletion (keeping audit trail)
    await syncSingleLessonWorkload({
      supabaseAdmin,
      lesson: { ...existing, status: 'cancelled' },
      organizationId: existing.groups?.organization_id,
      performedBy: auth.user.id,
      reason: `Dars o'chirildi (${existing.lesson_date || ''})`,
    });

    const { error: delErr } = await supabaseAdmin
      .from('lessons')
      .delete()
      .eq('id', id);

    if (delErr) throw delErr;

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/lessons/[id] error:', err);
    return NextResponse.json({ error: err.message || "O'chirishda xatolik yuz berdi" }, { status: 500 });
  }
}
