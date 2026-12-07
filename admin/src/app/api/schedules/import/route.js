import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';

export async function POST(request) {
  try {
    const auth = await checkAdminAuth(request, ['sysadmin', 'admin', 'academic']);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });

    const body = await request.json();
    const { schedules, groupId, organizationId } = body || {};

    if (!Array.isArray(schedules) || schedules.length === 0 || !groupId) {
      return Response.json({ error: 'schedules massivi va groupId kerak' }, { status: 400 });
    }

    if (schedules.length > 1000) {
      return Response.json({ error: 'Bir vaqtda ko\'pi bilan 1000 ta qator import qilish mumkin' }, { status: 400 });
    }

    const targetOrgId = auth.role === 'sysadmin' ? (organizationId || auth.organizationId) : auth.organizationId;
    if (!targetOrgId) {
      return Response.json({ error: 'organizationId kerak' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Verify group belongs to target organization
    const { data: groupData, error: groupErr } = await supabaseAdmin
      .from('groups')
      .select('id, organization_id')
      .eq('id', groupId)
      .single();

    if (groupErr || !groupData) {
      return Response.json({ error: 'Guruh topilmadi' }, { status: 404 });
    }

    if (auth.role !== 'sysadmin' && groupData.organization_id !== targetOrgId) {
      return Response.json({ error: 'Boshqa tashkilot guruhiga ruxsat yo\'q' }, { status: 403 });
    }

    const results = { success: [], failed: [] };

    for (const schedule of schedules) {
      const { hafta_kuni, boshlanish_vaqti, tugash_vaqti } = schedule;

      const dayOfWeek = parseInt(hafta_kuni, 10);
      if (isNaN(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 6) {
        results.failed.push({
          day_of_week: hafta_kuni,
          start_time: boshlanish_vaqti,
          reason: 'Hafta kuni 1 dan 6 gacha bo\'lishi kerak'
        });
        continue;
      }

      const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
      if (!timeRegex.test(boshlanish_vaqti) || !timeRegex.test(tugash_vaqti)) {
        results.failed.push({
          day_of_week: hafta_kuni,
          start_time: boshlanish_vaqti,
          reason: 'Vaqt formati noto\'g\'ri (Masalan: 14:00)'
        });
        continue;
      }

      if (boshlanish_vaqti >= tugash_vaqti) {
        results.failed.push({
          day_of_week: hafta_kuni,
          start_time: boshlanish_vaqti,
          reason: 'Tugash vaqti boshlanish vaqtidan keyin bo\'lishi kerak'
        });
        continue;
      }

      const { error } = await supabaseAdmin.from('schedules').insert({
        group_id: groupId,
        day_of_week: dayOfWeek,
        start_time: boshlanish_vaqti,
        end_time: tugash_vaqti,
      });

      if (error) {
        results.failed.push({
          day_of_week: hafta_kuni,
          start_time: boshlanish_vaqti,
          reason: error.message
        });
        continue;
      }

      results.success.push({ day_of_week: dayOfWeek, start_time: boshlanish_vaqti });
    }

    return Response.json({
      message: `${results.success.length} ta muvaffaqiyatli, ${results.failed.length} ta xatolik`,
      success: results.success,
      failed: results.failed,
    });
  } catch (err) {
    console.error('Import error:', err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
