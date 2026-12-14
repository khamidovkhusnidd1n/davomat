require('dotenv').config();
const { Telegraf, Markup, session } = require('telegraf');
const { createClient } = require('@supabase/supabase-js');
const express = require('express');
const https = require('https');
const cron = require('node-cron');

const REQUIRED_ENV = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'BOT_TOKEN'];
const missingEnv = REQUIRED_ENV.filter((key) => !process.env[key] || !String(process.env[key]).trim());
if (missingEnv.length > 0) {
  console.error(`[STARTUP ERROR] Missing required environment variables: ${missingEnv.join(', ')}`);
  process.exit(1);
}

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const bot = new Telegraf(process.env.BOT_TOKEN);

bot.catch((err, ctx) => {
  console.error(`[BOT ERROR] update=${ctx?.updateType || 'unknown'}:`, err?.message || err);
});

bot.use(session());
bot.use((ctx, next) => {
  ctx.session = ctx.session || {};
  return next();
});

const WIZARD_PAGE_SIZE = 20;
const MANAGEMENT_WRITE_ROLES = ['sysadmin', 'admin', 'academic'];
const ADMIN_PANEL_VIEW_ROLES = ['sysadmin', 'admin', 'director', 'academic'];
const MONTHS_UZ = [
  'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun',
  'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'
];

const ALL_MENU_COMMANDS = new Set([
  '📅 Mening darslarim',
  "📋 Guruhlarim ro'yxati",
  '📊 Davomat hisobotlari',
  '📅 Mening davomatim',
  '📅 Dars jadvali',
  '🏆 Oylik reyting',
  '📢 Xabar tarqatish',
  '🗄 Arxivlangan guruhlar',
  '⚙️ Admin panel',
  '❌ Bekor qilish',
]);

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchAllRows(buildQuery, pageSize = 1000) {
  const allRows = [];
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;

    const batch = data || [];
    allRows.push(...batch);

    if (batch.length < pageSize) {
      break;
    }

    from += pageSize;
  }

  return allRows;
}

function calculateAcademicHours(startTime, endTime, fallbackHours = 6, paraCount = null, cancelledParas = 0) {
  let totalParas = null;
  const explicitParas = paraCount !== null && paraCount !== undefined ? Number(paraCount) : NaN;

  if (Number.isInteger(explicitParas) && explicitParas >= 1) {
    totalParas = explicitParas;
  } else if (startTime && endTime) {
    const [sh, sm] = String(startTime).trim().substring(0, 5).split(':').map(Number);
    const [eh, em] = String(endTime).trim().substring(0, 5).split(':').map(Number);

    if (![sh, sm, eh, em].some(Number.isNaN)) {
      const totalMinutes = (eh * 60 + em) - (sh * 60 + sm);
      if (totalMinutes <= 0) return 0;

      if (totalMinutes < 80) {
        return Math.max(1, Math.round(totalMinutes / 45));
      }

      if (totalMinutes <= 145) totalParas = 1;
      else if (totalMinutes <= 245) totalParas = 2;
      else if (totalMinutes <= 345) totalParas = 3;
      else totalParas = Math.max(4, Math.floor((totalMinutes + 20) / 95));
    }
  }

  if (totalParas === null) {
    totalParas = Math.max(1, Math.round(fallbackHours / 2));
  }

  const cancelled = Math.max(0, Math.min(totalParas, parseInt(cancelledParas, 10) || 0));
  return Math.max(0, totalParas - cancelled) * 2;
}

function isLessonCancelledOrNotHeld(lesson) {
  return lesson?.status === 'cancelled' || lesson?.status === 'not_held';
}

function getAcademicYearForDate(dateStr) {
  const match = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    const todayStr = getTashkentTime().dateStr;
    const [y, m] = todayStr.split('-').map(Number);
    return m >= 9 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
  }
  const y = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  return m >= 9 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

function getIsoDayOfWeek(dateStr) {
  if (!dateStr) return NaN;
  const parts = String(dateStr).trim().split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return NaN;
  const [y, m, d] = parts;
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
}

function shiftDateStr(dateStr, deltaDays) {
  const [y, m, d] = String(dateStr).trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yr = String(dt.getUTCFullYear()).padStart(4, '0');
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dy = String(dt.getUTCDate()).padStart(2, '0');
  return `${yr}-${mo}-${dy}`;
}

function getTashkentTime(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const partMap = {};
  parts.forEach((p) => {
    partMap[p.type] = p.value;
  });

  const year = partMap.year;
  const month = partMap.month;
  const day = partMap.day;
  const hour = parseInt(partMap.hour, 10) % 24;
  const minute = parseInt(partMap.minute, 10);
  const dateStr = `${year}-${month}-${day}`;

  return {
    dateStr,
    year,
    month,
    day,
    hour,
    minute,
    minutesFromMidnight: hour * 60 + minute,
    dayOfWeek: getIsoDayOfWeek(dateStr),
  };
}

