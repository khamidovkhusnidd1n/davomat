import { NextResponse } from 'next/server';
import { checkAuth } from '@/lib/auth_check';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

export async function PUT(request) {
  try {
    const auth = await checkAuth(request);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await request.json();
    const { full_name, phone } = body || {};

    if (!full_name || typeof full_name !== 'string' || !full_name.trim()) {
      return NextResponse.json({ error: "F.I.Sh bo'sh bo'lishi mumkin emas" }, { status: 400 });
    }

    const cleanName = full_name.trim().slice(0, 150);
    const cleanPhone = phone ? String(phone).trim().slice(0, 40) : null;

    const supabaseAdmin = getSupabaseAdmin();
    const { error } = await supabaseAdmin
      .from('users')
      .update({
        full_name: cleanName,
        phone: cleanPhone || null,
      })
      .eq('id', auth.user.id);

    if (error) throw error;

    return NextResponse.json({
      success: true,
      profile: {
        full_name: cleanName,
        phone: cleanPhone,
      },
    });
  } catch (err) {
    console.error('Profile PUT error:', err);
    return NextResponse.json({ error: err.message || 'Profilni yangilashda xatolik' }, { status: 500 });
  }
}
