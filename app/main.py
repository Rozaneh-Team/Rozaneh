"""Rozaneh — FastAPI application: panel API + SPA host (v1.01)."""

from __future__ import annotations

import asyncio
import logging
import json
import sqlite3
import secrets
import shutil
import tempfile
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from . import config, db, feeds, pipeline, publish, scheduler, security, live, topics as topics_mod, translate, video as video_mod

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("rozaneh")


class _HttpxSecretFilter(logging.Filter):
    """httpx INFO request logs contain full URLs, including Telegram bot tokens."""
    def filter(self, record: logging.LogRecord) -> bool:
        if record.getMessage().startswith("HTTP Request:"):
            record.msg = "HTTP request completed (URL suppressed)"
            record.args = ()
        return True


logging.getLogger("httpx").addFilter(_HttpxSecretFilter())

STARTED_AT = time.time()


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.get_conn()
    logger.info("Rozaneh %s starting — data dir %s", config.VERSION, config.DATA_DIR)
    scheduler.start()
    try:
        yield
    finally:
        await scheduler.stop()
        await live.stop()


app = FastAPI(
    title="Rozaneh",
    version=config.VERSION,
    docs_url="/api/docs",
    redoc_url=None,
    lifespan=lifespan,
)

if config.STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(config.STATIC_DIR)), name="static")
    app.mount("/assets", StaticFiles(directory=str(config.STATIC_DIR / "assets")), name="assets")

auth = Depends(security.require_auth)


@app.exception_handler(RequestValidationError)
async def safe_validation_errors(request: Request, exc: RequestValidationError):
    # Pydantic's default response can echo invalid input including stream keys.
    if request.url.path.startswith("/api/live/"):
        return JSONResponse({"detail":"live_destination_invalid"}, status_code=422, headers={"Cache-Control":"no-store"})
    return await request_validation_exception_handler(request, exc)

# Record only selected management actions, never payloads, URL parameters or
# credentials. Pipeline/video events are logged separately with their outcome.
_AUDIT_ROUTES = {
    "/api/feeds", "/api/feeds/bulk", "/api/feeds/reorder", "/api/feeds/{feed_id}",
    "/api/topics", "/api/topics/{topic_id}",
    "/api/destinations", "/api/destinations/{destination_id}",
    "/api/jobs", "/api/jobs/{job_id}", "/api/items/{item_id}",
    "/api/items/clear", "/api/settings", "/api/creators", "/api/admin/sessions",
    "/api/admin/archive/clear", "/api/video/settings", "/api/video/ai-settings",
    "/api/video/analyze", "/api/video/upload", "/api/video/cancel/{job_id}",
    "/api/video/analyses/{job_id}",
}


@app.middleware("http")
async def audit_management_actions(request: Request, call_next):
    response = await call_next(request)
    route = request.scope.get("route")
    template = getattr(route, "path", "")
    if request.method in {"POST", "PATCH", "PUT", "DELETE"} and template in _AUDIT_ROUTES and 200 <= response.status_code < 300:
        try:
            db.log(None, f"{request.method} {template} (HTTP {response.status_code})", level="admin", code="management_action")
        except Exception:
            # Logging failure must not turn a successful write into a duplicate retry.
            logger.warning("Could not record management action")
    return response


def fail(code: str, status: int = 400) -> None:
    """Raise a localisable, machine-readable error."""
    raise HTTPException(status_code=status, detail=code)


# ── schemas ─────────────────────────────────────────────────────────────────


class LoginPayload(BaseModel):
    password: str


class FeedPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: str | None = None
    url: str | None = None
    enabled: int | bool | None = None
    icon: str | None = None
    color: str | None = None
    show_url: int | bool | None = None


class BulkFeedPayload(BaseModel):
    text: str = ""


class ReorderPayload(BaseModel):
    ids: list[int] = []


class TopicPayload(BaseModel):
    name: str | None = None
    name_en: str | None = None
    emoji: str | None = None
    keywords: str | None = None
    enabled: int | bool | None = None


class TopicTestPayload(BaseModel):
    title: str = ""
    summary: str = ""


class DestinationPayload(BaseModel):
    name: str | None = None
    platform: str | None = None
    chat_id: str | None = None
    bot_token: str | None = None
    topic_filter: str | None = None
    footer: str | None = None
    parse_mode: str | None = None
    enabled: int | bool | None = None


class JobPayload(BaseModel):
    name: str | None = None
    enabled: int | bool | None = None
    schedule_times: str | list[str] | None = None
    interval_minutes: int | None = None
    window_hours: int | None = None
    max_items: int | None = None
    translate: int | bool | None = None
    include_summary: int | bool | None = None
    send_image: int | bool | None = None
    only_unseen: int | bool | None = None
    source_check: int | bool | None = None
    show_topic: int | bool | None = None
    show_hashtag: int | bool | None = None
    show_link: int | bool | None = None
    show_source: int | bool | None = None
    show_signature: int | bool | None = None
    feed_ids: list[int] | None = None
    topic_ids: list[int] | None = None
    destination_ids: list[int] | None = None


class RunPayload(BaseModel):
    dry_run: bool = False
    max_items: int | None = None


class SettingsPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    panel_title: str | None = None
    timezone: str | None = None
    theme: str | None = None
    language: str | None = None
    translate_provider: str | None = None
    translate_fallback: str | None = None
    translate_target: str | None = None
    translate_post_edit: int | bool | None = None
    translate_preserve: int | bool | None = None
    translate_glossary: str | None = None
    deepseek_base_url: str | None = None
    deepseek_model: str | None = None
    deepseek_api_key: str | None = None
    openai_base_url: str | None = None
    openai_model: str | None = None
    openai_api_key: str | None = None
    global_footer: str | None = None
    max_message_chars: str | int | None = None
    signature_enabled: int | bool | None = None
    feedback_webhook: str | None = None


class CreatorsPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    edit_token: str
    feedback_bot_token: str | None = None
    feedback_chat_id: str | None = None
    clear_feedback_bot_token: bool = False
    creator1_name: str | None = None
    creator1_name_en: str | None = None
    creator1_role_fa: str | None = None
    creator1_role_en: str | None = None
    creator1_bio_fa: str | None = None
    creator1_bio_en: str | None = None
    creator1_telegram: str | None = None
    creator1_github: str | None = None
    creator1_email: str | None = None
    creator1_website: str | None = None
    creator1_photo: str | None = None
    creator1_youtube: str | None = None
    creator1_channel: str | None = None
    creator2_name: str | None = None
    creator2_name_en: str | None = None
    creator2_role_fa: str | None = None
    creator2_role_en: str | None = None
    creator2_bio_fa: str | None = None
    creator2_bio_en: str | None = None
    creator2_telegram: str | None = None
    creator2_github: str | None = None
    creator2_email: str | None = None
    creator2_website: str | None = None
    creator2_photo: str | None = None
    creator2_youtube: str | None = None
    creator2_channel: str | None = None
    creator3_name: str | None = None
    creator3_name_en: str | None = None
    creator3_role_fa: str | None = None
    creator3_role_en: str | None = None
    creator3_bio_fa: str | None = None
    creator3_bio_en: str | None = None
    creator3_telegram: str | None = None
    creator3_github: str | None = None
    creator3_email: str | None = None
    creator3_website: str | None = None
    creator3_photo: str | None = None
    creator3_youtube: str | None = None
    creator3_channel: str | None = None


