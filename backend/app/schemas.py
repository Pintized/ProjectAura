"""Request and response models. Field names are camelCase on the wire (API contract section 1.2)."""

import re
from datetime import date, datetime
from typing import Annotated, Literal

from email_validator import EmailNotValidError, validate_email
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StringConstraints, field_validator
from pydantic.alias_generators import to_camel

CategoryId = Literal[
    "income", "housing", "groceries", "dining", "transportation", "utilities",
    "subscriptions", "shopping", "health", "entertainment", "travel", "transfer", "other",
]  # fmt: skip
SpendingCategoryId = Literal[
    "housing", "groceries", "dining", "transportation", "utilities",
    "subscriptions", "shopping", "health", "entertainment", "travel", "other",
]  # fmt: skip
CATEGORY_IDS: tuple[str, ...] = CategoryId.__args__  # type: ignore[attr-defined]
SPENDING_CATEGORY_IDS: tuple[str, ...] = SpendingCategoryId.__args__  # type: ignore[attr-defined]

RiskTolerance = Literal["conservative", "moderate", "aggressive"]
GoalId = Literal[
    "emergency_fund", "pay_off_debt", "save_for_home", "retirement",
    "invest_more", "reduce_spending", "travel", "education",
]  # fmt: skip
AccountType = Literal["checking", "savings", "credit", "investment"]
AssetClass = Literal["stocks", "bonds", "cash", "other"]
SummaryRange = Literal["7d", "30d", "90d", "12m"]
SUMMARY_RANGES: tuple[str, ...] = SummaryRange.__args__  # type: ignore[attr-defined]

Cents = StrictInt  # money is integer cents; floats are rejected


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)


class CamelInput(CamelModel):
    """Request bodies (contract section 1.2): camelCase keys only, and unknown keys are refused with fieldErrors.<key>.
    Fields where coercion would matter use StrictInt / StrictBool, so "true" is not a boolean and 12.5 is not cents."""

    model_config = ConfigDict(populate_by_name=False, validate_by_name=False, validate_by_alias=True, extra="forbid")


# The pattern zod v4's z.email() uses (frontend/node_modules/zod/v4/core/regexes.js). Every stored email must pass it,
# or the frontend's UserSchema would reject the account's own /auth/me response.
_FRONTEND_EMAIL = re.compile(
    r"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$"
)
_EMAIL_MESSAGE = "Enter a valid email address"
MAX_LOGIN_PASSWORD_LENGTH = 1024  # longer can't be anyone's password (register allows 128); refused without hashing


def normalize_email(value: str) -> str:
    """A valid address as ASCII (an internationalized domain becomes punycode), lowercased. No DNS lookups."""
    try:
        info = validate_email(value, check_deliverability=False, allow_smtputf8=False)
    except EmailNotValidError:
        raise ValueError(_EMAIL_MESSAGE) from None
    email = (info.ascii_email or "").lower()
    if not _FRONTEND_EMAIL.fullmatch(email):
        raise ValueError(_EMAIL_MESSAGE)
    return email


def normalize_login_email(value: str) -> str:
    """Sign-in only has to find an account. An address register would refuse matches nobody, so it gets the usual
    401 invalid_credentials instead of a 422 the sign-in page has no field for."""
    try:
        return normalize_email(value)
    except ValueError:
        return value.strip().lower()


def is_encodable(value: str) -> bool:
    """False for strings with lone surrogates, which JSON allows but UTF-8 (and so hashing and storage) does not."""
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _display_name(value: str) -> str:
    """The frontend form's rule and wording."""
    value = value.strip()
    if not value:
        raise ValueError("Enter your name")
    if len(value) > 60:
        raise ValueError("Use 60 characters or fewer")
    if not is_encodable(value):
        raise ValueError("Use letters, numbers, spaces and symbols only")
    return value


# ---------------------------------------------------------------- auth & profile


def password_policy(value: str) -> str:
    """The frontend's PasswordSchema, with the same messages, since they are shown next to the field."""
    if len(value) < 10:
        raise ValueError("Use at least 10 characters")
    if len(value) > 128:
        raise ValueError("Use at most 128 characters")
    if not re.search(r"[A-Za-z]", value):
        raise ValueError("Include at least one letter")
    if not re.search(r"[0-9]", value):  # ASCII digits, as the frontend's /\d/ means
        raise ValueError("Include at least one number")
    if re.search(r"[\x00-\x1f\x7f]", value):
        raise ValueError("Password can't contain control characters")
    if not is_encodable(value):
        raise ValueError("Use letters, numbers, spaces and symbols only")
    return value


class RegisterInput(CamelInput):
    display_name: str
    email: str
    password: str

    @field_validator("display_name")
    @classmethod
    def _name(cls, value: str) -> str:
        return _display_name(value)

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        return normalize_email(value)

    @field_validator("password")
    @classmethod
    def _password_policy(cls, value: str) -> str:
        return password_policy(value)


