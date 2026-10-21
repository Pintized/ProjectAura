"""Test doubles for Plaid and the language model. Nothing here touches the network."""

import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from app.services.llm import LLMUnavailable
from app.services.plaid_client import PlaidError, RawAccount, RawHolding, RawTransaction, TransactionDelta

D = Decimal
STAGE_SIZE = 20


def _days_ago(n: int) -> date:
    return datetime.now(timezone.utc).date() - timedelta(days=n)


class FakePlaid:
    """Two institutions. ins_bank has checking/savings/credit; ins_broker has one investment account."""

    environment = "sandbox"

    def __init__(self) -> None:
        self.down = False
        self.login_required = False
        self.txns_not_ready = False
        self.removed: list[str] = []
        self.exchanged: list[str] = []
        self.sync_calls: list[tuple[str, str | None]] = []
        self.extra_accounts: dict[str, list[RawAccount]] = {}
        self.extra_txns: dict[str, list[RawTransaction]] = {}
        self.balance_bump = D("0")
        self.staged = False  # deliver history in two pulls, like Plaid does after a first link

    # -- gateway API
    def _check(self):
        if self.down:
            raise PlaidError("unavailable", "API_ERROR")

    def create_link_token(self, user_id):
        self._check()
        return f"link-sandbox-{user_id}", datetime.now(timezone.utc) + timedelta(minutes=30)

    def exchange_public_token(self, public_token):
        self._check()
        if not public_token.startswith("public-sandbox-"):
            raise PlaidError("invalid_public_token", "INVALID_PUBLIC_TOKEN")
        institution = public_token.removeprefix("public-sandbox-")
        self.exchanged.append(institution)
        return f"access-sandbox-{institution}", f"item-{institution}"

    def get_item_institution(self, access_token):
        self._check()
        return access_token.removeprefix("access-sandbox-")

    def get_accounts(self, access_token):
        self._check()
        if self.login_required:
            raise PlaidError("login_required", "ITEM_LOGIN_REQUIRED")
        inst = access_token.removeprefix("access-sandbox-")
        accounts = {
            "ins_bank": [
                RawAccount("p_chk", "Everyday Checking", "0001", "depository", "checking", D("4200.00") + self.balance_bump, D("4100.00"), "USD"),
                RawAccount("p_sav", "Rainy Day Savings", "0002", "depository", "savings", D("12000.50"), D("12000.50"), "USD"),
                RawAccount("p_crd", "Rewards Card", "4821", "credit", "credit card", D("820.40"), None, "USD"),
                RawAccount("p_nomask", "Old Account", None, "depository", "checking", D("5.00"), None, "USD"),
                RawAccount("p_loan", "Auto Loan", "9999", "loan", "auto", D("9000.00"), None, "USD"),
            ],
            "ins_broker": [
                RawAccount("p_inv", "Brokerage", "7777", "investment", "brokerage", D("38000.00"), None, "USD"),
            ],
        }.get(inst, [])
        return accounts + self.extra_accounts.get(inst, [])

    def sync_transactions(self, access_token, cursor):
        self._check()
        self.sync_calls.append((access_token, cursor))
        if self.txns_not_ready:
            raise PlaidError("not_ready", "PRODUCT_NOT_READY")
        inst = access_token.removeprefix("access-sandbox-")
        if cursor is not None and not self.staged:  # nothing new after the first pull
            return TransactionDelta(next_cursor=cursor)
        added = self._bank_txns() if inst == "ins_bank" else []
        added += self.extra_txns.get(inst, [])
        if self.staged:
            if cursor == "cursor-1":
                return TransactionDelta(added=added[STAGE_SIZE:], next_cursor="cursor-2")
            return TransactionDelta(added=added[:STAGE_SIZE], next_cursor="cursor-1")
        return TransactionDelta(added=added, next_cursor="cursor-1")

    def get_holdings(self, access_token):
        self._check()
        return [
            RawHolding("p_inv", "sec_vti", "VTI", "Total Market ETF", "etf", False, D("100"), D("250.00"), D("25000.00"), D("20000.00")),
            RawHolding("p_inv", "sec_bnd", "BND", "Bond ETF", "fixed income", False, D("100"), D("80.00"), D("8000.00"), None),
            RawHolding("p_inv", "sec_cash", None, "Cash sweep", "cash", True, D("5000"), D("1.00"), D("5000.00"), None),
        ]

    def remove_item(self, access_token):
        self.removed.append(access_token)

    # -- data
    @staticmethod
    def txn(tid, account, days_ago, name, amount, primary, detailed=None, merchant=None, pending=False):
        return RawTransaction(tid, account, _days_ago(days_ago), name, merchant, D(str(amount)), pending, primary, detailed)

    def _bank_txns(self) -> list[RawTransaction]:
        t = self.txn
        out = []
        for i, d in enumerate(range(3, 100, 14)):
            out.append(t(f"pay{i}", "p_chk", d, "Acme Payroll", "-2600.00", "INCOME", "INCOME_WAGES", "Acme"))
        for i, d in enumerate(range(5, 100, 30)):
            out.append(t(f"rent{i}", "p_chk", d, "Landlord", "1500.00", "RENT_AND_UTILITIES", "RENT_AND_UTILITIES_RENT", "Landlord"))
        for i, d in enumerate(range(2, 100, 7)):
            out.append(t(f"groc{i}", "p_chk", d, "Fresh Market", "85.50", "FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", "Fresh Market"))
        for i, d in enumerate(range(10, 100, 30)):
            out.append(t(f"ccpay{i}", "p_chk", d, "Card Payment", "300.00", "LOAN_PAYMENTS", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"))
        for i, d in enumerate(range(1, 100, 4)):
            out.append(t(f"din{i}", "p_crd", d, "Taco Place", "32.40", "FOOD_AND_DRINK", "FOOD_AND_DRINK_RESTAURANT", "Taco Place"))
        for i, d in enumerate(range(6, 100, 30)):
            out.append(t(f"sub{i}", "p_crd", d, "Streamy", "15.99", "ENTERTAINMENT", "ENTERTAINMENT_TV_AND_MOVIES", "Streamy"))
        for i, d in enumerate(range(4, 100, 11)):
            out.append(t(f"shop{i}", "p_crd", d, "Gadget Store", "64.25", "GENERAL_MERCHANDISE", None, "Gadget Store"))
        return out


class FakeLLM:
    """Records every prompt it receives and answers with canned JSON or text."""

    model = "fake-model"

    def __init__(self) -> None:
        self.available = True  # False simulates an outage: calls fail
        self.enabled = True  # False simulates 'switched off' (no key configured)
        self.calls: list[dict] = []
        self.plan_override = None  # callable(user_prompt) -> str
        self.reply_override = None

    def is_enabled(self) -> bool:
        return self.enabled

    def complete(self, *, system: str, messages: list[dict], max_tokens: int, json_mode: bool = False) -> str:
        user = messages[-1]["content"]
        self.calls.append({"system": system, "user": user, "messages": messages, "json_mode": json_mode})
        if not self.available:
            raise LLMUnavailable("switched off in test")
        if json_mode:
            if self.plan_override:
                return self.plan_override(user)
            return json.dumps(self._plan_from_prompt(user))
        if self.reply_override:
            return self.reply_override(user)
        return "Here is an answer based on your data."

    @staticmethod
    def _plan_from_prompt(user: str) -> dict:
        marker = "PLAN_SKELETON:"
        skeleton = json.loads(user.split(marker, 1)[1].split("\n", 1)[0])
        return {
            "summary": skeleton["draft"]["summary"],
            "patterns": [{"text": p} for p in skeleton["draft"]["patterns"]],
            "steps": [{"title": s["title"], "detail": s["detail"]} for s in skeleton["draft"]["steps"]],
            "savingsRationale": skeleton["draft"]["savingsRationale"],
            "adjustmentRationale": skeleton["draft"]["adjustmentRationale"],
            "investmentText": skeleton["draft"]["investmentText"],
        }
