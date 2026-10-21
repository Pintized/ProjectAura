"""Registration, sign-in, sign-out, session lookup, and two-step sign-in (TOTP, an extension to the contract).

Sign-in and registration are throttled. Two-step codes are single-use and lock out after repeated failures.
"""

from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import get_db, utcnow
from app.deps import clear_session_cookie, current_user, end_other_sessions, end_session, start_session
from app.errors import ApiError, too_many_attempts
from app.models import Preference, User
from app.ratelimit import client_ip, limiter
from app.schemas import (
    MAX_LOGIN_PASSWORD_LENGTH,
    LoginInput,
    MfaDisableInput,
    MfaEnrollOut,
    MfaVerifyInput,
    RegisterInput,
    UserOut,
    is_encodable,
    normalize_login_email,
)
from app.security import ConfigError, burn_password_check, decrypt_secret, encrypt_secret, hash_password, verify_password
from app.services.mfa import match_totp_step, new_totp_secret, otpauth_url

router = APIRouter(prefix="/auth", tags=["auth"])

_EMAIL_TAKEN = "An account with this email already exists."
_BAD_PASSWORD = "Email or password is incorrect."
_WRONG_PASSWORD = "That password is incorrect."
_ENTER_CODE = "Enter the 6-digit code from your authenticator app."
_BAD_CODE = "That code didn’t work. Check your authenticator app and try again."
_MFA_ALREADY_ON = "Two-step sign-in is already on."


