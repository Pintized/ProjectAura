from datetime import timedelta

from app.db import utcnow
from app.services.finance import add_months, today
from tests.helpers import add_holding, add_snapshot, add_txn, make_account

API = "/api/v1"


def uid_of(client):
    return client.get(f"{API}/auth/me").json()["id"]


def by_cat(summary):
    return {c["category"]: c["amountCents"] for c in summary["spendingByCategory"]}


def test_empty_user_gets_a_valid_zero_summary(client, user):
    s = client.get(f"{API}/summary").json()
    assert s["range"] == "30d" and s["stale"] is False and s["lastSyncedAt"] is None
    assert [s[k] for k in ("netWorthCents", "cashCents", "investmentsCents", "debtCents", "incomeCents", "spendingCents")] == [0] * 6
    assert s["spendingByCategory"] == []
    assert len(s["cashflow"]) == 6 and all(p["incomeCents"] == p["spendingCents"] == 0 for p in s["cashflow"])
    assert len(s["netWorthHistory"]) == 26 and all(p["netWorthCents"] == 0 for p in s["netWorthHistory"])


def test_balances_and_net_worth(client, user, db_session):
    uid = uid_of(client)
    make_account(db_session, uid, "checking", 100000)
    make_account(db_session, uid, "savings", 250000)
    make_account(db_session, uid, "investment", 700000)
    make_account(db_session, uid, "credit", 30000)
    s = client.get(f"{API}/summary").json()
    assert (s["cashCents"], s["investmentsCents"], s["debtCents"]) == (350000, 700000, 30000)
    assert s["netWorthCents"] == 350000 + 700000 - 30000  # debt is subtracted


def test_spending_and_income_definitions(client, user, db_session):
    uid = uid_of(client)
    a = make_account(db_session, uid, "checking", 0)
    add_txn(db_session, uid, a.id, 1, -1000, "dining")
    add_txn(db_session, uid, a.id, 1, -2000, "dining")
    add_txn(db_session, uid, a.id, 2, -5000, "groceries")
    add_txn(db_session, uid, a.id, 2, 700, "dining")  # a refund is NOT subtracted from spending
    add_txn(db_session, uid, a.id, 3, -30000, "transfer")  # transfers are neither spending...
    add_txn(db_session, uid, a.id, 3, 30000, "transfer")  # ...nor income
    add_txn(db_session, uid, a.id, 4, 200000, "income")
    add_txn(db_session, uid, a.id, 4, -999, "income")  # an outflow in the income category isn't spending either
    add_txn(db_session, uid, a.id, 5, 1500, "shopping")  # a positive amount outside "income" isn't income
    s = client.get(f"{API}/summary").json()
    assert s["spendingCents"] == 8000 and s["incomeCents"] == 200000
    assert by_cat(s) == {"groceries": 5000, "dining": 3000}
    assert [c["category"] for c in s["spendingByCategory"]] == ["groceries", "dining"]  # largest first
    assert all(c["amountCents"] > 0 for c in s["spendingByCategory"])  # reported as positive numbers
    assert "transfer" not in by_cat(s) and "income" not in by_cat(s)


def test_range_windows_end_today_and_are_inclusive(client, user, db_session):
    uid = uid_of(client)
    a = make_account(db_session, uid, "checking", 0)
    for days_ago in (0, 6, 7, 29, 30, 89, 90, 364, 365):
        add_txn(db_session, uid, a.id, days_ago, -100, "other")
        add_txn(db_session, uid, a.id, days_ago, 1000, "income")
    expect = {"7d": 2, "30d": 4, "90d": 6, "12m": 8}  # 7d covers days 0..6, 30d 0..29, 90d 0..89, 12m 0..364
    for rng, n in expect.items():
        s = client.get(f"{API}/summary", params={"range": rng}).json()
        assert s["range"] == rng
        assert s["spendingCents"] == 100 * n and s["incomeCents"] == 1000 * n, rng
    assert len(client.get(f"{API}/summary", params={"range": "7d"}).json()["cashflow"]) == 6  # cashflow ignores the range