class LoginInput(CamelInput):
    # Deliberately lenient: an address register would refuse or an over-long password is a 401, never a 422
    # (contract section 3.1). The route normalizes the email with normalize_login_email.
    email: str  # plain str on purpose: a constrained str would 422 on input that isn't valid Unicode
    password: str
    # Extension to the contract: only needed by users who turned on two-step sign-in.
    mfa_code: Annotated[str, Field(max_length=16)] | None = None

    @field_validator("email")
    @classmethod
    def _email_given(cls, value: str) -> str:
        if not value.strip():
            raise ValueError(_EMAIL_MESSAGE)
        return value

    @field_validator("password")
    @classmethod
    def _password_given(cls, value: str) -> str:
        if not value:
            raise ValueError("Enter your password")
        return value


class MfaEnrollOut(CamelModel):
    secret: str
    otpauth_url: str  # shown as a QR code by the client


class MfaVerifyInput(CamelInput):
    code: Annotated[str, Field(min_length=1, max_length=16)]
    password: str  # turning two-step sign-in on needs the password, not just a session


class MfaDisableInput(CamelInput):
    code: Annotated[str, Field(min_length=1, max_length=16)]  # a current code or a backup code
    password: str


class MfaRecoveryCodesInput(CamelInput):
    code: Annotated[str, Field(min_length=1, max_length=16)]  # a current code or a backup code
    password: str


class MfaStatusOut(CamelModel):
    enabled: bool
    recovery_codes_left: int


class MfaRecoveryCodesOut(CamelModel):
    recovery_codes: list[str]  # shown once; only hashes are kept


class ForgotPasswordInput(CamelInput):
    email: str

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        return normalize_email(value)


class ResetPasswordInput(CamelInput):
    token: Annotated[str, Field(min_length=1, max_length=128)]
    password: str

    @field_validator("password")
    @classmethod
    def _password_policy(cls, value: str) -> str:
        return password_policy(value)


MAX_MONTHLY_INCOME_CENTS = 100_000_000  # $1,000,000 a month; the frontend's cap (features/profile/profileOptions.ts)


class UpdateProfileInput(CamelInput):
    display_name: str | None = None
    risk_tolerance: RiskTolerance | None = None
    goals: Annotated[list[GoalId], Field(max_length=8)] | None = None
    monthly_income_cents: Annotated[StrictInt, Field(ge=0)] | None = None
    onboarding_complete: StrictBool | None = None

    @field_validator("display_name")
    @classmethod
    def _name(cls, value):
        return None if value is None else _display_name(value)

    @field_validator("monthly_income_cents")
    @classmethod
    def _income_cap(cls, value):
        if value is not None and value > MAX_MONTHLY_INCOME_CENTS:
            raise ValueError("That looks too high for one month. Check for extra zeros.")
        return value

    @field_validator("goals")
    @classmethod
    def _dedupe(cls, value):
        return None if value is None else list(dict.fromkeys(value))


class UserOut(CamelModel):
    id: str
    email: str
    display_name: str
    created_at: datetime
    onboarding_complete: bool
    risk_tolerance: RiskTolerance | None
    goals: list[GoalId]
    monthly_income_cents: int | None


class PreferencesOut(CamelModel):
    budget_alerts_enabled: bool
    ai_uses_profile: bool
    refresh_cadence: Literal["daily", "manual"]


class UpdatePreferencesInput(CamelInput):
    budget_alerts_enabled: StrictBool | None = None
    ai_uses_profile: StrictBool | None = None
    refresh_cadence: Literal["daily", "manual"] | None = None


# ---------------------------------------------------------------- accounts & linking


class AccountOut(CamelModel):
    id: str
    institution_id: str
    institution_name: str
    name: str
    mask: str
    type: AccountType
    current_balance_cents: int
    available_balance_cents: int | None
    currency: Literal["USD"]
    status: Literal["ok", "stale", "error"]
    last_synced_at: datetime


class AccountList(CamelModel):
    items: list[AccountOut]


class LinkTokenOut(CamelModel):
    link_token: str
    expires_at: datetime
    environment: Literal["sandbox", "development", "production"]


class ExchangeInput(CamelInput):
    public_token: Annotated[str, Field(min_length=1, max_length=500)]
    institution_id: Annotated[str, Field(min_length=1, max_length=100)]
    institution_name: Annotated[str, Field(min_length=1, max_length=200)]


class ExchangeResult(CamelModel):
    accounts: list[AccountOut]


class RefreshResult(CamelModel):
    refreshed_at: datetime
    accounts: list[AccountOut]


# ---------------------------------------------------------------- transactions


