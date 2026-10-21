from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import func, select

from app.models import Account, Budget, BudgetTip, ChatMessage, FinancialPlan, Holding, InvestmentSnapshot, PlaidItem, Preference, Session, Transaction, User
from app.security import decrypt_secret
from app.services.plaid_client import PlaidError, RawTransaction
from app.services.sync import _fill_transaction
from tests.conftest import new_client, register

API = "/api/v1"


def exchange(client, inst="ins_bank", name="First Fake Bank", token=None):
    return client.post(
        f"{API}/link/exchange",
        json={"publicToken": token or f"public-sandbox-{inst}", "institutionId": inst, "institutionName": name},
    )


def count(db, model, **where):
    q = select(func.count()).select_from(model)
    for k, v in where.items():
        q = q.where(getattr(model, k) == v)
    return db.scalar(q)


# ------------------------------------------------------------------ link token


def test_link_token_shape_and_auth(client, plaid):
    assert client.post(f"{API}/link/token").status_code == 401
    register(client)
    r = client.post(f"{API}/link/token")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"linkToken", "expiresAt", "environment"} and body["environment"] == "sandbox"
    assert body["expiresAt"].endswith("Z")


def test_link_token_when_plaid_is_down_is_503(client, plaid, user):
    plaid.down = True
    r = client.post(f"{API}/link/token")
    assert r.status_code == 503 and r.json()["error"]["code"] == "aggregator_unavailable"


# ------------------------------------------------------------------ exchange


def test_exchange_imports_supported_accounts_only(client, user):
    r = exchange(client)
    assert r.status_code == 201
    accounts = r.json()["accounts"]
    by_name = {a["name"]: a for a in accounts}
    assert set(by_name) == {"Everyday Checking", "Rainy Day Savings", "Rewards Card"}  # no mask / loan accounts are skipped
    chk, sav, crd = by_name["Everyday Checking"], by_name["Rainy Day Savings"], by_name["Rewards Card"]
    assert (chk["type"], chk["currentBalanceCents"], chk["availableBalanceCents"]) == ("checking", 420000, 410000)
    assert (sav["type"], sav["currentBalanceCents"]) == ("savings", 1200050)
    assert (crd["type"], crd["currentBalanceCents"], crd["availableBalanceCents"]) == ("credit", 82040, None)  # positive = owed
    for a in accounts:
        assert set(a) == {"id", "institutionId", "institutionName", "name", "mask", "type", "currentBalanceCents", "availableBalanceCents", "currency", "status", "lastSyncedAt"}
        assert a["currency"] == "USD" and a["status"] == "ok" and a["institutionId"] == "ins_bank"
        assert a["lastSyncedAt"].endswith("Z") and 2 <= len(a["mask"]) <= 4
    listed = client.get(f"{API}/accounts").json()["items"]
    assert sorted(listed, key=lambda a: a["id"]) == sorted(accounts, key=lambda a: a["id"])  # GET returns what exchange returned


def test_access_token_is_encrypted_at_rest_and_never_returned(client, plaid, user, db_session):
    responses = [exchange(client).text, client.get(f"{API}/accounts").text, client.post(f"{API}/accounts/refresh").text]
    item = db_session.scalar(select(PlaidItem))
    assert item.access_token_encrypted != "access-sandbox-ins_bank"
    assert "access-sandbox" not in item.access_token_encrypted
    assert decrypt_secret(item.access_token_encrypted) == "access-sandbox-ins_bank"
    for text in responses:
        assert "access-sandbox" not in text and item.access_token_encrypted not in text and "accessToken" not in text


