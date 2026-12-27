import glob
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urlparse

import requests
import yt_dlp

MAX_FILE_BYTES = 48 * 1024 * 1024
MAX_DURATION_SECONDS = 60 * 60
TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
WORKER_URL = os.environ.get("WORKER_API_URL", "").rstrip("/")
JOB_ID = os.environ.get("JOB_ID", "")

def notify(chat_id, text):
    try:
        requests.post(
            f"https://api.telegram.org/bot{TOKEN}/sendMessage",
            data={"chat_id": chat_id, "text": text},
            timeout=20,
        ).raise_for_status()
    except Exception:
        print("Could not send status message to Telegram.")

def get_job():
    response = requests.get(
        f"{WORKER_URL}/internal/job/{JOB_ID}",
        headers={"Authorization": f"Bearer {TOKEN}"},
        timeout=20,
    )
    response.raise_for_status()
    return response.json()

def download_telegram_upload(file_id, directory):
    # Telegram Bot API getFile currently limits bot downloads to 20 MB.
    response = requests.get(
        f"https://api.telegram.org/bot{TOKEN}/getFile",
        params={"file_id": file_id},
        timeout=20,
    )
    response.raise_for_status()
    payload = response.json()
    if not payload.get("ok"):
        raise RuntimeError("Telegram could not provide the uploaded file.")
    remote_path = payload["result"]["file_path"]
    target = Path(directory) / Path(remote_path).name
    with requests.get(
        f"https://api.telegram.org/file/bot{TOKEN}/{remote_path}",
        stream=True,
        timeout=60,
    ) as download:
        download.raise_for_status()
        with target.open("wb") as output:
            for chunk in download.iter_content(256 * 1024):
                if chunk:
                    output.write(chunk)
                    if output.tell() > MAX_FILE_BYTES:
                        raise ValueError("The uploaded file exceeds the 48 MB processing limit.")
    return target

def main():
    if not TOKEN or not WORKER_URL or not JOB_ID:
        raise RuntimeError("Required job configuration is missing.")

    job = get_job()
    url = job.get("source_url", "")
    file_id = job.get("source_file_id")
    chat_id = job.get("chat_id")
    media_type = job.get("media_type", "video")
    if not chat_id:
        raise ValueError("The queued job is incomplete.")

    with tempfile.TemporaryDirectory(prefix="yt-job-") as tmp:
        if file_id:
            file_path = download_telegram_upload(file_id, tmp)
            title = re.sub(r"[\\r\\n]+", " ", file_path.name)[:700]
        else:
            parsed = urlparse(url)
            host = (parsed.hostname or "").lower().rstrip(".")
            allowed = {
                "youtube.com", "www.youtube.com", "m.youtube.com",
                "youtu.be", "www.youtu.be", "youtube-nocookie.com",
            }
            if parsed.scheme not in {"http", "https"} or host not in allowed:
                raise ValueError("Only valid YouTube URLs are accepted.")
            if media_type not in {"video", "audio"}:
                raise ValueError("The queued job has an invalid media type.")

            output = str(Path(tmp) / "%(title).70s-%(id)s.%(ext)s")
            options = {
                "outtmpl": output,
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "socket_timeout": 30,
                "max_filesize": MAX_FILE_BYTES,
                "match_filter": yt_dlp.utils.match_filter_func(
                    f"duration > {MAX_DURATION_SECONDS}"
                ),
            }
            if media_type == "audio":
                options["format"] = "bestaudio/best"
                options["postprocessors"] = [{
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "128",
                }]
            else:
                options["format"] = "best[ext=mp4]/best"
                options["merge_output_format"] = "mp4"

            with yt_dlp.YoutubeDL(options) as ydl:
                info = ydl.extract_info(url, download=True)
                prepared = Path(ydl.prepare_filename(info))
            expected = prepared.with_suffix(".mp3") if media_type == "audio" else prepared
            candidates = [Path(p) for p in glob.glob(str(Path(tmp) / "*")) if Path(p).is_file()]
            file_path = expected if expected.exists() else (
                max(candidates, key=lambda p: p.stat().st_mtime) if candidates else None
            )
            title = re.sub(r"[\\r\\n]+", " ", str(info.get("title") or "YouTube media"))[:700]

        if not file_path or not file_path.exists():
            raise RuntimeError("The output file was not created.")
        if file_path.stat().st_size > MAX_FILE_BYTES:
            raise ValueError("The output exceeds the configured 48 MB Telegram upload limit.")

        with file_path.open("rb") as media:
            sent = requests.post(
                f"https://api.telegram.org/bot{TOKEN}/sendDocument",
                data={"chat_id": chat_id, "caption": title},
                files={"document": (file_path.name, media)},
                timeout=180,
            )
        sent.raise_for_status()
        if not sent.json().get("ok"):
            raise RuntimeError("Telegram did not accept the uploaded file.")
        print("File processed and sent successfully.")

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Job failed: {type(exc).__name__}: {exc}")
        try:
            job = get_job()
            chat_id = job.get("chat_id")
            if chat_id:
                if "Sign in to confirm" in str(exc) or "not a bot" in str(exc).lower():
                    notify(chat_id, "YouTube دسترسی این سرور را محدود کرده است؛ این مشکل از حجم فایل نیست. برای تحویل مطمئن‌تر، نسخه‌ای را که مالک آن هستی یا اجازهٔ دریافتش را داری مستقیماً به ربات بفرست (حداکثر ۲۰ مگابایت).")
                else:
                    notify(chat_id, "پردازش فایل ناموفق بود. اگر لینک YouTube خطا داد، فایل مجاز را مستقیماً به ربات بارگذاری کن (حداکثر ۲۰ مگابایت).")
        except Exception:
            print("Could not notify the Telegram user about the failed job.")
        raise
