import { randomBytes } from 'crypto';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { checkAdminAuth } from '@/lib/auth_check';
import { PRIVILEGED_ADMIN_ROLES } from '@/lib/roles';
import { getClientIp, recordSecurityEvent } from '@/lib/socLogger';

const ALLOWED_ROLES = ['sysadmin', 'admin', 'director', 'academic', 'nazoratchi', 'student', 'monitor'];

function generateTempPassword(length = 10) {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#';
  const bytes = randomBytes(length);
  let pass = '';
  for (let i = 0; i < length; i++) {
    pass += charset[bytes[i] % charset.length];
  }
  return pass;
}

export async function POST(request) {
  try {
    const auth = await checkAdminAuth(request, ['sysadmin', 'admin', 'academic']);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });

    const body = await request.json();
    const { full_name, phone, email, role, organization_id, group_id, password } = body || {};

    if (!full_name || !String(full_name).trim() || !role) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!ALLOWED_ROLES.includes(role)) {
      return Response.json({ error: 'Invalid role' }, { status: 400 });
    }

    const ip_address = getClientIp(request);
    const user_agent = request.headers.get('user-agent') || 'unknown';
    const actorEmail = auth.profile?.email || auth.user.email;

    if (PRIVILEGED_ADMIN_ROLES.includes(role) && auth.role !== 'sysadmin') {
      await recordSecurityEvent({
        event_type: 'suspicious_activity',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'HIGH',
        details: { action: 'unauthorized_access', reason: 'Attempted to create privileged role', target_role: role },
      });
      return Response.json({ error: 'Faqat SYSADMIN rahbar/admin rollarini yarata oladi' }, { status: 403 });
    }

    const targetOrgId = auth.role === 'sysadmin' ? (organization_id || auth.organizationId) : auth.organizationId;
    if (!targetOrgId) {
      return Response.json({ error: 'Missing organization_id' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    if (group_id) {
      const { data: groupData, error: groupErr } = await supabaseAdmin
        .from('groups')
        .select('id, organization_id')
        .eq('id', group_id)
        .single();

      if (groupErr || !groupData) {
        return Response.json({ error: 'Tanlangan guruh topilmadi' }, { status: 404 });
      }
      if (auth.role !== 'sysadmin' && groupData.organization_id !== targetOrgId) {
        return Response.json({ error: 'Boshqa tashkilot guruhiga ruxsat yo\'q' }, { status: 403 });
      }
    }

    // Password validation & secure generation
    const minPassLen = PRIVILEGED_ADMIN_ROLES.includes(role) ? 8 : 6;
    const rawPassword = password !== undefined && password !== null ? String(password).trim() : '';
    let userPassword;
    if (rawPassword) {
      if (rawPassword.length < minPassLen) {
        return Response.json(
          { error: `Parol kamida ${minPassLen} ta belgidan iborat bo'lishi kerak` },
          { status: 400 }
        );
      }
      userPassword = rawPassword;
    } else {
      userPassword = generateTempPassword(PRIVILEGED_ADMIN_ROLES.includes(role) ? 12 : 8);
    }

    // Login formatda auth email yaratish
    let finalLogin = email?.trim();
    let authEmail;

    if (finalLogin && finalLogin.includes('@')) {
      authEmail = finalLogin;
    } else if (finalLogin) {
      authEmail = `${finalLogin}@app.local`;
    } else {
      const words = String(full_name).toLowerCase().trim().split(/\s+/);
      const loginBase = ((words[0] || 'user') + (words[1] ? '_' + words[1] : '')).replace(/[^a-z0-9_]/g, '') || 'user';
      const uniqueSuffix = randomBytes(2).toString('hex');
      finalLogin = `${loginBase}_${uniqueSuffix}`;
      authEmail = `${finalLogin}@app.local`;
    }

    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: authEmail,
      password: userPassword,
      email_confirm: true,
    });

    if (authError) throw authError;

    const userId = authData.user.id;

    // 2) Insert into public.users
    const { error: userError } = await supabaseAdmin.from('users').insert({
      id: userId,
      organization_id: targetOrgId,
      full_name: String(full_name).trim(),
      email: finalLogin,
      phone: phone?.trim() || null,
      role,
    });

    if (userError) {
      await supabaseAdmin.auth.admin.deleteUser(userId);
      throw userError;
    }

    // 3) If student or monitor, add to group
    if (['student', 'monitor'].includes(role) && group_id) {
      const { error: studentError } = await supabaseAdmin.from('students').insert({
        user_id: userId,
        group_id,
        status: 'active',
      });
      if (studentError) {
        await supabaseAdmin.auth.admin.deleteUser(userId);
        await supabaseAdmin.from('users').delete().eq('id', userId);
        throw studentError;
      }

      if (role === 'monitor') {
        await supabaseAdmin.from('groups').update({ monitor_id: userId }).eq('id', group_id);
      }
    }

    await recordSecurityEvent({
      event_type: 'suspicious_activity',
      username: actorEmail,
      ip_address,
      user_agent,
      severity: 'INFO',
      details: {
        action: 'user_created',
        actor: actorEmail,
        target_email: finalLogin,
        target_role: role,
      },
    });

    return Response.json({ success: true, userId, password: userPassword });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}