function getMonthDateRange(dateStr) {
  const [yStr, mStr] = String(dateStr).split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${yStr}-${mStr}-01`,
    end: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatUzDayMonth(dateStr) {
  const parts = String(dateStr || '').split('-');
  if (parts.length !== 3) return String(dateStr || '');
  const monthIdx = parseInt(parts[1], 10) - 1;
  const dayNum = parseInt(parts[2], 10);
  return `${dayNum}-${MONTHS_UZ[monthIdx] || parts[1]}`;
}

function getMenuKeyboard(role) {
  if (role === 'nazoratchi') {
    return Markup.keyboard([
      ['📅 Mening darslarim', "📋 Guruhlarim ro'yxati"],
      ['📊 Davomat hisobotlari'],
    ]).resize();
  }
  if (MANAGEMENT_WRITE_ROLES.includes(role)) {
    return Markup.keyboard([
      ['📅 Mening davomatim', '📅 Dars jadvali'],
      ['🏆 Oylik reyting', '📢 Xabar tarqatish'],
      ['🗄 Arxivlangan guruhlar', '⚙️ Admin panel'],
    ]).resize();
  }
  if (role === 'director') {
    return Markup.keyboard([['⚙️ Admin panel']]).resize();
  }
  return Markup.keyboard([
    ['📅 Mening davomatim', '📅 Dars jadvali'],
    ['🏆 Oylik reyting'],
  ]).resize();
}

async function getUserByTgId(tgId) {
  const { data, error } = await supabase
    .from('users')
    .select('id, full_name, role, organization_id')
    .eq('telegram_id', String(tgId))
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function getActiveStudentRecord(userId) {
  const { data, error } = await supabase
    .from('students')
    .select('id, group_id, status, joined_at, groups(id, name, status, education_type)')
    .eq('user_id', userId)
    .order('joined_at', { ascending: false });
  if (error) throw error;
  if (!data || data.length === 0) return null;

  const activeInActiveGroup = data.find(
    (s) => s.status === 'active' && s.groups?.status !== 'archived'
  );
  if (activeInActiveGroup) return activeInActiveGroup;

  const activeAny = data.find((s) => s.status === 'active');
  return activeAny || data[0];
}

function canManageGroupAttendance(user, group) {
  if (!user || !group) return false;
  if (MANAGEMENT_WRITE_ROLES.includes(user.role)) {
    return !user.organization_id || !group.organization_id || user.organization_id === group.organization_id;
  }
  if (user.role === 'nazoratchi') {
    return group.nazoratchi_id === user.id;
  }
  if (user.role === 'monitor') {
    return group.monitor_id === user.id;
  }
  return false;
}

function timeToMinutes(tStr) {
  if (!tStr) return NaN;
  const parts = String(tStr).trim().split(':');
  if (parts.length < 2) return NaN;
  return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
}

async function getOrCreateLessonForDate({
  groupId,
  title,
  scheduleId = null,
  lessonDate,
  startTime = null,
  endTime = null,
  teacherId = null,
  subjectId = null,
  lessonType = 'practice',
  paraCount = null,
  createdBy = null,
}) {
  const findExisting = async () => {
    let q = supabase
      .from('lessons')
      .select('id, start_time, end_time, teacher_id, subject_id')
      .eq('group_id', groupId)
      .eq('lesson_date', lessonDate);
    if (scheduleId === null) {
      q = q.is('schedule_id', null);
    } else {
      q = q.eq('schedule_id', scheduleId);
    }
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw error;
    return data;
  };

  const existing = await findExisting();
  if (existing) {
    const patch = {};
    if (!existing.start_time && startTime) patch.start_time = startTime;
    if (!existing.end_time && endTime) patch.end_time = endTime;
    if (!existing.teacher_id && teacherId) patch.teacher_id = teacherId;
    if (!existing.subject_id && subjectId) patch.subject_id = subjectId;
    if (Object.keys(patch).length > 0) {
      await supabase.from('lessons').update(patch).eq('id', existing.id);
    }
    return existing.id;
  }

  const inferredParas = paraCount != null
    ? paraCount
    : (startTime && endTime ? Math.max(1, Math.round(calculateAcademicHours(startTime, endTime, 2) / 2)) : null);

  const insertPayload = {
    group_id: groupId,
    lesson_date: lessonDate,
    title,
    schedule_id: scheduleId,
    start_time: startTime,
    end_time: endTime,
    teacher_id: teacherId,
    subject_id: subjectId,
    lesson_type: lessonType || 'practice',
    created_by: createdBy,
    ...(inferredParas ? { para_count: inferredParas } : {}),
  };

  let { data: inserted, error: insError } = await supabase
    .from('lessons')
    .insert(insertPayload)
    .select('id')
    .single();

  if (insError && insError.code === '42703') {
    const { para_count: _ignored, ...legacyPayload } = insertPayload;
    const fb = await supabase.from('lessons').insert(legacyPayload).select('id').single();
    inserted = fb.data;
    insError = fb.error;
  }

  if (insError) {
    if (insError.code === '23505') {
      const raceExisting = await findExisting();
      if (raceExisting) return raceExisting.id;
    }
    throw insError;
  }

  return inserted.id;
}

// --- START & CONTACT AUTH ---

bot.start(async (ctx) => {
  try {
    await ctx.reply(
      "Assalomu alaykum! Davomat tizimi botiga xush kelibsiz.\n\nIltimos, tizimga kirish uchun quyidagi tugma orqali telefon raqamingizni yuboring:",
      Markup.keyboard([Markup.button.contactRequest('📱 Raqamni yuborish')]).resize()
    );
  } catch (err) {
    console.error('/start error:', err);
  }
});

bot.command('test_reminder', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || user.role !== 'sysadmin') {
      return ctx.reply("Sizda bu buyruq uchun ruxsat yo'q.");
    }
    const text = `🔔 <b>TIZIM TEST XABARI:</b> Hurmatli <b>${escapeHtml(ctx.from.first_name || 'Sysadmin')}</b>, bot xabarnoma xizmati normal ishlayapti.`;
    await ctx.replyWithHTML(text);
  } catch (err) {
    console.error('/test_reminder error:', err);
    await ctx.reply("Xatolik yuz berdi.").catch(() => {});
  }
});

const handlePhoneSubmit = async (ctx, phoneStr) => {
  const digits = String(phoneStr || '').replace(/\D/g, '');
  const last9 = digits.slice(-9);
  if (last9.length !== 9) {
    return ctx.reply(
      "Telefon raqami formati noto'g'ri. Iltimos, administratorga murojaat qiling.",
      Markup.removeKeyboard()
    );
  }

  const tgId = ctx.from.id.toString();

  try {
    const candidates = [`+998${last9}`, `998${last9}`, last9];
    const { data: exactMatches, error: exactErr } = await supabase
      .from('users')
      .select('id, full_name, role, phone')
      .in('phone', candidates);
    if (exactErr) throw exactErr;

    let matches = exactMatches || [];

    // Fallback: formatlangan DB raqamlaridan (+998 90 123-45-67) oxirgi 9 ta raqam bo'yicha qat'iy tekshiruv
    if (matches.length === 0) {
      const usersWithPhone = await fetchAllRows(() =>
        supabase
          .from('users')
          .select('id, full_name, role, phone')
          .not('phone', 'is', null)
          .order('id', { ascending: true })
      );
      matches = usersWithPhone.filter(
        (u) => String(u.phone || '').replace(/\D/g, '').slice(-9) === last9
      );
    }

    if (matches.length === 0) {
      return ctx.reply(
        "Kechirasiz, sizning raqamingiz tizimda topilmadi. Iltimos administrator yoki nazoratchingizga murojaat qiling.",
        Markup.removeKeyboard()
      );
    }

    if (matches.length > 1) {
      console.warn(`[AUTH] Duplicate phone match for suffix ...${last9.slice(-4)} (${matches.length} accounts)`);
      return ctx.reply(
        "Bu telefon raqami tizimda bir nechta hisobga biriktirilgan. Iltimos administratorga murojaat qiling.",
        Markup.removeKeyboard()
      );
    }

    const user = matches[0];

    // Eski hisoblardan ushbu telegram_id bog'lanishini tozalash
    const { error: clearErr } = await supabase
      .from('users')
      .update({ telegram_id: null })
      .eq('telegram_id', tgId)
      .neq('id', user.id);
    if (clearErr) throw clearErr;

    const { error: linkErr } = await supabase
      .from('users')
      .update({ telegram_id: tgId })
      .eq('id', user.id);
    if (linkErr) throw linkErr;

    await ctx.reply(
      `Xush kelibsiz, ${user.full_name}!\n\nSiz tizimga muvaffaqiyatli kirdingiz.`,
      getMenuKeyboard(user.role)
    );
  } catch (err) {
    console.error('handlePhoneSubmit error:', err);
    await ctx.reply("Tizimda xatolik yuz berdi yoki ma'lumot topilmadi.").catch(() => {});
  }
};

bot.on('contact', async (ctx) => {
  try {
    const contact = ctx.message?.contact;
    if (!contact || !contact.phone_number) return;
    if (!contact.user_id || contact.user_id !== ctx.from.id) {
      return ctx.reply(
        "Xavfsizlik sababli faqat o'zingizning Telegram hisobingizga biriktirilgan raqamni pastdagi tugma orqali yuboring."
      );
    }
    await handlePhoneSubmit(ctx, contact.phone_number);
  } catch (err) {
    console.error('Contact handler error:', err);
    await ctx.reply('Tizimda xatolik yuz berdi.').catch(() => {});
  }
});

// --- ADMIN PANEL & BROADCAST ---

bot.hears('⚙️ Admin panel', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || !ADMIN_PANEL_VIEW_ROLES.includes(user.role)) {
      return ctx.reply("Sizda admin huquqi yo'q.");
    }

    const adminUrl = process.env.ADMIN_URL || 'https://davomat-admin.onrender.com';
    await ctx.replyWithHTML(
      `⚙️ <b>Admin panel</b>\n\nQuyidagi havoladan admin paneliga kiring:`,
      Markup.inlineKeyboard([[Markup.button.url('🔗 Admin panelga kirish', adminUrl)]])
    );
  } catch (err) {
    console.error('Admin panel error:', err);
    await ctx.reply('Xatolik yuz berdi.').catch(() => {});
  }
});

bot.hears('📢 Xabar tarqatish', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || !MANAGEMENT_WRITE_ROLES.includes(user.role)) {
      return ctx.reply("Sizda xabar yuborish huquqi yo'q.");
    }

    const groups = await fetchAllRows(() =>
      supabase
        .from('groups')
        .select('id, name')
        .eq('organization_id', user.organization_id)
        .neq('status', 'archived')
        .order('name', { ascending: true })
    );

    const buttons = [[Markup.button.callback('📢 Barcha guruhlarga', 'bc_target:all')]];
    groups.forEach((g) => {
      buttons.push([Markup.button.callback(`👥 ${g.name}`, `bc_target:${g.id}`)]);
    });

    await ctx.reply('Xabarni kimlarga yubormoqchisiz? Guruhni tanlang:', Markup.inlineKeyboard(buttons));
    await ctx.reply('Yoki bekor qilish tugmasini bosing:', Markup.keyboard([['❌ Bekor qilish']]).resize());
  } catch (err) {
    console.error('Broadcast menu error:', err);
    await ctx.reply('Xatolik yuz berdi.').catch(() => {});
  }
});

bot.hears('🗄 Arxivlangan guruhlar', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || !MANAGEMENT_WRITE_ROLES.includes(user.role)) {
      return ctx.reply("Sizda xabar yuborish huquqi yo'q.");
    }

    const groups = await fetchAllRows(() =>
      supabase
        .from('groups')
        .select('id, name')
        .eq('organization_id', user.organization_id)
        .eq('status', 'archived')
        .order('name', { ascending: true })
    );

    const buttons = [[Markup.button.callback('🗄 Barcha arxiv guruhlarga', 'bc_target:all_arxiv')]];
    groups.forEach((g) => {
      buttons.push([Markup.button.callback(`🗃 ${g.name}`, `bc_target:${g.id}`)]);
    });

    await ctx.reply('Arxivlangan guruhlardan birini tanlang:', Markup.inlineKeyboard(buttons));
    await ctx.reply('Yoki bekor qilish tugmasini bosing:', Markup.keyboard([['❌ Bekor qilish']]).resize());
  } catch (err) {
    console.error('Archived broadcast menu error:', err);
    await ctx.reply('Xatolik yuz berdi.').catch(() => {});
  }
});

bot.action(/bc_target:(.+)/, async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || !MANAGEMENT_WRITE_ROLES.includes(user.role)) {
      return ctx.answerCbQuery("Sizda bu amalni bajarish huquqi yo'q.", { show_alert: true });
    }

    const target = ctx.match[1];
    let targetText = 'Barcha guruhlarga';

    if (target === 'all_arxiv') {
      targetText = 'Barcha arxiv guruhlarga';
    } else if (target !== 'all') {
      const { data: g, error: gErr } = await supabase
        .from('groups')
        .select('id, name')
        .eq('id', target)
        .eq('organization_id', user.organization_id)
        .maybeSingle();
      if (gErr || !g) {
        return ctx.answerCbQuery('Guruh topilmadi yoki ruxsat berilmagan.', { show_alert: true });
      }
      targetText = g.name;
    }

    ctx.session.awaitingBroadcast = { target, targetText };

    await ctx.editMessageText(
      `Siz <b>${escapeHtml(targetText)}</b> ni tanladingiz.\n\nIltimos, yuboriladigan xabarni yuboring (Rasm, video yoki matn):`,
      { parse_mode: 'HTML' }
    );
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('bc_target error:', err);
    await ctx.answerCbQuery('Xatolik yuz berdi.').catch(() => {});
  }
});

bot.hears('❌ Bekor qilish', async (ctx) => {
  try {
    if (ctx.session) {
      ctx.session.awaitingBroadcast = null;
      ctx.session.awaitingAdhocTitle = null;
    }
    const user = await getUserByTgId(ctx.from.id);
    await ctx.reply('Bekor qilindi.', getMenuKeyboard(user?.role));
  } catch (err) {
    console.error('Cancel handler error:', err);
  }
});

bot.on('message', async (ctx, next) => {
  try {
    const msgText = ctx.message?.text || '';

    if (ctx.session?.awaitingAdhocTitle) {
      if (msgText && ALL_MENU_COMMANDS.has(msgText)) {
        ctx.session.awaitingAdhocTitle = null;
        return next();
      }

      const trimmedTitle = msgText.trim();
      if (!trimmedTitle) {
        await ctx.reply("Iltimos, dars mavzusini matn ko'rinishida kiriting (yoki '❌ Bekor qilish' tugmasini bosing).");
        return;
      }

      const { groupId } = ctx.session.awaitingAdhocTitle;
      ctx.session.awaitingAdhocTitle = null;
      await startAdhocLesson(ctx, groupId, trimmedTitle);
      return;
    }

    if (ctx.session?.awaitingBroadcast) {
      if (msgText && ALL_MENU_COMMANDS.has(msgText)) {
        ctx.session.awaitingBroadcast = null;
        return next();
      }

      const { target } = ctx.session.awaitingBroadcast;
      ctx.session.awaitingBroadcast = null;

      const sender = await getUserByTgId(ctx.from.id);
      if (!sender || !MANAGEMENT_WRITE_ROLES.includes(sender.role)) {
        await ctx.reply("Sizda xabar tarqatish huquqi yo'q.", getMenuKeyboard(sender?.role));
        return;
      }

      let users = [];
      if (target === 'all') {
        users = await fetchAllRows(() =>
          supabase
            .from('users')
            .select('telegram_id')
            .eq('organization_id', sender.organization_id)
            .not('telegram_id', 'is', null)
            .order('id', { ascending: true })
        );
      } else if (target === 'all_arxiv') {
        const arxivGroups = await fetchAllRows(() =>
          supabase
            .from('groups')
            .select('id')
            .eq('organization_id', sender.organization_id)
            .eq('status', 'archived')
            .order('id', { ascending: true })
        );
        const arxivIds = arxivGroups.map((g) => g.id);
        if (arxivIds.length > 0) {
          const students = await fetchAllRows(() =>
            supabase
              .from('students')
              .select('users!inner(telegram_id, organization_id)')
              .in('group_id', arxivIds)
              .eq('users.organization_id', sender.organization_id)
              .not('users.telegram_id', 'is', null)
              .order('id', { ascending: true })
          );
          users = students.map((s) => ({ telegram_id: s.users?.telegram_id })).filter((u) => u.telegram_id);
        }
      } else {
        const { data: grp } = await supabase
          .from('groups')
          .select('id')
          .eq('id', target)
          .eq('organization_id', sender.organization_id)
          .maybeSingle();

        if (grp) {
          const students = await fetchAllRows(() =>
            supabase
              .from('students')
              .select('users!inner(telegram_id, organization_id)')
              .eq('group_id', grp.id)
              .eq('users.organization_id', sender.organization_id)
              .not('users.telegram_id', 'is', null)
              .order('id', { ascending: true })
          );
          users = students.map((s) => ({ telegram_id: s.users?.telegram_id })).filter((u) => u.telegram_id);
        }
      }

      const senderTgId = ctx.from.id.toString();
      const recipientIds = [...new Set(users.map((u) => String(u.telegram_id)).filter((id) => id && id !== senderTgId))];

      let count = 0;
      for (const recipientTgId of recipientIds) {
        try {
          await ctx.telegram.copyMessage(recipientTgId, ctx.chat.id, ctx.message.message_id);
          count++;
        } catch (sendErr) {
          // Foydalanuvchi botni bloklagan bo'lishi mumkin
        }
        await sleep(40);
      }

      await ctx.reply(
        `Xabar ${count} ta foydalanuvchiga muvaffaqiyatli yuborildi!`,
        getMenuKeyboard(sender.role)
      );
      return;
    }

    return next();
  } catch (err) {
    console.error('Message handler error:', err);
    return next();
  }
});

// --- STUDENT VIEWS ---

bot.hears('📅 Mening davomatim', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user) return ctx.reply("Siz tizimga kirmagansiz. /start orqali raqamingizni yuboring.");

    const student = await getActiveStudentRecord(user.id);
    if (!student) return ctx.reply("Siz tinglovchilar ro'yxatida yo'qsiz.");

    const attendances = await fetchAllRows(() =>
      supabase
        .from('attendance')
        .select('status, created_at, lessons(lesson_date, title)')
        .eq('student_id', student.id)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
    );

    if (!attendances || attendances.length === 0) {
      return ctx.reply("Sizda hali davomat ma'lumotlari yo'q.");
    }

    let present = 0;
    let absent = 0;
    let excused = 0;
    let late = 0;

    attendances.forEach((a) => {
      if (a.status === 'present') present++;
      else if (a.status === 'absent' || a.status === 'unexcused') absent++;
      else if (a.status === 'late') late++;
      else if (a.status === 'excused') excused++;
    });

    const total = attendances.length;
    const missedPct = total > 0 ? Math.round((absent / total) * 100) : 0;

    let warning = '';
    if (missedPct >= 20) {
      warning = `\n\n🚨 <b>QIZIL ZONA:</b> Siz darslarning ${missedPct}% qismini qoldirgansiz! Agar qoldirish davom etsa, sertifikat berilmasligi mumkin.`;
    } else if (missedPct >= 10) {
      warning = `\n\n⚠️ <b>DIQQAT:</b> Siz darslarning ${missedPct}% qismini qoldirgansiz. Iltimos, darslarni qoldirmang.`;
    }

    let text = `👤 <b>${escapeHtml(user.full_name)}</b>\n📊 <b>Sizning umumiy davomat statistikangiz:</b>\n\n`;
    text += `🔹 Jami o'tilgan darslar: <b>${total} ta</b>\n`;
    text += `✅ Kelgan: <b>${present} ta</b>\n`;
    text += `❌ Kelmagan (sababsiz): <b>${absent} ta</b>\n`;
    if (excused > 0) text += `📄 Sababli: <b>${excused} ta</b>\n`;
    if (late > 0) text += `⏰ Kech qolgan: <b>${late} ta</b>\n`;

    text += warning;
    text += `\n\n<i>Oxirgi 3 ta dars natijasi:</i>\n`;

    const sortedRecent = [...attendances].sort((a, b) =>
      String(b.lessons?.lesson_date || b.created_at || '').localeCompare(
        String(a.lessons?.lesson_date || a.created_at || '')
      )
    );

    sortedRecent.slice(0, 3).forEach((a) => {
      let statusText = "Noma'lum";
      if (a.status === 'present') statusText = '✅ Keldi';
      else if (a.status === 'absent' || a.status === 'unexcused') statusText = '❌ Kelmadi';
      else if (a.status === 'late') statusText = '⏰ Kech qoldi';
      else if (a.status === 'excused') statusText = '📄 Sababli';
      text += `🗓 ${escapeHtml(a.lessons?.lesson_date || '')} - ${statusText}\n`;
    });

    await ctx.replyWithHTML(text);
  } catch (err) {
    console.error('Mening davomatim error:', err);
    await ctx.reply('Davomatni yuklashda xatolik yuz berdi.').catch(() => {});
  }
});

