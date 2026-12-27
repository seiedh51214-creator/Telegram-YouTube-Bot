export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      try { await env.DB.prepare("SELECT 1 AS ok").first(); return Response.json({ok:true,database:"connected",downloader:"not_configured"}); }
      catch { return Response.json({ok:false,database:"unavailable"},{status:503}); }
    }
    if (url.pathname === "/") return new Response("YouTube Bot API gateway online");
    if (request.method === "POST" && url.pathname === "/telegram") {
      if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("x-telegram-bot-api-secret-token") !== env.TELEGRAM_WEBHOOK_SECRET) return new Response("Unauthorized",{status:401});
      let update; try { update=await request.json(); } catch { return new Response("Bad Request",{status:400}); }
      const m=update.message; if(!m?.chat?.id||!m.from?.id)return new Response("OK");
      const uid=String(m.from.id), chat=m.chat.id; await env.DB.prepare("INSERT INTO bot_users(telegram_user_id) VALUES(?) ON CONFLICT(telegram_user_id) DO UPDATE SET last_seen_at=CURRENT_TIMESTAMP").bind(uid).run();
      const t=String(m.text||"").trim(); let reply;
      if(t==="/start"||t.startsWith("/start ")){await env.DB.prepare("INSERT INTO bot_events(telegram_user_id,event_type) VALUES(?,?)").bind(uid,"start").run();reply="سلام! 👋 درگاه ربات فعال است. فعلاً کاربران و درخواست‌ها ثبت می‌شوند؛ دانلود واقعی تا راه‌اندازی محیط اجرای yt-dlp غیرفعال است.";}
      else if(/^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(t)){const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO download_jobs(id,telegram_user_id,source_url,media_type,status) VALUES(?,?,?,?,?)").bind(id,uid,t.slice(0,2000),"pending","queued").run();await env.DB.prepare("INSERT INTO bot_events(telegram_user_id,event_type) VALUES(?,?)").bind(uid,"download_request").run();reply="درخواست ثبت شد ✅ دانلود واقعی پس از فراهم‌شدن محیط اجرای yt-dlp فعال می‌شود.";}
      else reply="لطفاً لینک معتبر YouTube بفرست. فعلاً درخواست ثبت می‌شود و فایل دانلود نمی‌شود.";
      if(!env.TELEGRAM_BOT_TOKEN)throw new Error("Missing TELEGRAM_BOT_TOKEN");
      const res=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chat,text:reply})});if(!res.ok)throw new Error("Telegram sendMessage failed");return new Response("OK");
    }
    return new Response("Not found",{status:404});
  }
};