export async function PUT(request) {
  try {
    const auth = await checkAdminAuth(request, ['sysadmin', 'admin', 'academic']);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });

    const body = await request.json();
    const { id, full_name, phone, email, group_id, role, password } = body || {};

    if (!id) return Response.json({ error: 'Missing id' }, { status: 400 });

    const supabaseAdmin = getSupabaseAdmin();
    const { data: target, error: targetErr } = await supabaseAdmin
      .from('users')
      .select('id, role, organization_id, email, full_name')
      .eq('id', id)
      .single();

    if (targetErr || !target) {
      return Response.json({ error: 'Foydalanuvchi topilmadi' }, { status: 404 });
    }

    const ip_address = getClientIp(request);
    const user_agent = request.headers.get('user-agent') || 'unknown';
    const actorEmail = auth.profile?.email || auth.user.email;

    if (auth.role !== 'sysadmin' && target.organization_id !== auth.organizationId) {
      await recordSecurityEvent({
        event_type: 'suspicious_activity',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'HIGH',
        details: { action: 'unauthorized_access', reason: 'Cross-org user update attempt', target_id: id },
      });
      return Response.json({ error: 'Boshqa tashkilot foydalanuvchisini tahrirlash taqiqlangan' }, { status: 403 });
    }

    if (PRIVILEGED_ADMIN_ROLES.includes(target.role) && auth.role !== 'sysadmin') {
      await recordSecurityEvent({
        event_type: 'suspicious_activity',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'HIGH',
        details: { action: 'unauthorized_access', reason: 'Attempted to modify privileged user', target_id: id, target_role: target.role },
      });
      return Response.json({ error: 'Faqat SYSADMIN rahbar/admin akkauntlarini tahrirlay oladi' }, { status: 403 });
    }

    const nextRole = role !== undefined ? role : target.role;
    if (role !== undefined && !ALLOWED_ROLES.includes(role)) {
      return Response.json({ error: 'Invalid role' }, { status: 400 });
    }

    if (role !== undefined && role !== target.role && PRIVILEGED_ADMIN_ROLES.includes(role) && auth.role !== 'sysadmin') {
      await recordSecurityEvent({
        event_type: 'suspicious_activity',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'HIGH',
        details: { action: 'unauthorized_access', reason: 'Attempted role escalation', target_id: id, target_role: role },
      });
      return Response.json({ error: 'Faqat SYSADMIN rahbar/admin rolini bera oladi' }, { status: 403 });
    }

    const trimmedPassword = password !== undefined && password !== null ? String(password).trim() : '';
    const minPassLen = PRIVILEGED_ADMIN_ROLES.includes(nextRole) ? 8 : 6;
    if (trimmedPassword.length > 0 && trimmedPassword.length < minPassLen) {
      return Response.json(
        { error: `Parol kamida ${minPassLen} ta belgidan iborat bo'lishi kerak` },
        { status: 400 }
      );
    }

    const cleanName = full_name !== undefined ? String(full_name).trim() : target.full_name;
    if (!cleanName) {
      return Response.json({ error: 'F.I.Sh bo\'sh bo\'lishi mumkin emas' }, { status: 400 });
    }

    let finalLogin = email !== undefined ? (email?.trim() || null) : target.email;

    if (['student', 'monitor'].includes(nextRole) && group_id) {
      const { data: groupData, error: groupErr } = await supabaseAdmin
        .from('groups')
        .select('id, organization_id')
        .eq('id', group_id)
        .single();

      if (groupErr || !groupData) {
        return Response.json({ error: 'Tanlangan guruh topilmadi' }, { status: 404 });
      }
      if (auth.role !== 'sysadmin' && groupData.organization_id !== target.organization_id) {
        return Response.json({ error: 'Boshqa tashkilot guruhiga ruxsat yo\'q' }, { status: 403 });
      }
    }

    const userUpdatePayload = {
      full_name: cleanName,
      phone: phone !== undefined ? (phone?.trim() || null) : undefined,
      email: finalLogin,
      ...(role !== undefined ? { role: nextRole } : {}),
    };
    if (userUpdatePayload.phone === undefined) {
      delete userUpdatePayload.phone;
    }

    const { error: userError } = await supabaseAdmin
      .from('users')
      .update(userUpdatePayload)
      .eq('id', id);

    if (userError) throw userError;

    // Sync auth.users email & password
    const authUpdate = {};
    if (finalLogin && finalLogin !== target.email) {
      authUpdate.email = finalLogin.includes('@') ? finalLogin : `${finalLogin}@app.local`;
      authUpdate.email_confirm = true;
    }
    if (trimmedPassword.length > 0) {
      authUpdate.password = trimmedPassword;
    }

    if (Object.keys(authUpdate).length > 0) {
      const { error: authErr } = await supabaseAdmin.auth.admin.updateUserById(id, authUpdate);
      if (authErr) throw authErr;
    }

    if (['student', 'monitor'].includes(nextRole) && group_id) {
      const { data: updatedData, error: studentError } = await supabaseAdmin
        .from('students')
        .update({ group_id })
        .eq('user_id', id)
        .select();
      if (studentError) throw studentError;

      if (!updatedData || updatedData.length === 0) {
        const { error: insertError } = await supabaseAdmin.from('students').insert({
          user_id: id,
          group_id,
          status: 'active',
        });
        if (insertError) throw insertError;
      }
    }

    // Monitor cleanup
    if (target.role === 'monitor' && nextRole !== 'monitor') {
      await supabaseAdmin.from('groups').update({ monitor_id: null }).eq('monitor_id', id);
    } else if (nextRole === 'monitor' && group_id) {
      await supabaseAdmin.from('groups').update({ monitor_id: null }).eq('monitor_id', id).neq('id', group_id);
      await supabaseAdmin.from('groups').update({ monitor_id: id }).eq('id', group_id);
    }

    if (trimmedPassword.length > 0) {
      await recordSecurityEvent({
        event_type: 'password_reset',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'MEDIUM',
        details: {
          action: 'admin_password_reset',
          actor: actorEmail,
          target_id: id,
        },
      });
    }

    if (role !== undefined && role !== target.role) {
      await recordSecurityEvent({
        event_type: 'suspicious_activity',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'INFO',
        details: {
          action: 'user_updated',
          actor: actorEmail,
          target_email: finalLogin || target.email,
          target_role: nextRole,
        },
      });
    }

    return Response.json({ success: true });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const auth = await checkAdminAuth(request, ['sysadmin', 'admin', 'academic']);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });

    const { id } = await request.json();
    if (!id) return Response.json({ error: 'Missing id' }, { status: 400 });

    if (id === auth.user.id) {
      return Response.json({ error: "O'zingizni o'chira olmaysiz" }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: target, error: targetErr } = await supabaseAdmin
      .from('users')
      .select('id, role, organization_id, email')
      .eq('id', id)
      .single();

    if (targetErr || !target) {
      return Response.json({ error: 'Foydalanuvchi topilmadi' }, { status: 404 });
    }

    const ip_address = getClientIp(request);
    const user_agent = request.headers.get('user-agent') || 'unknown';
    const actorEmail = auth.profile?.email || auth.user.email;

    if (auth.role !== 'sysadmin' && target.organization_id !== auth.organizationId) {
      await recordSecurityEvent({
        event_type: 'suspicious_activity',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'HIGH',
        details: { action: 'unauthorized_access', reason: 'Cross-org user delete attempt', target_id: id },
      });
      return Response.json({ error: 'Boshqa tashkilot foydalanuvchisini o\'chirish taqiqlangan' }, { status: 403 });
    }

    if (PRIVILEGED_ADMIN_ROLES.includes(target.role) && auth.role !== 'sysadmin') {
      await recordSecurityEvent({
        event_type: 'suspicious_activity',
        username: actorEmail,
        ip_address,
        user_agent,
        severity: 'HIGH',
        details: { action: 'unauthorized_access', reason: 'Attempted to delete privileged user', target_id: id, target_role: target.role },
      });
      return Response.json({ error: 'Faqat SYSADMIN rahbar/admin akkauntlarini o\'chira oladi' }, { status: 403 });
    }

    // Clear monitor reference if any
    if (target.role === 'monitor') {
      await supabaseAdmin.from('groups').update({ monitor_id: null }).eq('monitor_id', id);
    }

    const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(id);

    if (authError) {
      const isNotFound = authError.status === 404 || /not found/i.test(authError.message || '');
      if (!isNotFound) {
        return Response.json({ error: authError.message || 'Auth foydalanuvchini o\'chirishda xatolik' }, { status: 500 });
      }
      const { error: pubError } = await supabaseAdmin.from('users').delete().eq('id', id);
      if (pubError) throw pubError;
    }

    await recordSecurityEvent({
      event_type: 'suspicious_activity',
      username: actorEmail,
      ip_address,
      user_agent,
      severity: 'MEDIUM',
      details: {
        action: 'user_deleted',
        actor: actorEmail,
        target_email: target.email,
        target_role: target.role,
      },
    });

    return Response.json({ success: true });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}
