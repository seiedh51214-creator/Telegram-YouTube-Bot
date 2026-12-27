const MAX_TEXT = 3500;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

function html(title, body) {
  return new Response(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:system-ui;background:#101827;color:#edf2f7;max-width:720px;margin:50px auto;padding:24px}main{background:#1b293b;border:1px solid #34445b;border-radius:16px;padding:24px}code{color:#8bd5ff}h1{font-size:24px}</style><main><h1>${title}</h1>${body}</main></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}

async function telegram(env, method, payload) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Missing TELEGRAM_BOT_TOKEN secret");
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.description || "Telegram API error");
  return data.result;
}

async function logEvent(env, userId, type) {
  await env.DB.prepare("INSERT INTO bot_events (telegram_user_id, event_type) VALUES (?, ?)")
    .bind(String(userId || ""), type).run();
}

async function upsertUser(env, userId) {
  await env.DB.prepare(`INSERT INTO bot_users (telegram_user_id) VALUES (?)
    ON CONFLICT(telegram_user_id) DO UPDATE SET last_seen_at = CURRENT_TIMESTAMP`)
    .bind(String(userId)).run();
}

async function handleUpdate(update, env) {
  const message = update.message;
  if (!message?.chat?.id || !message.from?.id) return;
  const chatId = message.chat.id;
  const userId = message.from.id;
  await upsertUser(env, userId);

  const text = String(message.text || "").trim();
  if (text === "/start" || text.startsWith("/start ")) {
    await logEvent(env, userId, "start");
    await telegram(env, "sendMessage", {
      chat_id: chatId,
      text: "سلام! 👋\nربات دریافت درخواست‌های YouTube آماده است.\n\nدر حال حاضر بخش مدیریت پیام و ثبت درخواست فعال است؛ پردازش و ارسال فایل تا راه‌اندازی محیط اجرای yt-dlp غیرفعال است.\n\nلطفاً فقط لینک محتوایی را ارسال کن که اجازه دانلود و استفاده از آن را داری."
    });
    return;
  }

  const urlMatch = text.match(/^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i);
  if (!urlMatch) {
    await telegram(env, "sendMessage", {
      chat_id: chatId,
      text: "لطفاً یک لینک معتبر YouTube بفرست. فعلاً این نسخه فقط درخواست را ثبت می‌کند و هنوز فایل دانلود نمی‌کند."
    });
    return;
  }

  const jobId = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO download_jobs
    (id, telegram_user_id, source_url, media_type, status)
    VALUES (?, ?, ?, ?, ?)`)
    .bind(jobId, String(userId), text.slice(0, 2000), "pending", "queued").run();
  await logEvent(env, userId, "download_request");
  await telegram(env, "sendMessage", {
    chat_id: chatId,
    text: `درخواستت ثبت شد ✅\nشناسه: ${jobId.slice(0, 8)}\n\nزیرساخت ثبت درخواست فعال است؛ دانلود واقعی پس از فراهم‌شدن محیط اجرای yt-dlp فعال می‌شود.`
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return html("YouTube Bot API", "<p>سرویس ارتباطی ربات فعال است.</p><p>وضعیت: <code>Webhook gateway online</code></p>");
    }
    if (request.method === "GET" && url.pathname === "/health") {
      try {
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ ok: true, service: "telegram-youtube-bot-gateway", database: "connected", downloader: "not_configured" });
      } catch {
        return json({ ok: false, database: "unavailable" }, 503);
      }
    }
    if (request.method === "POST" && url.pathname === "/telegram") {
      const expected = env.TELEGRAM_WEBHOOK_SECRET;
      const received = request.headers.get("x-telegram-bot-api-secret-token");
      if (!expected || received !== expected) return new Response("Unauthorized", { status: 401 });
      let update;
      try { update = await request.json(); } catch { return new Response("Bad Request", { status: 400 }); }
      try {
        await handleUpdate(update, env);
        return new Response("OK");
      } catch (error) {
        console.error("Update handling failed:", error);
        return new Response("Temporary failure", { status: 500 });
      }
    }
    return json({ error: "Not found" }, 404);
  }
};
