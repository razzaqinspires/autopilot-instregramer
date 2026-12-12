#!/usr/bin/env python3
"""Local, unauthenticated Instagram Reel downloader bridge.

Only public Reel URLs are accepted. No cookies, account credentials, login
automation, challenge handling, or access-control bypass is implemented.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse


def emit(payload: dict, code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False))
    raise SystemExit(code)


def main() -> None:
    try:
        request = json.load(sys.stdin)
        url = str(request.get("url", "")).strip()
        output_dir = Path(str(request.get("output_dir", ""))).resolve()
        max_bytes = int(request.get("max_bytes", 0))
        parsed = urlparse(url)
        if parsed.scheme != "https" or parsed.hostname not in {"instagram.com", "www.instagram.com", "m.instagram.com"}:
            raise ValueError("Only HTTPS Instagram URLs are accepted.")
        if not re.fullmatch(r"/(?:reel|reels)/[A-Za-z0-9_-]+/?", parsed.path, re.I):
            raise ValueError("URL must point to an Instagram Reel.")
        if max_bytes < 1:
            raise ValueError("Invalid media size limit.")
        output_dir.mkdir(parents=True, exist_ok=True)

        try:
            import yt_dlp
        except ModuleNotFoundError as exc:
            if exc.name == "yt_dlp":
                raise RuntimeError("yt-dlp is missing. Run npm run setup:python.") from exc
            raise

        options = {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "format": "best[ext=mp4]/best",
            "merge_output_format": "mp4",
            "outtmpl": str(output_dir / "%(id)s.%(ext)s"),
            "max_filesize": max_bytes,
            "socket_timeout": 30,
            "retries": 1,
            "fragment_retries": 1,
            "ignoreerrors": False,
            "overwrites": False,
            "restrictfilenames": True,
            "logger": type("QuietLogger", (), {
                "debug": lambda self, msg: None,
                "warning": lambda self, msg: None,
                "error": lambda self, msg: None,
            })(),
        }
        with yt_dlp.YoutubeDL(options) as downloader:
            info = downloader.extract_info(url, download=True)
            if not isinstance(info, dict):
                raise RuntimeError("No downloadable media was returned.")
            if info.get("_type") in {"playlist", "multi_video"}:
                raise RuntimeError("Playlist downloads are disabled.")

        files = [p for p in output_dir.iterdir() if p.is_file()]
        if len(files) != 1:
            raise RuntimeError("Downloader did not produce exactly one media file.")
        media = files[0]
        size = media.stat().st_size
        if size < 1 or size > max_bytes:
            media.unlink(missing_ok=True)
            raise RuntimeError("Downloaded media is empty or exceeds MAX_MEDIA_MB.")
        if media.suffix.lower() not in {".mp4", ".m4v", ".mov", ".webm"}:
            media.unlink(missing_ok=True)
            raise RuntimeError("Downloaded file is not a supported video format.")
        emit({
            "ok": True,
            "file_name": media.name,
            "file_path": str(media),
            "bytes": size,
            "title": str(info.get("title") or "")[:160],
        })
    except SystemExit:
        raise
    except Exception as exc:
        emit({"ok": False, "error_type": type(exc).__name__, "error": str(exc)[:500]}, 1)


if __name__ == "__main__":
    main()
