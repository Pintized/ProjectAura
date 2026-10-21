from tests.conftest import new_client, register
from tests.helpers import add_txn, make_account

API = "/api/v1"
CATEGORIES = ["income", "housing", "groceries", "dining", "transportation", "utilities", "subscriptions", "shopping", "health", "entertainment", "travel", "transfer", "other"]


def seeded(client, db):
    """Three accounts' worth of transactions with known dates, amounts and names."""
    uid = client.get(f"{API}/auth/me").json()["id"]
    chk = make_account(db, uid, "checking", 100000)
    crd = make_account(db, uid, "credit", 5000)
    add_txn(db, uid, chk.id, 1, -4250, "dining", "Blue Door Cafe", "Blue Door")
    add_txn(db, uid, chk.id, 2, -12000, "groceries", "FRESH MARKET #12", "Fresh Market")
    add_txn(db, uid, crd.id, 3, -999, "subscriptions", "Streamy monthly", "Streamy")
    add_txn(db, uid, crd.id, 10, -5000, "shopping", "100% Cotton Co", None)
    add_txn(db, uid, chk.id, 20, 260000, "income", "Acme Payroll", "Acme")
    return uid, chk, crd


def test_list_shape_and_order(client, user, db_session):
    seeded(client, db_session)
    r = client.get(f"{API}/transactions")
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {"items", "page", "pageSize", "total"}
    assert (body["page"], body["pageSize"], body["total"]) == (1, 25, 5)
    dates = [t["date"] for t in body["items"]]
    assert dates == sorted(dates, reverse=True)  # newest first
    first = body["items"][0]
    assert set(first) == {"id", "accountId", "date", "description", "merchantName", "amountCents", "category", "categorySource", "pending"}
    assert first["amountCents"] == -4250 and isinstance(first["amountCents"], int)
    assert len(first["date"]) == 10  # YYYY-MM-DD, not a timestamp
    assert next(t for t in body["items"] if t["description"] == "100% Cotton Co")["merchantName"] is None  # null, not missing


def test_same_day_ties_break_by_id_descending(client, user, db_session):
    uid, chk, _ = seeded(client, db_session)
    for _ in range(3):
        add_txn(db_session, uid, chk.id, 0, -100, "other")
    items = client.get(f"{API}/transactions").json()["items"]
    today_ids = [t["id"] for t in items[:3]]
    assert today_ids == sorted(today_ids, reverse=True)


def test_filters(client, user, db_session):
    _, chk, crd = seeded(client, db_session)
    ids = lambda **p: sorted(t["description"] for t in client.get(f"{API}/transactions", params=p).json()["items"])  # noqa: E731
    assert len(ids(accountId=chk.id)) == 3 and len(ids(accountId=crd.id)) == 2
    assert ids(category="dining") == ["Blue Door Cafe"]
    assert ids(search="fresh") == ["FRESH MARKET #12"]  # case-insensitive, matches description
    assert ids(search="streamy") == ["Streamy monthly"]
    assert ids(search="BLUE DOOR") == ["Blue Door Cafe"]  # matches the merchant name too
    assert ids(search="  fresh  ") == ["FRESH MARKET #12"]
    assert ids(search="%") == ["100% Cotton Co"]  # a literal percent sign, not a wildcard
    assert ids(search="_") == []
    assert ids(search="nothing-matches") == []
    assert ids(search="") and len(ids(search="")) == 5  # an empty search is no filter


def test_date_range_is_inclusive_and_combines_with_other_filters(client, user, db_session):
    from datetime import timedelta

    from app.services.finance import today

    seeded(client, db_session)
    d = lambda n: (today() - timedelta(days=n)).isoformat()  # noqa: E731
    got = lambda **p: sorted(t["description"] for t in client.get(f"{API}/transactions", params=p).json()["items"])  # noqa: E731
    assert got(**{"from": d(3), "to": d(1)}) == ["Blue Door Cafe", "FRESH MARKET #12", "Streamy monthly"]  # both ends included
    assert got(**{"from": d(2)}) == ["Blue Door Cafe", "FRESH MARKET #12"]
    assert got(to=d(10)) == ["100% Cotton Co", "Acme Payroll"]
    assert got(**{"from": d(3), "to": d(1), "category": "dining"}) == ["Blue Door Cafe"]  # filters are ANDed
    assert got(**{"from": d(1), "to": d(3)}) == []  # an inverted range is just empty


def test_bad_dates_are_a_validation_error_on_the_param(client, user):
    for name in ("from", "to"):
        for bad in ("2026-13-01", "10/07/2026", "20261007", "yesterday"):
            r = client.get(f"{API}/transactions", params={name: bad})
            assert r.status_code == 422, (name, bad)
            assert name in r.json()["error"]["fieldErrors"]