class PasswordPayload(BaseModel):
    current_password: str
    new_password: str = Field(min_length=5)


class ResendPayload(BaseModel):
    destination_ids: list[int] | None = None


class PreviewPayload(BaseModel):
    destination_id: int | None = None


class FeedbackPayload(BaseModel):
    kind: str = "message"
    name: str = ""
    contact: str = ""
    message: str = ""


class ImportPayload(BaseModel):
    payload: dict[str, Any]
    confirm: bool = False


class VideoAnalyzePayload(BaseModel):
    url: str = ""
    title: str = ""
    transcript: str = ""
    mode: str = "manual"
    wait: bool = False


class VideoSettingsPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    smart: bool | None = None
    interval_minutes: int | None = None
    summarize: bool | None = None
    frames: bool | None = None


class VideoAISettingsPayload(BaseModel):
    provider: str | None = None
    base_url: str = "https://api.openai.com/v1"
    model: str = "gpt-4o-mini"
    api_key: str = ""
    clear_key: bool = False
    vision: bool = False


# ── helpers ─────────────────────────────────────────────────────────────────


def as_int(value: Any, default: int = 1) -> int:
    if value is None:
        return default
    if isinstance(value, bool):
        return 1 if value else 0
    try:
        return 1 if int(value) else 0
    except (TypeError, ValueError):
        return default


def mask_secret(token: str) -> str:
    token = token or ""
    if not token:
        return ""
    if len(token) <= 10:
        return "•" * len(token)
    return f"{token[:6]}••••{token[-4:]}"


def feed_public(row: dict) -> dict:
    data = dict(row)
    data["is_ok"] = str(data.get("last_status", "")).startswith("ok")
    return data


def destination_public(row: dict) -> dict:
    data = dict(row)
    data["bot_token"] = mask_secret(data.get("bot_token", ""))
    data["has_token"] = bool(row.get("bot_token"))
    return data


def topic_public(row: dict) -> dict:
    data = dict(row)
    data["name_en"] = data.get("name_en") or data.get("name")
    return data


def job_public(row: dict) -> dict:
    data = dict(row)
    data["feed_ids"] = [int(x) for x in db.load_list(row.get("feed_ids"))]
    data["topic_ids"] = [int(x) for x in db.load_list(row.get("topic_ids"))]
    data["destination_ids"] = [int(x) for x in db.load_list(row.get("destination_ids"))]
    nxt = scheduler.next_run(row)
    data["next_run"] = nxt.replace(microsecond=0).isoformat() if nxt else ""
    try:
        data["last_result_obj"] = db.load_list(row.get("last_result")) or _json_or_none(row.get("last_result"))
    except Exception:  # noqa: BLE001
        data["last_result_obj"] = None
    return data


def _json_or_none(raw: Any) -> Any:
    import json

    if not raw:
        return None
    try:
        value = json.loads(raw)
        return value if isinstance(value, dict) else None
    except (TypeError, ValueError):
        return None


def clean_schedule(value: str | list[str] | None) -> str:
    if value is None:
        return "[]"
    parts = value if isinstance(value, list) else str(value).replace("،", ",").split(",")
    cleaned: list[str] = []
    for part in parts:
        part = str(part).strip()
        if ":" not in part:
            continue
        hh, _, mm = part.partition(":")
        try:
            hour, minute = int(hh), int(mm)
        except ValueError:
            continue
        if not (0 <= hour <= 23 and 0 <= minute <= 59):
            continue
        token = f"{hour:02d}:{minute:02d}"
        if token not in cleaned:
            cleaned.append(token)
    return db.dump(sorted(cleaned))


SECRET_SETTINGS = {"password_hash", "password_salt", "deepseek_api_key", "openai_api_key", "video_ai_api_key", "feedback_bot_token"}


def settings_public() -> dict:
    data = db.all_settings()
    for key in SECRET_SETTINGS:
        data.pop(key, None)
    data["deepseek_api_key"] = mask_secret(db.get_setting("deepseek_api_key"))
    data["openai_api_key"] = mask_secret(db.get_setting("openai_api_key"))
    data["deepseek_key_set"] = bool(db.get_setting("deepseek_api_key"))
    data["openai_key_set"] = bool(db.get_setting("openai_api_key"))
    data["password_is_bootstrap"] = security.password_is_bootstrap()
    return data


def creators_public() -> list[dict]:
    out = []
    for idx in (1, 2, 3):
        out.append(
            {
                "slot": idx,
                "name": db.get_setting(f"creator{idx}_name"),
                "name_en": db.get_setting(f"creator{idx}_name_en"),
                "role_fa": db.get_setting(f"creator{idx}_role_fa"),
                "role_en": db.get_setting(f"creator{idx}_role_en"),
                "bio_fa": db.get_setting(f"creator{idx}_bio_fa"),
                "bio_en": db.get_setting(f"creator{idx}_bio_en"),
                "telegram": db.get_setting(f"creator{idx}_telegram"),
                "github": db.get_setting(f"creator{idx}_github"),
                "email": db.get_setting(f"creator{idx}_email"),
                "website": db.get_setting(f"creator{idx}_website"),
                "photo": db.get_setting(f"creator{idx}_photo"),
                "youtube": db.get_setting(f"creator{idx}_youtube"),
                "channel": db.get_setting(f"creator{idx}_channel"),
            }
        )
    return out


# ── meta / auth ─────────────────────────────────────────────────────────────


@app.get("/api/meta")
async def meta(request: Request) -> dict:
    return {
        "app": config.APP_NAME,
        "app_fa": config.APP_NAME_FA,
        "version": config.VERSION,
        "version_step": config.VERSION_STEP,
        "tagline": config.APP_TAGLINE,
        "tagline_fa": config.APP_TAGLINE_FA,
        "themes": config.THEMES,
        "languages": config.LANGUAGES,
        "platforms": config.PLATFORMS,
        "platform_rules": publish.rules_payload(),
        "translation_providers": config.TRANSLATION_PROVIDERS,
        "authenticated": security.is_authenticated(request),
        "bootstrap_password": security.password_is_bootstrap(),
        "defaults": {
            "theme": db.get_setting("theme") or "slate",
            "language": db.get_setting("language") or "fa",
            "timezone": db.get_setting("timezone") or config.DEFAULT_TZ,
            "panel_title": db.get_setting("panel_title") or config.APP_NAME,
        },
    }


@app.post("/api/login")
async def login(payload: LoginPayload, request: Request) -> JSONResponse:
    if not security.verify_password(payload.password):
        await asyncio.sleep(0.4)
        fail("password_wrong", 401)
    token = security.create_session(request.headers.get("user-agent", ""))
    response = JSONResponse({"ok": True})
    response.set_cookie(
        config.COOKIE_NAME,
        token,
        max_age=config.SESSION_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=config.COOKIE_SECURE,
        path="/",
    )
    db.log(None, "login ok", level="auth", code="login_ok")
    return response


@app.post("/api/logout")
async def logout(request: Request) -> JSONResponse:
    token = security.current_token(request)
    if token:
        security.destroy_session(token)
    response = JSONResponse({"ok": True})
    response.delete_cookie(config.COOKIE_NAME, path="/")
    return response


