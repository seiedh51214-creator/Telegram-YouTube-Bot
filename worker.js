const WEBHOOK_URL = "https://telegram-youtube-bot-api.seiedh51214.workers.dev/telegram";
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname==="/health"){
   try{await env.DB.prepare("SELECT 1 AS ok").first();return Response.json({ok:true,database:"connected",bot_token_configured:!!env.TELEGRAM_BOT_TOKEN});}
   catch{return Response.json({ok:false,database:"unavailable"},{status:503});}
  }
  if(url.pathname==="/setup"&&request.method==="GET"){
   return new Response(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>اتصال ربات</title><body style="font-family:system-ui;max-width:560px;margin:40px auto;padding:20px;background:#101827;color:#eef"><h2>اتصال ربات تلگرام</h2><p>کلید راه‌اندازی را وارد کن. توکن BotFather را اینجا وارد نکن.</p><input id="k" type="password" placeholder="کلید راه‌اندازی" style="width:95%;padding:12px"><button onclick="go()" style="margin-top:12px;padding:12px">ثبت Webhook</button><pre id="r"></pre><script>async function go(){const r=await fetch('/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:document.getElementById('k').value})});document.getElementById('r').textContent=await r.text()}</script></body></html>`,{headers:{"content-type":"text/html; charset=utf-8"}});
  }
  if(url.pathname==="/register"&&request.method==="POST"){
   let b;try{b=await request.json()}catch{return new Response("Bad request",{status:400})}
   if(!env.WEBHOOK_SETUP_KEY||b.key!==env.WEBHOOK_SETUP_KEY)return new Response("کلید راه‌اندازی نادرست است.",{status:403});
   if(!env.TELEGRAM_BOT_TOKEN||!env.TELEGRAM_WEBHOOK_SECRET)return new Response("تنظیمات محرمانه ناقص است.",{status:503});
   const r=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/setWebhook",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url:WEBHOOK_URL,secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:["message"],drop_pending_updates:true})});
   const data=await r.json();if(!r.ok||!data.ok)return Response.json({ok:false,error:data.description||"Telegram error"},{status:502});
   return Response.json({ok:true,description:data.description||"Webhook registered"});
  }
  if(request.method==="POST"&&url.pathname==="/telegram"){
   if(!env.TELEGRAM_WEBHOOK_SECRET||request.headers.get("x-telegram-bot-api-secret-token")!==env.TELEGRAM_WEBHOOK_SECRET)return new Response("Unauthorized",{status:401});
   let u;try{u=await request.json()}catch{return new Response("Bad request",{status:400})}
   const m=u.message;if(!m?.chat?.id||!m.from?.id)return new Response("OK");
   const uid=String(m.from.id),chat=m.chat.id;
   await env.DB.prepare("INSERT INTO bot_users(telegram_user_id) VALUES(?) ON CONFLICT(telegram_user_id) DO UPDATE SET last_seen_at=CURRENT_TIMESTAMP").bind(uid).run();
   const t=String(m.text||"").trim();let reply;
   if(t==="/start"||t.startsWith("/start ")){await env.DB.prepare("INSERT INTO bot_events(telegram_user_id,event_type) VALUES(?,?)").bind(uid,"start").run();reply="سلام! 👋 درگاه ربات فعال است. فعلاً کاربران و درخواست‌ها ثبت می‌شوند؛ دانلود واقعی تا راه‌اندازی محیط اجرای yt-dlp غیرفعال است.";}
   else if(/^https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(t)){const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO download_jobs(id,telegram_user_id,source_url,media_type,status) VALUES(?,?,?,?,?)").bind(id,uid,t.slice(0,2000),"pending","queued").run();await env.DB.prepare("INSERT INTO bot_events(telegram_user_id,event_type) VALUES(?,?)").bind(uid,"download_request").run();reply="درخواست ثبت شد ✅ دانلود واقعی پس از فراهم‌شدن محیط اجرای yt-dlp فعال می‌شود.";}
   else reply="لطفاً لینک معتبر YouTube بفرست. فعلاً درخواست ثبت می‌شود و فایل دانلود نمی‌شود.";
   const sent=await fetch("https://api.telegram.org/bot"+env.TELEGRAM_BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chat,text:reply})});if(!sent.ok)throw new Error("Telegram sendMessage failed");return new Response("OK");
  }
  if(url.pathname==="/")return new Response("YouTube Bot API gateway online");
  return new Response("Not found",{status:404});
 }
};