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

def main():
    if not TOKEN or not WORKER_URL or not JOB_ID:
        raise RuntimeError("Required job configuration is missing.")

    # The public workflow receives only an opaque job ID. The URL and chat ID
    # are retrieved from the protected Worker endpoint using the bot token.
    response = requests.get(
        f"{WORKER_URL}/internal/job/{JOB_ID}",
        headers={"Authorization": f"Bearer {TOKEN}"},
        timeout=20,
    )
    response.raise_for_status()
    job = response.json()
    url = job.get("source_url", "")
    chat_id = job.get("chat_id")
    media_type = job.get("media_type", "video")

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().rstrip(".")
    allowed = {
        "youtube.com", "www.youtube.com", "m.youtube.com",
        "youtu.be", "www.youtu.be", "youtube-nocookie.com",
    }
    if parsed.scheme not in {"http", "https"} or host not in allowed:
        raise ValueError("Only valid YouTube URLs are accepted.")
    if not chat_id or media_type not in {"video", "audio"}:
        raise ValueError("The queued job is incomplete.")

    with tempfile.TemporaryDirectory(prefix="yt-job-") as tmp:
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

        try:
            with yt_dlp.YoutubeDL(options) as ydl:
                info = ydl.extract_info(url, download=True)
                prepared = Path(ydl.prepare_filename(info))
            expected = prepared.with_suffix(".mp3") if media_type == "audio" else prepared
            candidates = [Path(p) for p in glob.glob(str(Path(tmp) / "*")) if Path(p).is_file()]
            file_path = expected if expected.exists() else (
                max(candidates, key=lambda p: p.stat().st_mtime) if candidates else None
            )
            if not file_path or not file_path.exists():
                raise RuntimeError("Download output was not created.")
            if file_path.stat().st_size > MAX_FILE_BYTES:
                raise ValueError("The output exceeds the configured Telegram upload limit.")

            title = re.sub(r"[\r\n]+", " ", str(info.get("title") or "YouTube media"))[:700]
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
            print("Download completed and sent.")
        except Exception as exc:
            print(f"Job failed: {type(exc).__name__}")
            notify(chat_id, "متأسفانه دریافت این فایل انجام نشد. ممکن است لینک پشتیبانی نشود یا فایل از محدودیت حجم/مدت بیشتر باشد.")
            raise

if __name__ == "__main__":
    main()