@app.get("/api/me")
async def me(request: Request) -> dict:
    return {
        "authenticated": security.is_authenticated(request),
        "panel_title": db.get_setting("panel_title") or config.APP_NAME,
        "timezone": db.get_setting("timezone") or config.DEFAULT_TZ,
        "theme": db.get_setting("theme") or "slate",
        "language": db.get_setting("language") or "fa",
        "version": config.VERSION,
    }


@app.post("/api/password")
async def change_password(payload: PasswordPayload, _: None = auth) -> dict:
    if not security.verify_password(payload.current_password):
        fail("password_current_wrong")
    security.set_password(payload.new_password)
    db.log(None, "password changed", level="auth", code="password_changed")
    return {"ok": True}


# ── optional local OBS relay ───────────────────────────────────────────────


class LiveDestination(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    server: str = Field(min_length=1, max_length=2000)
    key: str = Field(min_length=1, max_length=2000, repr=False)


class LiveStartPayload(BaseModel):
    destinations: list[LiveDestination] = Field(min_length=1, max_length=3)


@app.get("/api/live/status")
async def live_status(_: None = auth) -> JSONResponse:
    return JSONResponse(await live.status(), headers={"Cache-Control":"no-store"})


@app.post("/api/live/start")
async def live_start(payload: LiveStartPayload, request: Request, _: None = auth) -> JSONResponse:
    _live_same_origin(request)
    try:
        result = await live.start([item.model_dump() for item in payload.destinations])
    except live.LiveError as exc:
        fail(str(exc))
    return JSONResponse(result, headers={"Cache-Control":"no-store"})


@app.post("/api/live/stop")
async def live_stop(request: Request, _: None = auth) -> dict:
    _live_same_origin(request)
    await live.stop()
    return {"ok":True}


def _live_same_origin(request: Request) -> None:
    # Reject a cross-origin browser command, even with an authenticated cookie.
    from urllib.parse import urlsplit
    origin = request.headers.get("origin")
    if origin:
        try:
            parsed = urlsplit(origin)
            if (parsed.scheme != request.url.scheme or parsed.netloc.lower() != request.headers.get("host", "").lower()
                    or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment):
                fail("live_origin_invalid", 403)
        except ValueError:
            fail("live_origin_invalid", 403)


# ── settings ────────────────────────────────────────────────────────────────


@app.get("/api/settings")
async def get_settings(_: None = auth) -> dict:
    return {"settings": settings_public()}


@app.patch("/api/settings")
async def patch_settings(payload: SettingsPayload, _: None = auth) -> dict:
    data = payload.model_dump(exclude_unset=True)

    if data.get("timezone"):
        from zoneinfo import ZoneInfo

        try:
            ZoneInfo(str(data["timezone"]))
        except Exception:  # noqa: BLE001
            fail("timezone_invalid")

    if data.get("theme") and data["theme"] not in {t["id"] for t in config.THEMES}:
        fail("theme_invalid")
    if data.get("language") and data["language"] not in {l["id"] for l in config.LANGUAGES}:
        fail("language_invalid")

    for secret_key in ("deepseek_api_key", "openai_api_key"):
        if secret_key in data:
            value = (data.pop(secret_key) or "").strip()
            if value and "•" not in value:
                db.set_setting(secret_key, value)
            elif not value:
                db.set_setting(secret_key, "")

    flags = {"translate_post_edit", "translate_preserve", "signature_enabled"}
    for key, value in data.items():
        if key in flags:
            db.set_setting(key, str(as_int(value)))
        elif value is not None:
            db.set_setting(key, str(value).strip())
    return {"ok": True, "settings": settings_public()}


@app.get("/api/creators")
async def get_creators(_: None = auth) -> dict:
    return {"creators": creators_public(), "feedback_chat_id": db.get_setting("feedback_chat_id"), "feedback_bot_set": bool(db.get_setting("feedback_bot_token"))}


# Short-lived, one-use edit grants are bound to the authenticated panel session.
_creator_attempts: dict[str, list[float]] = {}
_creator_unlocks: dict[str, tuple[str, float]] = {}


@app.post("/api/creators/unlock")
async def unlock_creators(payload: LoginPayload, request: Request, _: None = auth) -> dict:
    session = security.current_token(request) or ""
    now = time.monotonic()
    # Keep these in-memory maps bounded by removing old entries on use.
    for key, (_, expiry) in list(_creator_unlocks.items()):
        if expiry <= now:
            _creator_unlocks.pop(key, None)
    for key, timestamps in list(_creator_attempts.items()):
        if not timestamps or now - timestamps[-1] >= 300:
            _creator_attempts.pop(key, None)
    attempts = [t for t in _creator_attempts.get(session, []) if now - t < 300]
    if len(attempts) >= 5:
        fail("too_many_attempts", 429)
    if not security.verify_password(payload.password):
        attempts.append(now)
        _creator_attempts[session] = attempts
        fail("password_current_wrong")
    _creator_attempts.pop(session, None)
    token = secrets.token_urlsafe(32)
    _creator_unlocks[session] = (token, now + 1800)
    return {"ok": True, "edit_token": token}


@app.patch("/api/creators")
async def patch_creators(payload: CreatorsPayload, request: Request, _: None = auth) -> dict:
    session = security.current_token(request) or ""
    grant = _creator_unlocks.get(session)
    if not grant or grant[1] <= time.monotonic() or not secrets.compare_digest(grant[0], payload.edit_token):
        fail("creator_unlock_required", 403)
    data = payload.model_dump(exclude_unset=True)
    data.pop("edit_token", None)
    clear = data.pop("clear_feedback_bot_token", False)
    token = (data.pop("feedback_bot_token", None) or "").strip()
    if clear:
        db.set_setting("feedback_bot_token", "")
    elif token:
        if not __import__("re").fullmatch(r"[0-9]{5,20}:[A-Za-z0-9_-]{20,100}", token):
            fail("feedback_token_invalid")
        db.set_setting("feedback_bot_token", token)
    for key, value in data.items():
        if value is not None:
            db.set_setting(key, str(value).strip()[:2000])
    _creator_unlocks.pop(session, None)
    return {"ok": True, "creators": creators_public()}


# ── feeds ───────────────────────────────────────────────────────────────────


@app.get("/api/feeds")
async def list_feeds(_: None = auth) -> dict:
    rows = db.query("SELECT * FROM feeds ORDER BY sort_order, id DESC")
    return {"feeds": [feed_public(r) for r in rows]}


@app.post("/api/feeds")
async def create_feed(payload: FeedPayload, _: None = auth) -> dict:
    url = (payload.url or "").strip()
    if not url.startswith(("http://", "https://")):
        fail("url_invalid")
    title = (payload.title or "").strip() or url.split("//", 1)[-1][:60]
    max_order = db.query_one("SELECT COALESCE(MAX(sort_order), 0) AS m FROM feeds")["m"]
    feed_id = db.execute(
        """INSERT INTO feeds(title, url, language, icon, color, show_url, sort_order, enabled, created_at)
           VALUES(?,?,?,?,?,?,?,?,?)""",
        (
            title,
            url,
            "auto",
            (payload.icon or "📰").strip()[:4],
            (payload.color or "teal").strip(),
            as_int(payload.show_url, 1),
            int(max_order) + 10,
            as_int(payload.enabled, 1),
            db.now_iso(),
        ),
    )
    return {"ok": True, "id": feed_id}


@app.post("/api/feeds/bulk")
async def bulk_feeds(payload: BulkFeedPayload, _: None = auth) -> dict:
    created = 0
    max_order = db.query_one("SELECT COALESCE(MAX(sort_order), 0) AS m FROM feeds")["m"]
    for line in (payload.text or "").splitlines():
        line = line.strip()
        if not line.startswith(("http://", "https://")):
            continue
        if db.query_one("SELECT id FROM feeds WHERE url = ?", (line,)):
            continue
        max_order += 10
        db.execute(
            """INSERT INTO feeds(title, url, language, icon, color, show_url, sort_order, enabled, created_at)
               VALUES(?,?,?,?,?,?,?,?,?)""",
            (line.split("//", 1)[-1][:60], line, "auto", "📰", "teal", 1, int(max_order), 1, db.now_iso()),
        )
        created += 1
    return {"ok": True, "created": created}


@app.post("/api/feeds/reorder")
async def reorder_feeds(payload: ReorderPayload, _: None = auth) -> dict:
    for index, feed_id in enumerate(payload.ids):
        db.execute("UPDATE feeds SET sort_order = ? WHERE id = ?", ((index + 1) * 10, int(feed_id)))
    return {"ok": True}


@app.patch("/api/feeds/{feed_id}")
async def update_feed(feed_id: int, payload: FeedPayload, _: None = auth) -> dict:
    current = db.query_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
    if not current:
        fail("feed_not_found", 404)
    data = payload.model_dump(exclude_unset=True)
    fields: dict[str, Any] = {}
    for key in ("title", "url", "icon", "color"):
        if key in data and data[key] is not None:
            fields[key] = str(data[key]).strip()
    if "show_url" in data:
        fields["show_url"] = as_int(data["show_url"], 1)
    if "enabled" in data:
        fields["enabled"] = as_int(data["enabled"], 1)
    if fields:
        assignments = ", ".join(f"{k} = ?" for k in fields)
        db.execute(f"UPDATE feeds SET {assignments} WHERE id = ?", (*fields.values(), feed_id))
    return {"ok": True}


@app.delete("/api/feeds/{feed_id}")
async def delete_feed(feed_id: int, _: None = auth) -> dict:
    db.execute("DELETE FROM feeds WHERE id = ?", (feed_id,))
    return {"ok": True}


@app.post("/api/feeds/test")
async def test_feed(payload: FeedPayload, _: None = auth) -> dict:
    url = (payload.url or "").strip()
    if not url.startswith(("http://", "https://")):
        fail("url_invalid")
    try:
        items = await feeds.fetch_source({"url": url, "title": "test"})
    except feeds.FeedError as exc:
        return {"ok": False, "error": str(exc)}
    window = [it for it in items if feeds.within_window(it, 24)]
    return {
        "ok": True,
        "total": len(items),
        "in_window": len(window),
        "samples": [
            {"title": it["title"], "link": it["link"], "published": it["published"], "image": it.get("image", "")}
            for it in window[:6]
        ],
    }


@app.post("/api/feeds/{feed_id}/check")
async def check_feed(feed_id: int, _: None = auth) -> dict:
    feed = db.query_one("SELECT * FROM feeds WHERE id = ?", (feed_id,))
    if not feed:
        fail("feed_not_found", 404)
    try:
        items = await feeds.fetch_source(feed)
    except feeds.FeedError as exc:
        db.execute(
            "UPDATE feeds SET last_checked = ?, last_status = ? WHERE id = ?",
            (db.now_iso(), f"error: {exc}"[:200], feed_id),
        )
        db.log(None, f"Source #{feed_id} check failed", level="warn", code="feed_check_failed")
        return {"ok": False, "error": str(exc)}
    window = [it for it in items if feeds.within_window(it, 24)]
    db.execute(
        "UPDATE feeds SET last_checked = ?, last_status = ?, last_count = ? WHERE id = ?",
        (db.now_iso(), "ok", len(window), feed_id),
    )
    db.log(None, f"Source #{feed_id} checked: {len(items)} items, {len(window)} recent", code="feed_check_ok")
    return {
        "ok": True,
        "total": len(items),
        "in_window": len(window),
        "samples": [{"title": it["title"], "published": it["published"]} for it in window[:5]],
    }


# ── topics ──────────────────────────────────────────────────────────────────


@app.get("/api/topics")
async def list_topics(_: None = auth) -> dict:
    return {"topics": [topic_public(r) for r in db.query("SELECT * FROM topics ORDER BY id")]}


@app.post("/api/topics")
async def create_topic(payload: TopicPayload, _: None = auth) -> dict:
    if not (payload.name or "").strip():
        fail("name_required")
    topic_id = db.execute(
        "INSERT INTO topics(name, name_en, emoji, keywords, enabled, created_at) VALUES(?,?,?,?,?,?)",
        (
            payload.name.strip(),
            (payload.name_en or payload.name).strip(),
            (payload.emoji or "").strip()[:4],
            (payload.keywords or "").strip(),
            as_int(payload.enabled, 1),
            db.now_iso(),
        ),
    )
    return {"ok": True, "id": topic_id}


@app.patch("/api/topics/{topic_id}")
async def update_topic(topic_id: int, payload: TopicPayload, _: None = auth) -> dict:
    data = payload.model_dump(exclude_unset=True)
    fields: dict[str, Any] = {}
    for key in ("name", "name_en", "emoji", "keywords"):
        if key in data and data[key] is not None:
            fields[key] = str(data[key]).strip()
    if "enabled" in data:
        fields["enabled"] = as_int(data["enabled"], 1)
    if fields:
        assignments = ", ".join(f"{k} = ?" for k in fields)
        db.execute(f"UPDATE topics SET {assignments} WHERE id = ?", (*fields.values(), topic_id))
    return {"ok": True}


@app.delete("/api/topics/{topic_id}")
async def delete_topic(topic_id: int, _: None = auth) -> dict:
    db.execute("DELETE FROM topics WHERE id = ?", (topic_id,))
    return {"ok": True}


@app.post("/api/topics/test")
async def test_topics(payload: TopicTestPayload, _: None = auth) -> dict:
    rows = db.query("SELECT * FROM topics ORDER BY id")
    scored = []
    for row in rows:
        score = topics_mod.score_topic(row, payload.title, payload.summary)
        if score:
            scored.append(
                {
                    "id": row["id"],
                    "name": row["name"],
                    "name_en": row.get("name_en") or row["name"],
                    "emoji": row.get("emoji", ""),
                    "score": score,
                }
            )
    scored.sort(key=lambda r: r["score"], reverse=True)
    best, _, _ = topics_mod.classify(rows, payload.title, payload.summary)
    return {"ok": True, "matches": scored, "best_id": best["id"] if best else 0}


# ── destinations ────────────────────────────────────────────────────────────


@app.get("/api/destinations")
async def list_destinations(_: None = auth) -> dict:
    rows = db.query("SELECT * FROM destinations ORDER BY id DESC")
    return {"destinations": [destination_public(r) for r in rows]}


@app.post("/api/destinations")
async def create_destination(payload: DestinationPayload, _: None = auth) -> dict:
    if not (payload.chat_id or "").strip():
        fail("chat_id_required")
    platform = (payload.platform or "telegram").lower()
    if platform not in publish.PLATFORMS:
        fail("platform_unsupported")
    destination_id = db.execute(
        """INSERT INTO destinations
           (name, platform, chat_id, bot_token, topic_filter, footer, parse_mode, enabled, created_at)
           VALUES(?,?,?,?,?,?,?,?,?)""",
        (
            (payload.name or "").strip() or platform,
            platform,
            payload.chat_id.strip(),
            (payload.bot_token or "").strip(),
            (payload.topic_filter or "").strip(),
            (payload.footer or "").strip(),
            (payload.parse_mode or "HTML").upper(),
            as_int(payload.enabled, 1),
            db.now_iso(),
        ),
    )
    return {"ok": True, "id": destination_id}


@app.patch("/api/destinations/{destination_id}")
async def update_destination(destination_id: int, payload: DestinationPayload, _: None = auth) -> dict:
    current = db.query_one("SELECT * FROM destinations WHERE id = ?", (destination_id,))
    if not current:
        fail("destination_not_found", 404)
    data = payload.model_dump(exclude_unset=True)
    fields: dict[str, Any] = {}
    for key in ("name", "chat_id", "topic_filter", "footer"):
        if key in data and data[key] is not None:
            fields[key] = str(data[key]).strip()
    if data.get("platform"):
        platform = str(data["platform"]).lower()
        if platform not in publish.PLATFORMS:
            fail("platform_unsupported")
        fields["platform"] = platform
    if data.get("parse_mode"):
        fields["parse_mode"] = str(data["parse_mode"]).upper()
    if "bot_token" in data:
        token = (data["bot_token"] or "").strip()
        if token and "•" not in token:
            fields["bot_token"] = token
    if "enabled" in data:
        fields["enabled"] = as_int(data["enabled"], 1)
    if fields:
        assignments = ", ".join(f"{k} = ?" for k in fields)
        db.execute(f"UPDATE destinations SET {assignments} WHERE id = ?", (*fields.values(), destination_id))
    return {"ok": True}


@app.delete("/api/destinations/{destination_id}")
async def delete_destination(destination_id: int, _: None = auth) -> dict:
    db.execute("DELETE FROM destinations WHERE id = ?", (destination_id,))
    return {"ok": True}


@app.post("/api/destinations/{destination_id}/verify")
async def verify_destination(destination_id: int, _: None = auth) -> dict:
    """Ask the messenger about the bot token + channel — no message is posted."""
    row = db.query_one("SELECT * FROM destinations WHERE id = ?", (destination_id,))
    if not row:
        fail("destination_not_found", 404)
    ok, detail, info = await publish.verify(row)
    db.execute(
        "UPDATE destinations SET last_test_at = ?, last_test_ok = ?, last_test_msg = ? WHERE id = ?",
        (db.now_iso(), 1 if ok else 0, (detail if ok else f"verify:{detail}")[:300], destination_id),
    )
    return {"ok": ok, "detail": detail, "info": info}


@app.post("/api/destinations/{destination_id}/test")
async def test_destination(destination_id: int, _: None = auth) -> dict:
    row = db.query_one("SELECT * FROM destinations WHERE id = ?", (destination_id,))
    if not row:
        fail("destination_not_found", 404)
    ok, detail = await publish.test_destination(row)
    db.execute(
        "UPDATE destinations SET last_test_at = ?, last_test_ok = ?, last_test_msg = ? WHERE id = ?",
        (db.now_iso(), 1 if ok else 0, detail[:300], destination_id),
    )
    return {"ok": ok, "detail": detail}


# ── jobs ────────────────────────────────────────────────────────────────────


@app.get("/api/jobs")
async def list_jobs(_: None = auth) -> dict:
    return {"jobs": [job_public(r) for r in db.query("SELECT * FROM jobs ORDER BY id DESC")]}


@app.post("/api/jobs")
async def create_job(payload: JobPayload, _: None = auth) -> dict:
    if not (payload.name or "").strip():
        fail("name_required")
    job_id = db.execute(
        """INSERT INTO jobs
           (name, enabled, schedule_times, interval_minutes, window_hours, max_items, translate,
            include_summary, send_image, only_unseen, source_check, show_topic, show_hashtag, show_link, show_source, show_signature, feed_ids, topic_ids, destination_ids, created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            payload.name.strip(),
            as_int(payload.enabled, 1),
            clean_schedule(payload.schedule_times),
            max(0, int(payload.interval_minutes or 0)),
            max(1, int(payload.window_hours or 24)),
            max(0, int(payload.max_items if payload.max_items is not None else 8)),
            as_int(payload.translate, 1),
            as_int(payload.include_summary, 1),
            as_int(payload.send_image, 1),
            as_int(payload.only_unseen, 1),
            as_int(payload.source_check, 0),
            *(as_int(getattr(payload, key), 1) for key in ("show_topic", "show_hashtag", "show_link", "show_source", "show_signature")),
            db.dump(payload.feed_ids or []),
            db.dump(payload.topic_ids or []),
            db.dump(payload.destination_ids or []),
            db.now_iso(),
        ),
    )
    return {"ok": True, "id": job_id}


@app.patch("/api/jobs/{job_id}")
async def update_job(job_id: int, payload: JobPayload, _: None = auth) -> dict:
    current = db.query_one("SELECT * FROM jobs WHERE id = ?", (job_id,))
    if not current:
        fail("job_not_found", 404)
    data = payload.model_dump(exclude_unset=True)
    fields: dict[str, Any] = {}
    if data.get("name") is not None:
        fields["name"] = str(data["name"]).strip()
    if "enabled" in data:
        fields["enabled"] = as_int(data["enabled"], 1)
    if "schedule_times" in data:
        fields["schedule_times"] = clean_schedule(data["schedule_times"])
    if data.get("interval_minutes") is not None:
        fields["interval_minutes"] = max(0, int(data["interval_minutes"]))
    if data.get("window_hours") is not None:
        fields["window_hours"] = max(1, int(data["window_hours"]))
    if data.get("max_items") is not None:
        fields["max_items"] = max(0, int(data["max_items"]))
    for flag in ("translate", "include_summary", "only_unseen", "send_image", "source_check", "show_topic", "show_hashtag", "show_link", "show_source", "show_signature"):
        if flag in data:
            fields[flag] = as_int(data[flag], 0 if flag == "source_check" else 1)
    for key in ("feed_ids", "topic_ids", "destination_ids"):
        if key in data and data[key] is not None:
            fields[key] = db.dump([int(x) for x in data[key]])
    if fields:
        assignments = ", ".join(f"{k} = ?" for k in fields)
        db.execute(f"UPDATE jobs SET {assignments} WHERE id = ?", (*fields.values(), job_id))
    updated = db.query_one("SELECT * FROM jobs WHERE id = ?", (job_id,))
    return {"ok": True, "job": job_public(updated) if updated else None}


@app.delete("/api/jobs/{job_id}")
async def delete_job(job_id: int, _: None = auth) -> dict:
    db.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
    return {"ok": True}


@app.post("/api/jobs/{job_id}/run")
async def run_job(job_id: int, payload: RunPayload, _: None = auth) -> dict:
    job = db.query_one("SELECT * FROM jobs WHERE id = ?", (job_id,))
    if not job:
        fail("job_not_found", 404)
    return await pipeline.run_job(
        job, dry_run=payload.dry_run, force=True, max_items_override=payload.max_items
    )


@app.get("/api/jobs/{job_id}/logs")
async def job_logs(job_id: int, limit: int = 60, _: None = auth) -> dict:
    rows = db.query(
        "SELECT * FROM logs WHERE job_id = ? ORDER BY id DESC LIMIT ?", (job_id, min(limit, 300))
    )
    return {"logs": rows}


# ── items ───────────────────────────────────────────────────────────────────


@app.get("/api/items")
async def list_items(status: str = "", q: str = "", limit: int = 60, _: None = auth) -> dict:
    sql = "SELECT * FROM items WHERE 1=1"
    params: list[Any] = []
    if status and status != "all":
        sql += " AND status = ?"
        params.append(status)
    if q:
        sql += " AND (title LIKE ? OR title_fa LIKE ?)"
        params.extend([f"%{q}%", f"%{q}%"])
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(min(limit, 200))
    rows = db.query(sql, params)
    for row in rows:
        row["destinations"] = db.load_list(row.get("destinations"))
    counts = {
        r["status"]: r["c"]
        for r in db.query("SELECT status, COUNT(*) AS c FROM items GROUP BY status")
    }
    return {"items": rows, "total": sum(counts.values()), "counts": counts}


@app.post("/api/items/{item_id}/resend")
async def resend(item_id: int, payload: ResendPayload, _: None = auth) -> dict:
    return await pipeline.resend_item(item_id, payload.destination_ids)


@app.post("/api/items/{item_id}/preview")
async def preview(item_id: int, payload: PreviewPayload, _: None = auth) -> dict:
    return await pipeline.preview_item(item_id, payload.destination_id)


@app.delete("/api/items/{item_id}")
async def delete_item(item_id: int, _: None = auth) -> dict:
    db.execute("DELETE FROM items WHERE id = ?", (item_id,))
    return {"ok": True}


@app.post("/api/items/clear")
async def clear_items(_: None = auth) -> dict:
    db.execute("DELETE FROM items")
    return {"ok": True}


# ── logs / dashboard ────────────────────────────────────────────────────────


@app.get("/api/logs")
async def list_logs(limit: int = 80, _: None = auth) -> dict:
    return {"logs": db.query("SELECT * FROM logs ORDER BY id DESC LIMIT ?", (max(1, min(limit, 300)),))}


@app.get("/api/dashboard")
async def dashboard(_: None = auth) -> dict:
    def count(sql: str) -> int:
        return int(db.query_one(sql)["c"])

    counts = {
        "feeds": count("SELECT COUNT(*) AS c FROM feeds WHERE enabled = 1"),
        "feeds_total": count("SELECT COUNT(*) AS c FROM feeds"),
        "topics": count("SELECT COUNT(*) AS c FROM topics WHERE enabled = 1"),
        "destinations": count("SELECT COUNT(*) AS c FROM destinations WHERE enabled = 1"),
        "jobs": count("SELECT COUNT(*) AS c FROM jobs WHERE enabled = 1"),
        "sent": count("SELECT COUNT(*) AS c FROM items WHERE status = 'sent'"),
        "failed": count("SELECT COUNT(*) AS c FROM items WHERE status = 'failed'"),
        "filtered": count("SELECT COUNT(*) AS c FROM items WHERE status = 'filtered'"),
        "translated": count("SELECT COUNT(*) AS c FROM items WHERE title_fa != ''"),
        "items": count("SELECT COUNT(*) AS c FROM items"),
        "with_image": count("SELECT COUNT(*) AS c FROM items WHERE image != ''"),
        "videos": count("SELECT COUNT(*) AS c FROM video_analyses WHERE status = 'done'"),
        "videos_running": count("SELECT COUNT(*) AS c FROM video_analyses WHERE status = 'running'"),
    }
    jobs = [job_public(r) for r in db.query("SELECT * FROM jobs ORDER BY id")]
    upcoming = sorted([j for j in jobs if j["next_run"]], key=lambda j: j["next_run"])[:5]
    recent = db.query("SELECT * FROM items ORDER BY id DESC LIMIT 8")
    for row in recent:
        row["destinations"] = db.load_list(row.get("destinations"))
    activity = db.query(
        """SELECT substr(created_at, 1, 10) AS day,
                  SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
                  SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
                  COUNT(*) AS total
           FROM items GROUP BY day ORDER BY day DESC LIMIT 14"""
    )
    return {
        "counts": counts,
        "jobs": jobs,
        "upcoming": [{"id": j["id"], "name": j["name"], "next_run": j["next_run"]} for j in upcoming],
        "recent_items": recent,
        "activity": activity,
        "logs": db.query("SELECT * FROM logs ORDER BY id DESC LIMIT 12"),
        "scheduler": scheduler.STATE,
        "settings": {
            "panel_title": db.get_setting("panel_title") or config.APP_NAME,
            "timezone": db.get_setting("timezone") or config.DEFAULT_TZ,
            "translate_provider": db.get_setting("translate_provider"),
            "global_footer": db.get_setting("global_footer"),
            "theme": db.get_setting("theme"),
            "language": db.get_setting("language"),
        },
    }


# ── admin ───────────────────────────────────────────────────────────────────


@app.get("/api/admin/overview")
async def admin_overview(_: None = auth) -> dict:
    size = 0
    try:
        size = config.DB_PATH.stat().st_size if config.DB_PATH.exists() else 0
    except OSError:
        size = 0
    sessions = db.query("SELECT token, created_at, expires_at, user_agent FROM sessions ORDER BY created_at DESC")
    return {
        "version": config.VERSION,
        "version_step": config.VERSION_STEP,
        "data_dir": str(config.DATA_DIR),
        "db_path": str(config.DB_PATH),
        "db_size": size,
        "uptime_seconds": int(time.time() - STARTED_AT),
        "python": __import__("sys").version.split(" ")[0],
        "scheduler": scheduler.STATE,
        "sessions": [
            {**s, "token": mask_secret(s["token"])} for s in sessions
        ],
        "counts": {
            "feeds": db.query_one("SELECT COUNT(*) AS c FROM feeds")["c"],
            "topics": db.query_one("SELECT COUNT(*) AS c FROM topics")["c"],
            "destinations": db.query_one("SELECT COUNT(*) AS c FROM destinations")["c"],
            "jobs": db.query_one("SELECT COUNT(*) AS c FROM jobs")["c"],
            "items": db.query_one("SELECT COUNT(*) AS c FROM items")["c"],
            "logs": db.query_one("SELECT COUNT(*) AS c FROM logs")["c"],
        },
        "password_is_bootstrap": security.password_is_bootstrap(),
    }


@app.get("/api/admin/export")
async def admin_export(include_items: int = 0, _: None = auth) -> dict:
    payload: dict[str, Any] = {
        "app": "Rozaneh",
        "version": config.VERSION,
        "exported_at": db.now_iso(),
        "settings": {
            k: v
            for k, v in db.all_settings().items()
            if k not in SECRET_SETTINGS
        },
        "feeds": db.query("SELECT * FROM feeds ORDER BY sort_order, id"),
        "topics": db.query("SELECT * FROM topics ORDER BY id"),
        # Bot tokens never leave the panel — not even in a backup file.
        "destinations": [
            {**row, "bot_token": ""}
            for row in db.query("SELECT * FROM destinations ORDER BY id")
        ],
        "jobs": db.query("SELECT * FROM jobs ORDER BY id"),
        "creators": creators_public(),
    }
    if include_items:
        payload["items"] = db.query("SELECT * FROM items ORDER BY id DESC LIMIT 1000")
    return payload


def _backup_id(row: dict) -> int | None:
    value = row.get("id")
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("invalid id")
    ident = int(value)
    if ident <= 0:
        raise ValueError("invalid id")
    return ident


def _backup_ids(value: Any) -> str:
    if isinstance(value, str):
        value = json.loads(value)
    if value is None:
        value = []
    if not isinstance(value, list):
        raise ValueError("invalid id list")
    ids = []
    for raw in value:
        if isinstance(raw, bool) or int(raw) <= 0:
            raise ValueError("invalid id list")
        ids.append(int(raw))
    return db.dump(ids)


def _restore_backup(data: dict) -> dict[str, int]:
    """Restore selected backup sections together or leave the DB unchanged."""
    imported = {"feeds": 0, "topics": 0, "destinations": 0, "jobs": 0}
    for name in imported:
        rows = data.get(name)
        if rows is not None and (not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows)):
            raise ValueError("invalid backup section")
    with db.transaction() as conn:
        if data.get("feeds") is not None:
            conn.execute("DELETE FROM feeds")
            for row in data["feeds"]:
                conn.execute(
                    """INSERT INTO feeds(id, title, url, language, icon, color, show_url, sort_order,
                                         enabled, created_at, last_checked, last_status, last_count)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (_backup_id(row), row.get("title", ""), row.get("url", ""),
                     row.get("language", "auto"), row.get("icon", "📰"), row.get("color", "teal"),
                     int(row.get("show_url", 1)), int(row.get("sort_order", 0)), int(row.get("enabled", 1)),
                     row.get("created_at") or db.now_iso(), "", "", 0),
                )
                imported["feeds"] += 1
        if data.get("topics") is not None:
            conn.execute("DELETE FROM topics")
            for row in data["topics"]:
                conn.execute(
                    "INSERT INTO topics(id, name, name_en, emoji, keywords, enabled, created_at) VALUES(?,?,?,?,?,?,?)",
                    (_backup_id(row), row.get("name", ""), row.get("name_en", ""), row.get("emoji", ""),
                     row.get("keywords", ""), int(row.get("enabled", 1)), row.get("created_at") or db.now_iso()),
                )
                imported["topics"] += 1
        if data.get("destinations") is not None:
            conn.execute("DELETE FROM destinations")
            for row in data["destinations"]:
                token = row.get("bot_token") or ""
                if "•" in token:
                    token = ""
                conn.execute(
                    """INSERT INTO destinations(id, name, platform, chat_id, bot_token, topic_filter, footer,
                                                parse_mode, enabled, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                    (_backup_id(row), row.get("name", ""), row.get("platform", "telegram"), row.get("chat_id", ""),
                     token, row.get("topic_filter", ""), row.get("footer", ""), row.get("parse_mode", "HTML"),
                     int(row.get("enabled", 1)), row.get("created_at") or db.now_iso()),
                )
                imported["destinations"] += 1
        if data.get("jobs") is not None:
            conn.execute("DELETE FROM jobs")
            for row in data["jobs"]:
                schedule = row.get("schedule_times", "[]")
                if isinstance(schedule, list):
                    schedule = db.dump(schedule)
                if not isinstance(schedule, str):
                    raise ValueError("invalid schedule")
                conn.execute(
                    """INSERT INTO jobs(id, name, enabled, schedule_times, interval_minutes, window_hours,
                                        max_items, translate, include_summary, send_image, only_unseen, source_check,
                                        show_topic, show_hashtag, show_link, show_source, show_signature,
                                        feed_ids, topic_ids, destination_ids, created_at)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (_backup_id(row), row.get("name", ""), int(row.get("enabled", 1)), schedule,
                     int(row.get("interval_minutes", 0)), int(row.get("window_hours", 24)),
                     int(row.get("max_items", 8)), int(row.get("translate", 1)),
                     int(row.get("include_summary", 1)), int(row.get("send_image", 1)),
                     int(row.get("only_unseen", 1)), as_int(row.get("source_check"), 0),
                     *(as_int(row.get(key), 1) for key in ("show_topic", "show_hashtag", "show_link", "show_source", "show_signature")),
                     _backup_ids(row.get("feed_ids")), _backup_ids(row.get("topic_ids")),
                     _backup_ids(row.get("destination_ids")), row.get("created_at") or db.now_iso()),
                )
                imported["jobs"] += 1
        if isinstance(data.get("settings"), dict):
            for key, value in data["settings"].items():
                if key in SECRET_SETTINGS or key.startswith(("creator1_", "creator2_", "creator3_")) or key == "feedback_chat_id":
                    continue
                if key in {"video_ai_provider", "video_ai_base_url"}:
                    current = conn.execute("SELECT value FROM settings WHERE key='video_ai_api_key'").fetchone()
                    if current and current[0]:
                        continue
                conn.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                             (key, str(value)))
    return imported


