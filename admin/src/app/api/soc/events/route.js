import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkSysAdminAuth } from '@/lib/auth_check';

export async function GET(request) {
  try {
    const auth = await checkSysAdminAuth(request);
    if (auth.error) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const url = new URL(request.url);
    const rawLimit = parseInt(url.searchParams.get('limit') || '100', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 500) : 100;

    const supabaseAdmin = getSupabaseAdmin();

    const [eventsRes, totalRes, failedRes, alertRes] = await Promise.all([
      supabaseAdmin
        .from('security_events')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit),
      supabaseAdmin
        .from('security_events')
        .select('*', { count: 'exact', head: true }),
      supabaseAdmin
        .from('security_events')
        .select('*', { count: 'exact', head: true })
        .eq('event_type', 'login_failed'),
      supabaseAdmin
        .from('security_events')
        .select('*', { count: 'exact', head: true })
        .in('severity', ['HIGH', 'CRITICAL']),
    ]);

    if (eventsRes.error) {
      console.error('Fetch SOC events error:', eventsRes.error);
      return NextResponse.json({ error: 'Failed to fetch events' }, { status: 500 });
    }

    return NextResponse.json({
      data: eventsRes.data || [],
      stats: {
        total: totalRes.count || 0,
        failed: failedRes.count || 0,
        alerts: alertRes.count || 0,
      },
    });
  } catch (err) {
    console.error('SOC API Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
