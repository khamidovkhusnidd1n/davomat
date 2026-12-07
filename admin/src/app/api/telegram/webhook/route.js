import { Telegraf, Markup } from 'telegraf';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

let cachedBot = null;

function getBot() {
  if (cachedBot) return cachedBot;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is not configured');
  }

  const bot = new Telegraf(token);

  bot.start((ctx) => {
    ctx.reply(
      "Assalomu alaykum! Malaka oshirish markazi tizimiga xush kelibsiz.\n\nDavomat va dars jadvallaringizni qabul qilib turish uchun telefon raqamingizni yuboring:",
      Markup.keyboard([
        Markup.button.contactRequest("📱 Raqamni yuborish")
      ]).resize().oneTime()
    );
  });

  bot.on('contact', async (ctx) => {
    try {
      const contact = ctx.message?.contact;
      const telegramId = ctx.from?.id?.toString();

      // Strictly reject forwarded/spoofed contacts or contacts missing Telegram user_id
      if (!contact || !contact.user_id || contact.user_id !== ctx.from.id) {
        return ctx.reply("Iltimos, faqat o'zingizning raqamingizni yuboring (pastdagi maxsus tugmani bosing).");
      }

      const digits = String(contact.phone_number || '').replace(/\D/g, '');
      if (digits.length < 9) {
        return ctx.reply("Telefon raqami noto'g'ri formatda.");
      }

      const last9 = digits.slice(-9);
      const supabaseAdmin = getSupabaseAdmin();

      // Match candidates by strictly-numeric 9-digit suffix, then verify exact normalized suffix
      const { data: candidates, error } = await supabaseAdmin
        .from('users')
        .select('id, full_name, role, phone')
        .ilike('phone', `%${last9}%`);

      if (error) throw error;

      const users = (candidates || []).filter((u) => {
        const uDigits = String(u.phone || '').replace(/\D/g, '');
        return uDigits.length >= 9 && uDigits.slice(-9) === last9;
      });

      if (users.length === 0) {
        return ctx.reply("Kechirasiz, sizning raqamingiz bazadan topilmadi. Iltimos, adminlarga murojaat qiling va aynan shu raqamingizni tizimga kiritishlarini so'rang.");
      }

      const user = users[0];

      // Clear old telegram_id binding on other user rows to avoid .single() collisions
      await supabaseAdmin
        .from('users')
        .update({ telegram_id: null })
        .eq('telegram_id', telegramId)
        .neq('id', user.id);

      const { error: updateError } = await supabaseAdmin
        .from('users')
        .update({ telegram_id: telegramId })
        .eq('id', user.id);

      if (updateError) throw updateError;

      ctx.reply(
        `Ajoyib, ${user.full_name}!\n\nSizning hisobingiz muvaffaqiyatli ulandi. Endi har kunlik dars mavzusi va haftalik davomat statistikasini shu yerda qabul qilib olasiz.`,
        Markup.removeKeyboard()
      );
    } catch (err) {
      console.error('Telegram Auth Error:', err);
      ctx.reply("Xatolik yuz berdi. Iltimos keyinroq qayta urinib ko'ring.");
    }
  });

  bot.help((ctx) => ctx.reply('Yordam uchun adminga murojaat qiling.'));

  cachedBot = bot;
  return cachedBot;
}

// Webhook Handler for Next.js App Router
export async function POST(req) {
  try {
    const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (webhookSecret) {
      const headerSecret = req.headers.get('x-telegram-bot-api-secret-token');
      if (headerSecret !== webhookSecret) {
        return new Response('Unauthorized', { status: 401 });
      }
    }

    const body = await req.json();
    const bot = getBot();
    await bot.handleUpdate(body);
    return new Response('OK', { status: 200 });
  } catch (error) {
    console.error('Webhook error:', error);
    return new Response('Error', { status: 500 });
  }
}
