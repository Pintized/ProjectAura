"""
Pydantic schemas: the API shapes in frontend/docs/API_CONTRACT.md §4.2.

- JSON is camelCase (§1.2); Python stays snake_case via the alias generator.
- Validation messages are user-facing (forms show them under the field), so
  they match the frontend's own wording in frontend/src/api/schemas.ts.
"""
import re
from datetime import datetime
from typing import Literal

from email_validator import EmailNotValidError, validate_email
from pydantic import BaseModel, ConfigDict, field_serializer, field_validator
from pydantic.alias_generators import to_camel
from pydantic_core import PydanticCustomError

from app.config import settings
from app.models import as_aware_utc

RiskTolerance = Literal["conservative", "moderate", "aggressive"]
GoalId = Literal[
    "emergency_fund",
    "pay_off_debt",
    "save_for_home",
    "retirement",
    "invest_more",
    "reduce_spending",
    "travel",
    "education",
]
RefreshCadence = Literal["daily", "manual"]


class CamelModel(BaseModel):
    """Responses: camelCase JSON, built from ORM objects or Python names."""
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class CamelInput(BaseModel):
    """
    Request bodies: camelCase keys only, no type coercion ("true" is not a
    boolean, 12.5 is not cents), and unknown keys rejected. Strict like the
    frontend's zod schemas (§1.2).
    """
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=False, strict=True, extra="forbid")


# The exact pattern zod v4's z.email() uses (frontend/node_modules/zod/v4/core/regexes.js).
# Every email the backend stores must pass it, or the frontend's UserSchema would
# reject the account's own /auth/me response.
_FRONTEND_EMAIL = re.compile(
    r"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$"
)

# Same cap and wording as frontend/src/features/profile/profileOptions.ts.
MAX_MONTHLY_INCOME_CENTS = 100_000_000


# ---- Shared validators -------------------------------------------------------

def normalize_email(value: str) -> str:
    """Valid address → ASCII (punycode domain), lowercased (§3.1). No DNS lookups."""
    try:
        info = validate_email(
            value,
            check_deliverability=False,
            allow_smtputf8=False,
            test_environment=settings.allow_test_email_domains,
        )
    except EmailNotValidError:
        raise PydanticCustomError("email", "Enter a valid email address") from None
    email = (info.ascii_email or "").lower()
    if not _FRONTEND_EMAIL.fullmatch(email):
        raise PydanticCustomError("email", "Enter a valid email address")
    return email


def normalize_login_email(value: str) -> str:
    """
    Sign-in only needs to FIND an account. An address that register would have
    refused simply matches nobody, so it gets the usual 401 invalid_credentials
    (which the sign-in page shows) instead of a 422 it has no field for.
    """
    value = value.strip()
    if not value or len(value) > 320:
        raise PydanticCustomError("email", "Enter a valid email address")
    try:
        return normalize_email(value)
    except PydanticCustomError:
        return value.lower()


def clean_display_name(value: str) -> str:
    value = value.strip()
    if not value:
        raise PydanticCustomError("display_name", "Enter your name")
    if len(value) > 60:
        raise PydanticCustomError("display_name", "Use at most 60 characters")
    return value


def check_password_policy(value: str) -> str:
    """NFR-SEC-001 policy, identical to the frontend's PasswordSchema."""
    if len(value) < 10:
        raise PydanticCustomError("password_policy", "Use at least 10 characters")
    if len(value) > 128:
        raise PydanticCustomError("password_policy", "Use at most 128 characters")
    if not re.search(r"[A-Za-z]", value):
        raise PydanticCustomError("password_policy", "Include at least one letter")
    if not re.search(r"\d", value):
        raise PydanticCustomError("password_policy", "Include at least one number")
    if re.search(r"[\x00-\x1f\x7f]", value):
        raise PydanticCustomError("password_policy", "Password can't contain control characters")
    return value


def reject_null(value):
    """For optional PATCH fields that may be omitted but never sent as null."""
    if value is None:
        raise PydanticCustomError("not_null", "This field can't be empty")
    return value


# ---- Auth ---------------------------------------------------------------------

class RegisterInput(CamelInput):
    display_name: str
    email: str
    password: str

    @field_validator("display_name")
    @classmethod
    def _name(cls, value: str) -> str:
        return clean_display_name(value)

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        return normalize_email(value)

    @field_validator("password")
    @classmethod
    def _password(cls, value: str) -> str:
        return check_password_policy(value)


class LoginInput(CamelInput):
    email: str
    password: str
    # Extension to the contract (§3.1): only needed for users who turned on MFA.
    mfa_code: str | None = None

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        return normalize_login_email(value)

    @field_validator("password")
    @classmethod
    def _password_present(cls, value: str) -> str:
        if not value:
            raise PydanticCustomError("required", "Enter your password")
        return value


class UserOut(CamelModel):
    """The `User` schema. Never includes password or MFA secrets."""
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)

    id: str
    email: str
    display_name: str
    created_at: datetime
    onboarding_complete: bool
    risk_tolerance: RiskTolerance | None
    goals: list[GoalId]
    monthly_income_cents: int | None

    @field_serializer("created_at")
    def _with_offset(self, value: datetime) -> datetime:
        # §1.4: timestamps must carry an offset; naive ones are rejected by the frontend.
        return as_aware_utc(value)


# ---- Profile & preferences ------------------------------------------------------

class UpdateProfileInput(CamelInput):
    """Every field optional; send only what changed (§3.2)."""
    display_name: str | None = None
    risk_tolerance: RiskTolerance | None = None
    goals: list[GoalId] | None = None
    monthly_income_cents: int | None = None
    onboarding_complete: bool | None = None

    @field_validator("display_name", "risk_tolerance", "goals", "onboarding_complete", mode="before")
    @classmethod
    def _not_null(cls, value):
        return reject_null(value)

    @field_validator("display_name")
    @classmethod
    def _name(cls, value: str) -> str:
        return clean_display_name(value)

    @field_validator("goals")
    @classmethod
    def _goals(cls, value: list[str]) -> list[str]:
        if len(value) > 8:
            raise PydanticCustomError("goals", "Choose at most 8 goals")
        return list(dict.fromkeys(value))  # drop duplicates, keep order

    @field_validator("monthly_income_cents")
    @classmethod
    def _income(cls, value: int | None) -> int | None:
        if value is None:
            return value
        if value < 0:
            raise PydanticCustomError("income", "Income can't be negative")
        if value > MAX_MONTHLY_INCOME_CENTS:
            raise PydanticCustomError("income", "That looks too high for one month. Check for extra zeros.")
        return value


class PreferencesOut(CamelModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)

    budget_alerts_enabled: bool
    ai_uses_profile: bool
    refresh_cadence: RefreshCadence


class UpdatePreferencesInput(CamelInput):
    budget_alerts_enabled: bool | None = None
    ai_uses_profile: bool | None = None
    refresh_cadence: RefreshCadence | None = None

    @field_validator("budget_alerts_enabled", "ai_uses_profile", "refresh_cadence", mode="before")
    @classmethod
    def _not_null(cls, value):
        return reject_null(value)


# ---- MFA (extension to the contract) ---------------------------------------------

class MfaEnrollOut(CamelModel):
    secret: str
    otpauth_url: str  # render as a QR code client-side


class MfaVerifyInput(CamelInput):
    code: str