bot.hears('📅 Dars jadvali', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user) return ctx.reply('Siz tizimga kirmagansiz.');

    const student = await getActiveStudentRecord(user.id);
    if (!student) return ctx.reply('Guruh topilmadi.');

    const tz = getTashkentTime();
    const todayStr = tz.dateStr;
    const tomorrowStr = shiftDateStr(todayStr, 1);
    const currentHourStr = `${String(tz.hour).padStart(2, '0')}:${String(tz.minute).padStart(2, '0')}`;

    let { data: lessonsDataRaw, error: lesErr } = await supabase
      .from('lessons')
      .select('title, lesson_date, start_time, end_time, status')
      .eq('group_id', student.group_id)
      .gte('lesson_date', todayStr)
      .order('lesson_date', { ascending: true })
      .order('start_time', { ascending: true })
      .limit(15);
    if (lesErr && lesErr.code === '42703') {
      const fb = await supabase
        .from('lessons')
        .select('title, lesson_date, start_time, end_time')
        .eq('group_id', student.group_id)
        .gte('lesson_date', todayStr)
        .order('lesson_date', { ascending: true })
        .order('start_time', { ascending: true })
        .limit(7);
      lessonsDataRaw = fb.data;
      lesErr = fb.error;
    }
    if (lesErr) throw lesErr;

    const lessonsData = (lessonsDataRaw || []).filter((l) => !isLessonCancelledOrNotHeld(l)).slice(0, 7);

    if (!lessonsData || lessonsData.length === 0) {
      return ctx.reply('Sizning guruhingiz uchun hali dars jadvali kiritilmagan.');
    }

    const { data: schedules } = await supabase.from('schedules').select('*').eq('group_id', student.group_id);

    let text = '📅 <b>Guruhning keyingi darslari:</b>\n\n';
    lessonsData.forEach((s) => {
      const dayOfWeek = getIsoDayOfWeek(s.lesson_date);
      const sch = schedules?.find((x) => x.day_of_week === dayOfWeek);
      const rawStart = s.start_time || sch?.start_time;
      const rawEnd = s.end_time || sch?.end_time;
      const startTime = rawStart ? String(rawStart).substring(0, 5) : '--:--';
      const endTime = rawEnd ? String(rawEnd).substring(0, 5) : '--:--';

      let icon = '🔹';
      let dateStr = s.lesson_date;

      if (s.lesson_date === todayStr) {
        if (endTime !== '--:--' && currentHourStr > endTime) {
          icon = '✔️';
          dateStr = 'Bugun (Tugadi)';
        } else if (startTime !== '--:--' && endTime !== '--:--' && currentHourStr >= startTime && currentHourStr <= endTime) {
          icon = '🔄';
          dateStr = 'Bugun (Ketyapti)';
        } else {
          icon = '📌';
          dateStr = 'Bugun';
        }
      } else if (s.lesson_date === tomorrowStr) {
        icon = '🔜';
        dateStr = 'Ertaga';
      }

      text += `${icon} <b>${escapeHtml(dateStr)}, soat ${escapeHtml(startTime)}</b> — <i>${escapeHtml(s.title || 'Mavzusiz')}</i>\n`;
    });

    const kb = Markup.inlineKeyboard([
      [Markup.button.callback("📖 O'tilgan mavzular arxivi", 'past_topics')],
    ]);

    await ctx.replyWithHTML(text, kb);
  } catch (err) {
    console.error('Dars jadvali error:', err);
    await ctx.reply('Dars jadvalini yuklashda xatolik yuz berdi.').catch(() => {});
  }
});

bot.action('past_topics', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user) return ctx.answerCbQuery('Topilmadi', { show_alert: true });

    const student = await getActiveStudentRecord(user.id);
    if (!student) return ctx.answerCbQuery('Guruh topilmadi', { show_alert: true });

    const todayStr = getTashkentTime().dateStr;

    let { data: pastLessonsRaw, error: pastErr } = await supabase
      .from('lessons')
      .select('title, lesson_date, status')
      .eq('group_id', student.group_id)
      .lt('lesson_date', todayStr)
      .order('lesson_date', { ascending: false })
      .limit(10);
    if (pastErr && pastErr.code === '42703') {
      const fb = await supabase
        .from('lessons')
        .select('title, lesson_date')
        .eq('group_id', student.group_id)
        .lt('lesson_date', todayStr)
        .order('lesson_date', { ascending: false })
        .limit(5);
      pastLessonsRaw = fb.data;
      pastErr = fb.error;
    }
    if (pastErr) throw pastErr;

    const pastLessons = (pastLessonsRaw || []).filter((l) => !isLessonCancelledOrNotHeld(l)).slice(0, 5);

    if (!pastLessons || pastLessons.length === 0) {
      return ctx.answerCbQuery("Hali o'tilgan darslar yo'q.", { show_alert: true });
    }

    let text = "📖 <b>Oxirgi o'tilgan mavzular:</b>\n\n";
    pastLessons.forEach((l) => {
      text += `✅ <b>${escapeHtml(l.lesson_date)}:</b> ${escapeHtml(l.title || 'Mavzusiz')}\n`;
    });

    const kb = Markup.inlineKeyboard([
      [Markup.button.callback('⬅️ Ortga (Dars jadvali)', 'show_schedule')],
    ]);

    await ctx.editMessageText(text, { parse_mode: 'HTML', ...kb }).catch(() => {});
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('past_topics error:', err);
    await ctx.answerCbQuery('Xatolik yuz berdi.').catch(() => {});
  }
});

bot.action('show_schedule', async (ctx) => {
  try {
    await ctx.deleteMessage().catch(() => {});
    await ctx.reply('Pastki menyudan 📅 Dars jadvali tugmasini bosing.');
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('show_schedule error:', err);
  }
});

bot.hears('🏆 Oylik reyting', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user) return ctx.reply('Siz tizimga kirmagansiz.');

    const student = await getActiveStudentRecord(user.id);
    if (!student) return ctx.reply('Guruh topilmadi.');

    const { start, end } = getMonthDateRange(getTashkentTime().dateStr);

    const attendances = await fetchAllRows(() =>
      supabase
        .from('attendance')
        .select('student_id, status, lessons!inner(lesson_date), students!inner(group_id, status, users(full_name))')
        .eq('status', 'present')
        .eq('students.group_id', student.group_id)
        .eq('students.status', 'active')
        .gte('lessons.lesson_date', start)
        .lte('lessons.lesson_date', end)
        .order('id', { ascending: true })
    );

    if (!attendances || attendances.length === 0) {
      return ctx.reply("Bu oyda guruh bo'yicha yetarli ma'lumot yo'q.");
    }

    const counts = {};
    const names = {};
    attendances.forEach((a) => {
      if (!counts[a.student_id]) {
        counts[a.student_id] = 0;
        names[a.student_id] = a.students?.users?.full_name || "Noma'lum";
      }
      counts[a.student_id]++;
    });

    const sorted = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    let text = `🏆 <b>Bu oydagi eng faol o'quvchilar:</b>\n\n`;
    const medals = ['🥇', '🥈', '🥉'];
    for (let i = 0; i < Math.min(3, sorted.length); i++) {
      text += `${medals[i]} ${escapeHtml(names[sorted[i]])}: ${counts[sorted[i]]} marta kelgan\n`;
    }

    await ctx.replyWithHTML(text);
  } catch (err) {
    console.error('Oylik reyting error:', err);
    await ctx.reply('Reytingni hisoblashda xatolik yuz berdi.').catch(() => {});
  }
});

// --- CRON JOBS (Asia/Tashkent) ---

// Daily Report to Admins/Directors at 13:00
cron.schedule('0 13 * * *', async () => {
  try {
    const todayStr = getTashkentTime().dateStr;

    let { data: rawLessons, error: lErr } = await supabase
      .from('lessons')
      .select('id, group_id, status, groups!inner(organization_id)')
      .eq('lesson_date', todayStr);
    if (lErr && lErr.code === '42703') {
      const fb = await supabase
        .from('lessons')
        .select('id, group_id, groups!inner(organization_id)')
        .eq('lesson_date', todayStr);
      rawLessons = fb.data;
      lErr = fb.error;
    }
    if (lErr) throw lErr;
    const lessons = (rawLessons || []).filter((les) => !isLessonCancelledOrNotHeld(les));
    if (lessons.length === 0) return;

    const attendance = await fetchAllRows(() =>
      supabase
        .from('attendance')
        .select('lesson_id, status, lessons!inner(lesson_date)')
        .eq('lessons.lesson_date', todayStr)
        .order('id', { ascending: true })
    );

    const orgStats = new Map();
    for (const les of lessons) {
      const orgId = les.groups?.organization_id;
      if (!orgId) continue;
      if (!orgStats.has(orgId)) {
        orgStats.set(orgId, { groupIds: new Set(), lessonIds: new Set(), present: 0, absent: 0 });
      }
      const stat = orgStats.get(orgId);
      stat.groupIds.add(les.group_id);
      stat.lessonIds.add(les.id);
    }

    for (const a of attendance) {
      for (const stat of orgStats.values()) {
        if (stat.lessonIds.has(a.lesson_id)) {
          if (a.status === 'present' || a.status === 'late') stat.present++;
          else stat.absent++;
          break;
        }
      }
    }

    const { data: admins } = await supabase
      .from('users')
      .select('telegram_id, organization_id')
      .in('role', ['sysadmin', 'admin', 'academic', 'director'])
      .not('telegram_id', 'is', null);

    if (!admins || admins.length === 0) return;

    for (const a of admins) {
      const stat = orgStats.get(a.organization_id);
      if (!stat) continue;
      const reportText = `📊 <b>Kunlik Hisobot (${escapeHtml(todayStr)})</b>\n\nBugun ${stat.groupIds.size} ta guruhda dars bo'ldi.\n🟢 Kelganlar: ${stat.present} kishi\n🔴 Kelmaganlar: ${stat.absent} kishi`;
      try {
        await bot.telegram.sendMessage(a.telegram_id, reportText, { parse_mode: 'HTML' });
      } catch (e) {}
      await sleep(40);
    }
  } catch (err) {
    console.error('Daily 13:00 report cron error:', err);
  }
}, { timezone: 'Asia/Tashkent' });

