from decimal import Decimal

from sqlalchemy import select

from app.models import Account, Preference
from app.services.sync import refresh_all_due
from tests.conftest import new_client, register

API = "/api/v1"


def link_bank(c):
    return c.post(f"{API}/link/exchange", json={"publicToken": "public-sandbox-ins_bank", "institutionId": "ins_bank", "institutionName": "First Fake Bank"})


def checking_balance(c):
    return next(a for a in c.get(f"{API}/accounts").json()["items"] if a["type"] == "checking")["currentBalanceCents"]


def test_daily_refresh_covers_daily_users_only(client, app, plaid, db_session):
    register(client, email="daily@example.com")
    link_bank(client)
    manual = new_client(app)
    register(manual, email="manual@example.com", name="Manual")
    link_bank(manual)
    manual.patch(f"{API}/me/preferences", json={"refreshCadence": "manual"})
    plaid.balance_bump = Decimal("50.00")

    result = refresh_all_due(db_session, plaid)

    assert result == {"refreshed": 1, "failed": 0}
    assert checking_balance(client) == 425000  # refreshed
    assert checking_balance(manual) == 420000  # left alone


def test_one_users_failure_does_not_stop_the_batch(client, app, plaid, db_session):
    register(client, email="a@example.com")
    link_bank(client)
    other = new_client(app)
    register(other, email="b@example.com", name="B")
    link_bank(other)
    plaid.down = True  # every refresh will now report an outage
    result = refresh_all_due(db_session, plaid)
    assert result == {"refreshed": 0, "failed": 2}  # both attempted, neither crashed the run
    assert {a.status for a in db_session.scalars(select(Account))} == {"stale"}  # last-known-good data is kept and marked
    assert db_session.scalar(select(Preference.refresh_cadence).limit(1)) == "daily"


def test_cleanup_deletes_only_expired_sessions(client, app, db_session, capsys):
    from datetime import timedelta

    from app import jobs
    from app.config import get_settings
    from app.db import utcnow
    from app.models import Session

    register(client, email="live@example.com")
    for email in ("idle@example.com", "old@example.com"):
        register(new_client(app), email=email, name="Other")
    sessions = list(db_session.scalars(select(Session).order_by(Session.created_at)))
    assert len(sessions) == 3
    now = utcnow()
    sessions[1].last_seen_at = now - timedelta(hours=get_settings().session_idle_hours + 1)  # idle too long
    sessions[2].expires_at = now - timedelta(minutes=1)  # past its total lifetime
    db_session.commit()

    assert jobs.main(["app.jobs", "cleanup"]) == 0
    assert '"expiredSessionsDeleted": 2' in capsys.readouterr().out
    db_session.expire_all()
    assert [s.id for s in db_session.scalars(select(Session))] == [sessions[0].id]
    assert client.get(f"{API}/auth/me").status_code == 200  # the live session still works


def test_jobs_reject_an_unknown_command(capsys):
    from app import jobs

    assert jobs.main(["app.jobs", "nonsense"]) == 2
    assert "usage" in capsys.readouterr().err
