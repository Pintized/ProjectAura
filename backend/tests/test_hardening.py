"""
Regression tests for the issues found in the adversarial backend review
(2026-10-21): MFA downgrade, brute force, replay, CORS on errors, strict input,
email/password edge cases, schema drift, and config guards.
"""
import time

import pyotp
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, text

from app.auth.security import pwd_context
from app.config import Settings
from app.database import SessionLocal
from app.dependencies import get_current_user
from app.main import app, check_schema
from app.models import User, utcnow
from tests.conftest import CSRF, PASSWORD, register

ORIGIN = {"Origin": "http://localhost:5173"}


def enable_mfa(client) -> str:
    secret = client.post("/api/v1/auth/mfa/enroll").json()["secret"]
    assert client.post("/api/v1/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now()}).status_code == 204
    return secret


# ---- MFA ----------------------------------------------------------------------

def test_mfa_cannot_be_downgraded_or_replaced_by_enrolling_again(client):
    register(client)
    secret = enable_mfa(client)
    again = client.post("/api/v1/auth/mfa/enroll")
    assert again.status_code == 409 and again.json()["error"]["code"] == "mfa_already_enabled"
    with SessionLocal() as db:
        user = db.query(User).one()
        assert user.mfa_enabled is True and user.mfa_secret == secret  # untouched
    client.cookies.clear()
    no_code = client.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": PASSWORD})
    assert no_code.status_code == 401 and no_code.json()["error"]["code"] == "mfa_required"


def test_turning_on_mfa_signs_out_other_browsers(client):
    register(client)
    with TestClient(app, base_url="https://testserver", headers=CSRF) as other:
        assert other.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": PASSWORD}).status_code == 200
        enable_mfa(client)
        assert other.get("/api/v1/auth/me").status_code == 401  # the other browser was signed out
    assert client.get("/api/v1/auth/me").status_code == 200  # this one stays signed in


def test_mfa_codes_lock_out_after_repeated_failures(client):
    register(client)
    secret = enable_mfa(client)
    client.cookies.clear()
    creds = {"email": "taylor@aurateam.io", "password": PASSWORD}
    for _ in range(5):
        r = client.post("/api/v1/auth/login", json={**creds, "mfaCode": "000000"})
        assert r.json()["error"]["code"] == "invalid_mfa_code"
    locked = client.post("/api/v1/auth/login", json={**creds, "mfaCode": pyotp.TOTP(secret).at(time.time() + 30)})
    assert locked.status_code == 429 and locked.json()["error"]["code"] == "too_many_attempts"
    assert int(locked.headers["retry-after"]) > 0
    with SessionLocal() as db:  # once the lockout expires, the right code works again
        user = db.query(User).one()
        user.mfa_locked_until = utcnow()
        db.commit()
    assert client.post("/api/v1/auth/login", json={**creds, "mfaCode": pyotp.TOTP(secret).at(time.time() + 30)}).status_code == 200


# ---- Throttling ---------------------------------------------------------------

def test_wrong_passwords_are_throttled_and_a_success_resets_the_count(client):
    register(client)
    client.cookies.clear()
    wrong = {"email": "taylor@aurateam.io", "password": "WrongPass123"}
    for _ in range(9):
        assert client.post("/api/v1/auth/login", json=wrong).status_code == 401
    assert client.post("/api/v1/auth/login", json={**wrong, "password": PASSWORD}).status_code == 200  # resets
    for _ in range(10):
        assert client.post("/api/v1/auth/login", json=wrong).status_code == 401
    blocked = client.post("/api/v1/auth/login", json={**wrong, "password": PASSWORD})  # even the right password waits
    assert blocked.status_code == 429 and blocked.json()["error"]["code"] == "too_many_attempts"
    assert int(blocked.headers["retry-after"]) > 0


def test_unknown_and_known_emails_are_throttled_the_same_way(client):
    register(client)
    client.cookies.clear()
    for email in ("taylor@aurateam.io", "nobody@aurateam.io"):
        codes = [client.post("/api/v1/auth/login", json={"email": email, "password": "WrongPass123"}).status_code for _ in range(11)]
        assert codes == [401] * 10 + [429]


def test_registration_is_throttled_per_ip(client):
    for i in range(20):
        assert register(client, email=f"user{i}@aurateam.io").status_code == 201
    r = register(client, email="one-too-many@aurateam.io")
    assert r.status_code == 429 and r.json()["error"]["code"] == "too_many_attempts"


# ---- Errors carry CORS; CSRF runs first ------------------------------------------

def test_unexpected_errors_return_the_envelope_with_cors_headers():
    def boom():
        raise RuntimeError("database exploded")

    app.dependency_overrides[get_current_user] = boom
    try:
        with TestClient(app, base_url="https://testserver", raise_server_exceptions=False) as c:
            r = c.get("/api/v1/auth/me", headers=ORIGIN)
    finally:
        app.dependency_overrides.clear()
    assert r.status_code == 500
    assert r.json() == {"error": {"code": "internal_error", "message": "Something went wrong on our side. Please try again."}}
    assert r.headers["access-control-allow-origin"] == "http://localhost:5173"  # readable by the browser
    assert "exploded" not in r.text  # no internals leak


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("patch", "/api/v1/me", {"displayName": "Hacked"}),
        ("patch", "/api/v1/me/preferences", {"refreshCadence": "manual"}),
        ("delete", "/api/v1/me", None),
    ],
)
def test_csrf_blocks_profile_changes_even_with_a_valid_session(client, method, path, body):
    register(client)
    with TestClient(app, base_url="https://testserver") as bare:  # no X-Requested-With
        bare.cookies.set("ae_session", client.cookies.get("ae_session"))
        r = bare.request(method.upper(), path, headers=ORIGIN, json=body)
        assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"
        assert r.headers["access-control-allow-origin"] == "http://localhost:5173"
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200 and me.json()["displayName"] == "Taylor Test"  # nothing changed
    assert client.get("/api/v1/me/preferences").json()["refreshCadence"] == "daily"