@app.post("/api/admin/import")
async def admin_import(payload: ImportPayload, _: None = auth) -> dict:
    if not payload.confirm:
        fail("confirm_required")
    try:
        # Never replace rules/destinations in the middle of a publication.
        async with pipeline.RUN_LOCK:
            imported = _restore_backup(payload.payload or {})
    except (ValueError, TypeError, sqlite3.Error, OverflowError):
        fail("backup_invalid")
    db.log(None, "settings imported", level="admin", code="import_done")
    return {"ok": True, "imported": imported}


@app.delete("/api/admin/sessions")
async def admin_clear_sessions(request: Request, _: None = auth) -> dict:
    current = security.current_token(request)
    db.execute("DELETE FROM sessions WHERE token != ?", (current or "",))
    return {"ok": True}


@app.post("/api/admin/archive/clear")
async def admin_clear_archive(_: None = auth) -> dict:
    items = db.query_one("SELECT COUNT(*) AS c FROM items")["c"]
    db.execute("DELETE FROM items")
    db.execute("DELETE FROM logs")
    return {"ok": True, "deleted": items}


@app.post("/api/feedback")
async def feedback(payload: FeedbackPayload, _: None = auth) -> dict:
    """Record locally and forward to configured support channels."""
    import httpx

    message = (payload.message or "").strip()
    if len(message) < 3 or len(message) > 3000:
        fail("message_required")
    kind = "bug" if payload.kind == "bug" else "message"
    name, contact = payload.name.strip()[:60], payload.contact.strip()[:80]
    line = f"[{kind}] {name} | {contact} | {message}"
    db.log(None, line[:2000], level="feedback", code="feedback")
    forwarded = False
    token = db.get_setting("feedback_bot_token").strip()
    chat_id = db.get_setting("feedback_chat_id").strip()
    hook = db.get_setting("feedback_webhook").strip()
    async with httpx.AsyncClient(timeout=10) as client:
        if token and chat_id:
            try:
                resp = await client.post(f"https://api.telegram.org/bot{token}/sendMessage", json={"chat_id": chat_id, "text": line})
                forwarded = resp.is_success and bool(resp.json().get("ok"))
            except (httpx.HTTPError, ValueError):
                pass  # Never log the token-bearing URL.
        if hook.startswith(("http://", "https://")):
            try:
                resp = await client.post(hook, json={"app": "Rozaneh", "version": config.VERSION, "kind": kind, "name": name, "contact": contact, "message": message})
                forwarded = resp.is_success or forwarded
            except httpx.HTTPError:
                pass
    return {"ok": True, "forwarded": forwarded}