def test_transactions_are_imported_with_our_sign_and_categories(client, user, db_session):
    exchange(client)
    rows = db_session.scalars(select(Transaction)).all()
    assert len(rows) > 40
    by_plaid = {t.plaid_transaction_id: t for t in rows}
    assert by_plaid["pay0"].amount_cents == 260000 and by_plaid["pay0"].category == "income"  # money in is positive
    assert by_plaid["rent0"].amount_cents == -150000 and by_plaid["rent0"].category == "housing"
    assert by_plaid["groc0"].amount_cents == -8550 and by_plaid["groc0"].category == "groceries"
    assert by_plaid["din0"].category == "dining" and by_plaid["sub0"].category == "subscriptions"
    assert by_plaid["shop0"].category == "shopping"
    assert by_plaid["ccpay0"].category == "transfer"  # paying your own card isn't spending
    assert all(t.category_source == "auto" for t in rows)
    assert all(isinstance(t.amount_cents, int) for t in rows)


def test_holdings_and_a_performance_point_are_imported(client, user, db_session):
    exchange(client, "ins_broker", "Fake Brokerage")
    holdings = {h.symbol: h for h in db_session.scalars(select(Holding))}
    assert set(holdings) == {"VTI", "BND", "CASH"}
    assert (holdings["VTI"].asset_class, holdings["VTI"].value_cents, holdings["VTI"].cost_basis_cents) == ("stocks", 2500000, 2000000)
    assert (holdings["BND"].asset_class, holdings["BND"].cost_basis_cents) == ("bonds", None)
    assert holdings["CASH"].asset_class == "cash" and holdings["VTI"].quantity == 100.0
    snap = db_session.scalar(select(InvestmentSnapshot))
    assert snap.value_cents == 3800000  # 25,000 + 8,000 + 5,000 dollars


def test_exchange_error_codes(client, plaid, user, db_session):
    assert exchange(client, token="not-a-sandbox-token").json()["error"]["code"] == "invalid_public_token"
    assert exchange(client, token="not-a-sandbox-token").status_code == 400
    r = exchange(client, inst="bank-one")
    assert r.status_code == 400 and r.json()["error"]["code"] == "unknown_institution"
    plaid.down = True
    r = exchange(client)
    assert r.status_code == 503 and r.json()["error"]["code"] == "aggregator_unavailable"
    assert count(db_session, PlaidItem) == 0 and count(db_session, Account) == 0  # nothing created on any error
    plaid.down = False
    assert exchange(client).status_code == 201
    r = exchange(client)
    assert r.status_code == 409
    assert r.json()["error"] == {"code": "already_linked", "message": "First Fake Bank is already linked."}


def test_exchange_body_validation_comes_first(client, user):
    r = client.post(f"{API}/link/exchange", json={"publicToken": "", "institutionId": "ins_bank"})
    assert r.status_code == 422
    assert set(r.json()["error"]["fieldErrors"]) == {"publicToken", "institutionName"}
    assert client.post(f"{API}/link/exchange", json={}).status_code == 422


def test_exchange_requires_auth(client):
    assert exchange(client).status_code == 401


def test_failure_after_exchange_disconnects_plaid_and_stores_nothing(client, plaid, user, db_session, monkeypatch):
    def boom(_):
        raise PlaidError("unavailable", "API_ERROR")

    monkeypatch.setattr(plaid, "get_accounts", boom)
    r = exchange(client)
    assert r.status_code == 503
    assert count(db_session, PlaidItem) == 0 and count(db_session, Account) == 0
    assert plaid.removed == ["access-sandbox-ins_bank"]  # no orphaned connection left at Plaid


def test_institution_with_no_importable_accounts_is_rejected_cleanly(client, plaid, user, db_session):
    plaid.extra_accounts["ins_empty"] = []
    r = exchange(client, "ins_empty", "Empty Bank")
    assert r.status_code == 400 and r.json()["error"]["code"] == "no_supported_accounts"
    assert count(db_session, PlaidItem) == 0 and plaid.removed == ["access-sandbox-ins_empty"]


def test_transactions_not_ready_yet_still_links_and_a_refresh_fills_them_in(client, plaid, user, db_session):
    plaid.txns_not_ready = True
    assert exchange(client).status_code == 201
    assert count(db_session, Transaction) == 0 and count(db_session, Account) == 3
    plaid.txns_not_ready = False
    assert client.post(f"{API}/accounts/refresh").status_code == 200
    assert count(db_session, Transaction) > 40


