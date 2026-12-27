const WEBHOOK_URL = "https://telegram-youtube-bot-api.seiedh51214.workers.dev/telegram";
const GH_OWNER = "seiedh51214-creator";
const GH_REPO = "Telegram-YouTube-Bot";
const GH_WORKFLOW = "download.yml";
const GH_REF = "main";
const ADMIN_ID = "8337514476";

async function telegram(env, method, body) {
  const r = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await r.json();
  if (!r.ok || !data.ok) throw new Error("Telegram API request failed");
  return data.result;
}

async function dispatchDownload(env, job, chatId, mediaType) {
  if (!env.GITHUB_ACTIONS_TOKEN) throw new Error("GitHub Actions token is not configured");
  const response = await fetch(`https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/actions/workflows/${GH_WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      "Accept": "application/vnd.github+json",
      "User-Agent": "Telegram-YouTube-Bot/1.0",
      "Authorization": "Bearer " + env.GITHUB_ACTIONS_TOKEN,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      ref: GH_REF,
      inputs: {
        job_id: job.id
      }
    })
  });
  if (response.status !== 204) {
    const details = await response.text();
    const safeDetails = details.replace(/(token|authorization|password|secret)[^,}"]*[:=][^,}"]*/gi, "$1=[redacted]").slice(0, 220);
    console.log("GitHub dispatch failed with status", response.status, safeDetails);
    throw new Error("GitHub Actions dispatch failed (" + response.status + "): " + safeDetails);
  }
}

export default {
 async fetch(request, env) {
  const url = new URL(request.url);

  if (url.pathname === "/health") {
   try {
    await env.DB.prepare("SELECT 1 AS ok").first();
    return Response.json({
      ok: true,
      database: "connected",
      bot_token_configured: !!env.TELEGRAM_BOT_TOKEN,
      github_actions_token_configured: !!env.GITHUB_ACTIONS_TOKEN
    });
   } catch {
    return Response.json({ ok: false, database: "unavailable" }, { status: 503 });
   }
  }

  if (url.pathname === "/setup" && request.method === "GET") {
   return new Response(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>اتصال ربات</title><body style="font-family:system-ui;max-width:560px;margin:40px auto;padding:20px;background:#101827;color:#eef"><h2>اتصال ربات تلگرام</h2><p>کلید راه‌اندازی را وارد کن. توکن BotFather را اینجا وارد نکن.</p><input id="k" type="password" placeholder="کلید راه‌اندازی" style="width:95%;padding:12px"><button onclick="go()" style="margin-top:12px;padding:12px">ثبت Webhook</button><pre id="r"></pre><script>async function go(){const r=await fetch('/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:document.getElementById('k').value})});document.getElementById('r').textContent=await r.text()}</script></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
  }

  if (url.pathname === "/register" && request.method === "POST") {
   let b; try { b = await request.json(); } catch { return new Response("Bad request", { status: 400 }); }
   if (!env.WEBHOOK_SETUP_KEY || b.key !== env.WEBHOOK_SETUP_KEY) return new Response("کلید راه‌اندازی نادرست است.", { status: 403 });
   if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) return new Response("تنظیمات محرمانه ناقص است.", { status: 503 });
   const r = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/setWebhook", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      url: WEBHOOK_URL,
      secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ["message", "callback_query"],
      drop_pending_updates: true
    })
   });
   const data = await r.json();
   if (!r.ok || !data.ok) return Response.json({ ok: false, error: data.description || "Telegram error" }, { status: 502 });
   return Response.json({ ok: true, description: data.description || "Webhook registered" });
  }

  if (request.method === "GET" && url.pathname.startsWith("/internal/job/")) {
   const auth = request.headers.get("authorization") || "";
   if (!env.TELEGRAM_BOT_TOKEN || auth !== "Bearer " + env.TELEGRAM_BOT_TOKEN) return new Response("Unauthorized", { status: 401 });
   const id = url.pathname.slice("/internal/job/".length);
   if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
   const job = await env.DB.prepare("SELECT id, source_url, source_file_id, chat_id, media_type, status FROM download_jobs WHERE id = ?").bind(id).first();
   if (!job || job.status !== "queued") return new Response("Not found", { status: 404 });
   return Response.json(job, { headers: { "Cache-Control": "no-store" } });
  }

  if (request.method === "POST" && url.pathname === "/telegram") {
   if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("x-telegram-bot-api-secret-token") !== env.TELEGRAM_WEBHOOK_SECRET) return new Response("Unauthorized", { status: 401 });
   let update; try { update = await request.json(); } catch { return new Response("Bad request", { status: 400 }); }

   try {
    if (update.callback_query) {
      const q = update.callback_query;
      if (String(q.from?.id || "") !== ADMIN_ID) {
        await telegram(env, "answerCallbackQuery", { callback_query_id: q.id, text: "این ربات خصوصی است." });
        return new Response("OK");
      }
      const match = /^format:(video|audio):([0-9a-f-]{36})$/.exec(String(q.data || ""));
      if (!match) { await telegram(env, "answerCallbackQuery", { callback_query_id: q.id, text: "درخواست نامعتبر است." }); return new Response("OK"); }
      const mediaType = match[1], jobId = match[2], uid = String(q.from.id), chatId = q.message?.chat?.id;
      const job = await env.DB.prepare("SELECT id, telegram_user_id, source_url, status FROM download_jobs WHERE id = ?").bind(jobId).first();
      if (!job || job.telegram_user_id !== uid || job.status !== "awaiting_format" || !chatId) {
        await telegram(env, "answerCallbackQuery", { callback_query_id: q.id, text: "این درخواست معتبر یا فعال نیست." });
        return new Response("OK");
      }
      await telegram(env, "answerCallbackQuery", { callback_query_id: q.id, text: "درخواست دریافت شد." });
      await env.DB.prepare("UPDATE download_jobs SET media_type = ?, status = ? WHERE id = ?").bind(mediaType, "queued", jobId).run();
      try {
        await dispatchDownload(env, job, chatId, mediaType);
        await telegram(env, "editMessageText", {
          chat_id: chatId,
          message_id: q.message.message_id,
          text: "درخواست به صف پردازش GitHub Actions فرستاده شد. اگر فایل قابل دریافت و مجاز باشد، پس از آماده‌شدن در همین گفتگو ارسال می‌شود. ⏳"
        });
      } catch (error) {
        await env.DB.prepare("UPDATE download_jobs SET status = ? WHERE id = ?").bind("dispatch_failed", jobId).run();
        await telegram(env, "editMessageText", {
          chat_id: chatId,
          message_id: q.message.message_id,
          text: "ارسال درخواست به GitHub Actions ناموفق بود. کد خطا: " + (String(error?.message || "unknown").slice(0, 260)) + ". لطفاً نتیجه را برای مدیر ربات بفرست."
        });
      }
      return new Response("OK");
    }

    const m = update.message;
    if (!m?.chat?.id || !m.from?.id) return new Response("OK");
    const uid = String(m.from.id), chatId = m.chat.id;
    if (uid !== ADMIN_ID) {
      await telegram(env, "sendMessage", { chat_id: chatId, text: "این ربات خصوصی است و فقط مدیر اجازه استفاده دارد." });
      return new Response("OK");
    }
    await env.DB.prepare("INSERT INTO bot_users(telegram_user_id) VALUES(?) ON CONFLICT(telegram_user_id) DO UPDATE SET last_seen_at=CURRENT_TIMESTAMP").bind(uid).run();
    const text = String(m.text || "").trim();

    if (text === "/id") {
      await telegram(env, "sendMessage", { chat_id: chatId, text: "آیدی عددی تلگرام شما: " + uid });
      return new Response("OK");
    }

    if (text === "/status") {
      const counts = await env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END) AS queued FROM download_jobs").first();
      await telegram(env, "sendMessage", { chat_id: chatId, text: "وضعیت درگاه: فعال\\nپایگاه داده D1: متصل\\nدرخواست‌های ثبت‌شده: " + (counts?.total || 0) + "\\nدرخواست‌های در صف: " + (counts?.queued || 0) + "\\nپردازش دانلود: GitHub Actions به‌صورت موقت برای هر درخواست اجرا می‌شود؛ سرور دائمی Ubuntu در این معماری وجود ندارد." });
      return new Response("OK");
    }

    if (text === "/start" || text.startsWith("/start ")) {
      await env.DB.prepare("INSERT INTO bot_events(telegram_user_id,event_type) VALUES(?,?)").bind(uid, "start").run();
      await telegram(env, "sendMessage", {
        chat_id: chatId,
        text: "سلام! 👋\nلینک YouTube را بفرست یا فایل ویدئو/صوتیِ متعلق به خودت یا دارای مجوز را همین‌جا بارگذاری کن. فایل‌های تلگرامی تا ۲۰ مگابایت را می‌توانم مستقیم پردازش و دوباره برایت ارسال کنم."
      });
      return new Response("OK");
    }

    // Reliable fallback for user-owned or otherwise authorized uploads.
    const uploaded = m.document || m.video || m.audio;
    if (uploaded?.file_id) {
      if ((uploaded.file_size || 0) > 20 * 1024 * 1024) {
        await telegram(env, "sendMessage", { chat_id: chatId, text: "حجم فایل ورودی بیش از سقف دریافت ربات تلگرام (۲۰ مگابایت) است. لطفاً نسخه‌ای کوچک‌تر بفرست." });
        return new Response("OK");
      }
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO download_jobs(id,telegram_user_id,source_url,source_file_id,media_type,status,chat_id) VALUES(?,?,?,?,?,?,?)")
        .bind(id, uid, "telegram-upload", uploaded.file_id, "original", "queued", String(chatId)).run();
      await telegram(env, "sendMessage", { chat_id: chatId, text: "فایل دریافت شد؛ نسخهٔ اصلی را برایت آماده و ارسال می‌کنم. ⏳" });
      try {
        await dispatchDownload(env, { id }, chatId, "original");
      } catch (error) {
        await env.DB.prepare("UPDATE download_jobs SET status = ? WHERE id = ?").bind("dispatch_failed", id).run();
        await telegram(env, "sendMessage", { chat_id: chatId, text: "ارسال فایل برای پردازش ناموفق بود: " + String(error?.message || "unknown").slice(0, 220) });
      }
      return new Response("OK");
    }

    const candidate = text.match(/https?:\/\/[^\s<>]+/i)?.[0]?.replace(/[.,!?)،؛]+$/, "");
    if (candidate) {
      let parsed;
      try { parsed = new URL(candidate); } catch { parsed = null; }
      const host = parsed?.hostname.toLowerCase().replace(/\.$/, "");
      const allowed = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtu.be", "youtube-nocookie.com"];
      if (!parsed || !["http:", "https:"].includes(parsed.protocol) || !allowed.includes(host)) {
        await telegram(env, "sendMessage", { chat_id: chatId, text: "فعلاً فقط لینک معتبر YouTube پشتیبانی می‌شود." });
        return new Response("OK");
      }
      // TEMPORARY TEST MODE: per-user hourly request cap disabled.
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO download_jobs(id,telegram_user_id,source_url,media_type,status) VALUES(?,?,?,?,?)").bind(id, uid, candidate.slice(0, 2000), "pending", "awaiting_format").run();
      await env.DB.prepare("UPDATE download_jobs SET chat_id = ? WHERE id = ?").bind(String(chatId), id).run();
      await env.DB.prepare("INSERT INTO bot_events(telegram_user_id,event_type) VALUES(?,?)").bind(uid, "download_request").run();
      await telegram(env, "sendMessage", {
        chat_id: chatId,
        text: "درخواست ثبت شد. انتخاب کن چه فرمتی می‌خواهی. فقط محتوای مجاز را دریافت کن:",
        reply_markup: { inline_keyboard: [[
          { text: "🎬 ویدئو", callback_data: "format:video:" + id },
          { text: "🎵 صدا", callback_data: "format:audio:" + id }
        ]] }
      });
      return new Response("OK");
    }

    await telegram(env, "sendMessage", { chat_id: chatId, text: "لطفاً لینک معتبر YouTube بفرست." });
    return new Response("OK");
   } catch (error) {
    console.log("Webhook processing failed:", String(error?.message || error));
    return new Response("Internal error", { status: 500 });
   }
  }

  if (url.pathname === "/") return new Response("YouTube Bot API gateway online");
  return new Response("Not found", { status: 404 });
 }
};
