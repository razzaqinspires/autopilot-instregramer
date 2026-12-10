#!/usr/bin/env python3
"""Local Instagram private-API bridge. Credentials are read only from env."""
from __future__ import annotations

import fcntl
import json
import os
import platform
import sys
import tempfile
from contextlib import contextmanager
from datetime import datetime
from importlib.metadata import version as package_version
from pathlib import Path
from typing import Any


class SessionUnavailableError(RuntimeError):
    """Raised when a read/publish action has no saved Instagram session."""


class LoginAttemptError(RuntimeError):
    """Preserve the failed login client for sanitized diagnostics."""

    def __init__(
        self,
        original_exception: Exception,
        client: Any,
        settings_loaded: bool,
        settings_load_error: str | None = None,
    ):
        self.original_exception = original_exception
        self.client = client
        self.settings_loaded = settings_loaded
        self.settings_load_error = settings_load_error
        super().__init__(str(original_exception))


def emit(payload: dict[str, Any], exit_code: int = 0) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    raise SystemExit(exit_code)


def session_file_path() -> Path:
    return Path(os.environ.get("IG_SESSION_FILE", "./data/private/instagram-session.json")).expanduser()


@contextmanager
def session_file_lock(session_file: Path):
    """Serialize session reads/writes across bridge processes on Termux/Linux."""
    session_file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        session_file.parent.chmod(0o700)
    except OSError:
        pass
    lock_path = session_file.with_name(session_file.name + ".lock")
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        os.fchmod(fd, 0o600)
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)


def import_client():
    try:
        from instagrapi import Client
    except ModuleNotFoundError as exc:
        missing = exc.name or "unknown"
        raise RuntimeError(
            f"Python dependency '{missing}' is missing or incomplete for interpreter "
            f"{sys.executable}. Run 'npm run setup:python' from the project directory."
        ) from exc
    return Client


def ensure_environment() -> tuple[str, str]:
    username = os.environ.get("IG_USERNAME", "").strip()
    password = os.environ.get("IG_PASSWORD", "")
    if not username or not password:
        raise RuntimeError("Set IG_USERNAME and IG_PASSWORD in the local .env file.")
    return username, password


def new_client_with_saved_settings(session_file: Path):
    Client = import_client()
    if not session_file.is_file():
        raise SessionUnavailableError(
            "No saved Instagram session exists. Run .iglogin once to authenticate."
        )

    client = Client()
    try:
        # Preserve the app/device profile that created this session. Forcing a
        # new profile on every read can invalidate otherwise reusable settings.
        client.load_settings(session_file)
    except Exception as exc:
        raise SessionUnavailableError(
            f"Saved Instagram session settings cannot be loaded ({type(exc).__name__}). "
            "Do not delete the session yet; inspect it locally and run .iglogin only when ready."
        ) from exc

    session_id = getattr(client, "sessionid", None)
    if not session_id:
        session_id = (getattr(client, "cookie_dict", {}) or {}).get("sessionid")
    if not session_id:
        raise SessionUnavailableError(
            "Saved settings do not contain a session cookie. Run .iglogin once to create a session."
        )
    return client, session_id


def restore_saved_session(session_file: Path):
    client, session_id = new_client_with_saved_settings(session_file)
    # Session-ID validation avoids password login / CAA and does not attempt
    # to manufacture or refresh a new login session.
    client.login_by_sessionid(session_id)
    client.dump_settings(session_file)
    try:
        session_file.chmod(0o600)
    except OSError:
        pass
    return client


def login_with_password(session_file: Path):
    username, password = ensure_environment()
    Client = import_client()
    client = Client()
    settings_loaded = False
    settings_load_error = None

    try:
        if session_file.is_file():
            try:
                # Keep the saved app and hardware profile. Do not silently override
                # it: upstream notes that profile replacement can increase risk.
                client.load_settings(session_file)
                settings_loaded = True
            except Exception as exc:
                settings_load_error = type(exc).__name__
                print(
                    f"Saved session settings could not be loaded ({settings_load_error}); "
                    "a fresh client profile will be used for this explicit login.",
                    file=sys.stderr,
                )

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
    except Exception as exc:
        # Keep the actual client instance: CAA/app-profile diagnostics live on it.
        raise LoginAttemptError(
            exc, client, settings_loaded, settings_load_error
        ) from exc


def account_payload(client, session_file: Path, action: str) -> dict[str, Any]:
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

    return {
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
        "session_saved": session_file.is_file(),
        "session_validation": "sessionid",
        "instagrapi_version": package_version("instagrapi"),
        "app_version": client.device_settings.get("app_version"),
        "checked_at": datetime.now().astimezone().isoformat(),
        "action": action,
    }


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