# ── video analyzer (no timeouts; manual + smart modes) ─────────────────────
# Manual: POST /api/video/analyze starts a background job and returns its id.
# Smart:  PATCH /api/video/settings {smart: true} lets the scheduler
#         auto-analyse new video links. Calling the analyze API never flips
#         the smart toggle — the two controls are independent on purpose.


@app.get("/api/video/status")
async def video_status(_: None = auth) -> dict:
    return video_mod.status()


@app.get("/api/video/snapshot")
async def video_snapshot(limit: int = 30, brief: bool = False, _: None = auth) -> dict:
    """Status and history in one request; brief history omits large reports."""
    return {"status": video_mod.status(), "analyses": video_mod.list_jobs(limit, brief=brief)}


@app.get("/api/video/settings")
async def video_settings(_: None = auth) -> dict:
    return {"settings": video_mod.settings()}


@app.patch("/api/video/settings")
async def patch_video_settings(payload: VideoSettingsPayload, _: None = auth) -> dict:
    patch = payload.model_dump(exclude_unset=True)
    return {"ok": True, "settings": video_mod.set_settings(patch)}


@app.put("/api/video/ai-settings")
async def put_video_ai_settings(payload: VideoAISettingsPayload, _: None = auth) -> dict:
    try:
        result = video_mod.set_ai_settings(payload.base_url, payload.model, payload.api_key,
                                           clear_key=payload.clear_key, vision=payload.vision,
                                           provider=payload.provider)
    except video_mod.VideoError as exc:
        fail(str(exc))
    return {"ok": True, "settings": result}