class TransactionOut(CamelModel):
    id: str
    account_id: str
    date: date
    description: str
    merchant_name: str | None
    amount_cents: int
    category: CategoryId
    category_source: Literal["auto", "user"]
    pending: bool


class TransactionPage(CamelModel):
    items: list[TransactionOut]
    page: int
    page_size: int
    total: int


class UpdateTransactionInput(CamelInput):
    category: CategoryId


# ---------------------------------------------------------------- summary & investments


class CategoryAmount(CamelModel):
    category: CategoryId
    amount_cents: int


class CashflowPoint(CamelModel):
    month: str
    income_cents: int
    spending_cents: int


class NetWorthPoint(CamelModel):
    date: date
    net_worth_cents: int


class SummaryOut(CamelModel):
    as_of: datetime
    last_synced_at: datetime | None
    stale: bool
    range: SummaryRange
    net_worth_cents: int
    cash_cents: int
    investments_cents: int
    debt_cents: int
    income_cents: int
    spending_cents: int
    spending_by_category: list[CategoryAmount]
    cashflow: list[CashflowPoint]
    net_worth_history: list[NetWorthPoint]


class AllocationSlice(CamelModel):
    asset_class: AssetClass
    value_cents: int
    ratio: float


class HoldingOut(CamelModel):
    id: str
    account_id: str
    symbol: str
    name: str
    asset_class: AssetClass
    quantity: float
    price_cents: int
    value_cents: int
    cost_basis_cents: int | None


class PerformancePoint(CamelModel):
    date: date
    value_cents: int


class InvestmentsOut(CamelModel):
    as_of: datetime
    total_value_cents: int
    allocation: list[AllocationSlice]
    holdings: list[HoldingOut]
    performance: list[PerformancePoint]


# ---------------------------------------------------------------- budgets


class AiText(CamelModel):
    text: str
    generated_at: datetime
    disclaimer: str


class BudgetStatusOut(CamelModel):
    id: str
    category: CategoryId
    limit_cents: int
    month: str
    spent_cents: int
    ratio: float
    level: Literal["ok", "warning", "exceeded"]
    recommendation: AiText | None
    created_at: datetime


class BudgetList(CamelModel):
    month: str
    items: list[BudgetStatusOut]


LimitCents = Annotated[StrictInt, Field(gt=0, le=10**12)]


class CreateBudgetInput(CamelInput):
    category: SpendingCategoryId
    limit_cents: LimitCents

    @field_validator("limit_cents", mode="before")
    @classmethod
    def _positive_message(cls, value):
        return _limit_check(value)


class UpdateBudgetInput(CamelInput):
    limit_cents: LimitCents

    @field_validator("limit_cents", mode="before")
    @classmethod
    def _positive_message(cls, value):
        return _limit_check(value)


def _limit_check(value):
    """Friendly messages for the budget limit field (FR-BUD-003); the type check still runs afterwards."""
    if isinstance(value, bool) or not isinstance(value, int):
        if isinstance(value, float):
            raise ValueError("Enter a whole number of cents")
        return value
    if value <= 0:
        raise ValueError("Budget must be greater than $0")
    return value


# ---------------------------------------------------------------- financial plan


class PlanPattern(CamelModel):
    id: str
    text: str
    trend: Literal["up", "down", "flat"]
    category: CategoryId | None


class PlanStep(CamelModel):
    id: str
    priority: int
    title: str
    detail: str
    area: Literal["savings", "spending", "investing", "debt"]


class SavingsGoal(CamelModel):
    title: str
    target_cents: int
    current_cents: int
    monthly_contribution_cents: int
    target_date: date
    rationale: str


class SpendingAdjustment(CamelModel):
    category: CategoryId
    current_monthly_cents: int
    suggested_monthly_cents: int
    rationale: str


class InvestmentComment(CamelModel):
    risk_tolerance: RiskTolerance | None
    text: str


class FinancialPlanOut(CamelModel):
    id: str
    generated_at: datetime
    data_as_of: datetime
    model: str
    prompt_version: str
    summary: str
    health_label: Literal["needs_attention", "on_track", "strong"]
    patterns: list[PlanPattern]
    steps: list[PlanStep]
    savings_goal: SavingsGoal
    spending_adjustment: SpendingAdjustment
    investment_comment: InvestmentComment
    disclaimer: str

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, protected_namespaces=())


# ---------------------------------------------------------------- assistant


class ChatMessageOut(CamelModel):
    id: str
    role: Literal["user", "assistant"]
    content: str
    created_at: datetime
    disclaimer: str | None


class ChatHistory(CamelModel):
    items: list[ChatMessageOut]


class SendMessageInput(CamelInput):
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class SendMessageResult(CamelModel):
    user_message: ChatMessageOut
    reply: ChatMessageOut
