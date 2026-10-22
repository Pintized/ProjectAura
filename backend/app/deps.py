"""Shared request dependencies: the signed-in user, session-cookie helpers, and the language model."""

from datetime import timedelta

from fastapi import Depends, Request, Response
from llm_api import LLMGateway, build_gateway
from sqlalchemy import delete, update
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import get_db, utcnow
from app.errors import unauthorized
from app.models import Session, User
from app.security import new_session_token, session_id_for

# Only touch last_seen_at when it is at least this old, so reads don't turn into writes.
_TOUCH_AFTER = timedelta(minutes=5)


def set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        settings.cookie_name,
        token,
        max_age=settings.session_max_days * 86400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def clear_session_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(settings.cookie_name, path="/", httponly=True, secure=settings.cookie_secure, samesite="lax")


def start_session(db: DbSession, response: Response, user: User, settings: Settings) -> None:
    """Create a fresh session (a new token on every sign-in, so a stale or planted one can't be reused)."""
    token = new_session_token()
    now = utcnow()
    db.add(Session(id=session_id_for(token), user_id=user.id, created_at=now, last_seen_at=now,
                   expires_at=now + timedelta(days=settings.session_max_days), epoch=user.session_epoch or 0))  # fmt: skip
    set_session_cookie(response, token, settings)


def end_session(db: DbSession, request: Request, settings: Settings) -> None:
    token = request.cookies.get(settings.cookie_name)
    if token:
        row = db.get(Session, session_id_for(token))
        if row:
            db.delete(row)


def end_other_sessions(db: DbSession, request: Request, user: User, settings: Settings) -> None:
    """Sign out every other browser of this user, keeping the current one. Bumping the epoch also catches a sign-in
    that is still in progress: its session is stamped with the old epoch and is refused on first use."""
    db.flush()  # write the caller's pending changes first; the refresh below reloads the row
    db.execute(update(User).where(User.id == user.id).values(session_epoch=User.session_epoch + 1))
    db.refresh(user)
    token = request.cookies.get(settings.cookie_name)
    query = delete(Session).where(Session.user_id == user.id)
    if token:
        keep = session_id_for(token)
        query = query.where(Session.id != keep)
        db.execute(update(Session).where(Session.id == keep).values(epoch=user.session_epoch))
    db.execute(query)


def current_user(
    request: Request,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> User:
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise unauthorized()
    row = db.get(Session, session_id_for(token))
    if row is None:
        raise unauthorized()
    now = utcnow()
    idle_limit = row.last_seen_at + timedelta(hours=settings.session_idle_hours)
    if row.expires_at <= now or idle_limit <= now:
        db.delete(row)
        db.commit()
        raise unauthorized()
    user = db.get(User, row.user_id)
    if user is None:
        raise unauthorized()
    if row.epoch != user.session_epoch:  # started before two-step sign-in was turned on or off
        db.delete(row)
        db.commit()
        raise unauthorized()
    if now - row.last_seen_at >= _TOUCH_AFTER:
        row.last_seen_at = now
        db.commit()
    return user


_llm: LLMGateway | None = None


def get_llm() -> LLMGateway:
    """The language model from LLM_API, built once from the settings. Tests replace it with a fake."""
    global _llm
    if _llm is None:
        s = get_settings()
        _llm = build_gateway(model=s.llm_model, effort=s.llm_effort, timeout_seconds=s.llm_timeout_seconds,
                             key_file=s.llm_api_key_file, fallback_key=s.anthropic_api_key)  # fmt: skip
    return _llm
