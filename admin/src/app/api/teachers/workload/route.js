import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { getAcademicYearForDate, getAcademicYearRange, getCurrentAcademicYear } from '@/lib/academicHours';
import { computeOrganizationWorkload } from '@/lib/workloadService';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  try {
    const auth = await checkAdminAuth(req, ['sysadmin', 'admin', 'director', 'academic', 'nazoratchi']);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const rawYear = searchParams.get('academicYear');
    const dateParam = searchParams.get('date');
    const teacherId = searchParams.get('teacherId') || null;
    const includeDetails = searchParams.get('includeDetails') === 'true';

    let academicYear = getCurrentAcademicYear();
    if (rawYear && getAcademicYearRange(rawYear)) {
      academicYear = rawYear.trim();
    } else if (dateParam) {
      academicYear = getAcademicYearForDate(dateParam);
    }

    const requestedOrgId = searchParams.get('organizationId');
    const orgId = auth.role === 'sysadmin'
      ? (requestedOrgId || auth.organizationId || null)
      : auth.organizationId;

    const isSysAdminGlobal = auth.role === 'sysadmin' && !orgId;
    const supabaseAdmin = getSupabaseAdmin();

    const result = await computeOrganizationWorkload({
      supabaseAdmin,
      organizationId: orgId,
      isSysAdmin: isSysAdminGlobal,
      academicYear,
      teacherId,
      includeDetails,
      syncLedger: true,
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error('GET /api/teachers/workload error:', err);
    return NextResponse.json(
      { error: err.message || 'Yuklama hisoblashda xatolik yuz berdi' },
      { status: 500 }
    );
  }
}