def test_csrf_is_checked_before_the_body_is_parsed():
    with TestClient(app, base_url="https://testserver") as bare:
        r = bare.post("/api/v1/auth/login", content="{not json", headers={"Content-Type": "application/json"})
        assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"


def test_405_keeps_the_allow_header_and_uses_a_server_code(client):
    r = client.put("/api/v1/auth/me")
    assert r.status_code == 405 and r.json()["error"]["code"] == "method_not_allowed"
    assert "allow" in {k.lower() for k in r.headers}


# ---- Strict input ---------------------------------------------------------------

@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"onboardingComplete": "true"}, "onboardingComplete"),  # no string → bool coercion
        ({"monthlyIncomeCents": 12.0}, "monthlyIncomeCents"),    # cents are integers
        ({"monthlyIncomeCents": True}, "monthlyIncomeCents"),
        ({"display_name": "snake"}, "display_name"),              # camelCase keys only
        ({"isAdmin": True}, "isAdmin"),                           # unknown keys are rejected
        ({"email": "new@aurateam.io"}, "email"),                  # email can't be changed here
    ],
)
def test_profile_input_is_strict(client, body, field):
    register(client)
    r = client.patch("/api/v1/me", json=body)
    assert r.status_code == 422, (body, r.json())
    assert field in r.json()["error"]["fieldErrors"]


def test_income_has_the_same_cap_and_message_as_the_frontend(client):
    register(client)
    assert client.patch("/api/v1/me", json={"monthlyIncomeCents": 100_000_000}).status_code == 200
    r = client.patch("/api/v1/me", json={"monthlyIncomeCents": 100_000_001})
    assert r.status_code == 422
    assert r.json()["error"]["fieldErrors"]["monthlyIncomeCents"] == ["That looks too high for one month. Check for extra zeros."]
    r = client.patch("/api/v1/me", json={"monthlyIncomeCents": 10**20})  # used to be a 500
    assert r.status_code == 422


def test_preferences_input_is_strict(client):
    register(client)
    r = client.patch("/api/v1/me/preferences", json={"budgetAlertsEnabled": "false"})
    assert r.status_code == 422 and "budgetAlertsEnabled" in r.json()["error"]["fieldErrors"]


# ---- Email & password edge cases ---------------------------------------------------

def test_stored_emails_always_pass_the_frontend_email_rule(client):
    r = register(client, email="Taylor@Bücher.example")  # IDN domain → punycode, lowercased
    assert r.status_code == 201
    assert r.json()["email"] == "taylor@xn--bcher-kva.example"
    unicode_local = register(client, email="tæylor@aurateam.io")
    assert unicode_local.status_code == 422 and "email" in unicode_local.json()["error"]["fieldErrors"]


def test_login_with_an_address_register_would_refuse_is_a_plain_401(client):
    r = client.post("/api/v1/auth/login", json={"email": "someone@example.test", "password": PASSWORD})
    assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials"


def test_long_and_odd_passwords_never_cause_a_500(client):
    nul = register(client, password="Password12\x0034")
    assert nul.status_code == 422 and nul.json()["error"]["fieldErrors"]["password"] == ["Password can't contain control characters"]
    huge = client.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": "a1" * 3000})
    assert huge.status_code == 401 and huge.json()["error"]["code"] == "invalid_credentials"


def test_every_character_of_a_long_password_counts(client):
    long_pw = "Ab1" + "x" * 80  # longer than bcrypt's 72-byte window
    assert register(client, password=long_pw).status_code == 201
    client.cookies.clear()
    same_prefix = long_pw[:-1] + "y"  # differs only after byte 72
    assert client.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": same_prefix}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": long_pw}).status_code == 200


def test_old_bcrypt_hashes_still_work_and_are_upgraded_on_sign_in(client):
    register(client)
    legacy = pwd_context.handler("bcrypt").hash(PASSWORD)
    with SessionLocal() as db:
        user = db.query(User).one()
        user.password_hash = legacy
        db.commit()
    client.cookies.clear()
    assert client.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": PASSWORD}).status_code == 200
    with SessionLocal() as db:
        assert db.query(User).one().password_hash.startswith("$bcrypt-sha256$")


# ---- Startup / config guards ---------------------------------------------------------

def test_an_outdated_database_is_refused_at_startup(tmp_path):
    old = create_engine(f"sqlite:///{tmp_path / 'phase1.db'}")
    with old.begin() as conn:  # Phase-1 schema: users without the new columns
        conn.execute(text("CREATE TABLE users (id VARCHAR PRIMARY KEY, email VARCHAR, password_hash VARCHAR, created_at DATETIME)"))
    with pytest.raises(RuntimeError, match="delete dev.db"):
        check_schema(old)


@pytest.mark.parametrize("value", ["*", "http://localhost:5173,*", "https://*.example.com", "null", "localhost:5173", "http://localhost:5173/app"])
def test_cors_origins_must_be_exact(value):
    with pytest.raises(ValidationError):
        Settings(frontend_origins=value)