@router.post("/register", status_code=201, response_model=UserOut)
def register(
    body: RegisterInput,
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    wait = limiter.acquire(f"register:{client_ip(request)}", settings.register_max_per_ip, settings.register_window_seconds)
    if wait:
        raise too_many_attempts(wait)

    email = body.email  # already normalized: ASCII, punycode domain, lowercased
    if db.scalar(select(User.id).where(User.email == email)):
        raise ApiError(409, "email_taken", _EMAIL_TAKEN, {"email": [_EMAIL_TAKEN]})
    user = User(email=email, display_name=body.display_name, password_hash=hash_password(body.password))
    user.preferences = Preference()
    db.add(user)
    try:
        db.flush()
    except IntegrityError:  # two registrations for one email raced past the check above
        db.rollback()
        raise ApiError(409, "email_taken", _EMAIL_TAKEN, {"email": [_EMAIL_TAKEN]}) from None
    end_session(db, request, settings)
    start_session(db, response, user, settings)
    db.commit()
    return user


@router.post("/login", response_model=UserOut)
def login(
    body: LoginInput,
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    email = normalize_login_email(body.email)
    # Every attempt takes a slot per (IP, email) and per IP before the password is checked, so requests sent together
    # can't all slip in under the limit; a correct password gives them back. The slots depend only on attempts, not
    # on whether the email exists, so the throttle reveals nothing about which accounts are registered.
    ip = client_ip(request)
    pair_key, ip_key = f"login:{ip}:{email}", f"login-ip:{ip}"
    window = settings.login_window_seconds
    wait = limiter.acquire(pair_key, settings.login_max_failures, window)
    if wait:
        raise too_many_attempts(wait)
    wait = limiter.acquire(ip_key, settings.login_max_failures_per_ip, window)
    if wait:
        limiter.release(pair_key)
        raise too_many_attempts(wait)

    user = db.scalar(select(User).where(User.email == email))
    # A password no account can have (over-long, or not valid Unicode) is refused without hashing it. Otherwise one
    # message and similar timing for an unknown email and a wrong password, so accounts can't be discovered.
    usable = len(body.password) <= MAX_LOGIN_PASSWORD_LENGTH and is_encodable(body.password)
    if usable and user is None:
        burn_password_check(body.password)
    if not usable or user is None or not verify_password(body.password, user.password_hash):
        raise ApiError(401, "invalid_credentials", _BAD_PASSWORD)
    limiter.reset(pair_key)
    limiter.release(ip_key)
    if user.mfa_enabled:
        if not body.mfa_code:
            raise ApiError(401, "mfa_required", _ENTER_CODE, {"mfaCode": [_ENTER_CODE]})
        _spend_code(db, user, body.mfa_code, settings, wrong_status=401, field="mfaCode")
    end_session(db, request, settings)
    start_session(db, response, user, settings)
    db.commit()
    return user


def _spend_code(db: DbSession, user: User, code: str, settings: Settings, *, wrong_status: int, field: str) -> None:
    """Checks a two-step code and marks its time step as used, so it can't be replayed.

    Only reached with the right password, so only the password's holder can use up attempts. Each check first takes
    one of the MFA_MAX_FAILURES attempts with a single conditional UPDATE, so requests sent together can't make more
    guesses than that. When they run out, two-step sign-in locks for MFA_LOCKOUT_SECONDS. A correct code gives the
    attempts back.
    """
    now = utcnow()
    took = db.execute(
        update(User)
        .where(
            User.id == user.id,
            or_(User.mfa_locked_until.is_(None), User.mfa_locked_until <= now),
            User.mfa_failed_count < settings.mfa_max_failures,
        )
        .values(mfa_failed_count=User.mfa_failed_count + 1)
    ).rowcount == 1
    db.commit()  # the attempt counts even if this request goes no further
    if not took:
        raise too_many_attempts(_lock(db, user, now, settings))

    step = match_totp_step(_mfa_secret(user), code, last_step=user.mfa_last_step)
    # Claim the step in one conditional UPDATE, so two requests racing with the same code can't both succeed.
    claimed = step is not None and db.execute(
        update(User)
        .where(User.id == user.id, or_(User.mfa_last_step.is_(None), User.mfa_last_step < step))
        .values(mfa_last_step=step, mfa_failed_count=0, mfa_locked_until=None)
    ).rowcount == 1
    if not claimed:
        db.refresh(user)
        if user.mfa_failed_count >= settings.mfa_max_failures:
            _lock(db, user, now, settings)
        db.commit()
        raise ApiError(wrong_status, "invalid_mfa_code", _BAD_CODE, {field: [_BAD_CODE]})


def _lock(db: DbSession, user: User, now, settings: Settings) -> int:
    """Starts the lockout unless one is running, and returns the seconds left in it."""
    db.refresh(user)
    if not (user.mfa_locked_until and user.mfa_locked_until > now):
        user.mfa_locked_until = now + timedelta(seconds=settings.mfa_lockout_seconds)
        user.mfa_failed_count = 0
        db.commit()
    return int((user.mfa_locked_until - now).total_seconds()) + 1


def _check_password_again(user: User, password: str, settings: Settings) -> None:
    """Re-authentication for changing two-step sign-in. Wrong passwords are throttled per account."""
    key = f"reauth:{user.id}"
    wait = limiter.acquire(key, settings.login_max_failures, settings.login_window_seconds)
    if wait:
        raise too_many_attempts(wait)
    usable = len(password) <= MAX_LOGIN_PASSWORD_LENGTH and is_encodable(password)
    if not usable or not verify_password(password, user.password_hash):
        raise ApiError(401, "invalid_credentials", _WRONG_PASSWORD, {"password": [_WRONG_PASSWORD]})
    limiter.reset(key)


def _mfa_secret(user: User) -> str:
    try:
        return decrypt_secret(user.mfa_secret_encrypted or "")
    except ConfigError:
        raise _mfa_unavailable() from None


def _mfa_unavailable() -> ApiError:
    return ApiError(503, "mfa_unavailable", "Two-step sign-in isn’t available right now. Please try again later.")


@router.post("/logout", status_code=204, response_class=Response)
def logout(request: Request, db: DbSession = Depends(get_db), settings: Settings = Depends(get_settings)):
    end_session(db, request, settings)
    db.commit()
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


@router.post("/mfa/enroll", response_model=MfaEnrollOut)
def mfa_enroll(
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    """A pending secret and the otpauth:// URL to show as a QR code. Two-step sign-in turns on only after
    /mfa/verify succeeds, which also needs the password. Once it is on, enrolling again is refused, so a session alone
    can never replace the second factor."""
    if user.mfa_enabled:
        raise ApiError(409, "mfa_already_enabled", _MFA_ALREADY_ON)
    secret = new_totp_secret()
    try:
        user.mfa_secret_encrypted = encrypt_secret(secret)
    except ConfigError:
        raise _mfa_unavailable() from None
    user.mfa_last_step = None
    db.commit()
    return MfaEnrollOut(secret=secret, otpauth_url=otpauth_url(user.email, secret, settings.mfa_issuer_name))


@router.post("/mfa/verify", status_code=204, response_class=Response)
def mfa_verify(
    body: MfaVerifyInput,
    request: Request,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    """Turns two-step sign-in on. Needs the password as well as a code, so someone holding only a session (a browser
    left signed in) can't lock the owner out with their own authenticator."""
    if user.mfa_enabled:
        raise ApiError(409, "mfa_already_enabled", _MFA_ALREADY_ON)
    if not user.mfa_secret_encrypted:
        raise ApiError(400, "mfa_not_enrolled", "Set up two-step sign-in first.")
    _check_password_again(user, body.password, settings)
    step = match_totp_step(_mfa_secret(user), body.code)
    if step is None:
        raise ApiError(400, "invalid_mfa_code", _BAD_CODE, {"code": [_BAD_CODE]})
    user.mfa_enabled = True
    user.mfa_last_step = step  # the code used here can't be replayed at sign-in
    user.mfa_failed_count = 0
    user.mfa_locked_until = None
    end_other_sessions(db, request, user, settings)  # turning on a second factor signs out every other browser
    db.commit()
    return Response(status_code=204)


@router.post("/mfa/disable", status_code=204, response_class=Response)
def mfa_disable(
    body: MfaDisableInput,
    request: Request,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    """Turns two-step sign-in off. Needs the password and a current code (which counts toward the lockout)."""
    if not user.mfa_enabled:
        raise ApiError(400, "mfa_not_enrolled", "Two-step sign-in is already off.")
    _check_password_again(user, body.password, settings)
    _spend_code(db, user, body.code, settings, wrong_status=400, field="code")
    db.refresh(user)
    user.mfa_enabled = False
    user.mfa_secret_encrypted = None
    user.mfa_last_step = None
    user.mfa_failed_count = 0
    user.mfa_locked_until = None
    end_other_sessions(db, request, user, settings)
    db.commit()
    return Response(status_code=204)