def test_unknown_range_defaults_to_30d(client, user):
    for bad in ("1y", "", "30D", "abc"):
        assert client.get(f"{API}/summary", params={"range": bad}).json()["range"] == "30d"


def test_cashflow_is_six_calendar_months_oldest_first(client, user, db_session):
    uid = uid_of(client)
    a = make_account(db_session, uid, "checking", 0)
    now = today()
    this_month = now.replace(day=1)
    last_month = add_months(now, -1)
    seven_months_ago = add_months(now, -6)
    add_txn(db_session, uid, a.id, (now - this_month).days, -500, "dining")  # first of this month
    add_txn(db_session, uid, a.id, (now - last_month).days, 100000, "income")
    add_txn(db_session, uid, a.id, (now - seven_months_ago).days, -9999, "dining")  # outside the window
    cf = client.get(f"{API}/summary").json()["cashflow"]
    assert [p["month"] for p in cf] == [f"{add_months(now, i - 5).year}-{add_months(now, i - 5).month:02d}" for i in range(6)]
    assert cf[-1] == {"month": f"{now.year}-{now.month:02d}", "incomeCents": 0, "spendingCents": 500}
    assert cf[-2]["incomeCents"] == 100000
    assert sum(p["spendingCents"] for p in cf) == 500


def test_net_worth_history_is_weekly_ends_today_and_undoes_later_transactions(client, user, db_session):
    uid = uid_of(client)
    chk = make_account(db_session, uid, "checking", 100000)
    crd = make_account(db_session, uid, "credit", 20000)
    add_txn(db_session, uid, chk.id, 10, -4000, "dining")  # cash fell by 40 dollars 10 days ago
    add_txn(db_session, uid, crd.id, 10, -6000, "shopping")  # card debt grew by 60 dollars 10 days ago
    h = client.get(f"{API}/summary").json()["netWorthHistory"]
    assert len(h) == 26
    dates = [p["date"] for p in h]
    assert dates == sorted(dates) and dates[-1] == today().isoformat()
    assert all((today() - timedelta(days=7 * (25 - i))).isoformat() == d for i, d in enumerate(dates))  # exactly a week apart
    now_worth = 100000 - 20000
    assert h[-1]["netWorthCents"] == now_worth
    assert h[-2]["netWorthCents"] == now_worth  # 7 days ago is after the transactions
    assert h[-3]["netWorthCents"] == now_worth + 4000 + 6000  # 14 days ago: before them, so more cash and less debt
    assert h[0]["netWorthCents"] == h[-3]["netWorthCents"]


def test_stale_flag_and_oldest_sync_time(client, user, db_session):
    uid = uid_of(client)
    make_account(db_session, uid, "checking", 1, synced_ago=timedelta(hours=1))
    old = make_account(db_session, uid, "savings", 1, synced_ago=timedelta(days=2))
    s = client.get(f"{API}/summary").json()
    assert s["stale"] is False
    assert abs((utcnow() - __import__("datetime").datetime.fromisoformat(s["lastSyncedAt"].replace("Z", "+00:00"))).total_seconds() - 2 * 86400) < 60  # the OLDEST
    old.status = "stale"
    db_session.commit()
    assert client.get(f"{API}/summary").json()["stale"] is True
    old.status = "error"
    db_session.commit()
    assert client.get(f"{API}/summary").json()["stale"] is True  # error accounts count as stale too


def test_money_is_always_whole_cents_and_times_are_utc(client, user, db_session):
    uid = uid_of(client)
    a = make_account(db_session, uid, "checking", 123456)
    add_txn(db_session, uid, a.id, 1, -333, "dining")
    s = client.get(f"{API}/summary").json()

    def walk(node, key=""):
        if isinstance(node, dict):
            for k, v in node.items():
                walk(v, k)
        elif isinstance(node, list):
            for v in node:
                walk(v, key)
        elif key.endswith("Cents"):
            assert isinstance(node, int) and not isinstance(node, bool), (key, node)

    walk(s)
    assert s["asOf"].endswith("Z")


