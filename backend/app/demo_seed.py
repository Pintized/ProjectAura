"""Development only: a demo user with fabricated linked accounts, so the whole app, including the real AI, can be
tried without Plaid keys. Business rule BR-001: fabricated data only.

    cd backend && python -m app.demo_seed      # creates the demo user, or replaces it with fresh data

Then sign in on the frontend (`npm run dev:http`) with the demo email and password printed at the end. They are the
same as the frontend's mock demo account (frontend/src/api/mock/demo.ts).

The data goes through the same import code as a real bank link (`apply_snapshot`), so balances, categories, budgets
and the AI's context come out exactly as they would for linked accounts. Refresh leaves demo banks alone (there is no
Plaid to ask). Refuses to run when APP_ENV=production.
"""

import math
import random
import sys
from calendar import monthrange
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.config import get_settings
from app.db import Base, get_engine, missing_columns, session_factory, utcnow
from app.models import Budget, InvestmentSnapshot, PlaidItem, Preference, Transaction, User
from app.security import hash_password
from app.services.plaid_client import RawAccount, RawHolding, RawTransaction, TransactionDelta
from app.services.sync import ItemSnapshot, apply_snapshot, to_cents

DEMO_EMAIL = "demo@auraeconomics.test"  # same as frontend/src/api/mock/demo.ts
DEMO_PASSWORD = "DemoPassword2026"  # fabricated; same as the frontend's mock demo account
DEMO_ITEM_PREFIX = "demo-"  # marks demo connections, which refresh skips

D = Decimal
BANK, BROKER = "ins_demo_platypus", "ins_demo_houndstooth"


def _txn(today: date, tid: str, account: str, days_ago: int, name: str, amount: str, primary: str, detailed: str | None = None,
         merchant: str | None = None, pending: bool = False) -> RawTransaction:  # fmt: skip
    """Plaid's sign: a positive amount is money out."""
    return RawTransaction(tid, account, today - timedelta(days=days_ago), name, merchant or name, D(amount), pending, primary, detailed)


def _monthly(today: date, day: int, months: int = 4) -> list[int]:
    """Days ago of `day` in this month and the previous ones (clamped to the month's length), never in the future."""
    out = []
    year, month = today.year, today.month
    for _ in range(months):
        when = date(year, month, min(day, monthrange(year, month)[1]))
        if when <= today:
            out.append((today - when).days)
        year, month = (year, month - 1) if month > 1 else (year - 1, 12)
    return out


