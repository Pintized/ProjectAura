"""Server-side money calculations, following the definitions in the API contract (section 5).

- "today" is the current UTC date everywhere (contract open question 4).
- spending = outflow (amount < 0) in any category except income and transfer, reported positive.
- income   = inflow (amount > 0) in the income category.
- transfers count as neither.
"""

import calendar
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy import and_, case, func, select
from sqlalchemy.orm import Session as DbSession

from app.db import utcnow
from app.models import Account, Budget, Holding, InvestmentSnapshot, Transaction

BUDGET_ALERT_THRESHOLD_PERCENT = 95  # UC-BUD-01 step 3: warn at 95% of the limit
RANGE_DAYS = {"7d": 7, "30d": 30, "90d": 90, "12m": 365}
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
ASSET_CLASS_ORDER = ("stocks", "bonds", "cash", "other")

_SPENDING = and_(Transaction.amount_cents < 0, Transaction.category.notin_(("income", "transfer")))
_INCOME = and_(Transaction.amount_cents > 0, Transaction.category == "income")


# ---------------------------------------------------------------- dates


def today() -> date:
    return utcnow().date()


def month_of(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def month_bounds(month: str) -> tuple[date, date]:
    """First day of the month and first day of the next month."""
    year, mon = int(month[:4]), int(month[5:])
    first = date(year, mon, 1)
    return first, date(year + (mon == 12), mon % 12 + 1, 1)


def add_months(d: date, months: int) -> date:
    """First day of the month `months` away from d's month."""
    index = d.year * 12 + (d.month - 1) + months
    return date(index // 12, index % 12 + 1, 1)


def days_left_in_month(d: date) -> int:
    return calendar.monthrange(d.year, d.month)[1] - d.day


def day_window(days: int, now: date, offset_days: int = 0) -> tuple[date, date]:
    """The last `days` days ending `offset_days` before today, both ends inclusive."""
    end = now - timedelta(days=offset_days)
    return end - timedelta(days=days - 1), end


# ---------------------------------------------------------------- totals


def sum_spending(db: DbSession, user_id: str, start: date, end: date, category: str | None = None) -> int:
    """Spending between two dates, both inclusive."""
    q = select(func.coalesce(-func.sum(Transaction.amount_cents), 0)).where(
        Transaction.user_id == user_id, Transaction.date >= start, Transaction.date <= end, _SPENDING
    )
    if category:
        q = q.where(Transaction.category == category)
    return int(db.scalar(q))


def sum_income(db: DbSession, user_id: str, start: date, end: date) -> int:
    q = select(func.coalesce(func.sum(Transaction.amount_cents), 0)).where(
        Transaction.user_id == user_id, Transaction.date >= start, Transaction.date <= end, _INCOME
    )
    return int(db.scalar(q))


def spending_by_category(db: DbSession, user_id: str, start: date, end: date) -> list[dict]:
    total = -func.sum(Transaction.amount_cents)
    rows = db.execute(
        select(Transaction.category, total)
        .where(Transaction.user_id == user_id, Transaction.date >= start, Transaction.date <= end, _SPENDING)
        .group_by(Transaction.category)
    ).all()
    return sorted(({"category": c, "amount_cents": int(a)} for c, a in rows), key=lambda r: (-r["amount_cents"], r["category"]))


def month_spending_in_category(db: DbSession, user_id: str, category: str, month: str) -> tuple[int, int]:
    """(spent cents, number of purchases) for one category in one month."""
    first, nxt = month_bounds(month)
    spent, n = db.execute(
        select(func.coalesce(-func.sum(Transaction.amount_cents), 0), func.count())
        .where(Transaction.user_id == user_id, Transaction.category == category, Transaction.date >= first, Transaction.date < nxt, _SPENDING)
    ).one()  # fmt: skip
    return int(spent), int(n)


# ---------------------------------------------------------------- balances and net worth


def balances(accounts: list[Account]) -> dict[str, int]:
    def total(types: tuple[str, ...]) -> int:
        return sum(a.current_balance_cents for a in accounts if a.type in types)

    cash, investments, debt = total(("checking", "savings")), total(("investment",)), total(("credit",))
    return {"cash_cents": cash, "investments_cents": investments, "debt_cents": debt, "net_worth_cents": cash + investments - debt}


def user_accounts(db: DbSession, user_id: str) -> list[Account]:
    return list(db.scalars(select(Account).where(Account.user_id == user_id)))


def cashflow(db: DbSession, user_id: str, now: date) -> list[dict]:
    """The last 6 calendar months, including the current partial month, oldest first."""
    months = [add_months(now, i - 5) for i in range(6)]
    start, end = months[0], add_months(now, 1)
    rows = db.execute(
        select(
            Transaction.date,
            case((_INCOME, Transaction.amount_cents), else_=0),
            case((_SPENDING, -Transaction.amount_cents), else_=0),
        ).where(Transaction.user_id == user_id, Transaction.date >= start, Transaction.date < end)
    ).all()
    totals = {month_of(m): [0, 0] for m in months}
    for d, income, spending in rows:
        bucket = totals[month_of(d)]
        bucket[0] += income
        bucket[1] += spending
    return [{"month": m, "income_cents": v[0], "spending_cents": v[1]} for m, v in totals.items()]


def net_worth_history(db: DbSession, user_id: str, accounts: list[Account], now: date) -> list[dict]:
    """26 weekly points ending today, rebuilt backward from today's balances by undoing later transactions."""
    b = balances(accounts)
    kinds = {a.id: a.type for a in accounts}
    oldest = now - timedelta(days=7 * 25)
    flows = db.execute(
        select(Transaction.account_id, Transaction.date, Transaction.amount_cents).where(
            Transaction.user_id == user_id, Transaction.date > oldest
        )
    ).all()
    perf = list(db.scalars(select(InvestmentSnapshot).where(InvestmentSnapshot.user_id == user_id).order_by(InvestmentSnapshot.date)))
    points = []
    for w in range(25, -1, -1):
        d = now - timedelta(days=7 * w)
        later = [(kinds.get(acc), amt) for acc, dt, amt in flows if dt > d]
        cash = b["cash_cents"] - sum(amt for kind, amt in later if kind in ("checking", "savings"))
        owed = b["debt_cents"] + sum(amt for kind, amt in later if kind == "credit")
        if w == 0 or not perf:
            investments = b["investments_cents"]
        else:  # no history before the first reading: hold it flat rather than invent values
            investments = next((p.value_cents for p in reversed(perf) if p.date <= d), perf[0].value_cents)
        points.append({"date": d, "net_worth_cents": cash + investments - owed})
    return points


def summary(db: DbSession, user_id: str, range_: str, now: datetime | None = None) -> dict:
    now = now or utcnow()
    day = now.date()
    accounts = user_accounts(db, user_id)
    start, end = day_window(RANGE_DAYS[range_], day)
    return {
        "as_of": now,
        "last_synced_at": min((a.last_synced_at for a in accounts), default=None),  # the oldest, so "Updated …" never overstates
        "stale": any(a.status != "ok" for a in accounts),
        "range": range_,
        **balances(accounts),
        "income_cents": sum_income(db, user_id, start, end),
        "spending_cents": sum_spending(db, user_id, start, end),
        "spending_by_category": spending_by_category(db, user_id, start, end),
        "cashflow": cashflow(db, user_id, day),
        "net_worth_history": net_worth_history(db, user_id, accounts, day),
    }


# ---------------------------------------------------------------- investments


def investments(db: DbSession, user_id: str, now: datetime | None = None) -> dict:
    holdings = list(db.scalars(select(Holding).where(Holding.user_id == user_id).order_by(Holding.value_cents.desc(), Holding.symbol)))
    total = sum(h.value_cents for h in holdings)
    allocation = []
    for asset_class in ASSET_CLASS_ORDER:
        value = sum(h.value_cents for h in holdings if h.asset_class == asset_class)
        if value > 0 and total > 0:
            allocation.append({"asset_class": asset_class, "value_cents": value, "ratio": min(1.0, value / total)})
    performance = db.scalars(select(InvestmentSnapshot).where(InvestmentSnapshot.user_id == user_id).order_by(InvestmentSnapshot.date))
    return {
        "as_of": now or utcnow(),
        "total_value_cents": total,
        "allocation": allocation,
        "holdings": holdings,
        "performance": [{"date": p.date, "value_cents": p.value_cents} for p in performance],
    }


# ---------------------------------------------------------------- budgets


@dataclass
class BudgetFigures:
    spent_cents: int
    purchases: int
    ratio: float
    level: str


def budget_level(spent_cents: int, limit_cents: int) -> str:
    """Integer math, so a float rounding error can never move a budget across the 95% line."""
    if spent_cents >= limit_cents:
        return "exceeded"
    if spent_cents * 100 >= limit_cents * BUDGET_ALERT_THRESHOLD_PERCENT:
        return "warning"
    return "ok"


def budget_figures(db: DbSession, budget: Budget, month: str) -> BudgetFigures:
    spent, purchases = month_spending_in_category(db, budget.user_id, budget.category, month)
    return BudgetFigures(spent, purchases, spent / budget.limit_cents, budget_level(spent, budget.limit_cents))