def test_pagination_and_clamping(client, user, db_session):
    uid, chk, _ = seeded(client, db_session)
    for i in range(30):
        add_txn(db_session, uid, chk.id, 30 + i, -100, "other", f"Bulk {i}")
    get = lambda **p: client.get(f"{API}/transactions", params=p).json()  # noqa: E731
    assert (len(get()["items"]), get()["pageSize"], get()["total"]) == (25, 25, 35)
    p2 = get(page=2)
    assert len(p2["items"]) == 10 and p2["page"] == 2
    assert not {t["id"] for t in get()["items"]} & {t["id"] for t in p2["items"]}  # pages don't overlap
    assert get(page=3)["items"] == [] and get(page=3)["total"] == 35  # past the end: empty but total is right
    assert get(pageSize=5)["pageSize"] == 5 and len(get(pageSize=5)["items"]) == 5
    assert get(pageSize=1000)["pageSize"] == 100 and get(pageSize=0)["pageSize"] == 1 and get(pageSize=-4)["pageSize"] == 1
    assert get(pageSize="abc")["pageSize"] == 25
    assert get(page=0)["page"] == 1 and get(page=-3)["page"] == 1 and get(page="x")["page"] == 1


def test_camel_case_query_names_are_honoured_not_ignored(client, user, db_session):
    _, chk, _ = seeded(client, db_session)
    body = client.get(f"{API}/transactions", params={"accountId": chk.id, "pageSize": 2}).json()
    assert body["pageSize"] == 2 and body["total"] == 3 and len(body["items"]) == 2
    assert {t["accountId"] for t in body["items"]} == {chk.id}


def test_requires_auth(client):
    assert client.get(f"{API}/transactions").status_code == 401
    assert client.patch(f"{API}/transactions/x", json={"category": "other"}).status_code == 401


def test_users_only_see_their_own_transactions(client, app, user, db_session):
    _, chk, _ = seeded(client, db_session)
    mine = client.get(f"{API}/transactions").json()["items"][0]
    other = new_client(app)
    register(other, email="sam@example.com", name="Sam")
    assert other.get(f"{API}/transactions").json()["total"] == 0
    assert other.get(f"{API}/transactions", params={"accountId": chk.id}).json()["total"] == 0
    r = other.patch(f"{API}/transactions/{mine['id']}", json={"category": "travel"})
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert client.get(f"{API}/transactions", params={"category": "travel"}).json()["total"] == 0  # not changed


def test_recategorize(client, user, db_session):
    seeded(client, db_session)
    txn = next(t for t in client.get(f"{API}/transactions").json()["items"] if t["category"] == "dining")
    assert txn["categorySource"] == "auto"
    r = client.patch(f"{API}/transactions/{txn['id']}", json={"category": "entertainment"})
    assert r.status_code == 200
    body = r.json()
    assert body["category"] == "entertainment" and body["categorySource"] == "user" and body["id"] == txn["id"]
    assert body["amountCents"] == txn["amountCents"]
    assert client.get(f"{API}/transactions", params={"category": "entertainment"}).json()["total"] == 1


def test_every_category_is_accepted_including_income_and_transfer(client, user, db_session):
    seeded(client, db_session)
    txn_id = client.get(f"{API}/transactions").json()["items"][0]["id"]
    for category in CATEGORIES:
        r = client.patch(f"{API}/transactions/{txn_id}", json={"category": category})
        assert r.status_code == 200 and r.json()["category"] == category, category


def test_recategorize_validation_comes_before_lookup(client, user, db_session):
    seeded(client, db_session)
    txn_id = client.get(f"{API}/transactions").json()["items"][0]["id"]
    for body in ({"category": "gambling"}, {"category": ""}, {}, {"category": None}):
        r = client.patch(f"{API}/transactions/{txn_id}", json=body)
        assert r.status_code == 422 and "category" in r.json()["error"]["fieldErrors"], body
    assert client.patch(f"{API}/transactions/nope", json={"category": "gambling"}).status_code == 422  # 422 before 404
    assert client.patch(f"{API}/transactions/nope", json={"category": "other"}).status_code == 404


def test_category_change_flows_into_summary_and_budgets(client, user, db_session):
    seeded(client, db_session)
    before = client.get(f"{API}/summary", params={"range": "30d"}).json()
    assert {c["category"]: c["amountCents"] for c in before["spendingByCategory"]}["dining"] == 4250
    client.post(f"{API}/budgets", json={"category": "groceries", "limitCents": 20000})
    assert client.get(f"{API}/budgets").json()["items"][0]["spentCents"] == 12000
    dining = next(t for t in client.get(f"{API}/transactions").json()["items"] if t["category"] == "dining")
    client.patch(f"{API}/transactions/{dining['id']}", json={"category": "groceries"})
    after = client.get(f"{API}/summary", params={"range": "30d"}).json()
    assert {c["category"]: c["amountCents"] for c in after["spendingByCategory"]}["groceries"] == 16250
    assert "dining" not in {c["category"] for c in after["spendingByCategory"]}
    assert client.get(f"{API}/budgets").json()["items"][0]["spentCents"] == 16250  # budget totals move immediately
    client.patch(f"{API}/transactions/{dining['id']}", json={"category": "transfer"})  # moving out of spending removes it entirely
    assert client.get(f"{API}/budgets").json()["items"][0]["spentCents"] == 12000
