import { getSupabaseAdmin } from './supabase-admin';

export const VALID_SOC_EVENT_TYPES = [
  'login_success',
  'login_failed',
  'brute_force_detected',
  'suspicious_activity',
  'password_reset',
];

const VALID_SEVERITIES = ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export function getClientIp(request) {
  if (!request || !request.headers) return 'unknown';
  const realIp = request.headers.get('x-real-ip');
  const forwardedFor = request.headers.get('x-forwarded-for');
  const rawIp = realIp || (forwardedFor ? forwardedFor.split(',')[0] : '');
  const trimmed = String(rawIp || '').trim();
  if (!trimmed) return 'unknown';
  // Keep only safe IP-like characters and cap at 64 chars
  const sanitized = trimmed.replace(/[^a-fA-F0-9.:]/g, '').slice(0, 64);
  return sanitized || 'unknown';
}

export async function recordSecurityEvent({
  event_type,
  username = null,
  ip_address = 'unknown',
  user_agent = 'unknown',
  severity = 'INFO',
  details = {},
}) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const safeDetails = details && typeof details === 'object' ? { ...details } : {};

    let resolvedEventType = event_type;
    if (!VALID_SOC_EVENT_TYPES.includes(resolvedEventType)) {
      if (event_type && !safeDetails.action) {
        safeDetails.action = String(event_type).slice(0, 64);
      }
      resolvedEventType = 'suspicious_activity';
    }

    const resolvedSeverity = VALID_SEVERITIES.includes(severity) ? severity : 'INFO';
    const safeUsername = username ? String(username).trim().slice(0, 120) : null;
    const safeIp = String(ip_address || 'unknown').slice(0, 64);
    const safeUa = String(user_agent || 'unknown').slice(0, 300);

    const { error } = await supabaseAdmin.rpc('log_security_event', {
      p_event_type: resolvedEventType,
      p_username: safeUsername,
      p_ip: safeIp,
      p_user_agent: safeUa,
      p_severity: resolvedSeverity,
      p_details: safeDetails,
    });

    if (error) {
      const { error: insertErr } = await supabaseAdmin
        .from('security_events')
        .insert([
          {
            event_type: resolvedEventType,
            username: safeUsername,
            ip_address: safeIp,
            user_agent: safeUa,
            severity: resolvedSeverity,
            details: safeDetails,
          },
        ]);

      if (insertErr) {
        console.error('SOC fallback insert error:', insertErr);
      }
    }
  } catch (err) {
    console.error('recordSecurityEvent error:', err);
  }
}
