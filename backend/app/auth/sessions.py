"""
Cookie sessions (frontend/docs/API_CONTRACT.md §1.6): HttpOnly; Secure;
SameSite=Lax; Path=/. The frontend never sees or stores the token.
"""
from datetime import timedelta

from fastapi import Response
from sqlalchemy.orm import Session

from app.auth.security import hash_session_token, new_session_token
from app.config import settings
from app.models import AuthSession, User, as_aware_utc, utcnow


def start_session(db: Session, user: User, response: Response) -> None:
    token = new_session_token()
    db.add(
        AuthSession(
            user_id=user.id,
            token_hash=hash_session_token(token),
            expires_at=utcnow() + timedelta(days=settings.session_expire_days),
        )
    )
    db.commit()
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.session_expire_days * 86_400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def user_for_token(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    row = db.query(AuthSession).filter(AuthSession.token_hash == hash_session_token(token)).first()
    if row is None or row.revoked or as_aware_utc(row.expires_at) <= utcnow():
        return None
    return row.user


def end_session(db: Session, token: str | None) -> None:
    """Revoke the session behind this cookie value, if any."""
    if not token:
        return
    row = db.query(AuthSession).filter(AuthSession.token_hash == hash_session_token(token)).first()
    if row is not None and not row.revoked:
        row.revoked = True
        db.commit()


def end_other_sessions(db: Session, user: User, keep_token: str | None) -> None:
    """Sign the user out everywhere else, e.g. after turning on MFA."""
    keep_hash = hash_session_token(keep_token) if keep_token else None
    for row in db.query(AuthSession).filter(AuthSession.user_id == user.id, AuthSession.revoked.is_(False)).all():
        if row.token_hash != keep_hash:
            row.revoked = True
    db.commit()


def clear_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )
