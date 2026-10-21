"""
Auth endpoints: signup, login, token refresh, logout, MFA enroll/verify.

Covers Phase 1 of backend-build-plan.md. Everything here is read/write on
`users` and `refresh_tokens` only — no financial data touched yet.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.mfa import generate_mfa_secret, get_otpauth_url, verify_totp_code
from app.auth.security import (
    create_access_token,
    create_refresh_token_value,
    hash_password,
    verify_password,
)
from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.models import RefreshToken, User
from app.schemas import (
    LoginRequest,
    MFAEnrollResponse,
    MFAVerifyRequest,
    RefreshRequest,
    SignupRequest,
    TokenResponse,
    UserResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _as_aware_utc(dt: datetime) -> datetime:
    """
    SQLite (used in local/dev) drops tzinfo on round-trip even for
    DateTime(timezone=True) columns; Postgres preserves it. Normalize here
    so expiry comparisons work correctly against either backend.
    """
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _issue_tokens(user: User, db: Session) -> TokenResponse:
    access_token = create_access_token(user.id)

    refresh_value = create_refresh_token_value()
    refresh_row = RefreshToken(
        user_id=user.id,
        token=refresh_value,
        expires_at=datetime.now(timezone.utc) + timedelta(days=settings.refresh_token_expire_days),
    )
    db.add(refresh_row)
    db.commit()

    return TokenResponse(access_token=access_token, refresh_token=refresh_value)


@router.post("/signup", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, db: Session = Depends(get_db)):
    existing = db.query(User).filter(User.email == payload.email).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    user = User(email=payload.email, password_hash=hash_password(payload.password))
    db.add(user)
    db.commit()
    db.refresh(user)

    return _issue_tokens(user, db)


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect email or password"
    )

    user = db.query(User).filter(User.email == payload.email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise unauthorized

    if user.mfa_enabled:
        if not payload.mfa_code:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="MFA code required",
            )
        if not verify_totp_code(user.mfa_secret, payload.mfa_code):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid MFA code")

    return _issue_tokens(user, db)


@router.post("/refresh", response_model=TokenResponse)
def refresh(payload: RefreshRequest, db: Session = Depends(get_db)):
    invalid = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")

    token_row = db.query(RefreshToken).filter(RefreshToken.token == payload.refresh_token).first()
    if not token_row or token_row.revoked:
        raise invalid

    if _as_aware_utc(token_row.expires_at) < datetime.now(timezone.utc):
        raise invalid

    # Rotate: revoke the used refresh token and issue a new pair. This limits
    # the blast radius if a refresh token is ever stolen/replayed.
    token_row.revoked = True
    db.commit()

    user = db.get(User, token_row.user_id)
    if not user:
        raise invalid

    return _issue_tokens(user, db)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(payload: RefreshRequest, db: Session = Depends(get_db)):
    token_row = db.query(RefreshToken).filter(RefreshToken.token == payload.refresh_token).first()
    if token_row:
        token_row.revoked = True
        db.commit()
    return None


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)):
    return current_user


@router.post("/mfa/enroll", response_model=MFAEnrollResponse)
def mfa_enroll(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Generates a new TOTP secret and returns the otpauth:// URL for the user
    to scan into an authenticator app. MFA is not enabled until /mfa/verify
    succeeds with a real code from that app.
    """
    secret = generate_mfa_secret()
    current_user.mfa_secret = secret
    current_user.mfa_enabled = False
    db.commit()

    return MFAEnrollResponse(secret=secret, otpauth_url=get_otpauth_url(current_user.email, secret))


@router.post("/mfa/verify", status_code=status.HTTP_204_NO_CONTENT)
def mfa_verify(
    payload: MFAVerifyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not current_user.mfa_secret:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="MFA not enrolled")

    if not verify_totp_code(current_user.mfa_secret, payload.code):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid code")

    current_user.mfa_enabled = True
    db.commit()
    return None