def test_summary_is_per_user(client, app, user, db_session):
    from tests.conftest import new_client, register

    uid = uid_of(client)
    a = make_account(db_session, uid, "checking", 5000)
    add_txn(db_session, uid, a.id, 1, -700, "dining")
    other = new_client(app)
    register(other, email="sam@example.com", name="Sam")
    s = other.get(f"{API}/summary").json()
    assert s["cashCents"] == 0 and s["spendingCents"] == 0 and s["spendingByCategory"] == []


def test_summary_requires_auth(client):
    assert client.get(f"{API}/summary").status_code == 401
    assert client.get(f"{API}/investments").status_code == 401


# ------------------------------------------------------------------ investments


def test_investments_empty(client, user):
    inv = client.get(f"{API}/investments").json()
    assert inv["totalValueCents"] == 0 and inv["allocation"] == [] and inv["holdings"] == [] and inv["performance"] == []
    assert inv["asOf"].endswith("Z")


def test_investments_totals_allocation_and_performance(client, user, db_session):
    uid = uid_of(client)
    acct = make_account(db_session, uid, "investment", 1000000)
    add_holding(db_session, uid, acct.id, "VTI", "stocks", 600000)
    add_holding(db_session, uid, acct.id, "VXUS", "stocks", 150000)
    add_holding(db_session, uid, acct.id, "BND", "bonds", 200000)
    add_holding(db_session, uid, acct.id, "CASH", "cash", 50000)
    add_snapshot(db_session, uid, 14, 950000)
    add_snapshot(db_session, uid, 7, 980000)
    inv = client.get(f"{API}/investments").json()
    assert inv["totalValueCents"] == 1000000  # the sum of the holdings' values
    alloc = {a["assetClass"]: a for a in inv["allocation"]}
    assert set(alloc) == {"stocks", "bonds", "cash"}  # asset classes with no value are left out
    assert alloc["stocks"]["valueCents"] == 750000 and abs(alloc["stocks"]["ratio"] - 0.75) < 1e-9
    assert abs(sum(a["ratio"] for a in inv["allocation"]) - 1) < 1e-9 and all(0 <= a["ratio"] <= 1 for a in inv["allocation"])
    assert [a["assetClass"] for a in inv["allocation"]] == ["stocks", "bonds", "cash"]
    assert [h["symbol"] for h in inv["holdings"]] == ["VTI", "BND", "VXUS", "CASH"]  # largest first
    h = inv["holdings"][0]
    assert set(h) == {"id", "accountId", "symbol", "name", "assetClass", "quantity", "priceCents", "valueCents", "costBasisCents"}
    assert h["costBasisCents"] is None and isinstance(h["quantity"], float)
    assert [p["valueCents"] for p in inv["performance"]] == [950000, 980000]  # oldest first
    assert inv["performance"][0]["date"] < inv["performance"][1]["date"]


def test_net_worth_history_uses_investment_snapshots(client, user, db_session):
    uid = uid_of(client)
    acct = make_account(db_session, uid, "investment", 1000000)
    add_holding(db_session, uid, acct.id, "VTI", "stocks", 1000000)
    add_snapshot(db_session, uid, 20, 800000)
    add_snapshot(db_session, uid, 0, 1000000)
    h = client.get(f"{API}/summary").json()["netWorthHistory"]
    assert h[-1]["netWorthCents"] == 1000000  # today uses the current balance
    assert h[-4]["netWorthCents"] == 800000  # 21 days ago: the latest reading on or before then
    assert h[0]["netWorthCents"] == 800000  # before any reading: held flat, not invented