// Evening Management Summary at 18:15 (Asia/Tashkent)
cron.schedule('15 18 * * *', async () => {
  try {
    const todayStr = getTashkentTime().dateStr;

    let { data: rawLessons, error: lErr } = await supabase
      .from('lessons')
      .select('id, group_id, title, status, groups!inner(organization_id, name, status)')
      .eq('lesson_date', todayStr)
      .neq('groups.status', 'archived');
    if (lErr && lErr.code === '42703') {
      const fb = await supabase
        .from('lessons')
        .select('id, group_id, title, groups!inner(organization_id, name, status)')
        .eq('lesson_date', todayStr)
        .neq('groups.status', 'archived');
      rawLessons = fb.data;
      lErr = fb.error;
    }
    if (lErr) throw lErr;
    const allLessons = rawLessons || [];
    if (allLessons.length === 0) return;

    const attendance = await fetchAllRows(() =>
      supabase
        .from('attendance')
        .select('lesson_id, status, lessons!inner(lesson_date)')
        .eq('lessons.lesson_date', todayStr)
        .order('id', { ascending: true })
    );

    const attendedLessonIds = new Set(attendance.map((a) => a.lesson_id).filter(Boolean));
    const orgStats = new Map();

    for (const les of allLessons) {
      const orgId = les.groups?.organization_id;
      if (!orgId) continue;
      if (!orgStats.has(orgId)) {
        orgStats.set(orgId, {
          activeCount: 0,
          cancelledCount: 0,
          attendedCount: 0,
          missingGroups: new Set(),
          lessonIds: new Set(),
          present: 0,
          absent: 0,
        });
      }
      const stat = orgStats.get(orgId);
      if (isLessonCancelledOrNotHeld(les)) {
        stat.cancelledCount++;
      } else {
        stat.activeCount++;
        stat.lessonIds.add(les.id);
        if (attendedLessonIds.has(les.id)) {
          stat.attendedCount++;
        } else if (les.groups?.name) {
          stat.missingGroups.add(les.groups.name);
        }
      }
    }

    for (const a of attendance) {
      for (const stat of orgStats.values()) {
        if (stat.lessonIds.has(a.lesson_id)) {
          if (a.status === 'present' || a.status === 'late') stat.present++;
          else stat.absent++;
          break;
        }
      }
    }

    const { data: managers } = await supabase
      .from('users')
      .select('telegram_id, organization_id')
      .in('role', ['sysadmin', 'admin', 'academic', 'director'])
      .not('telegram_id', 'is', null);

    if (!managers || managers.length === 0) return;

    for (const m of managers) {
      const stat = orgStats.get(m.organization_id);
      if (!stat) continue;
      const missingList = Array.from(stat.missingGroups).slice(0, 8);
      const missingText = missingList.length > 0
        ? `\n⚠️ <b>Davomat olinmagan guruhlar:</b> ${missingList.map(escapeHtml).join(', ')}${stat.missingGroups.size > 8 ? '...' : ''}`
        : '\n✅ Barcha faol darslarda davomat olingan.';

      const summaryText =
        `📈 <b>Kechki Svodka (${escapeHtml(formatUzDayMonth(todayStr))})</b>\n\n` +
        `📚 Faol darslar: <b>${stat.activeCount}</b> ta (Davomat olindi: <b>${stat.attendedCount}</b> ta)\n` +
        `🚫 Bekor qilingan / O'tkazilmagan: <b>${stat.cancelledCount}</b> ta\n` +
        `🟢 Kelganlar: <b>${stat.present}</b> | 🔴 Kelmaganlar: <b>${stat.absent}</b>` +
        missingText;

      try {
        await bot.telegram.sendMessage(m.telegram_id, summaryText, { parse_mode: 'HTML' });
      } catch (e) {}
      await sleep(40);
    }
  } catch (err) {
    console.error('Evening 18:15 summary cron error:', err);
  }
}, { timezone: 'Asia/Tashkent' });

// End of Month Top Student Announcement (Runs daily at 18:00, triggers on last day in Tashkent TZ)
cron.schedule('0 18 * * *', async () => {
  try {
    const todayStr = getTashkentTime().dateStr;
    const tomorrowStr = shiftDateStr(todayStr, 1);
    if (!tomorrowStr.endsWith('-01')) return;

    const { start, end } = getMonthDateRange(todayStr);

    const studentsInfo = await fetchAllRows(() =>
      supabase
        .from('students')
        .select('id, group_id, status, users(full_name, telegram_id), groups!inner(status)')
        .eq('status', 'active')
        .neq('groups.status', 'archived')
        .order('id', { ascending: true })
    );
    if (!studentsInfo || studentsInfo.length === 0) return;

    const attendances = await fetchAllRows(() =>
      supabase
        .from('attendance')
        .select('student_id, status, lessons!inner(lesson_date)')
        .eq('status', 'present')
        .gte('lessons.lesson_date', start)
        .lte('lessons.lesson_date', end)
        .order('id', { ascending: true })
    );
    if (!attendances || attendances.length === 0) return;

    const studentMap = new Map();
    const studentsByGroup = new Map();
    for (const st of studentsInfo) {
      studentMap.set(st.id, st);
      if (!studentsByGroup.has(st.group_id)) studentsByGroup.set(st.group_id, []);
      studentsByGroup.get(st.group_id).push(st);
    }

    const groupScores = new Map();
    for (const a of attendances) {
      const st = studentMap.get(a.student_id);
      if (!st) continue;
      if (!groupScores.has(st.group_id)) groupScores.set(st.group_id, new Map());
      const scoreMap = groupScores.get(st.group_id);
      scoreMap.set(a.student_id, (scoreMap.get(a.student_id) || 0) + 1);
    }

    for (const [groupId, scoreMap] of groupScores.entries()) {
      const sorted = [...scoreMap.entries()].sort((a, b) => b[1] - a[1]);
      if (sorted.length === 0) continue;

      const [topStudentId, topCount] = sorted[0];
      const topStInfo = studentMap.get(topStudentId);
      const topName = topStInfo?.users?.full_name;
      if (!topName) continue;

      const text = `🏆 <b>OY YAKUNI!</b>\n\nBu oyda guruhimizning eng faol o'quvchisi:\n🥇 <b>${escapeHtml(topName)}</b> (${topCount} marta darsga qatnashdi!)\n\nTabriklaymiz! 🎉`;

      const recipients = studentsByGroup.get(groupId) || [];
      for (const gs of recipients) {
        if (gs.users?.telegram_id) {
          try {
            await bot.telegram.sendMessage(gs.users.telegram_id, text, { parse_mode: 'HTML' });
          } catch (e) {}
          await sleep(40);
        }
      }
    }
  } catch (err) {
    console.error('End of month top student cron error:', err);
  }
}, { timezone: 'Asia/Tashkent' });

// Absence Warnings (Runs daily at 18:30 in Tashkent TZ)
cron.schedule('30 18 * * *', async () => {
  try {
    const todayStr = getTashkentTime().dateStr;

    let { data: rawTodayLessons, error: lErr } = await supabase
      .from('lessons')
      .select('id, status')
      .eq('lesson_date', todayStr);
    if (lErr && lErr.code === '42703') {
      const fb = await supabase
        .from('lessons')
        .select('id')
        .eq('lesson_date', todayStr);
      rawTodayLessons = fb.data;
      lErr = fb.error;
    }
    if (lErr) throw lErr;
    const todayLessons = (rawTodayLessons || []).filter((l) => !isLessonCancelledOrNotHeld(l));
    if (todayLessons.length === 0) return;

    const todayAbsences = await fetchAllRows(() =>
      supabase
        .from('attendance')
        .select('student_id, lessons!inner(lesson_date)')
        .eq('lessons.lesson_date', todayStr)
        .in('status', ['absent', 'unexcused', 'late'])
        .order('id', { ascending: true })
    );
    if (!todayAbsences || todayAbsences.length === 0) return;

    const affectedStudentIds = [...new Set(todayAbsences.map((a) => a.student_id))];

    for (const stId of affectedStudentIds) {
      try {
        const { data: stInfo } = await supabase
          .from('students')
          .select('id, status, group_id, users(full_name, telegram_id), groups(id, status, education_type)')
          .eq('id', stId)
          .maybeSingle();

        if (!stInfo || stInfo.status !== 'active' || stInfo.groups?.status === 'archived' || !stInfo.users?.telegram_id) {
          continue;
        }

        const fetchAllAbsSafe = async () => {
          try {
            return await fetchAllRows(() =>
              supabase
                .from('attendance')
                .select('id, status, late_hours, lessons!inner(lesson_date, start_time, end_time, group_id, status, para_count, cancelled_paras)')
                .eq('student_id', stId)
                .eq('lessons.group_id', stInfo.group_id)
                .lte('lessons.lesson_date', todayStr)
                .in('status', ['absent', 'unexcused', 'late'])
                .order('id', { ascending: true })
            );
          } catch (absErr) {
            if (absErr?.code === '42703') {
              return await fetchAllRows(() =>
                supabase
                  .from('attendance')
                  .select('id, status, late_hours, lessons!inner(lesson_date, start_time, end_time, group_id)')
                  .eq('student_id', stId)
                  .eq('lessons.group_id', stInfo.group_id)
                  .lte('lessons.lesson_date', todayStr)
                  .in('status', ['absent', 'unexcused', 'late'])
                  .order('id', { ascending: true })
              );
            }
            throw absErr;
          }
        };

        const allAbs = await fetchAllAbsSafe();

        let totalHoursBeforeToday = 0;
        let totalHoursIncludingToday = 0;

        for (const record of allAbs) {
          if (isLessonCancelledOrNotHeld(record.lessons)) continue;
          const isToday = record.lessons?.lesson_date === todayStr;
          let hours = 0;
          if (record.status === 'absent' || record.status === 'unexcused') {
            hours = calculateAcademicHours(
              record.lessons?.start_time,
              record.lessons?.end_time,
              6,
              record.lessons?.para_count ?? null,
              record.lessons?.cancelled_paras ?? 0
            );
          } else if (record.status === 'late') {
            hours = Math.max(0, Number(record.late_hours) || 0);
          }

          totalHoursIncludingToday += hours;
          if (!isToday) {
            totalHoursBeforeToday += hours;
          }
        }

        const eduType = stInfo.groups?.education_type || 'qayta_tayyorlov';
        const isMalaka = eduType === 'malaka_oshirish';
        const limit = isMalaka ? 18 : 36;
        const thresholds = isMalaka ? [18, 16, 12, 8, 4] : [36, 24, 12];

        const thresholdCrossed =
          thresholds.find((t) => totalHoursBeforeToday < t && totalHoursIncludingToday >= t) || 0;

        if (thresholdCrossed > 0) {
          const safeName = escapeHtml(stInfo.users.full_name || 'Tinglovchi');
          const total = totalHoursIncludingToday;
          const remaining = Math.max(0, limit - total);
          let text = '';

          if (isMalaka) {
            if (thresholdCrossed >= 18) {
              text = `❌ <b>CHETLASHTIRISH XAVFI:</b> Hurmatli ${safeName}, siz <b>${total} soat</b> sababsiz dars qoldirdingiz! Malaka oshirish kursi nizomiga muvofiq, chetlashtirishga tavsiya etilasiz.`;
            } else if (thresholdCrossed === 16) {
              text = `🚨 <b>Oxirgi Ogohlantirish:</b> Hurmatli ${safeName}, siz <b>${total} soat</b> dars qoldirdingiz. Chetlashtirish limitigacha atigi <b>${remaining} soat</b> qoldi!`;
            } else if (thresholdCrossed === 12) {
              text = `🔴 <b>Jiddiy Ogohlantirish:</b> Hurmatli ${safeName}, siz <b>${total} soat</b> dars qoldirdingiz. Faqat <b>${remaining} soat</b> qoldi!`;
            } else if (thresholdCrossed === 8) {
              text = `🚨 <b>Qat'iy Ogohlantirish:</b> Hurmatli ${safeName}, siz <b>${total} soat</b> dars qoldirdingiz. Agar yana <b>${remaining} soat</b> qoldirsangiz, chetlashtirilasiz!`;
            } else {
              text = `⚠️ <b>Ogohlantirish:</b> Hurmatli ${safeName}, siz <b>${total} soat</b> dars qoldirdingiz. Malaka oshirish kursida 18 soat dars qoldirilganda tinglovchilar safidan chetlashtiriladi.`;
            }
          } else {
            if (thresholdCrossed >= 36) {
              text = `❌ <b>CHETLASHTIRISH XAVFI:</b> Hurmatli ${safeName}, siz jami <b>${total} soat</b> sababsiz dars qoldirdingiz! Qayta tayyorlash kursi nizomiga muvofiq, siz tinglovchilar safidan chetlashtirishga tavsiya etilasiz.`;
            } else if (thresholdCrossed === 24) {
              text = `🚨 <b>Qat'iy Ogohlantirish:</b> Hurmatli ${safeName}, siz jami <b>${total} soat</b> dars qoldirdingiz. Agar yana <b>${remaining} soat</b> dars qoldirsangiz, nizomga asosan kursdan chetlashtirilasiz!`;
            } else {
              text = `⚠️ <b>Ogohlantirish:</b> Hurmatli ${safeName}, siz jami <b>${total} soat</b> dars qoldirdingiz. Eslatib o'tamiz, qayta tayyorlash kurslarida 36 soat dars qoldirilganda tinglovchilar safidan chetlashtiriladi.`;
            }
          }

          await bot.telegram.sendMessage(stInfo.users.telegram_id, text, { parse_mode: 'HTML' });
          await sleep(40);
        }
      } catch (stErr) {
        console.error('Absence warning error for student', stId, stErr?.message || stErr);
      }
    }
  } catch (err) {
    console.error('Absence warning cron error:', err);
  }
}, { timezone: 'Asia/Tashkent' });

