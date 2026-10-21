"""Plaid edge cases: pending charges that post, and missing, wrong or changed encryption keys and settings."""

import pytest
from cryptography.fernet import Fernet
from pydantic import ValidationError
from sqlalchemy import select

from app.config import Settings, get_settings
from app.models import Account, PlaidItem, Transaction
from app.services.plaid_client import TransactionDelta

API = "/api/v1"


def link(client, inst="ins_bank", name="First Fake Bank"):
    return client.post(f"{API}/link/exchange", json={"publicToken": f"public-sandbox-{inst}", "institutionId": inst, "institutionName": name})


def use_key(monkeypatch, key: str) -> None:
    monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", key)
    get_settings.cache_clear()


def test_a_category_set_on_a_pending_charge_survives_when_it_posts(client, user, plaid, db_session):
    plaid.extra_txns["ins_bank"] = [plaid.txn("pend1", "p_crd", 0, "SQ *BLUE BOTTLE", "6.50", "FOOD_AND_DRINK", pending=True)]
    assert link(client).status_code == 201
    pending = db_session.scalar(select(Transaction).where(Transaction.plaid_transaction_id == "pend1"))
    assert pending.pending is True and pending.category == "dining"
    assert client.patch(f"{API}/transactions/{pending.id}", json={"category": "entertainment"}).status_code == 200

    posted = plaid.txn("post1", "p_crd", 0, "SQ *BLUE BOTTLE", "6.50", "FOOD_AND_DRINK")
    posted.pending_transaction_id = "pend1"
    plaid.sync_transactions = lambda token, cursor: TransactionDelta(added=[posted], removed=["pend1"], next_cursor="cursor-2")
    assert client.post(f"{API}/accounts/refresh").status_code == 200

    db_session.expire_all()
    row = db_session.get(Transaction, pending.id)  # the same transaction, not a new one
    assert row.plaid_transaction_id == "post1" and row.pending is False
    assert (row.category, row.category_source) == ("entertainment", "user")
    assert db_session.scalar(select(Transaction).where(Transaction.plaid_transaction_id == "pend1")) is None


def test_a_removed_transaction_that_did_not_post_is_still_deleted(client, user, plaid, db_session):
    plaid.extra_txns["ins_bank"] = [plaid.txn("pend2", "p_crd", 0, "Hold", "1.00", "GENERAL_MERCHANDISE", pending=True)]
    assert link(client).status_code == 201
    plaid.sync_transactions = lambda token, cursor: TransactionDelta(removed=["pend2"], next_cursor="cursor-2")
    assert client.post(f"{API}/accounts/refresh").status_code == 200
    db_session.expire_all()
    assert db_session.scalar(select(Transaction).where(Transaction.plaid_transaction_id == "pend2")) is None


def test_without_an_encryption_key_linking_stops_before_plaid_opens(client, user, plaid, monkeypatch):
    use_key(monkeypatch, "")
    for path, body in (("/link/token", None), ("/link/exchange", {"publicToken": "public-sandbox-ins_bank", "institutionId": "ins_bank", "institutionName": "First Fake Bank"})):
        r = client.post(f"{API}{path}", json=body)
        assert r.status_code == 503 and r.json()["error"]["code"] == "aggregator_unavailable", path
        assert r.json()["error"]["message"] == "Bank linking isn’t set up on this server yet."
    assert plaid.exchanged == []  # nothing was created at Plaid
    get_settings.cache_clear()


def test_a_bank_whose_token_no_longer_decrypts_can_still_be_refreshed_and_unlinked(linked, plaid, monkeypatch, db_session):
    use_key(monkeypatch, Fernet.generate_key().decode())  # the key was regenerated; stored tokens can't be read
    r = linked.post(f"{API}/accounts/refresh")
    assert r.status_code == 200
    assert {a["status"] for a in r.json()["accounts"]} == {"error"}  # "needs attention": relink
    for account in linked.get(f"{API}/accounts").json()["items"]:
        assert linked.delete(f"{API}/accounts/{account['id']}").status_code == 204
    db_session.expire_all()
    assert db_session.scalar(select(Account.id)) is None and db_session.scalar(select(PlaidItem.id)) is None
    get_settings.cache_clear()


def test_plaid_keys_without_an_encryption_key_stop_startup():
    with pytest.raises(RuntimeError, match="TOKEN_ENCRYPTION_KEY is not"):
        Settings(plaid_client_id="cid", plaid_secret="secret", token_encryption_key=None).validate_for_startup()
    Settings(plaid_client_id="cid", plaid_secret="secret", token_encryption_key=Fernet.generate_key().decode()).validate_for_startup()


def test_plaid_env_is_normalized_and_checked():
    assert Settings(plaid_env=" Production ").plaid_env == "production"
    for bad in ("development", "prod", "sandbx"):
        with pytest.raises(ValidationError, match="PLAID_ENV must be sandbox or production"):
            Settings(plaid_env=bad)