def safe_login_diagnostics(
    exc: Exception,
    client: Any,
    session_file: Path,
    *,
    settings_loaded: bool = False,
    settings_load_error: str | None = None,
) -> dict[str, Any]:
    """Return fixed, non-secret login-stage facts; never serialize raw responses."""
    device_settings = getattr(client, "device_settings", {}) if client else {}
    if not isinstance(device_settings, dict):
        device_settings = {}

    def present(value: Any) -> bool:
        return value is not None and bool(str(value).strip())

    result: dict[str, Any] = {
        "python_version": platform.python_version(),
        "platform": platform.system(),
        "session_file_exists": session_file.is_file(),
        "saved_session_cookie_present": False,
        "client_initialized": client is not None,
        "settings_loaded_from_session": bool(settings_loaded),
        "settings_load_error": settings_load_error,
        "device_profile_available": bool(device_settings),
        "app_version": device_settings.get("app_version"),
        "app_version_code": device_settings.get("app_version_code"),
        "device_id_present": present(getattr(client, "device_id", None) or device_settings.get("device_id")) if client else False,
        "phone_id_present": present(getattr(client, "phone_id", None) or device_settings.get("phone_id")) if client else False,
        "uuid_present": present(getattr(client, "uuid", None) or device_settings.get("uuid")) if client else False,
        "bloks_hash_present": bool(getattr(client, "bloks_versioning_id", None)) if client else False,
        "login_exception": type(exc).__name__,
    }

    try:
        if session_file.is_file():
            saved = json.loads(session_file.read_text(encoding="utf-8"))
            cookies = saved.get("cookies", {}) if isinstance(saved, dict) else {}
            result["saved_session_cookie_present"] = bool(
                isinstance(cookies, dict) and cookies.get("sessionid")
            )
        else:
            result["saved_session_cookie_present"] = False
    except Exception:
        result["saved_session_cookie_present"] = None

    initial = getattr(exc, "caa_initial_outcome", None)
    if isinstance(initial, dict):
        reason = str(initial.get("reason") or "")
        allowed_reasons = {
            "CAA login did not return a session",
            "CAA preflight did not return account access and attestation data",
        }
        result["caa_initial"] = {
            "logged_in": bool(initial.get("logged_in")),
            "reason": reason if reason in allowed_reasons else ("other" if reason else None),
            "fallback_marker_present": False,
            "two_factor_context_present": False,
            "http_status": getattr(getattr(exc, "caa_initial_response", None), "status_code", None),
        }
        try:
            markers = client._caa_result_action_markers(initial) if client else []
            result["caa_initial"]["fallback_marker_present"] = any(
                str(marker).startswith("CAA_LOGIN_FALLBACK:") for marker in markers
            )
            result["caa_initial"]["two_factor_context_present"] = bool(
                client._extract_two_step_verification_context(initial)
            ) if client else False
        except Exception:
            result["caa_initial"]["inspection_available"] = False

    response = getattr(exc, "response", None)
    status_code = getattr(response, "status_code", None)
    if status_code is not None:
        result["error_http_status"] = status_code
    return result


def main() -> None:
    client = None
    session_file = session_file_path()
    action = "unknown"
    login_attempted = False
    try:
        request = json.load(sys.stdin)
        action = str(request.get("action", ""))
        if action not in {"login", "status", "profile", "publish_image", "publish_reel"}:
            raise RuntimeError("Unknown bridge action.")

        with session_file_lock(session_file):
            if action == "login":
                login_attempted = True
                ensure_environment()
                client = login_with_password(session_file)
                emit(account_payload(client, session_file, action))

            client = restore_saved_session(session_file)

            if action in {"status", "profile"}:
                emit(account_payload(client, session_file, action))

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
        login_error = exc.original_exception if isinstance(exc, LoginAttemptError) else exc
        diagnostic_client = exc.client if isinstance(exc, LoginAttemptError) else client
        settings_loaded = exc.settings_loaded if isinstance(exc, LoginAttemptError) else False
        settings_load_error = exc.settings_load_error if isinstance(exc, LoginAttemptError) else None
        password = os.environ.get("IG_PASSWORD", "")
        message = str(login_error).replace(password, "[REDACTED]") if password else str(login_error)
        try:
            installed_version = package_version("instagrapi")
        except Exception:
            installed_version = "unknown"

        hint = None
        if type(login_error).__name__ == "ClientNeedsUpgradeError":
            hint = (
                "Stop further login retries. This may be the legacy needs_upgrade fallback after "
                "CAA returned no usable session; it does not prove the account password is wrong "
                "or that changing app profiles will fix it. Review the account in the official "
                "Instagram app and use the sanitized CAA diagnostics below."
            )
        elif isinstance(login_error, SessionUnavailableError):
            hint = "Use .iglogin once to create or repair the local session. .igstatus and .profile never perform password login."

        emit({
            "ok": False,
            "error_type": type(login_error).__name__,
            "error": message[:700],
            "instagrapi_version": installed_version,
            "login_attempted": login_attempted,
            "recovery_hint": hint,
            "diagnostics": safe_login_diagnostics(
                login_error,
                diagnostic_client,
                session_file,
                settings_loaded=settings_loaded,
                settings_load_error=settings_load_error,
            ),
        }, 1)


if __name__ == "__main__":
    main()
