import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAuth } from '@/lib/auth_check';
import { getClientIp, recordSecurityEvent } from '@/lib/socLogger';

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 25;
const rateLimitMap = new Map();

function isRateLimited(ip) {
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;

  if (rateLimitMap.size > 1000) {
    for (const [key, timestamps] of rateLimitMap.entries()) {
      const recent = timestamps.filter((t) => t > windowStart);
      if (recent.length === 0) {
        rateLimitMap.delete(key);
      } else {
        rateLimitMap.set(key, recent);
      }
    }
  }

  const timestamps = (rateLimitMap.get(ip) || []).filter((t) => t > windowStart);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    rateLimitMap.set(ip, timestamps);
    return true;
  }

  timestamps.push(now);
  rateLimitMap.set(ip, timestamps);
  return false;
}

const ALLOWED_EVENTS = ['login_failed', 'login_success', 'suspicious_activity', 'password_reset'];

function sanitizeDetails(rawDetails, fallbackMessage = '') {
  const clean = {};
  if (rawDetails && typeof rawDetails === 'object') {
    if (rawDetails.action !== undefined) {
      clean.action = String(rawDetails.action).slice(0, 200);
    }
    if (rawDetails.message !== undefined) {
      clean.message = String(rawDetails.message).slice(0, 200);
    }
  }
  if (!clean.message && fallbackMessage) {
    clean.message = fallbackMessage;
  }
  return clean;
}

export async function POST(request) {
  try {
    const ip_address = getClientIp(request);
    if (isRateLimited(ip_address)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body = await request.json();
    const { event_type, username, details } = body || {};

    if (!ALLOWED_EVENTS.includes(event_type)) {
      return NextResponse.json({ error: 'Invalid event_type' }, { status: 400 });
    }

    const user_agent = (request.headers.get('user-agent') || 'unknown').slice(0, 300);

    let finalUsername = null;
    let forcedSeverity = 'INFO';
    let safeDetails;

    if (event_type === 'login_failed') {
      finalUsername = username ? String(username).trim().slice(0, 120) : null;
      forcedSeverity = 'MEDIUM';
      safeDetails = sanitizeDetails(details, 'Login failed');
    } else {
      const auth = await checkAuth(request);
      if (auth.error) {
        return NextResponse.json({ error: auth.error }, { status: auth.status });
      }
      finalUsername = (auth.profile?.email || auth.user.email || '').trim().slice(0, 120) || null;
      forcedSeverity =
        event_type === 'login_success'
          ? 'INFO'
          : event_type === 'password_reset'
            ? 'MEDIUM'
            : 'HIGH';
      safeDetails = sanitizeDetails(details);
    }

    await recordSecurityEvent({
      event_type,
      username: finalUsername,
      ip_address,
      user_agent,
      severity: forcedSeverity,
      details: safeDetails,
    });

    // Check for brute force after inserting login_failed
    if (event_type === 'login_failed') {
      const supabaseAdmin = getSupabaseAdmin();
      const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();

      let failQuery = supabaseAdmin
        .from('security_events')
        .select('id')
        .eq('event_type', 'login_failed')
        .gte('created_at', fiveMinsAgo);

      if (finalUsername) {
        failQuery = failQuery.eq('username', finalUsername);
      } else {
        failQuery = failQuery.eq('ip_address', ip_address);
      }

      const { data: recentFails } = await failQuery;

      if (recentFails && recentFails.length >= 5) {
        let alertQuery = supabaseAdmin
          .from('security_events')
          .select('id')
          .eq('event_type', 'brute_force_detected')
          .gte('created_at', fiveMinsAgo)
          .limit(1);

        if (finalUsername) {
          alertQuery = alertQuery.eq('username', finalUsername);
        } else {
          alertQuery = alertQuery.eq('ip_address', ip_address);
        }

        const { data: existingAlert } = await alertQuery;

        if (!existingAlert || existingAlert.length === 0) {
          await recordSecurityEvent({
            event_type: 'brute_force_detected',
            username: finalUsername,
            ip_address,
            user_agent,
            severity: 'HIGH',
            details: { message: `Multiple failed logins detected (${recentFails.length} attempts)` },
          });
        }
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('SOC API Error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