@app.post("/api/video/ai-test")
async def video_ai_test(_: None = auth) -> dict:
    try:
        await video_mod.test_ai_connection()
    except video_mod.VideoError as exc:
        fail(str(exc))
    return {"ok": True}


@app.post("/api/video/analyze")
async def video_analyze(payload: VideoAnalyzePayload, _: None = auth) -> dict:
    url = (payload.url or "").strip()
    transcript = (payload.transcript or "").strip()
    if not url and not transcript:
        fail("url_required")
    if url and video_mod.classify_url(url) == "unknown" and not transcript:
        fail("unsupported_source")
    mode = (payload.mode or "manual").strip().lower()
    if mode not in {"manual", "api", "auto"}:
        mode = "manual"
    if payload.wait:
        # Synchronous path for API callers: awaited with NO timeout — the
        # request simply stays open until the analysis is really finished.
        try:
            report = await video_mod.analyse(
                url, title_hint=payload.title, transcript_hint=transcript
            )
        except video_mod.VideoError as exc:
            fail(str(exc))
        return {"ok": True, "report": report}
    job_id = video_mod.start_analysis(
        url, title_hint=payload.title, transcript_hint=transcript, mode=mode
    )
    return {"ok": True, "job_id": job_id}


@app.post("/api/video/upload")
async def video_upload(request: Request, filename: str = "", title: str = "",
                      _: None = auth) -> dict:
    """Analyse an uploaded video file sent as a raw body (no multipart needed).

    The temp directory lives until the analysis finishes — the job reads the
    file from disk, so deleting it early would break frame extraction.
    """
    suffix = Path(filename or "video.mp4").suffix.lower() or ".mp4"
    if suffix not in video_mod.VIDEO_EXTS:
        fail("unsupported_source")
    tmpdir = Path(tempfile.mkdtemp(prefix="rozaneh-upload-"))
    dest = tmpdir / ("video" + suffix)
    total = 0
    try:
        with open(dest, "wb") as fh:
            async for chunk in request.stream():
                if not chunk:
                    continue
                total += len(chunk)
                if total > video_mod.MAX_DOWNLOAD_BYTES:
                    shutil.rmtree(tmpdir, ignore_errors=True)
                    fail("file_too_large")
                fh.write(chunk)
    except BaseException:
        # Includes client disconnects and task cancellation during streaming.
        shutil.rmtree(tmpdir, ignore_errors=True)
        raise
    if total == 0:
        shutil.rmtree(tmpdir, ignore_errors=True)
        fail("empty_file")

    label = (title or filename or "ویدیوی آپلودی").strip()[:300]
    job_id = video_mod.start_analysis(
        f"upload:{filename or 'video'}", title_hint=label, mode="manual",
        local_file=str(dest), cleanup_dir=str(tmpdir),
    )
    return {"ok": True, "job_id": job_id, "size": total}


