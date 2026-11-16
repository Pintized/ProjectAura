from sqlalchemy import func, select

from app.models import Budget
from app.services.finance import add_months, today
from tests.conftest import new_client, register
from tests.helpers import add_txn, make_account

API = "/api/v1"
DISCLAIMER = "This is an AI-generated educational summary, not licensed financial advice."
SPENDING = ["housing", "groceries", "dining", "transportation", "utilities", "subscriptions", "shopping", "health", "entertainment", "travel", "other"]


def setup_dining(client, db, limit=10000, spent=0):
    uid = client.get(f"{API}/auth/me").json()["id"]
    acct = make_account(db, uid, "checking", 0)
    if spent:
        add_txn(db, uid, acct.id, 0, -spent, "dining")
    r = client.post(f"{API}/budgets", json={"category": "dining", "limitCents": limit})
    assert r.status_code == 201, r.text
    return uid, acct, r.json()


def count(db):
    return db.scalar(select(func.count()).select_from(Budget))


# ------------------------------------------------------------------ create / validation


def test_create_returns_the_status_for_the_current_month(client, user, db_session):
    r = client.post(f"{API}/budgets", json={"category": "dining", "limitCents": 25000})
    assert r.status_code == 201
    b = r.json()
    assert set(b) == {"id", "category", "limitCents", "month", "spentCents", "ratio", "level", "recommendation", "createdAt"}
    assert (b["category"], b["limitCents"], b["spentCents"], b["ratio"], b["level"], b["recommendation"]) == ("dining", 25000, 0, 0, "ok", None)
    assert b["month"] == f"{today().year}-{today().month:02d}" and b["createdAt"].endswith("Z")


def test_limit_must_be_a_positive_whole_number_of_cents_and_nothing_is_created_on_failure(client, user, db_session):
    for bad in (0, -1, -5000, 12.5, 100.0, "100", None, True):
        r = client.post(f"{API}/budgets", json={"category": "dining", "limitCents": bad})
        assert r.status_code == 422, bad
        err = r.json()["error"]
        assert err["code"] == "validation_error" and "limitCents" in err["fieldErrors"], bad
    assert client.post(f"{API}/budgets", json={"category": "dining"}).status_code == 422
    assert count(db_session) == 0  # FR-BUD-003: no partial record
    assert client.get(f"{API}/budgets").json()["items"] == []
    assert client.post(f"{API}/budgets", json={"category": "dining", "limitCents": 0}).json()["error"]["fieldErrors"]["limitCents"] == ["Budget must be greater than $0"]


def test_only_spending_categories_can_be_budgeted(client, user, db_session):
    for bad in ("income", "transfer", "gambling", ""):
        r = client.post(f"{API}/budgets", json={"category": bad, "limitCents": 100})
        assert r.status_code == 422 and "category" in r.json()["error"]["fieldErrors"], bad
    for category in SPENDING:
        assert client.post(f"{API}/budgets", json={"category": category, "limitCents": 100}).status_code == 201, category
    assert count(db_session) == 11


def test_one_budget_per_category(client, user, db_session):
    client.post(f"{API}/budgets", json={"category": "dining", "limitCents": 100})
    r = client.post(f"{API}/budgets", json={"category": "dining", "limitCents": 999})
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "budget_exists" and "category" in err["fieldErrors"]
    assert count(db_session) == 1 and client.get(f"{API}/budgets").json()["items"][0]["limitCents"] == 100


def test_budget_requires_auth(client):
    assert client.get(f"{API}/budgets").status_code == 401
    assert client.post(f"{API}/budgets", json={"category": "dining", "limitCents": 100}).status_code == 401
    assert client.patch(f"{API}/budgets/x", json={"limitCents": 100}).status_code == 401
    assert client.delete(f"{API}/budgets/x").status_code == 401


# ------------------------------------------------------------------ levels and the 95% threshold


