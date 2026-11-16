"""Database tables. Every user-owned row carries user_id, and every query filters on it (data isolation)."""

import uuid
from datetime import date, datetime

from sqlalchemy import JSON, BigInteger, Boolean, Date, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, UTCDateTime, utcnow


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:16]}"


# Money is stored as integer cents everywhere. BigInteger so large balances never overflow.
Cents = BigInteger


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("usr"))
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)  # stored lowercased
    display_name: Mapped[str] = mapped_column(String(60))
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    onboarding_complete: Mapped[bool] = mapped_column(Boolean, default=False)
    risk_tolerance: Mapped[str | None] = mapped_column(String(20), nullable=True)
    goals: Mapped[list] = mapped_column(JSON, default=list)
    monthly_income_cents: Mapped[int | None] = mapped_column(Cents, nullable=True)

    # Two-step sign-in (TOTP). The secret is encrypted like bank tokens; mfa_last_step blocks replaying a used code.
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    mfa_secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    mfa_last_step: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    mfa_failed_count: Mapped[int] = mapped_column(Integer, default=0)
    mfa_locked_until: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # Bumped when two-step sign-in is turned on or off. A session made under an older value is no longer valid, even
    # one whose sign-in was still in progress at that moment.
    session_epoch: Mapped[int] = mapped_column(Integer, default=0)

    preferences: Mapped["Preference"] = relationship(back_populates="user", cascade="all, delete-orphan", uselist=False)


class MfaRecoveryCode(Base):
    """One-time backup codes for two-step sign-in, for when the authenticator app is lost. Only a hash is stored."""

    __tablename__ = "mfa_recovery_codes"
    __table_args__ = (UniqueConstraint("user_id", "code_hash"),)

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("rc"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))  # sha256 of the normalized code
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class PasswordResetToken(Base):
    """A password reset link. Only a hash of the token is stored, so a leaked database can't be used to reset passwords."""

    __tablename__ = "password_reset_tokens"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # sha256 of the token in the link
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)


class Session(Base):
    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)  # sha256 of the cookie value
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    epoch: Mapped[int] = mapped_column(Integer, default=0)  # the user's session_epoch when this session started


class Preference(Base):
    __tablename__ = "preferences"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    budget_alerts_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    ai_uses_profile: Mapped[bool] = mapped_column(Boolean, default=True)
    refresh_cadence: Mapped[str] = mapped_column(String(10), default="daily")

    user: Mapped[User] = relationship(back_populates="preferences")


class PlaidItem(Base):
    """One connection to one institution. The access token is encrypted and never leaves the server."""

    __tablename__ = "plaid_items"
    __table_args__ = (UniqueConstraint("user_id", "institution_id"),)

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("itm"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    plaid_item_id: Mapped[str] = mapped_column(String(100))
    institution_id: Mapped[str] = mapped_column(String(100))
    institution_name: Mapped[str] = mapped_column(String(200))
    access_token_encrypted: Mapped[str] = mapped_column(Text)
    transactions_cursor: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Accounts the user unlinked individually. A refresh must not bring them back.
    ignored_account_ids: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("acc"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    item_id: Mapped[str] = mapped_column(ForeignKey("plaid_items.id", ondelete="CASCADE"), index=True)
    plaid_account_id: Mapped[str] = mapped_column(String(100))
    institution_id: Mapped[str] = mapped_column(String(100))
    institution_name: Mapped[str] = mapped_column(String(200))
    name: Mapped[str] = mapped_column(String(200))
    mask: Mapped[str] = mapped_column(String(4))  # last 2-4 characters only; the full number is never stored
    type: Mapped[str] = mapped_column(String(20))
    current_balance_cents: Mapped[int] = mapped_column(Cents)
    available_balance_cents: Mapped[int | None] = mapped_column(Cents, nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    status: Mapped[str] = mapped_column(String(10), default="ok")  # ok | stale | error
    last_synced_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    __table_args__ = (UniqueConstraint("item_id", "plaid_account_id"),)


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        UniqueConstraint("account_id", "plaid_transaction_id"),
        Index("ix_txn_user_date", "user_id", "date"),
    )

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("txn"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    plaid_transaction_id: Mapped[str] = mapped_column(String(100))
    date: Mapped[date] = mapped_column(Date)
    description: Mapped[str] = mapped_column(String(500))
    merchant_name: Mapped[str | None] = mapped_column(String(300), nullable=True)
    amount_cents: Mapped[int] = mapped_column(Cents)  # negative = money out
    category: Mapped[str] = mapped_column(String(20), default="other")
    category_source: Mapped[str] = mapped_column(String(10), default="auto")  # auto | user
    pending: Mapped[bool] = mapped_column(Boolean, default=False)


class Holding(Base):
    __tablename__ = "holdings"
    __table_args__ = (UniqueConstraint("account_id", "security_key"),)

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("hld"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    security_key: Mapped[str] = mapped_column(String(100))
    symbol: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(300))
    asset_class: Mapped[str] = mapped_column(String(10))
    quantity: Mapped[float] = mapped_column(Float)
    price_cents: Mapped[int] = mapped_column(Cents)
    value_cents: Mapped[int] = mapped_column(Cents)
    cost_basis_cents: Mapped[int | None] = mapped_column(Cents, nullable=True)


class InvestmentSnapshot(Base):
    """Portfolio value recorded at sync time, at most one per week. The weekly performance series is built from these."""

    __tablename__ = "investment_snapshots"
    __table_args__ = (UniqueConstraint("user_id", "date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    date: Mapped[date] = mapped_column(Date)
    value_cents: Mapped[int] = mapped_column(Cents)


class Budget(Base):
    __tablename__ = "budgets"
    __table_args__ = (UniqueConstraint("user_id", "category"),)

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("bud"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(20))
    limit_cents: Mapped[int] = mapped_column(Cents)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class BudgetTip(Base):
    """Cached generated tip, reused while the month, spend, and limit are unchanged so reads don't call the model."""

    __tablename__ = "budget_tips"

    budget_id: Mapped[str] = mapped_column(ForeignKey("budgets.id", ondelete="CASCADE"), primary_key=True)
    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    spent_cents: Mapped[int] = mapped_column(Cents)
    limit_cents: Mapped[int] = mapped_column(Cents)
    level: Mapped[str] = mapped_column(String(10))
    text: Mapped[str] = mapped_column(Text)
    generated_at: Mapped[datetime] = mapped_column(UTCDateTime)


class FinancialPlan(Base):
    """Only the latest plan is kept. `body` is the full contract payload (camelCase)."""

    __tablename__ = "financial_plans"

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("plan"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    generated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    model: Mapped[str] = mapped_column(String(100))
    prompt_version: Mapped[str] = mapped_column(String(40))
    body: Mapped[dict] = mapped_column(JSON)


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    seq: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)  # keeps order stable
    id: Mapped[str] = mapped_column(String(40), unique=True, default=lambda: new_id("msg"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(10))
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    disclaimer: Mapped[str | None] = mapped_column(Text, nullable=True)
