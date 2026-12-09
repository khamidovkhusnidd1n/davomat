import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import {
  getLessonDeductedHours,
  getLessonDisplayStatus,
  getLessonParaCount,
} from '@/lib/academicHours';
import { syncSingleLessonWorkload } from '@/lib/workloadService';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_STATUSES = ['scheduled', 'completed', 'cancelled', 'not_held'];

export async function PATCH(req, context) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin', 'academic', 'nazoratchi']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const params = await Promise.resolve(context?.params);
    const id = params?.id;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "Noto'g'ri dars ID" }, { status: 400 });
    }

    const body = await req.json();
    const { status, cancelled_paras, status_reason } = body || {};

    if (status !== undefined && !ALLOWED_STATUSES.includes(status)) {
      return NextResponse.json(
        { error: "Noto'g'ri dars holati (scheduled, completed, cancelled, not_held)" },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('lessons')
      .select(`
        id,
        group_id,
        teacher_id,
        subject_id,
        lesson_date,
        start_time,
        end_time,
        lesson_type,
        status,
        para_count,
        cancelled_paras,
        status_reason,
        groups!inner(id, organization_id, nazoratchi_id)
      `)
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      if (fetchErr.code === '42703') {
        return NextResponse.json(
          { error: "Avval ma'lumotlar bazasi migratsiyasini (20261209_teacher_workload_v3.sql) ishga tushiring" },
          { status: 409 }
        );
      }
      throw fetchErr;
    }

    if (!existing) {
      return NextResponse.json({ error: 'Dars topilmadi' }, { status: 404 });
    }

    // Strict ownership checks
    if (auth.role !== 'sysadmin') {
      if (existing.groups?.organization_id !== auth.organizationId) {
        return NextResponse.json({ error: "Boshqa tashkilot darsiga ruxsat yo'q" }, { status: 403 });
      }
      if (auth.role === 'nazoratchi' && existing.groups?.nazoratchi_id !== auth.user.id) {
        return NextResponse.json(
          { error: "Siz faqat o'zingizga biriktirilgan guruh darslari holatini o'zgartira olasiz" },
          { status: 403 }
        );
      }
    }

    const totalParas = Math.max(1, getLessonParaCount(existing));
    let nextStatus = status ?? existing.status ?? 'scheduled';
    let nextCancelled = Math.max(0, Math.min(totalParas, parseInt(existing.cancelled_paras, 10) || 0));

    if (nextStatus === 'cancelled' || nextStatus === 'not_held') {
      nextCancelled = totalParas;
    } else {
      if (cancelled_paras !== undefined) {
        const parsedCancelled = parseInt(cancelled_paras, 10);
        if (!Number.isInteger(parsedCancelled) || parsedCancelled < 0 || parsedCancelled > totalParas) {
          return NextResponse.json(
            { error: `Bekor qilingan paralar soni 0 dan ${totalParas} gacha bo'lishi kerak` },
            { status: 400 }
          );
        }
        nextCancelled = parsedCancelled;
        if (nextCancelled === totalParas) {
          nextStatus = 'cancelled';
        }
      } else if (existing.status === 'cancelled' || existing.status === 'not_held') {
        nextCancelled = 0;
      }
    }

    let cleanReason = null;
    if (status_reason !== undefined) {
      cleanReason = String(status_reason || '').trim().slice(0, 300) || null;
    } else if (nextStatus === 'scheduled' && nextCancelled === 0) {
      cleanReason = null;
    } else {
      cleanReason = existing.status_reason || null;
    }

    const { data: updatedLesson, error: updErr } = await supabaseAdmin
      .from('lessons')
      .update({
        status: nextStatus,
        cancelled_paras: nextCancelled,
        para_count: totalParas,
        status_reason: cleanReason,
        status_updated_by: auth.user.id,
        status_updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select(`
        id,
        group_id,
        teacher_id,
        subject_id,
        lesson_date,
        start_time,
        end_time,
        lesson_type,
        status,
        para_count,
        cancelled_paras,
        status_reason,
        status_updated_at
      `)
      .single();

    if (updErr) throw updErr;

    const txReason = cleanReason || (
      nextStatus === 'cancelled'
        ? 'Dars bekor qilindi'
        : nextStatus === 'not_held'
          ? "Dars o'tkazilmadi"
          : nextCancelled > 0
            ? `${nextCancelled} ta para bekor qilindi`
            : nextStatus === 'completed'
              ? "Dars o'tkazildi deb belgilandi"
              : 'Dars qayta tiklandi'
    );

    const syncRes = await syncSingleLessonWorkload({
      supabaseAdmin,
      lesson: { ...updatedLesson, groups: existing.groups },
      organizationId: existing.groups?.organization_id,
      performedBy: auth.user.id,
      reason: txReason,
    });

    return NextResponse.json({
      success: true,
      lesson: updatedLesson,
      displayStatus: getLessonDisplayStatus(updatedLesson),
      deductedHours: syncRes?.expectedHours ?? getLessonDeductedHours(updatedLesson),
    });
  } catch (err) {
    console.error('PATCH /api/lessons/[id]/status error:', err);
    return NextResponse.json({ error: err.message || 'Xatolik yuz berdi' }, { status: 500 });
  }
}
