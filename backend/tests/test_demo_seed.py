"""app.demo_seed: a fabricated demo user for trying the app (and the real AI) without Plaid keys."""

from datetime import datetime, timezone

from sqlalchemy import func, select

from app import demo_seed
from app.config import get_settings
from app.demo_seed import DEMO_EMAIL, DEMO_PASSWORD, seed_demo
from app.models import Account, PlaidItem, User

API = "/api/v1"


def now() -> datetime:
    """The pages read "the last 30 days" from the real clock, so the demo must be seeded relative to it too."""
    return datetime.now(timezone.utc)


def seeded_client(client, db_session):
    seed_demo(db_session, now=now())
    db_session.commit()
    r = client.post(f"{API}/auth/login", json={"email": DEMO_EMAIL, "password": DEMO_PASSWORD})
    assert r.status_code == 200, r.text
    return client


def test_the_demo_user_signs_in_and_has_linked_accounts(client, db_session):
    c = seeded_client(client, db_session)
    me = c.get(f"{API}/auth/me").json()
    assert me["displayName"] == "Jordan Rivera" and me["onboardingComplete"] is True and me["monthlyIncomeCents"] == 520_000
    accounts = {a["name"]: a for a in c.get(f"{API}/accounts").json()["items"]}
    assert {name: a["currentBalanceCents"] for name, a in accounts.items()} == {
        "Everyday Checking": 332_215, "High-Yield Savings": 835_250, "Rewards Credit Card": 72_200, "Brokerage Account": 2_367_670,
    }  # fmt: skip
    assert {a["status"] for a in accounts.values()} == {"ok"}


def test_the_demo_has_enough_activity_for_every_page(client, db_session):
    c = seeded_client(client, db_session)
    summary = c.get(f"{API}/summary", params={"range": "30d"}).json()
    assert summary["incomeCents"] > 0 and summary["spendingCents"] > 0
    assert {"housing", "groceries", "dining"} <= {row["category"] for row in summary["spendingByCategory"]}
    page = c.get(f"{API}/transactions", params={"pageSize": 100}).json()
    assert page["total"] > 100 and any(t["pending"] for t in page["items"])
    investments = c.get(f"{API}/investments").json()
    assert investments["totalValueCents"] == 2_367_670
    assert {a["assetClass"] for a in investments["allocation"]} == {"stocks", "bonds", "cash"}
    assert len(investments["performance"]) >= 20  # weekly history for the chart
    budgets = {b["category"]: b for b in c.get(f"{API}/budgets").json()["items"]}
    assert set(budgets) == {"dining", "groceries", "shopping", "entertainment"}


def test_ask_ai_gets_the_demo_data_as_context(client, db_session, llm):
    c = seeded_client(client, db_session)
    r = c.post(f"{API}/assistant/messages", json={"content": "How much is in cash?"})
    assert r.status_code == 201, r.text
    prompt = llm.calls[-1]["system"] + llm.calls[-1]["user"]
    assert "3322.15" in prompt and "8352.5" in prompt  # checking and savings totals reach the model
    assert "Everyday Checking" not in prompt and "9729" not in prompt  # never account names or masks (contract 6.1)


def test_refresh_leaves_demo_banks_alone(client, db_session):
    c = seeded_client(client, db_session)
    r = c.post(f"{API}/accounts/refresh")
    assert r.status_code == 200
    assert {a["status"] for a in r.json()["accounts"]} == {"ok"}  # not "stale": there is no Plaid to ask


def test_demo_accounts_can_be_unlinked_and_the_account_deleted(client, db_session):
    c = seeded_client(client, db_session)
    for account in c.get(f"{API}/accounts").json()["items"]:
        assert c.delete(f"{API}/accounts/{account['id']}").status_code == 204
    assert db_session.scalar(select(func.count()).select_from(PlaidItem)) == 0
    assert c.delete(f"{API}/me").status_code == 204


def test_seeding_again_replaces_the_demo_user(client, db_session):
    seeded_client(client, db_session)
    seed_demo(db_session, now=now())
    db_session.commit()
    assert db_session.scalar(select(func.count()).select_from(User).where(User.email == DEMO_EMAIL)) == 1
    assert db_session.scalar(select(func.count()).select_from(Account)) == 4
    assert client.get(f"{API}/auth/me").status_code == 401  # the old demo user's session went with it


def test_the_seeder_refuses_to_run_in_production(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    get_settings.cache_clear()
    try:
        assert demo_seed.main() == 1
    finally:
        get_settings.cache_clear()