def demo_transactions(today: date) -> list[RawTransaction]:
    rng = random.Random(2026)  # same data every run for the same day
    t = lambda *a, **k: _txn(today, *a, **k)  # noqa: E731
    out: list[RawTransaction] = []
    for i, d in enumerate(range(3, 120, 14)):
        out.append(t(f"pay{i}", "chk", d, "Northwind Logistics Payroll", "-2450.00", "INCOME", "INCOME_WAGES", "Northwind Logistics"))
    for i, d in enumerate(_monthly(today, 1)):
        out.append(t(f"rent{i}", "chk", d, "Maple Court Apartments", "1295.00", "RENT_AND_UTILITIES", "RENT_AND_UTILITIES_RENT"))
    for i, d in enumerate(_monthly(today, 6)):
        out.append(t(f"power{i}", "chk", d, "City Power & Light", f"{rng.uniform(108, 142):.2f}", "RENT_AND_UTILITIES",
                     "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY"))  # fmt: skip
    for i, d in enumerate(_monthly(today, 18)):
        out.append(t(f"phone{i}", "chk", d, "Lumen Mobile", "45.00", "RENT_AND_UTILITIES", "RENT_AND_UTILITIES_TELEPHONE"))
    for i, d in enumerate(_monthly(today, 15)):
        out.append(t(f"tosav{i}", "chk", d, "Transfer to Savings", "300.00", "TRANSFER_OUT", "TRANSFER_OUT_ACCOUNT_TRANSFER"))
        out.append(t(f"fromchk{i}", "sav", d, "Transfer from Checking", "-300.00", "TRANSFER_IN", "TRANSFER_IN_ACCOUNT_TRANSFER"))
    for i, d in enumerate(_monthly(today, 31)):
        out.append(t(f"int{i}", "sav", d, "Interest Earned", "-2.85", "INCOME", "INCOME_INTEREST_EARNED", "Rainy Day Savings"))
    for i, d in enumerate(_monthly(today, 22)):
        amount = f"{rng.uniform(780, 1080):.2f}"
        out.append(t(f"ccpay{i}", "chk", d, "AUTOMATIC PAYMENT - THANK YOU", amount, "LOAN_PAYMENTS", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"))
        out.append(t(f"ccrcv{i}", "crd", d, "Payment Received", f"-{amount}", "TRANSFER_IN", "TRANSFER_IN_ACCOUNT_TRANSFER"))
    for i, d in enumerate(range(2, 120, 7)):
        out.append(t(f"groc{i}", "crd", d, "FreshMart", f"{rng.uniform(82, 128):.2f}", "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES"))
    for i, d in enumerate(range(5, 120, 10)):
        out.append(t(f"corner{i}", "crd", d, "Corner Grocer", f"{rng.uniform(16, 42):.2f}", "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES"))
    places = [("Brick Oven Pizza", 38, 58), ("Taco Place", 18, 34), ("Pho Corner", 22, 36), ("Blue Bottle Coffee", 5, 9)]
    for i, d in enumerate(range(1, 120, 3)):
        name, low, high = places[i % len(places)]
        detailed = "FOOD_AND_DRINK_COFFEE" if "Coffee" in name else "FOOD_AND_DRINK_RESTAURANT"
        out.append(t(f"din{i}", "crd", d, name, f"{rng.uniform(low, high):.2f}", "FOOD_AND_DRINK", detailed))
    for i, d in enumerate(_monthly(today, 20)):
        out.append(t(f"streamy{i}", "crd", d, "Streamy", "15.99", "ENTERTAINMENT", "ENTERTAINMENT_TV_AND_MOVIES"))
        out.append(t(f"gym{i}", "crd", d, "FitLoop Gym", "39.00", "PERSONAL_CARE", "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS"))
    for i, d in enumerate(_monthly(today, 12)):
        out.append(t(f"tunes{i}", "crd", d, "TuneBox", "10.99", "ENTERTAINMENT", "ENTERTAINMENT_MUSIC_AND_AUDIO"))
    for i, d in enumerate(range(4, 120, 9)):
        out.append(t(f"gas{i}", "crd", d, "QuickGas", f"{rng.uniform(36, 54):.2f}", "TRANSPORTATION", "TRANSPORTATION_GAS"))
    for i, d in enumerate(range(8, 120, 17)):
        out.append(t(f"ride{i}", "crd", d, "RideNow", f"{rng.uniform(13, 29):.2f}", "TRANSPORTATION", "TRANSPORTATION_TAXIS_AND_RIDE_SHARES"))
    for i, d in enumerate(range(6, 120, 12)):
        high = 140 if d < 30 else 80  # online shopping picked up this month
        out.append(t(f"shop{i}", "crd", d, "Shopwise Online", f"{rng.uniform(25, high):.2f}", "GENERAL_MERCHANDISE",
                     "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES"))  # fmt: skip
    for i, d in enumerate(range(11, 120, 25)):
        out.append(t(f"rx{i}", "crd", d, "Wellness Pharmacy", f"{rng.uniform(12, 31):.2f}", "MEDICAL", "MEDICAL_PHARMACIES_AND_SUPPLEMENTS"))
    for i, d in enumerate(range(9, 120, 16)):
        out.append(t(f"movie{i}", "crd", d, "Cineplex", f"{rng.uniform(22, 38):.2f}", "ENTERTAINMENT",
                     "ENTERTAINMENT_SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS"))  # fmt: skip
    out.append(t("flight", "crd", 41, "SkyHop Airlines", "318.40", "TRAVEL", "TRAVEL_FLIGHTS"))
    out.append(t("hotel", "crd", 38, "Harbor Inn", "412.00", "TRAVEL", "TRAVEL_LODGING"))
    out.append(t("coffee-now", "crd", 0, "Blue Bottle Coffee", "6.50", "FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", pending=True))
    return out


def demo_snapshots(today: date) -> list[tuple[str, str, ItemSnapshot]]:
    """(institution id, institution name, data) for the two demo banks, in Plaid's raw shapes."""
    bank = [
        RawAccount("chk", "Everyday Checking", "9729", "depository", "checking", D("3322.15"), D("3322.15"), "USD"),
        RawAccount("sav", "High-Yield Savings", "1566", "depository", "savings", D("8352.50"), D("8352.50"), "USD"),
        RawAccount("crd", "Rewards Credit Card", "5910", "credit", "credit card", D("722.00"), D("4278.00"), "USD"),
    ]
    broker = [RawAccount("inv", "Brokerage Account", "1055", "investment", "brokerage", D("23676.70"), None, "USD")]
    holdings = [
        RawHolding("inv", "sec_vti", "VTI", "Total Stock Market ETF", "etf", False, D("60"), D("250.00"), D("15000.00"), D("12400.00")),
        RawHolding("inv", "sec_bnd", "BND", "Total Bond Market ETF", "fixed income", False, D("75"), D("72.00"), D("5400.00"), D("5600.00")),
        RawHolding("inv", "sec_cash", "CASH", "Cash sweep", "cash", True, D("3276.70"), D("1.00"), D("3276.70"), None),
    ]
    return [
        (BANK, "First Platypus Bank", ItemSnapshot(bank, TransactionDelta(added=demo_transactions(today), next_cursor="demo"), None)),
        (BROKER, "Houndstooth Bank", ItemSnapshot(broker, TransactionDelta(next_cursor="demo"), holdings)),
    ]


def seed_demo(db: DbSession, now: datetime | None = None) -> User:
    """Creates the demo user with fresh data, replacing an existing one (and everything it owns)."""
    now = now or utcnow()
    today = now.date()
    old = db.scalar(select(User).where(User.email == DEMO_EMAIL))
    if old is not None:
        db.delete(old)
        db.flush()
    user = User(email=DEMO_EMAIL, display_name="Jordan Rivera", password_hash=hash_password(DEMO_PASSWORD),
                onboarding_complete=True, risk_tolerance="moderate", goals=["emergency_fund", "reduce_spending", "invest_more"],
                monthly_income_cents=520_000)  # fmt: skip
    user.preferences = Preference()
    db.add(user)
    db.flush()
    for institution_id, name, snapshot in demo_snapshots(today):
        # No real access token exists: the placeholder can't be decrypted, and refresh skips demo items anyway.
        item = PlaidItem(user_id=user.id, plaid_item_id=f"{DEMO_ITEM_PREFIX}{institution_id}", institution_id=institution_id,
                         institution_name=name, access_token_encrypted="demo-no-token", ignored_account_ids=[])  # fmt: skip
        db.add(item)
        db.flush()
        apply_snapshot(db, item, snapshot, now)
    _add_investment_history(db, user.id, today)
    _add_budgets(db, user.id, today)
    db.flush()
    return user


def _add_investment_history(db: DbSession, user_id: str, today: date) -> None:
    """Weekly portfolio values for the last six months, so the performance chart has a history."""
    current = to_cents(D("23676.70"))
    rng = random.Random(7)
    for week in range(26, 0, -1):
        progress = 1 - week / 26
        value = current * (0.84 + 0.16 * progress) * (1 + rng.uniform(-0.012, 0.012))
        db.add(InvestmentSnapshot(user_id=user_id, date=today - timedelta(weeks=week), value_cents=int(value)))


def _add_budgets(db: DbSession, user_id: str, today: date) -> None:
    """A dining budget at about 96% this month (so a budget alert shows), plus a few comfortable ones."""
    month_start = today.replace(day=1)
    dining = -sum(
        t.amount_cents for t in db.scalars(select(Transaction).where(Transaction.user_id == user_id, Transaction.category == "dining"))
        if t.date >= month_start and t.amount_cents < 0
    )  # fmt: skip
    dining_limit = max(10_000, math.ceil(dining / 0.96 / 100) * 100)
    for category, limit in (("dining", dining_limit), ("groceries", 80_000), ("shopping", 30_000), ("entertainment", 15_000)):
        db.add(Budget(user_id=user_id, category=category, limit_cents=limit))


def main() -> int:
    settings = get_settings()
    if settings.is_production:
        print("Refusing to create demo data: APP_ENV is production.", file=sys.stderr)
        return 1
    engine = get_engine()
    Base.metadata.create_all(engine)
    if missing := missing_columns(engine):
        print(f"The database is missing columns ({', '.join(missing)}). Delete the SQLite file and try again.", file=sys.stderr)
        return 1
    with session_factory()() as db:
        seed_demo(db)
        db.commit()
    print(f"Demo user ready in {settings.database_url}")
    print(f"  Sign in with: {DEMO_EMAIL} / {DEMO_PASSWORD}")
    print("  (fabricated data; same login as the frontend's mock demo)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