# ------------------------------------------------------------------ unlink


def test_unlink_removes_the_account_its_transactions_and_holdings(linked, plaid, db_session):
    accounts = {a["name"]: a for a in linked.get(f"{API}/accounts").json()["items"]}
    inv = accounts["Brokerage"]
    assert linked.delete(f"{API}/accounts/{inv['id']}").status_code == 204
    assert count(db_session, Holding) == 0
    assert count(db_session, InvestmentSnapshot) == 0  # last investment account: performance history goes too
    assert "access-sandbox-ins_broker" in plaid.removed  # the institution's last account: disconnect at Plaid
    assert count(db_session, PlaidItem) == 1
    crd = accounts["Rewards Card"]
    before = count(db_session, Transaction)
    assert linked.delete(f"{API}/accounts/{crd['id']}").status_code == 204
    assert 0 < count(db_session, Transaction) < before
    assert count(db_session, Transaction, account_id=crd["id"]) == 0
    assert "access-sandbox-ins_bank" not in plaid.removed  # other accounts at that bank remain linked


def test_unlinked_account_stays_gone_after_a_refresh(linked, db_session):
    crd = next(a for a in linked.get(f"{API}/accounts").json()["items"] if a["name"] == "Rewards Card")
    linked.delete(f"{API}/accounts/{crd['id']}")
    linked.post(f"{API}/accounts/refresh")
    names = {a["name"] for a in linked.get(f"{API}/accounts").json()["items"]}
    assert "Rewards Card" not in names and {"Everyday Checking", "Rainy Day Savings"} <= names


def test_unlinking_a_whole_institution_allows_linking_it_again(client, user):
    created = exchange(client).json()["accounts"]
    for a in created:
        assert client.delete(f"{API}/accounts/{a['id']}").status_code == 204
    assert client.get(f"{API}/accounts").json() == {"items": []}
    again = exchange(client)
    assert again.status_code == 201 and len(again.json()["accounts"]) == 3


def test_unlink_unknown_account_is_404_and_others_accounts_are_invisible(client, app, user):
    acct = exchange(client).json()["accounts"][0]
    assert client.delete(f"{API}/accounts/acc_nope").json()["error"]["code"] == "not_found"
    other = new_client(app)
    register(other, email="sam@example.com", name="Sam")
    r = other.delete(f"{API}/accounts/{acct['id']}")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"  # 404, not 403: ids can't be probed
    assert other.get(f"{API}/accounts").json() == {"items": []}
    assert len(client.get(f"{API}/accounts").json()["items"]) == 3  # untouched


def test_accounts_endpoints_require_auth(client):
    assert client.get(f"{API}/accounts").status_code == 401
    assert client.delete(f"{API}/accounts/x").status_code == 401
    assert client.post(f"{API}/accounts/refresh").status_code == 401


# ------------------------------------------------------------------ refresh


def test_refresh_updates_balances_and_timestamps_without_duplicating_transactions(linked, plaid, db_session):
    before = count(db_session, Transaction)
    old = {a["id"]: a for a in linked.get(f"{API}/accounts").json()["items"]}
    plaid.balance_bump = Decimal("100.00")
    r = linked.post(f"{API}/accounts/refresh")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"refreshedAt", "accounts"} and body["refreshedAt"].endswith("Z")
    chk = next(a for a in body["accounts"] if a["name"] == "Everyday Checking")
    assert chk["currentBalanceCents"] == 430000 and chk["status"] == "ok"
    assert chk["lastSyncedAt"] >= old[chk["id"]]["lastSyncedAt"] and chk["lastSyncedAt"] == body["refreshedAt"]
    assert {a["id"] for a in body["accounts"]} == set(old)  # same ids, nothing duplicated
    db_session.expire_all()
    assert count(db_session, Transaction) == before
    assert plaid.sync_calls[-1][1] == "cursor-1"  # incremental: the saved cursor is reused


