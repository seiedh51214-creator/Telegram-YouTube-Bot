# Telegram YouTube Bot

ربات تلگرامی دریافت ویدئو/صدا از YouTube با Python، aiogram و کتابخانهٔ yt-dlp.

## امکانات نسخهٔ پایه
- دریافت لینک و بررسی عنوان و مدت
- انتخاب دریافت ویدئو یا صدا
- محدودیت مدت و حجم برای کنترل مصرف منابع
- بدون ورود به حساب YouTube یا کوکی
- پیام خطای عمومی و ثبت جزئیات فقط در لاگ سرور

## راه‌اندازی امن
1. Python 3.12 و FFmpeg نصب کن.
2. وابستگی‌ها را با دستور pip install -r requirements.txt نصب کن.
3. توکن BotFather را فقط در بخش Environment Variables / Secrets میزبان اجرا وارد کن و نام متغیر را TELEGRAM_BOT_TOKEN بگذار. توکن را در کد، چت، فایل Git یا اسکرین‌شات قرار نده.
4. اجرا: python bot.py

برای Docker ابتدا ایمیج را بساز: docker build -t telegram-youtube-bot . سپس کانتینر را با متغیر محیطی امن TELEGRAM_BOT_TOKEN اجرا کن.

## مهم دربارهٔ اجرا
GitHub محل نگهداری سورس است، نه میزبان دائمی ربات. برای کارکرد ۲۴/۷ به یک سرور یا میزبان همیشه‌روشن نیاز است. GitHub Actions برای polling دائمی مناسب نیست.

## محدودیت‌ها
- فقط دامنه‌های YouTube پذیرفته می‌شوند.
- ویدئوهای خصوصی/حذف‌شده یا نیازمند ورود پشتیبانی نمی‌شوند.
- سقف پیش‌فرض مدت ۶۰ دقیقه و حجم ارسالی ۴۸ مگابایت است.
- فقط محتوایی را دریافت کنید که مالک آن هستید، در مالکیت عمومی است، یا مجوز صریح دانلود آن را دارید. قوانین حق نشر و شرایط استفادهٔ سرویس را رعایت کنید. این پروژه برای دور زدن DRM، محدودیت دسترسی یا کنترل‌های پلتفرم طراحی نشده است.

## تنظیمات
MAX_FILE_MB، MAX_DURATION_SECONDS، DOWNLOAD_DIR و LOG_LEVEL را می‌توان به‌صورت متغیر محیطی تنظیم کرد.


## Cloudflare gateway

The Telegram webhook gateway is deployed as a Cloudflare Worker named `telegram-youtube-bot-api` and is bound to the D1 database `telegram-youtube-bot-db`.

- Worker URL: https://telegram-youtube-bot-api.seiedh51214.workers.dev/
- Health endpoint: https://telegram-youtube-bot-api.seiedh51214.workers.dev/health
- Telegram webhook path: `/telegram`
- D1 schema: `database/schema.sql`
- Worker source: `worker.js`

### Required Cloudflare secrets

Before Telegram can reply, add these Worker secrets in Cloudflare:

- `TELEGRAM_BOT_TOKEN`: the token from BotFather (never commit this value).
- `TELEGRAM_WEBHOOK_SECRET`: already provisioned on the Worker.

The webhook still needs to be registered with Telegram after the bot token is configured. The gateway currently records users and YouTube URL requests in D1; it does not download or deliver media. The Python `yt-dlp` worker remains separate because Cloudflare Workers cannot host the long-running FFmpeg/yt-dlp process.
