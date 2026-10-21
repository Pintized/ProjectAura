import pytest
from sqlalchemy import func, select

from app.config import get_settings
from app.models import Account, PlaidItem, Transaction
from app.services.plaid_client import PlaidError
from app.services.sync import followup_refresh
from tests.fakes import STAGE_SIZE

API = "/api/v1"
BODY = {"publicToken": "public-sandbox-ins_bank", "institutionId": "ins_bank", "institutionName": "First Fake Bank"}


@pytest.fixture
def followup_on(monkeypatch):
    monkeypatch.setenv("POST_LINK_REFRESH_DELAY_SECONDS", "0")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def txn_count(db):
    db.expire_all()
    return db.scalar(select(func.count()).select_from(Transaction))


def test_history_that_arrives_after_linking_is_filled_in_by_the_followup(client, user, plaid, db_session, followup_on):
    plaid.staged = True  # the first pull returns only the first page
    assert client.post(f"{API}/link/exchange", json=BODY).status_code == 201
    assert txn_count(db_session) > STAGE_SIZE  # the follow-up pulled the rest
    assert db_session.scalar(select(PlaidItem.transactions_cursor)) == "cursor-2"
    ids = db_session.scalars(select(Transaction.plaid_transaction_id)).all()
    assert len(ids) == len(set(ids))  # nothing duplicated


def test_without_the_followup_only_the_first_page_is_there(client, user, plaid, db_session):
    plaid.staged = True
    client.post(f"{API}/link/exchange", json=BODY)
    assert txn_count(db_session) == STAGE_SIZE  # the follow-up is off in the default test setup
    assert client.post(f"{API}/accounts/refresh").status_code == 200  # and a manual refresh fills it in
    assert txn_count(db_session) > STAGE_SIZE


def test_a_failed_followup_changes_nothing_and_does_not_fail_linking(client, user, plaid, db_session, followup_on, monkeypatch):
    calls = {"n": 0}
    real = plaid.get_accounts

    def flaky(token):
        calls["n"] += 1
        if calls["n"] > 1:  # the first call is the link itself; the follow-up then fails
            raise PlaidError("unavailable", "API_ERROR")
        return real(token)

    monkeypatch.setattr(plaid, "get_accounts", flaky)
    r = client.post(f"{API}/link/exchange", json=BODY)
    assert r.status_code == 201 and calls["n"] == 2  # the follow-up did run and fail
    db_session.expire_all()
    assert {a.status for a in db_session.scalars(select(Account))} == {"ok"}  # not marked stale over a hiccup right after linking


def test_followup_for_a_connection_that_no_longer_exists_is_harmless(plaid, db_session):
    followup_refresh("itm_missing", plaid, 0)  # must not raise
    assert plaid.sync_calls == []


def test_a_negative_delay_switches_the_followup_off(client, user, plaid, monkeypatch):
    monkeypatch.setenv("POST_LINK_REFRESH_DELAY_SECONDS", "-1")
    get_settings.cache_clear()
    client.post(f"{API}/link/exchange", json=BODY)
    assert len(plaid.sync_calls) == 1  # just the link's own pull
