"""
Auth endpoints (frontend/docs/API_CONTRACT.md §3.1): register, login, logout,
the signed-in user, and TOTP MFA (an extension to the contract).

Sessions are httpOnly cookies (§1.6). Passwords use bcrypt_sha256 (NFR-SEC-001).
Sign-in and registration are throttled, and MFA codes are locked out after
repeated failures and can't be replayed.
"""
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import sessions
from app.auth.mfa import generate_mfa_secret, get_otpauth_url, match_totp_step
from app.auth.security import hash_password, verify_and_upgrade
from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.errors import ApiError
from app.models import Preferences, User, as_aware_utc, utcnow
from app.ratelimit import limiter
from app.schemas import LoginInput, MfaEnrollOut, MfaVerifyInput, RegisterInput, UserOut

router = APIRouter(prefix="/auth", tags=["auth"])

EMAIL_TAKEN = "An account with this email already exists."
TOO_MANY = "Too many attempts. Wait a few minutes and try again."
BAD_CODE = "That code didn’t work. Check your authenticator app and try again."


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _too_many(retry_after: int) -> ApiError:
    return ApiError(429, "too_many_attempts", TOO_MANY, headers={"Retry-After": str(retry_after)})


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterInput, request: Request, response: Response, db: Session = Depends(get_db)):
    """UC-AUTH-01 / FR-AUTH-001: create the account, default preferences, and a session."""
    ip_key = f"register:{_client_ip(request)}"
    wait = limiter.retry_after(ip_key, settings.register_max_per_ip, settings.register_window_seconds)
    if wait:
        raise _too_many(wait)
    limiter.hit(ip_key, settings.register_window_seconds)

    if db.query(User).filter(User.email == payload.email).first():
        raise ApiError(409, "email_taken", EMAIL_TAKEN, {"email": [EMAIL_TAKEN]})

    user = User(
        email=payload.email,
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
        goals=[],
        preferences=Preferences(),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:  # two sign-ups with the same email at the same moment
        db.rollback()
        raise ApiError(409, "email_taken", EMAIL_TAKEN, {"email": [EMAIL_TAKEN]}) from None
    db.refresh(user)

    sessions.end_session(db, request.cookies.get(settings.session_cookie_name))
    sessions.start_session(db, user, response)
    return user


@router.post("/login", response_model=UserOut)
def login(payload: LoginInput, request: Request, response: Response, db: Session = Depends(get_db)):
    """
    UC-AUTH-02. The same 401 for an unknown email and a wrong password, so
    accounts can't be probed. Wrong passwords are throttled per (IP, email) and
    per IP. The throttle is keyed by attempts, not by whether the email exists,
    so it reveals nothing either.
    """
    ip = _client_ip(request)
    pair_key, ip_key = f"login:{ip}:{payload.email}", f"login-ip:{ip}"
    window = settings.login_window_seconds
    wait = limiter.retry_after(pair_key, settings.login_max_failures, window) or limiter.retry_after(
        ip_key, settings.login_max_failures_per_ip, window
    )
    if wait:
        raise _too_many(wait)

    user = db.query(User).filter(User.email == payload.email).first()
    ok, new_hash = verify_and_upgrade(payload.password, user.password_hash if user else None)
    if user is None or not ok:
        limiter.hit(pair_key, window)
        limiter.hit(ip_key, window)
        raise ApiError(401, "invalid_credentials", "Email or password is incorrect.")
    limiter.reset(pair_key)
    if new_hash:  # upgrade an older hash scheme now that we have the plaintext
        user.password_hash = new_hash
        db.commit()

    if user.mfa_enabled:
        _check_login_mfa(user, payload.mfa_code, db)

    # A fresh session on every sign-in; retire whatever cookie came in (no session fixation).
    sessions.end_session(db, request.cookies.get(settings.session_cookie_name))
    sessions.start_session(db, user, response)
    return user


def _check_login_mfa(user: User, code: str | None, db: Session) -> None:
    """Only reached with the right password, so only its holder can trigger the lockout."""
    now = utcnow()
    if user.mfa_locked_until and as_aware_utc(user.mfa_locked_until) > now:
        raise _too_many(int((as_aware_utc(user.mfa_locked_until) - now).total_seconds()) + 1)
    if not code:
        message = "Enter the 6-digit code from your authenticator app."
        raise ApiError(401, "mfa_required", message, {"mfaCode": [message]})

    step = match_totp_step(user.mfa_secret or "", code, last_step=user.mfa_last_step)
    if step is None:
        user.mfa_failed_count += 1
        if user.mfa_failed_count >= settings.mfa_max_failures:
            user.mfa_failed_count = 0
            user.mfa_locked_until = now + timedelta(seconds=settings.mfa_lockout_seconds)
        db.commit()
        raise ApiError(401, "invalid_mfa_code", BAD_CODE, {"mfaCode": [BAD_CODE]})

    user.mfa_failed_count = 0
    user.mfa_locked_until = None
    user.mfa_last_step = step  # this code (and older ones) can't be replayed
    db.commit()


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, db: Session = Depends(get_db)):
    """Succeeds even without a session (§3.1), so a stale tab can always sign out."""
    sessions.end_session(db, request.cookies.get(settings.session_cookie_name))
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    sessions.clear_cookie(response)
    return response


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return current_user


@router.post("/mfa/enroll", response_model=MfaEnrollOut)
def mfa_enroll(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Generates a pending TOTP secret and the otpauth:// URL to show as a QR code.
    MFA turns on only after /mfa/verify succeeds. Once MFA is on, enrolling again
    is refused: otherwise anyone holding the session could switch the second
    factor off or replace it without the password or a current code.
    """
    if current_user.mfa_enabled:
        raise ApiError(409, "mfa_already_enabled", "Two-step sign-in is already on.")
    secret = generate_mfa_secret()
    current_user.mfa_secret = secret
    current_user.mfa_last_step = None
    db.commit()
    return MfaEnrollOut(secret=secret, otpauth_url=get_otpauth_url(current_user.email, secret))


@router.post("/mfa/verify", status_code=status.HTTP_204_NO_CONTENT)
def mfa_verify(
    payload: MfaVerifyInput,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.mfa_enabled:
        raise ApiError(409, "mfa_already_enabled", "Two-step sign-in is already on.")
    if not current_user.mfa_secret:
        raise ApiError(400, "mfa_not_enrolled", "Set up two-step sign-in first.")
    step = match_totp_step(current_user.mfa_secret, payload.code)
    if step is None:
        raise ApiError(400, "invalid_mfa_code", BAD_CODE, {"code": [BAD_CODE]})
    current_user.mfa_enabled = True
    current_user.mfa_last_step = step
    db.commit()
    # Turning on a second factor signs out every OTHER browser.
    sessions.end_other_sessions(db, current_user, request.cookies.get(settings.session_cookie_name))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