// Daily Reminder at 15:00 for tomorrow's lessons (Tashkent TZ)
cron.schedule('0 15 * * *', async () => {
  try {
    const tomorrowStr = shiftDateStr(getTashkentTime().dateStr, 1);

    let { data: rawLessons, error: lErr } = await supabase
      .from('lessons')
      .select('title, group_id, status, groups!inner(status)')
      .eq('lesson_date', tomorrowStr)
      .neq('groups.status', 'archived');
    if (lErr && lErr.code === '42703') {
      const fb = await supabase
        .from('lessons')
        .select('title, group_id, groups!inner(status)')
        .eq('lesson_date', tomorrowStr)
        .neq('groups.status', 'archived');
      rawLessons = fb.data;
      lErr = fb.error;
    }
    if (lErr) throw lErr;
    const lessons = (rawLessons || []).filter((l) => !isLessonCancelledOrNotHeld(l));
    if (lessons.length === 0) return;

    for (const lesson of lessons) {
      const students = await fetchAllRows(() =>
        supabase
          .from('students')
          .select('users!inner(telegram_id)')
          .eq('group_id', lesson.group_id)
          .eq('status', 'active')
          .not('users.telegram_id', 'is', null)
          .order('id', { ascending: true })
      );

      const recipientIds = [...new Set(students.map((s) => s.users?.telegram_id).filter(Boolean))];
      const msg = `🔔 <b>Eslatma:</b> Ertaga (${escapeHtml(tomorrowStr)}) sizda dars bor: <i>${escapeHtml(lesson.title || 'Mavzusiz')}</i>`;

      for (const tgId of recipientIds) {
        try {
          await bot.telegram.sendMessage(tgId, msg, { parse_mode: 'HTML' });
        } catch (e) {}
        await sleep(40);
      }
    }
  } catch (err) {
    console.error('Tomorrow 15:00 reminder cron error:', err);
  }
}, { timezone: 'Asia/Tashkent' });

// --- NAZORATCHI / TEACHER FEATURES (Telegram Bot) ---

bot.hears('📅 Mening darslarim', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || user.role !== 'nazoratchi') {
      return ctx.reply("Siz nazoratchi roliga ega emassiz.");
    }

    const tz = getTashkentTime();
    const dayOfWeek = tz.dayOfWeek;
    const todayStr = tz.dateStr;

    const { data: groups, error: gErr } = await supabase
      .from('groups')
      .select('id, name, course_name')
      .neq('status', 'archived')
      .eq('nazoratchi_id', user.id);
    if (gErr) throw gErr;
    if (!groups || groups.length === 0) return ctx.reply('Sizga biriktirilgan faol guruhlar topilmadi.');

    const groupIds = groups.map((g) => g.id);

    const fetchTodayLessonsSafe = async () => {
      const resExt = await supabase
        .from('lessons')
        .select('id, group_id, title, schedule_id, start_time, end_time, teacher_id, subject_id, lesson_type, status, para_count, cancelled_paras, groups(name)')
        .eq('lesson_date', todayStr)
        .in('group_id', groupIds)
        .order('start_time', { ascending: true });
      if (resExt.error && resExt.error.code === '42703') {
        return await supabase
          .from('lessons')
          .select('id, group_id, title, schedule_id, start_time, end_time, teacher_id, subject_id, lesson_type, groups(name)')
          .eq('lesson_date', todayStr)
          .in('group_id', groupIds)
          .order('start_time', { ascending: true });
      }
      return resExt;
    };

    const [{ data: todayLessonsData }, { data: schedulesData }] = await Promise.all([
      fetchTodayLessonsSafe(),
      supabase
        .from('schedules')
        .select('*, groups(id, name, course_name)')
        .in('group_id', groupIds)
        .eq('day_of_week', dayOfWeek)
        .order('start_time', { ascending: true }),
    ]);

    const todayLessons = todayLessonsData || [];
    const schedules = schedulesData || [];
    const options = [];
    const existingScheduleIds = new Set();

    for (const les of todayLessons) {
      if (les.schedule_id) {
        existingScheduleIds.add(les.schedule_id);
      }
      if (isLessonCancelledOrNotHeld(les)) continue;

      const timeSuffix = les.start_time && les.end_time
        ? ` (${String(les.start_time).slice(0, 5)}-${String(les.end_time).slice(0, 5)})`
        : '';
      options.push({
        type: 'existing',
        lessonId: les.id,
        groupId: les.group_id,
        startTime: les.start_time || null,
        endTime: les.end_time || null,
        teacherId: les.teacher_id || null,
        subjectId: les.subject_id || null,
        paraCount: les.para_count ?? null,
        title: les.title || `${les.groups?.name || 'Dars'}${timeSuffix}`,
        displayName: `🏫 ${les.groups?.name || 'Guruh'}: ${les.title || timeSuffix.trim() || 'Dars'}`,
      });
    }

    for (const sch of schedules) {
      if (existingScheduleIds.has(sch.id)) continue;

      let hasOverlap = false;
      for (const les of todayLessons) {
        if (isLessonCancelledOrNotHeld(les)) continue;
        if (les.group_id === sch.group_id && les.start_time && les.end_time) {
          if (les.start_time < sch.end_time && sch.start_time < les.end_time) {
            hasOverlap = true;
            break;
          }
        }
      }
      if (hasOverlap) continue;

      const startHm = String(sch.start_time || '').substring(0, 5);
      const endHm = String(sch.end_time || '').substring(0, 5);
      const title = `${sch.groups?.course_name || sch.groups?.name || 'Dars'} (${startHm} - ${endHm})`;

      options.push({
        type: 'schedule',
        scheduleId: sch.id,
        groupId: sch.group_id,
        startTime: sch.start_time,
        endTime: sch.end_time,
        teacherId: sch.teacher_id || null,
        subjectId: sch.subject_id || null,
        lessonType: sch.lesson_type || 'practice',
        paraCount: sch.para_count ?? null,
        title,
        displayName: `🏫 ${sch.groups?.name || 'Guruh'} (${startHm}-${endHm})`,
      });
    }

    if (options.length === 0) {
      return ctx.reply('Bugun guruhlaringizda darslar rejalashtirilmagan.');
    }

    ctx.session.todayLessons = options;

    const buttons = [];
    options.forEach((opt, idx) => {
      buttons.push([Markup.button.callback(opt.displayName, `start_lesson_opt:${idx}`)]);
      buttons.push([
        Markup.button.callback('🚫 Bekor qilindi', `cancel_lesson_opt:${idx}:cancelled`),
        Markup.button.callback("❌ O'tkazilmadi", `cancel_lesson_opt:${idx}:not_held`),
      ]);
    });

    await ctx.reply(
      "Bugungi darslaringiz. Davomatni boshlash uchun darsni tanlang yoki o'qituvchi kelmasa holatini belgilang:",
      Markup.inlineKeyboard(buttons)
    );
  } catch (e) {
    console.error('Mening darslarim error:', e);
    await ctx.reply('Xatolik yuz berdi.').catch(() => {});
  }
});

bot.action(/cancel_lesson_opt:(\d+):(cancelled|not_held)/, async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user) return ctx.answerCbQuery("Tizimga kiring.", { show_alert: true });

    const idx = parseInt(ctx.match[1], 10);
    const nextStatus = ctx.match[2];
    const options = ctx.session.todayLessons;
    if (!options || !options[idx]) {
      return ctx.answerCbQuery("Dars topilmadi, iltimos 📅 Mening darslarim ni qayta oching.", { show_alert: true });
    }

    const opt = options[idx];
    const { data: grp, error: gErr } = await supabase
      .from('groups')
      .select('id, organization_id, nazoratchi_id, monitor_id')
      .eq('id', opt.groupId)
      .maybeSingle();

    if (gErr || !canManageGroupAttendance(user, grp)) {
      return ctx.answerCbQuery("Sizda bu guruh darsi holatini o'zgartirish huquqi yo'q.", { show_alert: true });
    }

    const todayStr = getTashkentTime().dateStr;
    let lessonId = opt.lessonId;
    if (opt.type === 'schedule' || !lessonId) {
      lessonId = await getOrCreateLessonForDate({
        groupId: opt.groupId,
        title: opt.title,
        scheduleId: opt.scheduleId || null,
        lessonDate: todayStr,
        startTime: opt.startTime || null,
        endTime: opt.endTime || null,
        teacherId: opt.teacherId || null,
        subjectId: opt.subjectId || null,
        lessonType: opt.lessonType || 'practice',
        paraCount: opt.paraCount ?? null,
        createdBy: user.id,
      });
    }

    const totalParas = Math.max(
      1,
      Math.round(calculateAcademicHours(opt.startTime, opt.endTime, 2, opt.paraCount, 0) / 2)
    );
    const reasonText = nextStatus === 'cancelled'
      ? 'Bot orqali bekor qilindi'
      : "Bot orqali o'tkazilmadi deb belgilandi";

    const { error: updErr } = await supabase
      .from('lessons')
      .update({
        status: nextStatus,
        cancelled_paras: totalParas,
        para_count: totalParas,
        status_reason: reasonText,
        status_updated_by: user.id,
        status_updated_at: new Date().toISOString(),
      })
      .eq('id', lessonId);

    if (updErr) {
      if (updErr.code === '42703') {
        await ctx.answerCbQuery("Bazadagi dars holati migratsiyasi hali bajarilmagan.", { show_alert: true });
        return;
      }
      throw updErr;
    }

    if (opt.teacherId && grp?.organization_id) {
      const { error: rpcErr } = await supabase.rpc('sync_lesson_workload_tx', {
        p_lesson_id: lessonId,
        p_org_id: grp.organization_id,
        p_teacher_id: opt.teacherId,
        p_subject_id: opt.subjectId || null,
        p_academic_year: getAcademicYearForDate(todayStr),
        p_expected_hours: 0,
        p_para_count: totalParas,
        p_reason: reasonText,
        p_performed_by: user.id,
      });
      if (rpcErr && rpcErr.code !== '42883' && rpcErr.code !== 'PGRST202') {
        console.warn('Bot sync_lesson_workload_tx warning:', rpcErr.message);
      }
    }

    const label = nextStatus === 'cancelled' ? '🚫 Bekor qilindi' : "❌ O'tkazilmadi";
    await ctx.answerCbQuery(`${label} saqlandi`);
    await ctx.reply(
      `${label}: <b>${escapeHtml(opt.title)}</b>\nO'qituvchi yuklamasidan ushbu dars uchun soat chegirilmaydi.`,
      { parse_mode: 'HTML' }
    );
  } catch (err) {
    console.error('cancel_lesson_opt error:', err);
    await ctx.answerCbQuery('Xatolik yuz berdi', { show_alert: true }).catch(() => {});
  }
});

bot.action(/start_lesson_opt:(\d+)/, async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user) return ctx.answerCbQuery("Tizimga kiring.", { show_alert: true });

    const idx = parseInt(ctx.match[1], 10);
    const options = ctx.session.todayLessons;
    if (!options || !options[idx]) {
      return ctx.answerCbQuery("Dars ma'lumotlari topilmadi, iltimos qaytadan darslar ro'yxatini oching.");
    }

    const opt = options[idx];
    const { data: grp, error: gErr } = await supabase
      .from('groups')
      .select('id, organization_id, nazoratchi_id, monitor_id')
      .eq('id', opt.groupId)
      .maybeSingle();
    if (gErr || !canManageGroupAttendance(user, grp)) {
      return ctx.answerCbQuery("Sizda bu guruh uchun davomat belgilash huquqi yo'q.", { show_alert: true });
    }

    let lessonId = opt.lessonId;
    if (opt.type === 'schedule') {
      const todayStr = getTashkentTime().dateStr;
      lessonId = await getOrCreateLessonForDate({
        groupId: opt.groupId,
        title: opt.title,
        scheduleId: opt.scheduleId,
        lessonDate: todayStr,
        startTime: opt.startTime,
        endTime: opt.endTime,
        teacherId: opt.teacherId,
        subjectId: opt.subjectId,
        lessonType: opt.lessonType || 'practice',
        paraCount: opt.paraCount ?? null,
        createdBy: user.id,
      });
    }

    await startAttendanceWizard(ctx, opt.groupId, lessonId, opt.title);
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('start_lesson_opt error:', err);
    await ctx.reply('Xatolik yuz berdi: ' + err.message).catch(() => {});
  }
});

bot.hears("📋 Guruhlarim ro'yxati", async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || user.role !== 'nazoratchi') return ctx.reply("Siz nazoratchi roliga ega emassiz.");

    const { data: groups, error: gErr } = await supabase
      .from('groups')
      .select('id, name, course_name')
      .neq('status', 'archived')
      .eq('nazoratchi_id', user.id)
      .order('name', { ascending: true });
    if (gErr) throw gErr;
    if (!groups || groups.length === 0) return ctx.reply('Sizga biriktirilgan faol guruhlar topilmadi.');

    ctx.session.myGroups = groups;

    const buttons = groups.map((g, idx) => [
      Markup.button.callback(`🏫 ${g.name}`, `select_group_adhoc:${idx}`),
    ]);

    await ctx.reply("Guruhlaringiz ro'yxati. Qo'shimcha dars boshlash uchun guruhni tanlang:", Markup.inlineKeyboard(buttons));
  } catch (e) {
    console.error('Guruhlarim error:', e);
    await ctx.reply('Xatolik yuz berdi.').catch(() => {});
  }
});

bot.action(/select_group_adhoc:(\d+)/, async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || user.role !== 'nazoratchi') {
      return ctx.answerCbQuery("Ruxsat yo'q.", { show_alert: true });
    }

    const idx = parseInt(ctx.match[1], 10);
    const groups = ctx.session.myGroups;
    if (!groups || !groups[idx]) {
      return ctx.answerCbQuery('Guruh topilmadi.');
    }

    const selected = groups[idx];
    const { data: grp } = await supabase
      .from('groups')
      .select('id, name, organization_id, nazoratchi_id, monitor_id')
      .eq('id', selected.id)
      .maybeSingle();
    if (!canManageGroupAttendance(user, grp)) {
      return ctx.answerCbQuery("Bu guruhga ruxsatingiz yo'q.", { show_alert: true });
    }

    ctx.session.awaitingAdhocTitle = { groupId: grp.id };

    await ctx.reply(
      `Siz <b>${escapeHtml(grp.name)}</b> guruhini tanladingiz.\n\nIltimos, dars mavzusini kiriting (masalan: Rangtasvir asoslari):`,
      { parse_mode: 'HTML' }
    );
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('select_group_adhoc error:', err);
    await ctx.reply('Xatolik: ' + err.message).catch(() => {});
  }
});

bot.hears('📊 Davomat hisobotlari', async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user || user.role !== 'nazoratchi') return ctx.reply("Siz nazoratchi roliga ega emassiz.");

    const { data: groups, error: gErr } = await supabase
      .from('groups')
      .select('id, name')
      .neq('status', 'archived')
      .eq('nazoratchi_id', user.id)
      .order('name', { ascending: true });
    if (gErr) throw gErr;
    if (!groups || groups.length === 0) return ctx.reply('Sizga biriktirilgan faol guruhlar topilmadi.');

    const groupStats = [];
    for (const g of groups) {
      const students = await fetchAllRows(() =>
        supabase.from('students').select('id').eq('group_id', g.id).order('id', { ascending: true })
      );
      const studentIds = students.map((s) => s.id);
      if (studentIds.length === 0) {
        groupStats.push(`🏫 <b>${escapeHtml(g.name)}</b>: O'quvchilar yo'q`);
        continue;
      }

      const [atts, lastLessonRes] = await Promise.all([
        fetchAllRows(() =>
          supabase
            .from('attendance')
            .select('status')
            .in('student_id', studentIds)
            .order('id', { ascending: true })
        ),
        supabase
          .from('lessons')
          .select('lesson_date')
          .eq('group_id', g.id)
          .order('lesson_date', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const lastLesson = lastLessonRes.data;
      const total = atts.length;
      const present = atts.filter((a) => a.status === 'present' || a.status === 'late').length;
      const pct = total > 0 ? Math.round((present / total) * 100) : 100;

      const dateStr = lastLesson?.lesson_date ? ` (oxirgi dars: ${formatUzDayMonth(lastLesson.lesson_date)})` : '';
      groupStats.push(`🏫 <b>${escapeHtml(g.name)}</b>: <b>${pct}%</b> davomat (${present}/${total})${dateStr}`);
    }

    await ctx.replyWithHTML(`📊 <b>Guruhlaringiz davomat foizlari:</b>\n\n` + groupStats.join('\n'));
  } catch (e) {
    console.error('Davomat hisobotlari error:', e);
    await ctx.reply('Xatolik yuz berdi.').catch(() => {});
  }
});

// --- ATTENDANCE WIZARD HANDLERS ---

bot.action(/wiz_page:(\d+)/, async (ctx) => {
  try {
    const wizard = ctx.session.attendanceWizard;
    if (!wizard) return ctx.answerCbQuery('Sessiya faol emas.');

    const totalPages = Math.max(1, Math.ceil(wizard.students.length / WIZARD_PAGE_SIZE));
    const reqPage = parseInt(ctx.match[1], 10);
    wizard.page = Math.max(0, Math.min(totalPages - 1, reqPage));
    await sendInteractiveWizardMenu(ctx, true);
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('wiz_page error:', err);
  }
});

bot.action('wiz_noop', async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
});

bot.action('wiz_mark_rest_present', async (ctx) => {
  try {
    const wizard = ctx.session.attendanceWizard;
    if (!wizard) return ctx.answerCbQuery('Sessiya faol emas.');

    wizard.students.forEach((s) => {
      if (!wizard.attendance[s.id]) {
        wizard.attendance[s.id] = { status: 'present', late_hours: 0 };
      }
    });

    await sendInteractiveWizardMenu(ctx, true);
    await ctx.answerCbQuery('Qolgan barcha tinglovchilar Kelgan qilindi');
  } catch (err) {
    console.error('wiz_mark_rest_present error:', err);
  }
});

bot.action(/wiz_edit_std:(\d+)/, async (ctx) => {
  try {
    const idx = parseInt(ctx.match[1], 10);
    const wizard = ctx.session.attendanceWizard;
    if (!wizard || !wizard.students[idx]) return ctx.answerCbQuery('Sessiya faol emas.');

    wizard.editingIdx = idx;
    const student = wizard.students[idx];

    const kb = Markup.inlineKeyboard([
      [Markup.button.callback('🟢 Bor (Kelgan)', 'wiz_status:present'), Markup.button.callback('🔵 Sababli', 'wiz_status:excused')],
      [Markup.button.callback("🔴 Yo'q (Sababsiz)", 'wiz_status:unexcused'), Markup.button.callback('🟡 Kechikdi', 'wiz_status:late')],
      [Markup.button.callback('⬅️ Orqaga', 'wiz_back')],
    ]);

    await ctx.editMessageText(`👤 <b>${escapeHtml(student.name)}</b> uchun holatni tanlang:`, { parse_mode: 'HTML', ...kb });
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('wiz_edit_std error:', err);
  }
});

bot.action(/wiz_status:(.+)/, async (ctx) => {
  try {
    const status = ctx.match[1];
    if (!['present', 'excused', 'unexcused', 'late'].includes(status)) {
      return ctx.answerCbQuery("Noto'g'ri holat.");
    }

    const wizard = ctx.session.attendanceWizard;
    if (!wizard || wizard.editingIdx === null || wizard.editingIdx === undefined || !wizard.students[wizard.editingIdx]) {
      return ctx.answerCbQuery('Sessiya faol emas.');
    }

    const student = wizard.students[wizard.editingIdx];

    if (status === 'late') {
      const kb = Markup.inlineKeyboard([
        [Markup.button.callback('1 soat', 'wiz_late:1'), Markup.button.callback('2 soat', 'wiz_late:2')],
        [Markup.button.callback('3 soat', 'wiz_late:3'), Markup.button.callback('4 soat', 'wiz_late:4')],
        [Markup.button.callback('5 soat', 'wiz_late:5'), Markup.button.callback('6 soat', 'wiz_late:6')],
        [Markup.button.callback('⬅️ Orqaga', 'wiz_back')],
      ]);
      await ctx.editMessageText(`👤 <b>${escapeHtml(student.name)}</b> necha soatga kechikdi?`, { parse_mode: 'HTML', ...kb });
    } else {
      wizard.attendance[student.id] = { status, late_hours: 0 };
      wizard.editingIdx = null;
      await sendInteractiveWizardMenu(ctx, true);
    }
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('wiz_status error:', err);
  }
});

bot.action(/wiz_late:(\d+)/, async (ctx) => {
  try {
    const hours = parseInt(ctx.match[1], 10);
    if (hours < 1 || hours > 6) return ctx.answerCbQuery("Noto'g'ri soat.");

    const wizard = ctx.session.attendanceWizard;
    if (!wizard || wizard.editingIdx === null || wizard.editingIdx === undefined || !wizard.students[wizard.editingIdx]) {
      return ctx.answerCbQuery('Sessiya faol emas.');
    }

    const student = wizard.students[wizard.editingIdx];
    wizard.attendance[student.id] = { status: 'late', late_hours: hours };
    wizard.editingIdx = null;

    await sendInteractiveWizardMenu(ctx, true);
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('wiz_late error:', err);
  }
});

bot.action('wiz_back', async (ctx) => {
  try {
    const wizard = ctx.session.attendanceWizard;
    if (!wizard) return ctx.answerCbQuery('Sessiya faol emas.');

    wizard.editingIdx = null;
    await sendInteractiveWizardMenu(ctx, true);
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('wiz_back error:', err);
  }
});

