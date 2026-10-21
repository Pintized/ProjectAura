"""The masked, aggregated summary the model is allowed to see (API contract section 6.1, FR-LLM-001).

This module is the ONLY place that decides what leaves the server for the model. It builds a small JSON
document from totals and averages. It never includes: account numbers or masks, account or institution names,
account/transaction/user ids, the email address, the surname, bank credentials, or raw transaction lists.
Money appears as dollar numbers under keys ending in "Dollars" so figures in the output can be checked against it.
"""

import re
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.models import Budget, Preference, Transaction, User
from app.services import finance
from app.services.budget_tips import CATEGORY_LABEL

_LONG_DIGITS = re.compile(r"\d{4,}")  # card or account fragments that can hide in a bank's description text


def dollars(cents: int) -> float:
    return round(cents / 100, 2)


def _merchant(txn: Transaction) -> str:
    """The merchant's name, never account details. Falls back to a scrubbed description."""
    name = txn.merchant_name or _LONG_DIGITS.sub("", txn.description)
    return " ".join(name.split())[:60] or "Unknown merchant"


def build_context(db: DbSession, user: User, prefs: Preference, *, include_name: bool = False, now: date | None = None) -> dict:
    day = now or finance.today()
    accounts = finance.user_accounts(db, user.id)
    bal = finance.balances(accounts)
    w90, w30, prior30 = finance.day_window(90, day), finance.day_window(30, day), finance.day_window(60, day, 30)

    by_type: dict[str, int] = {}
    for a in accounts:
        by_type[a.type] = by_type.get(a.type, 0) + a.current_balance_cents

    last90 = {r["category"]: r["amount_cents"] for r in finance.spending_by_category(db, user.id, *w90)}
    last30 = {r["category"]: r["amount_cents"] for r in finance.spending_by_category(db, user.id, *w30)}
    before30 = {r["category"]: r["amount_cents"] for r in finance.spending_by_category(db, user.id, *prior30)}
    categories = sorted(set(last90) | set(last30) | set(before30), key=lambda c: -last90.get(c, 0))

    inv = finance.investments(db, user.id)
    mix = {a["asset_class"]: round(a["ratio"] * 100) for a in inv["allocation"]}

    month = finance.month_of(day)
    budgets = []
    for b in db.scalars(select(Budget).where(Budget.user_id == user.id).order_by(Budget.created_at, Budget.id)):
        spent, purchases = finance.month_spending_in_category(db, user.id, b.category, month)
        budgets.append(
            {
                "category": CATEGORY_LABEL.get(b.category, b.category),
                "monthlyLimitDollars": dollars(b.limit_cents),
                "spentThisMonthDollars": dollars(spent),
                "typicalPurchaseDollars": dollars(round(spent / purchases)) if purchases else 0,
            }
        )

    recent = list(
        db.scalars(
            select(Transaction)
            .where(Transaction.user_id == user.id, Transaction.date >= w30[0], Transaction.date <= w30[1], Transaction.amount_cents < 0,
                   Transaction.category.notin_(("income", "transfer")))
            .order_by(Transaction.amount_cents)
        )
    )  # fmt: skip
    largest = [{"merchant": _merchant(t), "amountDollars": dollars(-t.amount_cents), "date": t.date.isoformat()} for t in recent[:5]]
    subs: dict[str, dict] = {}
    for t in sorted((t for t in recent if t.category == "subscriptions"), key=lambda t: t.date):
        subs[_merchant(t)] = {"merchant": _merchant(t), "amountDollars": dollars(-t.amount_cents), "lastChargedOn": t.date.isoformat()}

    context: dict = {
        "today": day.isoformat(),
        "linkedAccounts": len(accounts),
        "balancesByAccountType": {k: {"totalDollars": dollars(v)} for k, v in sorted(by_type.items())},  # credit = amount owed
        "netWorthDollars": dollars(bal["net_worth_cents"]),
        "monthlyIncomeEstimatedFromDepositsDollars": dollars(round(finance.sum_income(db, user.id, *w90) / 3)),
        "monthlySpendingAverageLast90DaysDollars": dollars(round(sum(last90.values()) / 3)),
        "spendingLast30DaysDollars": dollars(sum(last30.values())),
        "spendingByCategory": [
            {
                "category": CATEGORY_LABEL.get(c, c),
                "monthlyAverageLast90DaysDollars": dollars(round(last90.get(c, 0) / 3)),
                "last30DaysDollars": dollars(last30.get(c, 0)),
                "previous30DaysDollars": dollars(before30.get(c, 0)),
            }
            for c in categories
        ],
        "investments": {"totalValueDollars": dollars(inv["total_value_cents"]), "mixPercent": mix},
        "budgetsThisMonth": budgets,
        "largestPurchasesLast30Days": largest,
        "recurringSubscriptions": list(subs.values())[:10],
    }
    if include_name:  # the chat greeting is the only thing the first name is used for
        context["firstName"] = user.display_name.split()[0] if user.display_name.split() else "there"
    if prefs.ai_uses_profile:
        profile: dict = {"riskTolerance": user.risk_tolerance, "goals": list(user.goals or [])}
        if user.monthly_income_cents is not None:
            profile["selfReportedMonthlyIncomeDollars"] = dollars(user.monthly_income_cents)
        context["profile"] = profile
    return context


def figures_in(obj) -> set[int]:
    """Every dollar figure in a document, in cents: the set that generated text is checked against."""
    found: set[int] = set()

    def walk(node, key=""):
        if isinstance(node, dict):
            for k, v in node.items():
                walk(v, k)
        elif isinstance(node, list):
            for v in node:
                walk(v, key)
        elif isinstance(node, (int, float)) and not isinstance(node, bool) and key.endswith("Dollars"):
            found.add(round(node * 100))

    walk(obj)
    return found
