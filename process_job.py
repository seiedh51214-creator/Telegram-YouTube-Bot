import glob
import os
import re
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlparse

import requests
import yt_dlp

MAX_FILE_BYTES = 48 * 1024 * 1024
MAX_DURATION_SECONDS = 60 * 60
TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
CHAT_ID = os.environ.get("TELEGRAM_CHAT_ID", "")
URL = os.environ.get("DOWNLOAD_URL", "")
MEDIA_TYPE = os.environ.get("MEDIA_TYPE", "video")

def notify(text):
    if not TOKEN or not CHAT_ID:
        return
    try:
        requests.post(
            f"https://api.telegram.org/bot{TOKEN}/sendMessage",
            data={"chat_id": CHAT_ID, "text": text},
            timeout=20,
        ).raise_for_status()
    except Exception:
        print("Could not send status message to Telegram.")

def valid_youtube_url(value):
    try:
        parsed = urlparse(value)
        host = (parsed.hostname or "").lower().rstrip(".")
        return parsed.scheme in {"http", "https"} and host in {
            "youtube.com", "www.youtube.com", "m.youtube.com",
            "youtu.be", "www.youtu.be", "youtube-nocookie.com",
        }
    except ValueError:
        return False

def main():
    if not TOKEN or not CHAT_ID:
        raise RuntimeError("Required Telegram configuration is missing.")
    if not valid_youtube_url(URL):
        raise ValueError("Only valid YouTube URLs are accepted.")
    if MEDIA_TYPE not in {"video", "audio"}:
        raise ValueError("Unsupported media type.")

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
        if MEDIA_TYPE == "audio":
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
                info = ydl.extract_info(URL, download=True)
                prepared = Path(ydl.prepare_filename(info))
            if MEDIA_TYPE == "audio":
                expected = prepared.with_suffix(".mp3")
            else:
                expected = prepared
            candidates = [Path(p) for p in glob.glob(str(Path(tmp) / "*")) if Path(p).is_file()]
            file_path = expected if expected.exists() else (max(candidates, key=lambda p: p.stat().st_mtime) if candidates else None)
            if not file_path or not file_path.exists():
                raise RuntimeError("Download output was not created.")
            size = file_path.stat().st_size
            if size > MAX_FILE_BYTES:
                raise ValueError("The resulting file exceeds the configured Telegram upload limit.")

            title = re.sub(r"[\r\n]+", " ", str(info.get("title") or "YouTube media"))[:700]
            api = f"https://api.telegram.org/bot{TOKEN}/sendDocument"
            with file_path.open("rb") as media:
                response = requests.post(
                    api,
                    data={"chat_id": CHAT_ID, "caption": title},
                    files={"document": (file_path.name, media)},
                    timeout=180,
                )
            response.raise_for_status()
            payload = response.json()
            if not payload.get("ok"):
                raise RuntimeError("Telegram did not accept the uploaded file.")
            print("Download completed and sent.")
        except Exception as exc:
            print(f"Job failed: {type(exc).__name__}")
            notify("متأسفانه دریافت این فایل انجام نشد. ممکن است لینک پشتیبانی نشود یا فایل از محدودیت حجم/مدت بیشتر باشد.")
            raise

if __name__ == "__main__":
    main()
