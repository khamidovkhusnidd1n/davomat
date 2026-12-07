import { createClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from './supabase-admin';
import { getClientIp, recordSecurityEvent } from './socLogger';

export async function checkAuth(request) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return { error: 'Server configuration error', status: 500 };
  }

  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { error: 'Missing or invalid Authorization header', status: 401 };
  }

  const token = authHeader.replace('Bearer ', '').trim();
  if (!token) {
    return { error: 'Missing or invalid Authorization header', status: 401 };
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey);
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);

  if (authError || !user) {
    return { error: 'Invalid or expired token', status: 401 };
  }

  const supabaseAdmin = getSupabaseAdmin();
  const { data: userData, error: userError } = await supabaseAdmin
    .from('users')
    .select('id, role, organization_id, full_name, email')
    .eq('id', user.id)
    .single();

  if (userError || !userData) {
    return { error: 'User profile not found', status: 401 };
  }

  return {
    user,
    role: userData.role,
    organizationId: userData.organization_id,
    profile: userData,
    status: 200,
  };
}

export async function checkAdminAuth(request, allowedRoles = ['sysadmin', 'admin', 'academic']) {
  const auth = await checkAuth(request);
  if (auth.error) {
    return auth;
  }

  if (!allowedRoles.includes(auth.role)) {
    let requestPath = 'unknown';
    try {
      requestPath = new URL(request.url).pathname;
    } catch {
      // ignore URL parse error
    }

    await recordSecurityEvent({
      event_type: 'suspicious_activity',
      username: auth.profile?.email || auth.user.email,
      ip_address: getClientIp(request),
      user_agent: request.headers.get('user-agent') || 'unknown',
      severity: 'HIGH',
      details: {
        action: 'unauthorized_access',
        path: requestPath,
        role: auth.role,
        required: allowedRoles,
      },
    });

    return { error: 'Unauthorized: Insufficient permissions', status: 403 };
  }

  return {
    user: auth.user,
    role: auth.role,
    organizationId: auth.organizationId,
    profile: auth.profile,
    status: 200,
  };
}

export async function checkSysAdminAuth(request) {
  return checkAdminAuth(request, ['sysadmin']);
}