bot.action('wiz_cancel', async (ctx) => {
  try {
    ctx.session.attendanceWizard = null;
    await ctx.editMessageText("❌ Davomat bekor qilindi. Kiritilgan ma'lumotlar saqlanmadi.");
    await ctx.answerCbQuery();
  } catch (e) {
    console.error('wiz_cancel error:', e);
  }
});

bot.action('wiz_save', async (ctx) => {
  try {
    const wizard = ctx.session.attendanceWizard;
    if (!wizard) return ctx.answerCbQuery('Sessiya faol emas.');

    await saveAttendance(ctx);
  } catch (err) {
    console.error('wiz_save error:', err);
  }
});

bot.action(/wiz_start:(.+)/, async (ctx) => {
  try {
    const user = await getUserByTgId(ctx.from.id);
    if (!user) return ctx.answerCbQuery('Avval tizimga kiring.', { show_alert: true });

    const [scheduleId, explicitDate] = String(ctx.match[1]).split(':');
    const lessonDate = explicitDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDate)
      ? explicitDate
      : getTashkentTime().dateStr;

    const { data: sch, error } = await supabase
      .from('schedules')
      .select('*, groups(id, name, course_name, organization_id, nazoratchi_id, monitor_id)')
      .eq('id', scheduleId)
      .maybeSingle();

    if (error || !sch || !sch.groups) {
      return ctx.answerCbQuery('Dars jadvali topilmadi.', { show_alert: true });
    }

    if (!canManageGroupAttendance(user, sch.groups)) {
      return ctx.answerCbQuery("Sizda bu guruh uchun davomat belgilash huquqi yo'q.", { show_alert: true });
    }

    const startHm = String(sch.start_time || '').substring(0, 5);
    const endHm = String(sch.end_time || '').substring(0, 5);
    const title = `${sch.groups.course_name || sch.groups.name} (${startHm} - ${endHm})`;

    const lessonId = await getOrCreateLessonForDate({
      groupId: sch.group_id,
      title,
      scheduleId: sch.id,
      lessonDate,
      startTime: sch.start_time,
      endTime: sch.end_time,
      teacherId: sch.teacher_id || null,
      subjectId: sch.subject_id || null,
      lessonType: sch.lesson_type || 'practice',
      paraCount: sch.para_count ?? null,
      createdBy: user.id,
    });

    await startAttendanceWizard(ctx, sch.group_id, lessonId, `${title} (${lessonDate})`);
    await ctx.answerCbQuery();
  } catch (err) {
    console.error('wiz_start error:', err);
    await ctx.reply('Xatolik yuz berdi: ' + err.message).catch(() => {});
  }
});

async function startAttendanceWizard(ctx, groupId, lessonId, title) {
  const students = await fetchAllRows(() =>
    supabase
      .from('students')
      .select('id, users(full_name)')
      .eq('group_id', groupId)
      .eq('status', 'active')
      .order('id', { ascending: true })
  );

  if (!students || students.length === 0) {
    return ctx.reply('Ushbu guruhda faol tinglovchilar topilmadi.');
  }

  const existingAtt = await fetchAllRows(() =>
    supabase
      .from('attendance')
      .select('student_id, status, late_hours')
      .eq('lesson_id', lessonId)
      .order('id', { ascending: true })
  );

  const attendanceMap = {};
  if (existingAtt.length > 0) {
    existingAtt.forEach((a) => {
      attendanceMap[a.student_id] = { status: a.status, late_hours: a.late_hours || 0 };
    });
  } else {
    students.forEach((s) => {
      attendanceMap[s.id] = { status: 'present', late_hours: 0 };
    });
  }

  const normalizedStudents = students
    .map((s) => ({
      id: s.id,
      name: s.users?.full_name || "Noma'lum",
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'uz'));

  ctx.session.attendanceWizard = {
    lessonId,
    groupId,
    title,
    students: normalizedStudents,
    attendance: attendanceMap,
    editingIdx: null,
    page: 0,
  };

  await sendInteractiveWizardMenu(ctx, false);
}

async function sendInteractiveWizardMenu(ctx, editExisting = false) {
  const wizard = ctx.session.attendanceWizard;
  if (!wizard) return;

  const totalStudents = wizard.students.length;
  const totalPages = Math.max(1, Math.ceil(totalStudents / WIZARD_PAGE_SIZE));
  const currentPage = Math.max(0, Math.min(totalPages - 1, wizard.page || 0));
  wizard.page = currentPage;

  const startIdx = currentPage * WIZARD_PAGE_SIZE;
  const pageStudents = wizard.students.slice(startIdx, startIdx + WIZARD_PAGE_SIZE);

  let presentCount = 0;
  let absentCount = 0;
  let lateCount = 0;
  let excusedCount = 0;
  let unmarkedCount = 0;

  wizard.students.forEach((s) => {
    const att = wizard.attendance[s.id];
    if (!att) unmarkedCount++;
    else if (att.status === 'present') presentCount++;
    else if (att.status === 'absent' || att.status === 'unexcused') absentCount++;
    else if (att.status === 'late') lateCount++;
    else if (att.status === 'excused') excusedCount++;
  });

  let text = `📋 <b>${escapeHtml(wizard.title)}</b> darsi davomati`;
  if (totalPages > 1) {
    text += ` (Sahifa ${currentPage + 1}/${totalPages})`;
  }
  text += `\n🟢 ${presentCount} | 🔴 ${absentCount} | 🟡 ${lateCount} | 🔵 ${excusedCount}`;
  if (unmarkedCount > 0) text += ` | ⚪ ${unmarkedCount}`;
  text += `\nTahrirlash uchun tinglovchi tugmasini bosing. Yakunlash uchun <b>Saqlash</b>ni bosing:\n\n`;

  const statusEmojis = {
    present: '🟢 Kelgan',
    excused: '🔵 Sababli',
    absent: '🔴 Kelmagan',
    unexcused: '🔴 Kelmagan',
    late: '🟡 Kechikdi',
  };

  pageStudents.forEach((s, localIdx) => {
    const globalIdx = startIdx + localIdx;
    const att = wizard.attendance[s.id];
    let statusText = '⚪ Belgilanmagan';
    if (att) {
      if (att.status === 'late') {
        statusText = `🟡 Kechikdi (${att.late_hours} soat)`;
      } else {
        statusText = statusEmojis[att.status] || escapeHtml(att.status);
      }
    }
    text += `${globalIdx + 1}. <b>${escapeHtml(s.name)}</b> - ${statusText}\n`;
  });

  const getShortName = (fullName) => {
    const parts = String(fullName || "Noma'lum").trim().split(/\s+/);
    const short = parts.length > 1 ? `${parts[0]} ${parts[1]}` : parts[0];
    return short.slice(0, 22);
  };

  const getEmoji = (att) => {
    if (!att) return '⚪';
    if (att.status === 'present') return '🟢';
    if (att.status === 'late') return '🟡';
    if (att.status === 'excused') return '🔵';
    return '🔴';
  };

  const buttons = [];
  for (let i = 0; i < pageStudents.length; i += 2) {
    const row = [];
    const s1 = pageStudents[i];
    const gIdx1 = startIdx + i;
    row.push(Markup.button.callback(`${getEmoji(wizard.attendance[s1.id])} ${getShortName(s1.name)}`, `wiz_edit_std:${gIdx1}`));

    if (i + 1 < pageStudents.length) {
      const s2 = pageStudents[i + 1];
      const gIdx2 = startIdx + i + 1;
      row.push(Markup.button.callback(`${getEmoji(wizard.attendance[s2.id])} ${getShortName(s2.name)}`, `wiz_edit_std:${gIdx2}`));
    }
    buttons.push(row);
  }

  if (totalPages > 1) {
    const navRow = [];
    if (currentPage > 0) {
      navRow.push(Markup.button.callback('⬅️ Oldingi', `wiz_page:${currentPage - 1}`));
    }
    navRow.push(Markup.button.callback(`📄 ${currentPage + 1}/${totalPages}`, 'wiz_noop'));
    if (currentPage < totalPages - 1) {
      navRow.push(Markup.button.callback('Keyingi ➡️', `wiz_page:${currentPage + 1}`));
    }
    buttons.push(navRow);
  }

  if (unmarkedCount > 0) {
    buttons.push([
      Markup.button.callback(`🟢 Qolgan ${unmarkedCount} tasini Kelgan qilish`, 'wiz_mark_rest_present'),
    ]);
  }

  buttons.push([
    Markup.button.callback('❌ Bekor qilish', 'wiz_cancel'),
    Markup.button.callback('✅ Saqlash', 'wiz_save'),
  ]);

  const keyboard = Markup.inlineKeyboard(buttons);

  if (editExisting) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard });
    } catch (e) {
      await ctx.replyWithHTML(text, keyboard);
    }
  } else {
    await ctx.replyWithHTML(text, keyboard);
  }
}

async function saveAttendance(ctx) {
  const wizard = ctx.session.attendanceWizard;
  if (!wizard) return;

  const user = await getUserByTgId(ctx.from.id);
  const { data: grp } = await supabase
    .from('groups')
    .select('id, organization_id, nazoratchi_id, monitor_id')
    .eq('id', wizard.groupId)
    .maybeSingle();

  if (!canManageGroupAttendance(user, grp)) {
    await ctx.answerCbQuery("Sizda bu guruh davomatini saqlash huquqi yo'q.", { show_alert: true });
    return;
  }

  const unmarkedCount = wizard.students.filter((s) => !wizard.attendance[s.id]).length;
  if (unmarkedCount > 0) {
    await ctx.answerCbQuery(
      `${unmarkedCount} ta tinglovchi belgilanmagan! Avval belgilang yoki 'Qolganlarni Kelgan qilish' tugmasini bosing.`,
      { show_alert: true }
    );
    return;
  }

  const insertRows = wizard.students.map((s) => {
    const att = wizard.attendance[s.id];
    return {
      lesson_id: wizard.lessonId,
      student_id: s.id,
      status: att.status,
      late_hours: att.late_hours || 0,
      marked_by: user.id,
    };
  });

  const { error } = await supabase.from('attendance').upsert(insertRows, { onConflict: 'lesson_id, student_id' });

  if (error) {
    await ctx.answerCbQuery('Saqlashda xatolik yuz berdi.', { show_alert: true }).catch(() => {});
    await ctx.reply(`Davomatni saqlashda xatolik yuz berdi: ${error.message}`);
    return;
  }

  const msg = `✅ <b>Davomat muvaffaqiyatli saqlandi!</b>\n\n${insertRows.length} ta tinglovchi belgilandi.`;
  try {
    await ctx.editMessageText(msg, { parse_mode: 'HTML' });
  } catch (e) {
    await ctx.replyWithHTML(msg);
  }
  await ctx.answerCbQuery('Saqlandi!').catch(() => {});
  ctx.session.attendanceWizard = null;
}

async function startAdhocLesson(ctx, groupId, title) {
  try {
    const user = await getUserByTgId(ctx.from.id);
    const { data: grp, error: gErr } = await supabase
      .from('groups')
      .select('id, organization_id, nazoratchi_id, monitor_id')
      .eq('id', groupId)
      .maybeSingle();

    if (gErr || !canManageGroupAttendance(user, grp)) {
      return ctx.reply("Sizda ushbu guruh uchun dars yaratish huquqi yo'q.");
    }

    const todayStr = getTashkentTime().dateStr;
    const lessonId = await getOrCreateLessonForDate({
      groupId,
      title,
      scheduleId: null,
      lessonDate: todayStr,
      createdBy: user.id,
    });

    await startAttendanceWizard(ctx, groupId, lessonId, title);
  } catch (err) {
    console.error('startAdhocLesson error:', err);
    await ctx.reply('Xatolik: ' + err.message).catch(() => {});
  }
}