def test_refresh_outage_keeps_last_known_good_data(linked, plaid, db_session):
    before = {a["id"]: a for a in linked.get(f"{API}/accounts").json()["items"]}
    txns = count(db_session, Transaction)
    plaid.down = True
    plaid.balance_bump = Decimal("999.00")
    r = linked.post(f"{API}/accounts/refresh")
    assert r.status_code == 503
    assert r.json()["error"] == {"code": "aggregator_unavailable", "message": "We couldn't reach your bank. Showing your last successful update."}
    after = {a["id"]: a for a in linked.get(f"{API}/accounts").json()["items"]}
    assert set(after) == set(before)
    for acc_id, a in after.items():
        assert a["status"] == "stale"
        assert a["currentBalanceCents"] == before[acc_id]["currentBalanceCents"]  # balances unchanged
        assert a["lastSyncedAt"] == before[acc_id]["lastSyncedAt"]  # original timestamp kept
    db_session.expire_all()
    assert count(db_session, Transaction) == txns
    plaid.down = False
    plaid.balance_bump = Decimal("0")
    ok = linked.post(f"{API}/accounts/refresh")  # a later success repairs stale accounts
    assert ok.status_code == 200 and {a["status"] for a in ok.json()["accounts"]} == {"ok"}


def test_refresh_marks_accounts_needing_relink_as_error_and_keeps_them_there(client, plaid, user, db_session):
    exchange(client)
    plaid.login_required = True
    r = client.post(f"{API}/accounts/refresh")
    assert r.status_code == 200 and {a["status"] for a in r.json()["accounts"]} == {"error"}
    plaid.login_required = False
    calls = len(plaid.sync_calls)
    r = client.post(f"{API}/accounts/refresh")  # a refresh can't repair a broken connection
    assert {a["status"] for a in r.json()["accounts"]} == {"error"} and len(plaid.sync_calls) == calls


def test_refresh_with_nothing_linked_is_an_empty_success(client, user):
    r = client.post(f"{API}/accounts/refresh")
    assert r.status_code == 200 and r.json()["accounts"] == []


def test_a_users_manual_category_survives_a_resync():
    row = Transaction(category="dining", category_source="user")
    raw = RawTransaction("t1", "a", datetime.now(timezone.utc).date(), "Cafe", "Cafe", Decimal("4.50"), False, "TRANSPORTATION", None)
    _fill_transaction(row, raw)
    assert row.category == "dining" and row.amount_cents == -450
    auto = Transaction(category="other", category_source="auto")
    _fill_transaction(auto, raw)
    assert auto.category == "transportation"


# ------------------------------------------------------------------ deleting an account removes everything


def test_deleting_the_user_removes_all_their_data_and_disconnects_plaid(linked, app, plaid, db_session):
    other = new_client(app)
    register(other, email="sam@example.com", name="Sam")
    exchange(other)
    me = linked.get(f"{API}/auth/me").json()["id"]
    linked.post(f"{API}/budgets", json={"category": "dining", "limitCents": 5000})  # dining spend exists, so a tip is cached too
    linked.post(f"{API}/assistant/messages", json={"content": "hi"})
    assert linked.post(f"{API}/insights/plan").status_code == 201
    db_session.expire_all()
    assert count(db_session, Budget, user_id=me) == 1 and count(db_session, ChatMessage, user_id=me) == 2 and count(db_session, FinancialPlan, user_id=me) == 1
    assert linked.delete(f"{API}/me").status_code == 204
    db_session.expire_all()
    for model in (Account, Transaction, Holding, InvestmentSnapshot, PlaidItem, Budget, ChatMessage, FinancialPlan, Session):
        assert count(db_session, model, user_id=me) == 0, model.__name__
    assert count(db_session, User, id=me) == 0 and count(db_session, Preference, user_id=me) == 0
    assert count(db_session, BudgetTip) == 0  # cached tips for the deleted budgets are gone too
    assert sorted(plaid.removed) == ["access-sandbox-ins_bank", "access-sandbox-ins_broker"]  # only this user's two connections
    assert len(other.get(f"{API}/accounts").json()["items"]) == 3  # the other user's data is untouched
