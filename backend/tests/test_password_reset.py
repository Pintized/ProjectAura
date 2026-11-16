"""Password reset by emailed link (Scope FR18)."""

import logging
import re
from datetime import timedelta

import pytest
from sqlalchemy import select

from app.db import utcnow
from app.models import PasswordResetToken, Session
from tests.conftest import PASSWORD, new_client

API = "/api/v1"
EMAIL = "jordan@example.com"
NEW_PASSWORD = "brand-new-passw0rd"


@pytest.fixture
def outbox(monkeypatch):
    """Captures emails instead of sending them."""
    sent: list[dict] = []

    def capture(settings, to, subject, body):
        sent.append({"to": to, "subject": subject, "body": body})

    monkeypatch.setattr("app.routers.auth.send_email", capture)
    return sent


def link_token(mail: dict) -> str:
    match = re.search(r"http://localhost:5173/reset-password\?token=([A-Za-z0-9_-]+)", mail["body"])
    assert match, mail["body"]
    return match.group(1)


def forgot(client, email=EMAIL):
    return client.post(f"{API}/auth/password/forgot", json={"email": email})


def reset(client, token, password=NEW_PASSWORD):
    return client.post(f"{API}/auth/password/reset", json={"token": token, "password": password})


def error_code(r) -> str:
    return r.json()["error"]["code"]


def test_reset_link_sets_a_new_password_and_signs_out_everywhere(client, app, user, outbox, db_session):
    other_browser = new_client(app)
    assert other_browser.post(f"{API}/auth/login", json={"email": EMAIL, "password": PASSWORD}).status_code == 200

    assert forgot(client).status_code == 204
    assert len(outbox) == 1 and outbox[0]["to"] == EMAIL
    token = link_token(outbox[0])
    assert db_session.get(PasswordResetToken, token) is None  # only a hash of the token is stored

    assert reset(client, token).status_code == 204
    assert client.get(f"{API}/auth/me").status_code == 401
    assert other_browser.get(f"{API}/auth/me").status_code == 401
    db_session.expire_all()
    assert db_session.scalars(select(Session)).all() == []
    assert client.post(f"{API}/auth/login", json={"email": EMAIL, "password": PASSWORD}).status_code == 401
    assert client.post(f"{API}/auth/login", json={"email": EMAIL, "password": NEW_PASSWORD}).status_code == 200

    again = reset(client, token, "another-passw0rd")
    assert again.status_code == 400 and error_code(again) == "invalid_reset_token"  # a link works once


def test_unknown_email_gets_the_same_answer_and_no_email(client, user, outbox):
    r = forgot(client, "nobody@example.com")
    assert r.status_code == 204 and r.content == b"" and outbox == []


def test_only_the_newest_link_works(client, user, outbox):
    forgot(client)
    forgot(client)
    first, second = link_token(outbox[0]), link_token(outbox[1])
    assert error_code(reset(client, first)) == "invalid_reset_token"
    assert reset(client, second).status_code == 204


def test_expired_and_made_up_links_are_refused(client, user, outbox, db_session):
    forgot(client)
    row = db_session.scalar(select(PasswordResetToken))
    row.expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    assert error_code(reset(client, link_token(outbox[0]))) == "invalid_reset_token"
    assert error_code(reset(client, "made-up-token")) == "invalid_reset_token"


def test_the_new_password_follows_the_password_rules(client, user, outbox):
    forgot(client)
    r = reset(client, link_token(outbox[0]), "short")
    assert r.status_code == 422 and "password" in r.json()["error"]["fieldErrors"]
    assert reset(client, link_token(outbox[0])).status_code == 204  # a rejected password doesn't use the link up


def test_two_step_sign_in_is_still_needed_after_a_reset(client, user, outbox):
    import pyotp

    secret = client.post(f"{API}/auth/mfa/enroll").json()["secret"]
    assert client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now(), "password": PASSWORD}).status_code == 200
    forgot(client)
    assert reset(client, link_token(outbox[0])).status_code == 204
    r = client.post(f"{API}/auth/login", json={"email": EMAIL, "password": NEW_PASSWORD})
    assert r.status_code == 401 and error_code(r) == "mfa_required"


def test_reset_requests_are_throttled_per_address(client, user, outbox):
    for _ in range(3):
        assert forgot(client).status_code == 204
    r = forgot(client)
    assert r.status_code == 429 and int(r.headers["retry-after"]) > 0
    assert len(outbox) == 3


def test_an_invalid_email_is_a_field_error(client):
    r = forgot(client, "not-an-email")
    assert r.status_code == 422 and "email" in r.json()["error"]["fieldErrors"]


def test_without_smtp_a_development_server_logs_the_email(client, user, caplog):
    caplog.set_level(logging.WARNING, logger="aura_economics.email")
    assert forgot(client).status_code == 204  # the real sender, run after the response
    assert "/reset-password?token=" in caplog.text and EMAIL in caplog.text


def test_without_smtp_a_production_server_never_logs_the_link(caplog):
    from app.config import Settings
    from app.services.email import send_email

    caplog.set_level(logging.WARNING, logger="aura_economics.email")
    send_email(Settings(app_env="production", smtp_host=None), EMAIL, "Reset", "http://x/reset-password?token=secret-token")
    assert "secret-token" not in caplog.text and "not sent" in caplog.text


def test_cleanup_job_deletes_expired_reset_links(client, user, outbox, db_session):
    from app import jobs
    from app.config import get_settings

    forgot(client)
    row = db_session.scalar(select(PasswordResetToken))
    row.expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    jobs.delete_expired_sessions(db_session, get_settings())
    db_session.expire_all()
    assert db_session.scalars(select(PasswordResetToken)).all() == []