// 1. Dars boshlanishi haqida eslatma (har 5 daqiqada ishlaydi)
cron.schedule('*/5 * * * *', async () => {
  try {
    const tz = getTashkentTime();
    if (tz.dayOfWeek === 7) return;

    const todayStr = tz.dateStr;
    const curMinutes = tz.minutesFromMidnight;

    // 1a. Haftalik jadval (schedules) bo'yicha eslatma
    const { data: schedules, error: sErr } = await supabase
      .from('schedules')
      .select('*, groups!inner(id, name, status, nazoratchi_id, users!groups_nazoratchi_id_fkey(telegram_id, full_name))')
      .eq('day_of_week', tz.dayOfWeek)
      .neq('groups.status', 'archived');
    if (sErr) throw sErr;

    let { data: todayManualLessons, error: mErr } = await supabase
      .from('lessons')
      .select('id, group_id, title, start_time, end_time, schedule_id, status, groups!inner(id, name, status, nazoratchi_id, users!groups_nazoratchi_id_fkey(telegram_id, full_name))')
      .eq('lesson_date', todayStr)
      .neq('groups.status', 'archived');
    if (mErr && mErr.code === '42703') {
      const fb = await supabase
        .from('lessons')
        .select('id, group_id, title, start_time, end_time, schedule_id, groups!inner(id, name, status, nazoratchi_id, users!groups_nazoratchi_id_fkey(telegram_id, full_name))')
        .eq('lesson_date', todayStr)
        .neq('groups.status', 'archived');
      todayManualLessons = fb.data;
      mErr = fb.error;
    }
    if (mErr) throw mErr;

    const todayLessonList = todayManualLessons || [];

    if (schedules) {
      for (const s of schedules) {
        const schMinutes = timeToMinutes(s.start_time);
        const diff = curMinutes - schMinutes;

        if (diff >= 10 && diff <= 14) {
          const matchingLesson = todayLessonList.find((l) => l.schedule_id === s.id);
          if (matchingLesson) {
            if (isLessonCancelledOrNotHeld(matchingLesson)) continue;
            const { count: attCount } = await supabase
              .from('attendance')
              .select('id', { count: 'exact', head: true })
              .eq('lesson_id', matchingLesson.id);
            if ((attCount || 0) > 0) continue;
          } else {
            // Shu vaqtda qo'lda kiritilgan dars bo'lsa va davomati olingan bo'lsa, takrorlamaymiz
            const overlappingManual = todayLessonList.find(
              (l) =>
                !isLessonCancelledOrNotHeld(l) &&
                l.group_id === s.group_id &&
                l.schedule_id === null &&
                l.start_time &&
                l.end_time &&
                l.start_time < s.end_time &&
                s.start_time < l.end_time
            );
            if (overlappingManual) {
              const { count: manualAttCount } = await supabase
                .from('attendance')
                .select('id', { count: 'exact', head: true })
                .eq('lesson_id', overlappingManual.id);
              if ((manualAttCount || 0) > 0) continue;
            }
          }

          const nazoratchi = s.groups?.users;
          if (nazoratchi && nazoratchi.telegram_id) {
            const text = `🔔 <b>Eslatma:</b> Hurmatli ${escapeHtml(nazoratchi.full_name)}, sizning <b>${escapeHtml(s.groups.name)}</b> guruhingizda soat <b>${escapeHtml(String(s.start_time).substring(0, 5))}</b> da dars boshlandi. Iltimos, dars davomatini belgilang.`;
            const kb = Markup.inlineKeyboard([
              [Markup.button.callback('🟢 Davomat belgilash', `wiz_start:${s.id}:${todayStr}`)],
            ]);
            await bot.telegram.sendMessage(nazoratchi.telegram_id, text, { parse_mode: 'HTML', ...kb }).catch(console.error);
            await sleep(40);
          }
        }
      }
    }

    // 1b. Jadvalsiz qo'lda kiritilgan (schedule_id IS NULL) darslar uchun eslatma
    for (const les of todayLessonList) {
      if (isLessonCancelledOrNotHeld(les)) continue;
      if (les.schedule_id !== null || !les.start_time) continue;
      const lesMinutes = timeToMinutes(les.start_time);
      const diff = curMinutes - lesMinutes;

      if (diff >= 10 && diff <= 14) {
        const { count: attCount } = await supabase
          .from('attendance')
          .select('id', { count: 'exact', head: true })
          .eq('lesson_id', les.id);
        if ((attCount || 0) > 0) continue;

        const nazoratchi = les.groups?.users;
        if (nazoratchi && nazoratchi.telegram_id) {
          const text = `🔔 <b>Eslatma:</b> Hurmatli ${escapeHtml(nazoratchi.full_name)}, sizning <b>${escapeHtml(les.groups.name)}</b> guruhingizda (<i>${escapeHtml(les.title || 'Rejadagi dars')}</i>) soat <b>${escapeHtml(String(les.start_time).substring(0, 5))}</b> da dars boshlandi. Iltimos, "📅 Mening darslarim" menyusi orqali davomatni belgilang.`;
          await bot.telegram.sendMessage(nazoratchi.telegram_id, text, { parse_mode: 'HTML' }).catch(console.error);
          await sleep(40);
        }
      }
    }
  } catch (err) {
    console.error('Error in start lesson reminder cron:', err);
  }
}, { timezone: 'Asia/Tashkent' });

// 2. Davomat topshirmaganlik uchun ogohlantirishlar (12, 24, 36 soat) (har 30 daqiqada ishlaydi)
cron.schedule('*/30 * * * *', async () => {
  try {
    const tz = getTashkentTime();
    const todayStr = tz.dateStr;
    const yesterdayStr = shiftDateStr(todayStr, -1);
    const twoDaysAgoStr = shiftDateStr(todayStr, -2);

    const checkDays = [
      { dateStr: todayStr, day: getIsoDayOfWeek(todayStr) },
      { dateStr: yesterdayStr, day: getIsoDayOfWeek(yesterdayStr) },
      { dateStr: twoDaysAgoStr, day: getIsoDayOfWeek(twoDaysAgoStr) },
    ];

    for (const d of checkDays) {
      if (d.day === 7) continue;

      const { data: schedules, error: sErr } = await supabase
        .from('schedules')
        .select('*, groups!inner(id, name, status, organization_id, nazoratchi_id, users!groups_nazoratchi_id_fkey(telegram_id, full_name))')
        .eq('day_of_week', d.day)
        .neq('groups.status', 'archived');
      if (sErr) throw sErr;
      if (!schedules) continue;

      for (const s of schedules) {
        let { data: lesson, error: lesErr } = await supabase
          .from('lessons')
          .select('id, status')
          .eq('lesson_date', d.dateStr)
          .eq('schedule_id', s.id)
          .maybeSingle();
        if (lesErr && lesErr.code === '42703') {
          const fb = await supabase
            .from('lessons')
            .select('id')
            .eq('lesson_date', d.dateStr)
            .eq('schedule_id', s.id)
            .maybeSingle();
          lesson = fb.data;
        }

        if (lesson) {
          if (isLessonCancelledOrNotHeld(lesson)) continue;
          const { count: attCount } = await supabase
            .from('attendance')
            .select('id', { count: 'exact', head: true })
            .eq('lesson_id', lesson.id);
          if ((attCount || 0) > 0) continue;
        }

        const startParts = String(s.start_time || '').split(':');
        if (startParts.length < 2) continue;
        const hhmm = `${startParts[0].padStart(2, '0')}:${startParts[1].padStart(2, '0')}`;
        const startDateTime = new Date(`${d.dateStr}T${hhmm}:00+05:00`);
        if (Number.isNaN(startDateTime.getTime())) continue;

        const diffHours = (Date.now() - startDateTime.getTime()) / (1000 * 60 * 60);

        const nazoratchi = s.groups?.users;
        if (!nazoratchi || !nazoratchi.telegram_id) continue;

        const safeName = escapeHtml(nazoratchi.full_name);
        const safeGroup = escapeHtml(s.groups.name);
        const safeDate = escapeHtml(d.dateStr);

        if (diffHours >= 12 && diffHours < 12.5) {
          const text = `⚠️ <b>DIQQAT:</b> Hurmatli ${safeName}, sizning <b>${safeGroup}</b> guruhingizda <b>${safeDate}</b> kuni soat <b>${hhmm}</b> dagi dars uchun davomat belgilanmaganiga <b>12 soat</b> bo'ldi. Iltimos, davomatni oling.`;
          const kb = Markup.inlineKeyboard([[Markup.button.callback('🟢 Davomat belgilash', `wiz_start:${s.id}:${d.dateStr}`)]]);
          await bot.telegram.sendMessage(nazoratchi.telegram_id, text, { parse_mode: 'HTML', ...kb }).catch(console.error);
          await sleep(40);
        } else if (diffHours >= 24 && diffHours < 24.5) {
          const text = `🚨 <b>QAT'IY OGOHLANTIRISH:</b> Hurmatli ${safeName}, sizning <b>${safeGroup}</b> guruhingizda <b>${safeDate}</b> kuni soat <b>${hhmm}</b> dagi dars uchun davomat belgilanmaganiga <b>24 soat</b> bo'ldi. Iltimos, davomatni belgilang!`;
          const kb = Markup.inlineKeyboard([[Markup.button.callback('🟢 Davomat belgilash', `wiz_start:${s.id}:${d.dateStr}`)]]);
          await bot.telegram.sendMessage(nazoratchi.telegram_id, text, { parse_mode: 'HTML', ...kb }).catch(console.error);
          await sleep(40);
        } else if (diffHours >= 36 && diffHours < 36.5) {
          const textNazoratchi = `❌ <b>MUDDAT O'TDI:</b> Hurmatli ${safeName}, sizning <b>${safeGroup}</b> guruhingizda <b>${safeDate}</b> kuni soat <b>${hhmm}</b> dagi dars uchun davomat belgilanmaganiga <b>36 soat</b> bo'ldi. Ushbu qoidabuzarlik haqida rahbariyatga xabar yuborildi.`;
          await bot.telegram.sendMessage(nazoratchi.telegram_id, textNazoratchi, { parse_mode: 'HTML' }).catch(console.error);
          await sleep(40);

          const textAdmin = `📢 <b>Tizim ogohlantirishi:</b> Nazoratchi ${safeName} <b>${safeGroup}</b> guruhida <b>${safeDate}</b> kuni soat <b>${hhmm}</b> dagi dars uchun davomatni <b>36 soat</b> ichida topshirmadi.`;

          const { data: admins } = await supabase
            .from('users')
            .select('telegram_id')
            .eq('organization_id', s.groups.organization_id)
            .in('role', ['sysadmin', 'admin', 'academic'])
            .not('telegram_id', 'is', null);

          if (admins) {
            for (const a of admins) {
              await bot.telegram.sendMessage(a.telegram_id, textAdmin, { parse_mode: 'HTML' }).catch(console.error);
              await sleep(40);
            }
          }
        }
      }
    }
  } catch (err) {
    console.error('Error in nazoratchi warning cron job:', err);
  }
}, { timezone: 'Asia/Tashkent' });

bot.launch().then(() => {
  console.log('Bot ishlashni boshladi...');
}).catch((err) => {
  console.error('Bot ishga tushishda xatolik:', err);
});

// Express Server for Render Web Service port binding and keep-alive
const app = express();
app.get('/', (req, res) => {
  res.send('Bot is running!');
});

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);

  const adminPingUrl = process.env.ADMIN_URL || 'https://davomat-s4d0.onrender.com';
  const botPingUrl = process.env.BOT_URL || 'https://davomat-3sap.onrender.com';

  // Keep-alive ping every 10 minutes (Render sleeps after 15 mins of inactivity)
  setInterval(() => {
    https.get(adminPingUrl, (res) => {
      res.resume();
      console.log(`Keep-alive ping sent to admin, status: ${res.statusCode}`);
    }).on('error', (err) => {
      console.error('Keep-alive ping admin error:', err.message);
    });

    https.get(botPingUrl, (res) => {
      res.resume();
      console.log(`Keep-alive ping sent to bot, status: ${res.statusCode}`);
    }).on('error', (err) => {
      console.error('Keep-alive ping bot error:', err.message);
    });
  }, 10 * 60 * 1000);
});

process.once('SIGINT', () => {
  bot.stop('SIGINT');
  server.close();
});
process.once('SIGTERM', () => {
  bot.stop('SIGTERM');
  server.close();
});
