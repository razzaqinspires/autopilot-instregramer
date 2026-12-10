#!/usr/bin/env python3
"""Local Instagram private-API bridge. Credentials are read only from env."""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any



def emit(payload: dict[str, Any], exit_code: int = 0) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    raise SystemExit(exit_code)


def get_client():
    try:
        from instagrapi import Client
    except ModuleNotFoundError as exc:
        missing = exc.name or "unknown"
        raise RuntimeError(
            f"Python dependency '{missing}' is missing or incomplete for interpreter "
            f"{sys.executable}. Run 'npm run setup:python' from the project directory."
        ) from exc

    username = os.environ.get("IG_USERNAME", "").strip()
    password = os.environ.get("IG_PASSWORD", "")
    if not username or not password:
        raise RuntimeError("Set IG_USERNAME and IG_PASSWORD in the local .env file.")

    session_file = Path(os.environ.get("IG_SESSION_FILE", "./data/private/instagram-session.json"))
    session_file.parent.mkdir(parents=True, exist_ok=True)
    try:
        session_file.parent.chmod(0o700)
    except OSError:
        pass

    client = Client()
    if session_file.is_file():
        try:
            # Refresh only the app protocol profile (app version, build code,
            # and Bloks hash) while retaining the saved device/session identity.
            client.load_settings(session_file, override_app_version=True)
        except Exception as exc:
            print(f"Saved session could not be loaded ({type(exc).__name__}); using a fresh client profile.", file=sys.stderr)
            client = Client()

    verification_code = os.environ.get("IG_VERIFICATION_CODE", "").strip()
    if verification_code:
        client.login(username, password, verification_code=verification_code)
    else:
        client.login(username, password)

    client.dump_settings(session_file)
    try:
        session_file.chmod(0o600)
    except OSError:
        pass
    return client


def normalize_photo(source: Path) -> tuple[Path, Path | None]:
    if source.suffix.lower() in {".jpg", ".jpeg"}:
        return source, None
    fd, name = tempfile.mkstemp(prefix="autopilot-", suffix=".jpg")
    os.close(fd)
    target = Path(name)
    try:
        try:
            from PIL import Image, ImageOps
        except ModuleNotFoundError as exc:
            if exc.name == "PIL":
                raise RuntimeError(
                    "Python package 'Pillow' is missing for interpreter "
                    f"{sys.executable}. Run 'npm run setup:python' from the project directory."
                ) from exc
            raise

        with Image.open(source) as image:
            image = ImageOps.exif_transpose(image).convert("RGB")
            image.save(target, format="JPEG", quality=95, optimize=True)
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return target, target


def main() -> None:
    try:
        request = json.load(sys.stdin)
        action = request.get("action")
        client = get_client()

        if action in {"status", "profile"}:
            from importlib.metadata import version as package_version
            account = client.account_info()

            def account_field(name: str, default: Any = None) -> Any:
                value = getattr(account, name, default)
                if value is None:
                    return default
                if name in {"pk", "follower_count", "following_count", "media_count"}:
                    try:
                        return int(value)
                    except (TypeError, ValueError):
                        return default
                if name == "profile_pic_url":
                    return str(value)
                return value

            emit({
                "ok": True,
                "authenticated": True,
                "username": account_field("username", client.username),
                "user_id": str(account_field("pk", client.user_id)),
                "full_name": account_field("full_name", ""),
                "biography": account_field("biography", ""),
                "profile_pic_url": account_field("profile_pic_url"),
                "follower_count": account_field("follower_count", 0),
                "following_count": account_field("following_count", 0),
                "media_count": account_field("media_count", 0),
                "is_private": bool(account_field("is_private", False)),
                "is_verified": bool(account_field("is_verified", False)),
                "external_url": account_field("external_url", ""),
                "session_saved": True,
                "instagrapi_version": package_version("instagrapi"),
                "app_version": client.device_settings.get("app_version"),
                "checked_at": __import__("datetime").datetime.now().astimezone().isoformat(),
            })

        media_path = Path(str(request.get("media_path", ""))).expanduser().resolve()
        caption = str(request.get("caption", ""))
        if not media_path.is_file():
            raise RuntimeError("The media file does not exist.")
        if len(caption) > 2200:
            raise RuntimeError("Caption exceeds Instagram's 2,200-character limit.")

        if action == "publish_image":
            upload_path, temporary = normalize_photo(media_path)
            try:
                media = client.photo_upload(upload_path, caption)
            finally:
                if temporary:
                    temporary.unlink(missing_ok=True)
        elif action == "publish_reel":
            if media_path.suffix.lower() != ".mp4":
                raise RuntimeError("Reels upload requires an MP4 video file.")
            media = client.clip_upload(media_path, caption)
        else:
            raise RuntimeError("Unknown bridge action.")

        code = getattr(media, "code", None)
        emit({
            "ok": True,
            "media_id": str(media.pk),
            "code": code,
            "url": f"https://www.instagram.com/p/{code}/" if code else None,
            "product_type": getattr(media, "product_type", None),
        })
    except SystemExit:
        raise
    except Exception as exc:
        password = os.environ.get("IG_PASSWORD", "")
        message = str(exc).replace(password, "[REDACTED]") if password else str(exc)
        try:
            from importlib.metadata import version as package_version
            installed_version = package_version("instagrapi")
        except Exception:
            installed_version = "unknown"
        hint = None
        if type(exc).__name__ == "ClientNeedsUpgradeError":
            hint = (
                "Run npm run setup:python to update the isolated Python environment. "
                "Retry login only once after updating; if it persists, stop retries "
                "and review account security in the official Instagram app."
            )
        emit({
            "ok": False,
            "error_type": type(exc).__name__,
            "error": message[:700],
            "instagrapi_version": installed_version,
            "recovery_hint": hint,
        }, 1)


if __name__ == "__main__":
    main()