def test_levels_and_the_exact_95_percent_boundary(client, user, db_session):
    uid, acct, budget = setup_dining(client, db_session, limit=10000)
    expected = [(0, "ok"), (9400, "ok"), (9499, "ok"), (9500, "warning"), (9999, "warning"), (10000, "exceeded"), (15000, "exceeded")]
    last = 0
    for spent, level in expected:
        if spent > last:
            add_txn(db_session, uid, acct.id, 0, -(spent - last), "dining")
            last = spent
        b = client.get(f"{API}/budgets").json()["items"][0]
        assert (b["spentCents"], b["level"]) == (spent, level), spent
        assert abs(b["ratio"] - spent / 10000) < 1e-12
    assert b["ratio"] > 1  # the ratio can exceed 1


def test_95_percent_is_exact_for_awkward_limits(client, user, db_session):
    # 95% of $0.20 is $0.19; a float comparison can get this wrong, integer math cannot.
    uid, acct, _ = setup_dining(client, db_session, limit=20)
    add_txn(db_session, uid, acct.id, 0, -18, "dining")
    assert client.get(f"{API}/budgets").json()["items"][0]["level"] == "ok"
    add_txn(db_session, uid, acct.id, 0, -1, "dining")
    assert client.get(f"{API}/budgets").json()["items"][0]["level"] == "warning"


def test_spending_uses_only_that_category_and_month_and_ignores_refunds(client, user, db_session):
    uid, acct, _ = setup_dining(client, db_session, limit=50000)
    add_txn(db_session, uid, acct.id, 0, -3000, "dining")
    add_txn(db_session, uid, acct.id, 0, -9999, "groceries")  # another category
    add_txn(db_session, uid, acct.id, 0, 1000, "dining")  # a refund is not subtracted
    add_txn(db_session, uid, acct.id, 0, -500, "transfer")
    last_month = add_months(today(), -1)
    add_txn(db_session, uid, acct.id, (today() - last_month).days, -7000, "dining")  # last month
    this = client.get(f"{API}/budgets").json()
    assert this["items"][0]["spentCents"] == 3000
    prev = client.get(f"{API}/budgets", params={"month": f"{last_month.year}-{last_month.month:02d}"}).json()
    assert prev["month"] == f"{last_month.year}-{last_month.month:02d}" and prev["items"][0]["spentCents"] == 7000


def test_month_parameter_validation(client, user):
    for bad in ("2026-13", "2026-00", "26-10", "2026/10", "2026-1", "october", "2026-10-01"):
        r = client.get(f"{API}/budgets", params={"month": bad})
        assert r.status_code == 422, bad
        err = r.json()["error"]
        assert err["code"] == "validation_error" and err["message"] == "Month must be YYYY-MM." and "month" in err["fieldErrors"]
    assert client.get(f"{API}/budgets", params={"month": "2026-02"}).status_code == 200
    assert client.get(f"{API}/budgets", params={"month": ""}).json()["month"] == f"{today().year}-{today().month:02d}"  # empty means default


# ------------------------------------------------------------------ update / delete / isolation


def test_update_limit_recomputes_status(client, user, db_session):
    uid, acct, budget = setup_dining(client, db_session, limit=10000, spent=9600)
    assert budget["level"] == "warning"
    r = client.patch(f"{API}/budgets/{budget['id']}", json={"limitCents": 20000})
    assert r.status_code == 200
    b = r.json()
    assert (b["limitCents"], b["level"], b["spentCents"], b["category"], b["id"]) == (20000, "ok", 9600, "dining", budget["id"])
    assert client.patch(f"{API}/budgets/{budget['id']}", json={"limitCents": 5000}).json()["level"] == "exceeded"


def test_update_validation_and_lookup_order(client, user, db_session):
    _, _, budget = setup_dining(client, db_session)
    for bad in (0, -3, 1.5, "10", None):
        r = client.patch(f"{API}/budgets/{budget['id']}", json={"limitCents": bad})
        assert r.status_code == 422 and "limitCents" in r.json()["error"]["fieldErrors"], bad
    assert client.patch(f"{API}/budgets/nope", json={"limitCents": 0}).status_code == 422  # 422 before 404
    r = client.patch(f"{API}/budgets/nope", json={"limitCents": 100})
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert client.get(f"{API}/budgets").json()["items"][0]["limitCents"] == 10000  # untouched
    # the category can't be changed through PATCH
    client.patch(f"{API}/budgets/{budget['id']}", json={"limitCents": 100, "category": "travel"})
    assert client.get(f"{API}/budgets").json()["items"][0]["category"] == "dining"


