"""Auth: frontend/docs/API_CONTRACT.md §1.6, §1.9, §3.1 (UC-AUTH-01/02, NFR-SEC-001)."""
import re
import time
from datetime import timedelta

import pyotp
import pytest

from app.database import SessionLocal
from app.models import AuthSession, User, utcnow
from tests.conftest import CSRF, PASSWORD, register

USER_KEYS = {"id", "email", "displayName", "createdAt", "onboardingComplete", "riskTolerance", "goals", "monthlyIncomeCents"}
OFFSET_TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$")


def set_cookie_header(response) -> str:
    return response.headers.get("set-cookie", "")


def test_register_returns_contract_user_and_secure_session_cookie(client):
    r = register(client, email="Taylor@AuraTeam.io", display_name="  Taylor Test  ")
    assert r.status_code == 201
    body = r.json()
    assert set(body) == USER_KEYS  # exact camelCase keys, nothing extra (no password material)
    assert body["email"] == "taylor@aurateam.io"  # stored lowercased
    assert body["displayName"] == "Taylor Test"  # trimmed
    assert body["onboardingComplete"] is False
    assert body["riskTolerance"] is None and body["goals"] == [] and body["monthlyIncomeCents"] is None
    assert OFFSET_TIMESTAMP.match(body["createdAt"]), body["createdAt"]  # §1.4: must carry an offset

    cookie = set_cookie_header(r).lower()
    assert cookie.startswith("cd_session=")
    for attribute in ("httponly", "secure", "samesite=lax", "path=/"):
        assert attribute in cookie
    assert client.get("/api/v1/auth/me").status_code == 200  # the cookie works


def test_register_rejects_duplicate_email_case_insensitively(client):
    register(client)
    r = register(client, email="TAYLOR@aurateam.io")
    assert r.status_code == 409
    assert r.json() == {
        "error": {
            "code": "email_taken",
            "message": "An account with this email already exists.",
            "fieldErrors": {"email": ["An account with this email already exists."]},
        }
    }


@pytest.mark.parametrize(
    ("password", "message"),
    [
        ("Short1", "Use at least 10 characters"),
        ("NoDigitsHere", "Include at least one number"),
        ("1234567890", "Include at least one letter"),
        ("a1" * 65, "Use at most 128 characters"),
    ],
)
def test_register_enforces_password_policy_with_friendly_messages(client, password, message):
    r = register(client, password=password)
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "validation_error"
    assert error["fieldErrors"]["password"] == [message]


def test_register_validates_name_and_email_with_camel_case_field_keys(client):
    r = client.post("/api/v1/auth/register", json={"displayName": "   ", "email": "not-an-email", "password": PASSWORD})
    assert r.status_code == 422
    field_errors = r.json()["error"]["fieldErrors"]
    assert field_errors["displayName"] == ["Enter your name"]
    assert field_errors["email"] == ["Enter a valid email address"]


def test_login_same_error_for_unknown_email_and_wrong_password(client):
    register(client)
    client.cookies.clear()
    wrong_password = client.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": "WrongPass123"})
    unknown_email = client.post("/api/v1/auth/login", json={"email": "nobody@aurateam.io", "password": "WrongPass123"})
    expected = {"error": {"code": "invalid_credentials", "message": "Email or password is incorrect."}}
    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json() == unknown_email.json() == expected
    assert "set-cookie" not in wrong_password.headers


def test_login_is_case_insensitive_and_starts_a_new_session(client):
    register(client)
    old_cookie = client.cookies.get("cd_session")
    r = client.post("/api/v1/auth/login", json={"email": "TAYLOR@AURATEAM.IO", "password": PASSWORD})
    assert r.status_code == 200
    assert set(r.json()) == USER_KEYS
    new_cookie = client.cookies.get("cd_session")
    assert new_cookie and new_cookie != old_cookie
    # The NEW cookie works...
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200 and me.json()["id"] == r.json()["id"]
    # ...and the cookie that came in with the login was retired (no session fixation).
    client.cookies.clear()
    client.cookies.set("cd_session", old_cookie)
    assert client.get("/api/v1/auth/me").status_code == 401


def test_me_requires_a_session_and_uses_the_error_envelope(client):
    r = client.get("/api/v1/auth/me")
    assert r.status_code == 401
    assert r.json() == {"error": {"code": "unauthorized", "message": "Please sign in to continue."}}


def test_logout_revokes_the_session_and_clears_the_cookie(client):
    register(client)
    token = client.cookies.get("cd_session")
    r = client.post("/api/v1/auth/logout")
    assert r.status_code == 204 and r.content == b""
    assert "cd_session=" in set_cookie_header(r) and "max-age=0" in set_cookie_header(r).lower()
    # Even if a copy of the old cookie is replayed, the server-side session is gone.
    client.cookies.set("cd_session", token)
    assert client.get("/api/v1/auth/me").status_code == 401


def test_logout_succeeds_without_a_session(client):
    assert client.post("/api/v1/auth/logout").status_code == 204


def test_expired_sessions_are_rejected(client):
    register(client)
    with SessionLocal() as db:
        for row in db.query(AuthSession).all():
            row.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    assert client.get("/api/v1/auth/me").status_code == 401


def test_session_tokens_are_stored_hashed(client):
    register(client)
    token = client.cookies.get("cd_session")
    with SessionLocal() as db:
        stored = [row.token_hash for row in db.query(AuthSession).all()]
    assert token not in stored and all(len(h) == 64 for h in stored)


def test_passwords_are_hashed_with_bcrypt_sha256(client):
    register(client)
    with SessionLocal() as db:
        user = db.query(User).one()
    assert user.password_hash.startswith("$bcrypt-sha256$") and PASSWORD not in user.password_hash


def test_mfa_enroll_verify_then_login_requires_the_code(client):
    register(client)
    enroll = client.post("/api/v1/auth/mfa/enroll")
    assert enroll.status_code == 200 and set(enroll.json()) == {"secret", "otpauthUrl"}
    secret = enroll.json()["secret"]
    bad = client.post("/api/v1/auth/mfa/verify", json={"code": "000000"})
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "invalid_mfa_code"
    assert client.post("/api/v1/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now()}).status_code == 204

    client.cookies.clear()
    creds = {"email": "taylor@aurateam.io", "password": PASSWORD}
    missing = client.post("/api/v1/auth/login", json=creds)
    assert missing.status_code == 401 and missing.json()["error"]["code"] == "mfa_required"
    wrong = client.post("/api/v1/auth/login", json={**creds, "mfaCode": "000000"})
    assert wrong.status_code == 401 and wrong.json()["error"]["code"] == "invalid_mfa_code"
    # The code used to turn MFA on was already spent: replaying it is refused.
    replay = client.post("/api/v1/auth/login", json={**creds, "mfaCode": pyotp.TOTP(secret).now()})
    assert replay.status_code == 401 and replay.json()["error"]["code"] == "invalid_mfa_code"
    # The next time step's code (within the allowed drift) works, once.
    next_code = pyotp.TOTP(secret).at(time.time() + 30)
    assert client.post("/api/v1/auth/login", json={**creds, "mfaCode": next_code}).status_code == 200
    client.cookies.clear()
    assert client.post("/api/v1/auth/login", json={**creds, "mfaCode": next_code}).status_code == 401