@app.get("/api/video/jobs/{job_id}")
async def video_job(job_id: int, _: None = auth) -> dict:
    job = video_mod.get_job(job_id)
    if not job:
        fail("video_not_found", 404)
    return {"job": job}


@app.get("/api/video/analyses")
async def video_analyses(limit: int = 30, brief: bool = False, _: None = auth) -> dict:
    return {"analyses": video_mod.list_jobs(limit, brief=brief)}


@app.post("/api/video/cancel/{job_id}")
async def video_cancel(job_id: int, _: None = auth) -> dict:
    return {"ok": video_mod.cancel_analysis(job_id)}


@app.delete("/api/video/analyses/{job_id}")
async def video_delete(job_id: int, _: None = auth) -> dict:
    video_mod.delete_analysis(job_id)
    return {"ok": True}


# ── misc ────────────────────────────────────────────────────────────────────


@app.post("/api/translate/test")
async def translate_test(payload: TopicTestPayload, _: None = auth) -> dict:
    text = payload.title or payload.summary or "Hello world, this is a translation test."
    return await translate.translate_with_report(text)


@app.get("/api/runtime")
async def runtime(_: None = auth) -> dict:
    return {
        "version": config.VERSION,
        "data_dir": str(config.DATA_DIR),
        "db_path": str(config.DB_PATH),
        "timezone": db.get_setting("timezone") or config.DEFAULT_TZ,
        "uptime_seconds": int(time.time() - STARTED_AT),
        "scheduler": scheduler.STATE,
        "platforms": config.PLATFORMS,
        "themes": config.THEMES,
        "languages": config.LANGUAGES,
    }


@app.get("/healthz")
async def healthz() -> dict:
    return {"ok": True, "app": "Rozaneh", "version": config.VERSION}


@app.get("/")
async def index(request: Request):
    if not security.is_authenticated(request):
        return RedirectResponse("/login")
    return FileResponse(config.STATIC_DIR / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/login")
async def login_page(request: Request):
    if security.is_authenticated(request):
        return RedirectResponse("/")
    return FileResponse(config.STATIC_DIR / "login.html", headers={"Cache-Control": "no-store"})


@app.get("/favicon.svg")
async def favicon():
    return FileResponse(config.STATIC_DIR / "assets" / "logo.svg", media_type="image/svg+xml")
