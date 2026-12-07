export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const tg_id = searchParams.get('tg_id');
  const name = searchParams.get('name') || 'User';
  const fallbackAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=25262B&color=F8F9FA`;

  try {
    if (!tg_id || !/^\d{5,15}$/.test(tg_id)) {
      return Response.redirect(fallbackAvatar, 302);
    }

    const token = process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN;
    if (!token) {
      return Response.redirect(fallbackAvatar, 302);
    }

    // 1. Get user profile photos
    const photosRes = await fetch(
      `https://api.telegram.org/bot${token}/getUserProfilePhotos?user_id=${encodeURIComponent(tg_id)}&limit=1`
    );
    const photosData = await photosRes.json();

    if (!photosData.ok || !photosData.result?.total_count) {
      return Response.redirect(fallbackAvatar, 302);
    }

    // Get the highest resolution of the first photo
    const photoArray = photosData.result.photos[0];
    const fileId = photoArray[photoArray.length - 1].file_id;

    // 2. Get file path
    const fileRes = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const fileData = await fileRes.json();

    if (!fileData.ok || !fileData.result?.file_path) {
      return Response.redirect(fallbackAvatar, 302);
    }

    const filePath = fileData.result.file_path;
    const photoUrl = `https://api.telegram.org/file/bot${token}/${filePath}`;

    // 3. Proxy image bytes server-side so the bot token is never exposed in HTTP headers
    const imgRes = await fetch(photoUrl);
    if (!imgRes.ok || !imgRes.body) {
      return Response.redirect(fallbackAvatar, 302);
    }

    return new Response(imgRes.body, {
      status: 200,
      headers: {
        'Content-Type': imgRes.headers.get('content-type') || 'image/jpeg',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('tg-photo error:', error?.message || error);
    return Response.redirect(fallbackAvatar, 302);
  }
}
