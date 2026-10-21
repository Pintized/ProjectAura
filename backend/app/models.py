"""
Database models for users, their sessions, and their preferences.

Financial tables (accounts, transactions, budgets, plans, chat) come later; see
frontend/docs/API_CONTRACT.md §3.3–3.8 for the shapes they must serve.
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def as_aware_utc(dt: datetime) -> datetime:
    """
    SQLite drops tzinfo on round-trip, even for DateTime(timezone=True) columns,
    while Postgres keeps it. Normalize so comparisons and API timestamps (which
    must carry an offset, §1.4) behave the same on both.
    """
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    # Stored lowercased; emails are compared case-insensitively (§3.1).
    email: Mapped[str] = mapped_column(String, unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String, nullable=False)
    display_name: Mapped[str] = mapped_column(String(60), nullable=False)

    # Onboarding answers (Scope FR19). They personalize the AI plan when the
    # user allows it (Preferences.ai_uses_profile).
    onboarding_complete: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    risk_tolerance: Mapped[str | None] = mapped_column(String, nullable=True)
    goals: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    monthly_income_cents: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # MFA (TOTP). While mfa_enabled is false, mfa_secret is a pending secret from
    # /auth/mfa/enroll that /auth/mfa/verify must confirm.
    mfa_secret: Mapped[str | None] = mapped_column(String, nullable=True)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Last accepted TOTP time step: codes from it or earlier can't be replayed.
    mfa_last_step: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Brute-force protection for the 6-digit code (see settings.mfa_max_failures).
    mfa_failed_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    mfa_locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    sessions: Mapped[list["AuthSession"]] = relationship(
        back_populates="user", cascade="all, delete-orphan", passive_deletes=True
    )
    preferences: Mapped["Preferences | None"] = relationship(
        back_populates="user", cascade="all, delete-orphan", passive_deletes=True, uselist=False
    )


class AuthSession(Base):
    """
    One signed-in browser. The cookie holds a random token; only its SHA-256
    hash is stored here, so a database leak can't be replayed as live sessions.
    Rows are revocable (logout, account deletion), unlike a self-contained JWT.
    """
    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(String, ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    user: Mapped["User"] = relationship(back_populates="sessions")


class Preferences(Base):
    """Per-user settings (§4.2). Created with defaults at registration."""
    __tablename__ = "preferences"

    user_id: Mapped[str] = mapped_column(String, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    budget_alerts_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    ai_uses_profile: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    refresh_cadence: Mapped[str] = mapped_column(String, default="daily", nullable=False)

    user: Mapped["User"] = relationship(back_populates="preferences")
