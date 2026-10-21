"""Direct database seeding for tests that need exact, known figures."""

from datetime import timedelta

from app.db import utcnow
from app.models import Account, Holding, InvestmentSnapshot, PlaidItem, Transaction
from app.security import encrypt_secret
from app.services.finance import today

_seq = {"n": 0}


def _n() -> int:
    _seq["n"] += 1
    return _seq["n"]


def make_item(db, user_id, institution_id="ins_seed"):
    item = PlaidItem(
        user_id=user_id, plaid_item_id=f"item-{_n()}", institution_id=f"{institution_id}_{_n()}", institution_name="Seed Bank",
        access_token_encrypted=encrypt_secret("access-seed"), ignored_account_ids=[],
    )  # fmt: skip
    db.add(item)
    db.flush()
    return item


def make_account(db, user_id, type_, balance_cents, name=None, status="ok", synced_ago=timedelta(0)):
    item = make_item(db, user_id)
    acct = Account(
        user_id=user_id, item_id=item.id, plaid_account_id=f"pa-{_n()}", institution_id=item.institution_id,
        institution_name="Seed Bank", name=name or f"{type_.title()} {_n()}", mask="1234", type=type_,
        current_balance_cents=balance_cents, available_balance_cents=None, status=status, last_synced_at=utcnow() - synced_ago,
    )  # fmt: skip
    db.add(acct)
    db.commit()
    return acct


def add_txn(db, user_id, account_id, days_ago, amount_cents, category, description="Purchase", merchant=None, source="auto"):
    txn = Transaction(
        user_id=user_id, account_id=account_id, plaid_transaction_id=f"pt-{_n()}", date=today() - timedelta(days=days_ago),
        description=description, merchant_name=merchant, amount_cents=amount_cents, category=category, category_source=source, pending=False,
    )  # fmt: skip
    db.add(txn)
    db.commit()
    return txn


def add_holding(db, user_id, account_id, symbol, asset_class, value_cents):
    h = Holding(
        user_id=user_id, account_id=account_id, security_key=f"sec-{_n()}", symbol=symbol, name=f"{symbol} fund", asset_class=asset_class,
        quantity=1.0, price_cents=value_cents, value_cents=value_cents, cost_basis_cents=None,
    )  # fmt: skip
    db.add(h)
    db.commit()
    return h


def add_snapshot(db, user_id, days_ago, value_cents):
    db.add(InvestmentSnapshot(user_id=user_id, date=today() - timedelta(days=days_ago), value_cents=value_cents))
    db.commit()