def test_delete(client, user, db_session):
    _, _, budget = setup_dining(client, db_session)
    r = client.delete(f"{API}/budgets/{budget['id']}")
    assert r.status_code == 204 and r.content == b""
    assert count(db_session) == 0
    assert client.delete(f"{API}/budgets/{budget['id']}").status_code == 404
    assert client.post(f"{API}/budgets", json={"category": "dining", "limitCents": 100}).status_code == 201  # category is free again


def test_budgets_are_isolated_between_users(client, app, user, db_session):
    _, _, budget = setup_dining(client, db_session)
    other = new_client(app)
    register(other, email="sam@example.com", name="Sam")
    assert other.get(f"{API}/budgets").json()["items"] == []
    assert other.patch(f"{API}/budgets/{budget['id']}", json={"limitCents": 1}).status_code == 404
    assert other.delete(f"{API}/budgets/{budget['id']}").status_code == 404
    assert other.post(f"{API}/budgets", json={"category": "dining", "limitCents": 500}).status_code == 201  # same category is fine for another user
    assert client.get(f"{API}/budgets").json()["items"][0]["limitCents"] == 10000


# ------------------------------------------------------------------ recommendations


def test_tip_appears_with_the_disclaimer_only_when_not_ok(client, user, db_session, llm):
    uid, acct, budget = setup_dining(client, db_session, limit=10000, spent=9000)
    assert client.get(f"{API}/budgets").json()["items"][0]["recommendation"] is None and llm.calls == []  # ok: no tip, no model call
    add_txn(db_session, uid, acct.id, 0, -600, "dining")
    b = client.get(f"{API}/budgets").json()["items"][0]
    assert b["level"] == "warning"
    rec = b["recommendation"]
    assert set(rec) == {"text", "generatedAt", "disclaimer"} and rec["disclaimer"] == DISCLAIMER and rec["text"] and rec["generatedAt"].endswith("Z")
    add_txn(db_session, uid, acct.id, 0, -2000, "dining")
    assert client.get(f"{API}/budgets").json()["items"][0]["recommendation"]["disclaimer"] == DISCLAIMER  # exceeded gets one too


def test_tip_prompt_carries_only_the_masked_budget_facts(client, user, db_session, llm):
    uid, acct, _ = setup_dining(client, db_session, limit=10000, spent=9600)
    client.get(f"{API}/budgets")
    sent = " ".join(c["system"] + c["user"] for c in llm.calls)
    assert "dining out" in sent and "$100" in sent and "$96" in sent and "96%" in sent
    for secret in ("jordan@example.com", "Jordan", "1234", acct.name, "Seed Bank", acct.id, uid):
        assert secret not in sent, secret


def test_tip_is_cached_until_the_numbers_change(client, user, db_session, llm):
    uid, acct, _ = setup_dining(client, db_session, limit=10000, spent=9600)
    first = client.get(f"{API}/budgets").json()["items"][0]["recommendation"]
    again = client.get(f"{API}/budgets").json()["items"][0]["recommendation"]
    assert len(llm.calls) == 1 and first == again  # a repeat read doesn't call the model
    add_txn(db_session, uid, acct.id, 0, -100, "dining")
    client.get(f"{API}/budgets")
    assert len(llm.calls) == 2  # new spend, new tip


def test_model_outage_never_fails_budgets(client, user, db_session, llm):
    uid, acct, _ = setup_dining(client, db_session, limit=10000)
    add_txn(db_session, uid, acct.id, 0, -9700, "dining")  # now at 97%, and no tip has been generated yet
    llm.available = False
    r = client.get(f"{API}/budgets")
    assert r.status_code == 200 and r.json()["items"][0]["level"] == "warning" and r.json()["items"][0]["recommendation"] is None
    add_txn(db_session, uid, acct.id, 0, -99, "groceries")
    other = client.post(f"{API}/budgets", json={"category": "groceries", "limitCents": 100})  # created already at 99%
    assert other.status_code == 201 and other.json()["level"] == "warning" and other.json()["recommendation"] is None
    patched = client.patch(f"{API}/budgets/{other.json()['id']}", json={"limitCents": 99})  # now exactly at its limit
    assert patched.status_code == 200 and patched.json()["level"] == "exceeded" and patched.json()["recommendation"] is None
    llm.available = True  # recovers once the model is back (after the short cool-down is reset)
    llm._tips_down_until = 0
    assert client.get(f"{API}/budgets").json()["items"][0]["recommendation"] is not None


