from sqlalchemy import select

from app.models import Preference, Session, User
from tests.conftest import PASSWORD, new_client, register

API = "/api/v1"


def test_me_without_session_is_401(client):
    r = client.get(f"{API}/auth/me")
    assert r.status_code == 401
    assert r.json() == {"error": {"code": "unauthorized", "message": "Please sign in to continue."}}


def test_register_returns_user_shape_and_sets_cookie(client):
    r = register(client, email="Jordan@Example.com")
    assert r.status_code == 201
    body = r.json()
    assert set(body) == {"id", "email", "displayName", "createdAt", "onboardingComplete", "riskTolerance", "goals", "monthlyIncomeCents"}
    assert body["email"] == "jordan@example.com"  # stored lowercased
    assert body["onboardingComplete"] is False
    assert body["riskTolerance"] is None and body["goals"] == [] and body["monthlyIncomeCents"] is None
    assert body["createdAt"].endswith("Z")
    assert "password" not in r.text.lower() and "hash" not in r.text.lower()
    set_cookie = r.headers["set-cookie"].lower()
    assert "httponly" in set_cookie and "samesite=lax" in set_cookie and "path=/" in set_cookie
    assert client.get(f"{API}/auth/me").json()["id"] == body["id"]


def test_session_cookie_is_secure_by_default(monkeypatch, app):
    from app.config import get_settings

    monkeypatch.setenv("COOKIE_SECURE", "true")
    get_settings.cache_clear()
    from fastapi.testclient import TestClient

    c = TestClient(app, base_url="https://localhost", headers={"X-Requested-With": "aura-economics"})
    r = register(c)
    assert "secure" in r.headers["set-cookie"].lower()


def test_register_creates_default_preferences_and_hashes_password(client, db_session):
    register(client)
    user = db_session.scalar(select(User))
    assert user.password_hash.startswith("$argon2id$")
    assert PASSWORD not in user.password_hash
    prefs = db_session.get(Preference, user.id)
    assert (prefs.budget_alerts_enabled, prefs.ai_uses_profile, prefs.refresh_cadence) == (True, True, "daily")
    # only a hash of the cookie value is stored as the session id
    token = client.cookies.get("ae_session")
    assert db_session.scalar(select(Session.id)) != token


def test_duplicate_email_is_409_case_insensitive(client, app):
    register(client, email="a@example.com")
    r = register(new_client(app), email="A@EXAMPLE.COM")
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "email_taken" and "email" in err["fieldErrors"]


def test_register_validation(client):
    r = client.post(f"{API}/auth/register", json={"displayName": "  ", "email": "nope", "password": "short"})
    assert r.status_code == 422
    err = r.json()["error"]
    assert err["code"] == "validation_error"
    assert set(err["fieldErrors"]) == {"displayName", "email", "password"}
    # letter and digit rules
    for bad in ("aaaaaaaaaaaa", "1234567890123"):
        r = client.post(f"{API}/auth/register", json={"displayName": "A", "email": "b@example.com", "password": bad})
        assert r.status_code == 422 and "password" in r.json()["error"]["fieldErrors"]


def test_password_messages_match_the_frontend_form(client):
    """The frontend shows fieldErrors next to the field, so they use its PasswordSchema wording."""
    cases = {
        "short1": "Use at least 10 characters",
        "a1" * 65: "Use at most 128 characters",
        "1234567890": "Include at least one letter",
        "abcdefghij": "Include at least one number",
        "abcdefghi1\x00": "Password can't contain control characters",
    }
    for password, message in cases.items():
        r = client.post(f"{API}/auth/register", json={"displayName": "A", "email": "b@example.com", "password": password})
        assert r.status_code == 422 and r.json()["error"]["fieldErrors"]["password"] == [message], password


def test_login_wrong_password_and_unknown_email_look_identical(client, app):
    register(client)
    other = new_client(app)
    wrong = other.post(f"{API}/auth/login", json={"email": "jordan@example.com", "password": "wrong-password-1"})
    unknown = other.post(f"{API}/auth/login", json={"email": "ghost@example.com", "password": "wrong-password-1"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.json()["error"] == {"code": "invalid_credentials", "message": "Email or password is incorrect."}
    assert "set-cookie" not in wrong.headers


def test_login_is_case_insensitive_and_starts_a_new_session(client, app):
    register(client)
    other = new_client(app)
    r = other.post(f"{API}/auth/login", json={"email": "JORDAN@example.com", "password": PASSWORD})
    assert r.status_code == 200
    assert other.get(f"{API}/auth/me").status_code == 200
    assert other.cookies.get("ae_session") != client.cookies.get("ae_session")


def test_logout_ends_session_and_is_safe_without_one(client, app):
    register(client)
    r = client.post(f"{API}/auth/logout")
    assert r.status_code == 204 and r.content == b""
    assert client.get(f"{API}/auth/me").status_code == 401
    assert new_client(app).post(f"{API}/auth/logout").status_code == 204


def test_logout_invalidates_the_token_server_side(client, app):
    register(client)
    token = client.cookies.get("ae_session")
    client.post(f"{API}/auth/logout")
    replay = new_client(app)
    replay.cookies.set("ae_session", token)
    assert replay.get(f"{API}/auth/me").status_code == 401


def test_expired_and_idle_sessions_return_401(client, db_session):
    from datetime import timedelta

    from app.db import utcnow

    register(client)
    row = db_session.scalar(select(Session))
    row.last_seen_at = utcnow() - timedelta(hours=25)  # past the 24 h idle limit
    db_session.commit()
    assert client.get(f"{API}/auth/me").status_code == 401
    assert db_session.scalar(select(Session)) is None  # cleaned up

    register(client, email="b@example.com")
    row = db_session.scalar(select(Session))
    row.expires_at = utcnow() - timedelta(seconds=1)
    db_session.commit()
    assert client.get(f"{API}/auth/me").status_code == 401
