"""Request and response models. Field names are camelCase on the wire (API contract section 1.2)."""

import re
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StrictBool, StrictInt, StringConstraints, field_validator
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


# ---------------------------------------------------------------- auth & profile


class RegisterInput(CamelModel):
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    email: EmailStr
    password: str

    @field_validator("password")
    @classmethod
    def _password_policy(cls, value: str) -> str:
        """The frontend's PasswordSchema, with the same messages, since they are shown next to the field."""
        if len(value) < 10:
            raise ValueError("Use at least 10 characters")
        if len(value) > 128:
            raise ValueError("Use at most 128 characters")
        if not re.search(r"[A-Za-z]", value):
            raise ValueError("Include at least one letter")
        if not re.search(r"\d", value):
            raise ValueError("Include at least one number")
        if re.search(r"[\x00-\x1f\x7f]", value):
            raise ValueError("Password can't contain control characters")
        return value


class LoginInput(CamelModel):
    email: EmailStr
    password: Annotated[str, Field(min_length=1, max_length=1024)]
    # Extension to the contract: only needed by users who turned on two-step sign-in.
    mfa_code: Annotated[str, Field(max_length=16)] | None = None


class MfaEnrollOut(CamelModel):
    secret: str
    otpauth_url: str  # shown as a QR code by the client


class MfaVerifyInput(CamelModel):
    code: Annotated[str, Field(min_length=1, max_length=16)]


class UpdateProfileInput(CamelModel):
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)] | None = None
    risk_tolerance: RiskTolerance | None = None
    goals: Annotated[list[GoalId], Field(max_length=8)] | None = None
    monthly_income_cents: Annotated[StrictInt, Field(ge=0)] | None = None
    onboarding_complete: StrictBool | None = None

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


class UpdatePreferencesInput(CamelModel):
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


class ExchangeInput(CamelModel):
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


class UpdateTransactionInput(CamelModel):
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


class CreateBudgetInput(CamelModel):
    category: SpendingCategoryId
    limit_cents: LimitCents

    @field_validator("limit_cents", mode="before")
    @classmethod
    def _positive_message(cls, value):
        return _limit_check(value)


class UpdateBudgetInput(CamelModel):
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


class SendMessageInput(CamelModel):
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class SendMessageResult(CamelModel):
    user_message: ChatMessageOut
    reply: ChatMessageOut