def test_one_model_failure_does_not_stall_the_whole_list(client, user, db_session, llm):
    uid = client.get(f"{API}/auth/me").json()["id"]
    acct = make_account(db_session, uid, "checking", 0)
    for category in ("dining", "groceries", "shopping", "travel"):
        client.post(f"{API}/budgets", json={"category": category, "limitCents": 1000})
        add_txn(db_session, uid, acct.id, 0, -990, category)  # 99%, added after creation so no tip exists yet
    llm.calls.clear()
    llm.available = False
    r = client.get(f"{API}/budgets")
    assert r.status_code == 200 and [b["recommendation"] for b in r.json()["items"]] == [None] * 4
    assert len(llm.calls) == 1  # after the first failure the rest skip the model, so a dead model can't multiply the wait
    client.get(f"{API}/budgets")
    assert len(llm.calls) == 1  # and it stays quiet for a short cool-down


def test_a_tip_that_states_wrong_figures_is_discarded(client, user, db_session, llm):
    uid, acct, _ = setup_dining(client, db_session, limit=10000)
    add_txn(db_session, uid, acct.id, 0, -9600, "dining")
    llm.reply_override = lambda prompt: "You have $4,000 left to spend, so relax."
    b = client.get(f"{API}/budgets").json()["items"][0]
    assert b["level"] == "warning" and b["recommendation"] is None
    llm.reply_override = lambda prompt: "You have used 96% of your $100 dining out budget. Only $4 remains, so plan ahead."
    assert client.get(f"{API}/budgets").json()["items"][0]["recommendation"]["text"].startswith("You have used 96%")


def test_tip_wording_matches_the_budget_card_for_days_left(client, user, db_session, llm):
    from app.services.budget_tips import days_left_phrase

    assert days_left_phrase(0) == "on the last day of the month"
    assert days_left_phrase(1) == "with 1 day left this month"
    assert days_left_phrase(24) == "with 24 days left this month"
    setup_dining(client, db_session, limit=10000, spent=9600)
    client.get(f"{API}/budgets")
    assert "daysLeftPhrase" in llm.calls[0]["user"]
    past = add_months(today(), -1)
    llm.calls.clear()
    uid = client.get(f"{API}/auth/me").json()["id"]
    client.get(f"{API}/budgets", params={"month": f"{past.year}-{past.month:02d}"})  # a past month: nothing near its limit, so no call
    assert llm.calls == []


def test_missing_tips_are_generated_side_by_side(client, user, db_session, llm, monkeypatch):
    """A page with several budgets near their limits must not wait for one model call per budget, one after another."""
    import threading
    import time

    uid = client.get(f"{API}/auth/me").json()["id"]
    acct = make_account(db_session, uid, "checking", 0)
    for category in ("dining", "groceries", "shopping", "travel"):
        client.post(f"{API}/budgets", json={"category": category, "limitCents": 1000})
        add_txn(db_session, uid, acct.id, 0, -990, category)  # 99%, added after creation so no tip exists yet
    llm.calls.clear()

    real_complete, in_flight, peak, guard = llm.complete, [0], [0], threading.Lock()

    def slow_complete(**kwargs):
        with guard:
            in_flight[0] += 1
            peak[0] = max(peak[0], in_flight[0])
        time.sleep(0.2)
        try:
            return real_complete(**kwargs)
        finally:
            with guard:
                in_flight[0] -= 1

    monkeypatch.setattr(llm, "complete", slow_complete)
    items = client.get(f"{API}/budgets").json()["items"]
    assert all(b["recommendation"] is not None for b in items)
    assert len(llm.calls) == 4
    assert peak[0] == 3  # one call first, then the other three at once
    llm.calls.clear()
    assert [b["recommendation"] for b in client.get(f"{API}/budgets").json()["items"]] == [b["recommendation"] for b in items]
    assert llm.calls == []  # all four were saved
