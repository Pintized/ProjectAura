"""Two-step sign-in with TOTP codes: an extension to the API contract (section 3.1)."""

import time

import pyotp
from sqlalchemy import select

from app.config import get_settings
from app.db import utcnow
from app.models import User
from tests.conftest import PASSWORD, new_client

API = "/api/v1"
CREDS = {"email": "jordan@example.com", "password": PASSWORD}


def enable_mfa(client) -> str:
    secret = client.post(f"{API}/auth/mfa/enroll").json()["secret"]
    assert client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now()}).status_code == 204
    return secret


def next_code(secret: str) -> str:
    """The next time step's code: inside the allowed drift, and newer than the code used to turn MFA on."""
    return pyotp.TOTP(secret).at(time.time() + 30)


def error_code(r) -> str:
    return r.json()["error"]["code"]


def test_enroll_verify_then_sign_in_needs_a_fresh_code(client, user):
    enroll = client.post(f"{API}/auth/mfa/enroll")
    assert enroll.status_code == 200 and set(enroll.json()) == {"secret", "otpauthUrl"}
    secret = enroll.json()["secret"]
    assert enroll.json()["otpauthUrl"].startswith("otpauth://totp/") and "issuer=Aura%20Economics" in enroll.json()["otpauthUrl"]
    bad = client.post(f"{API}/auth/mfa/verify", json={"code": "000000"})
    assert bad.status_code == 400 and error_code(bad) == "invalid_mfa_code" and "code" in bad.json()["error"]["fieldErrors"]
    assert client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now()}).status_code == 204

    client.cookies.clear()
    missing = client.post(f"{API}/auth/login", json=CREDS)
    assert missing.status_code == 401 and error_code(missing) == "mfa_required" and "mfaCode" in missing.json()["error"]["fieldErrors"]
    wrong = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": "000000"})
    assert wrong.status_code == 401 and error_code(wrong) == "invalid_mfa_code"
    # The code that turned MFA on is spent, so replaying it is refused (RFC 6238 section 5.2).
    replay = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": pyotp.TOTP(secret).now()})
    assert replay.status_code == 401 and error_code(replay) == "invalid_mfa_code"
    code = next_code(secret)
    assert client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": code}).status_code == 200
    client.cookies.clear()
    assert error_code(client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": code})) == "invalid_mfa_code"


def test_a_wrong_password_never_reaches_the_code_check(client, user):
    enable_mfa(client)
    client.cookies.clear()
    r = client.post(f"{API}/auth/login", json={**CREDS, "password": "wrong-password-1"})
    assert r.status_code == 401 and error_code(r) == "invalid_credentials"


def test_users_without_mfa_can_send_a_code_and_it_is_ignored(client, user):
    client.cookies.clear()
    assert client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": "123456"}).status_code == 200


def test_the_secret_is_stored_encrypted(client, user, db_session):
    secret = enable_mfa(client)
    stored = db_session.scalar(select(User)).mfa_secret_encrypted
    assert stored and secret not in stored


def test_enrolling_again_cannot_replace_or_switch_off_the_second_factor(client, user, db_session):
    enable_mfa(client)
    before = db_session.scalar(select(User)).mfa_secret_encrypted
    again = client.post(f"{API}/auth/mfa/enroll")
    assert again.status_code == 409 and error_code(again) == "mfa_already_enabled"
    verify = client.post(f"{API}/auth/mfa/verify", json={"code": "123456"})
    assert verify.status_code == 409 and error_code(verify) == "mfa_already_enabled"
    db_session.expire_all()
    user_row = db_session.scalar(select(User))
    assert user_row.mfa_enabled is True and user_row.mfa_secret_encrypted == before


def test_verify_before_enroll_is_refused(client, user):
    r = client.post(f"{API}/auth/mfa/verify", json={"code": "123456"})
    assert r.status_code == 400 and error_code(r) == "mfa_not_enrolled"


def test_mfa_endpoints_need_a_session(client):
    assert client.post(f"{API}/auth/mfa/enroll").status_code == 401
    assert client.post(f"{API}/auth/mfa/verify", json={"code": "123456"}).status_code == 401


def test_turning_mfa_on_signs_out_other_browsers_only(client, app, user):
    other = new_client(app)
    assert other.post(f"{API}/auth/login", json=CREDS).status_code == 200
    enable_mfa(client)
    assert other.get(f"{API}/auth/me").status_code == 401
    assert client.get(f"{API}/auth/me").status_code == 200


def test_wrong_codes_lock_mfa_then_the_lock_expires(client, user, db_session):
    secret = enable_mfa(client)
    client.cookies.clear()
    for _ in range(5):
        assert error_code(client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": "000000"})) == "invalid_mfa_code"
    locked = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": next_code(secret)})
    assert locked.status_code == 429 and error_code(locked) == "too_many_attempts" and int(locked.headers["retry-after"]) > 0
    user_row = db_session.scalar(select(User))
    user_row.mfa_locked_until = utcnow()
    db_session.commit()
    assert client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": next_code(secret)}).status_code == 200


def test_without_an_encryption_key_mfa_is_unavailable_not_broken(client, user, monkeypatch):
    monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", "")
    get_settings.cache_clear()
    r = client.post(f"{API}/auth/mfa/enroll")
    assert r.status_code == 503 and error_code(r) == "mfa_unavailable"
    get_settings.cache_clear()


def test_match_totp_step_allows_one_step_of_drift_and_refuses_used_steps():
    from app.services.mfa import match_totp_step

    secret = pyotp.random_base32()
    totp = pyotp.TOTP(secret)
    now = 1_700_000_000.0
    step = int(now // 30)
    assert match_totp_step(secret, totp.at(now), now=now) == step
    assert match_totp_step(secret, f" {totp.at(now)} ", now=now) == step  # surrounding spaces are fine
    assert match_totp_step(secret, totp.at(now - 30), now=now) == step - 1
    assert match_totp_step(secret, totp.at(now + 30), now=now) == step + 1
    assert match_totp_step(secret, totp.at(now + 60), now=now) is None  # beyond the allowed drift
    assert match_totp_step(secret, totp.at(now), last_step=step, now=now) is None  # already used
    assert match_totp_step(secret, totp.at(now + 30), last_step=step, now=now) == step + 1
    for junk in (None, "", "12345", "1234567", "abcdef"):
        assert match_totp_step(secret, junk, now=now) is None


def test_a_code_claimed_by_a_concurrent_sign_in_is_refused(client, user, db_session, monkeypatch):
    """Two sign-ins racing with one code both pass the in-memory check; only the first may claim its step."""
    enable_mfa(client)
    used = db_session.scalar(select(User)).mfa_last_step
    import app.routers.auth as auth_router

    monkeypatch.setattr(auth_router, "match_totp_step", lambda *args, **kwargs: used)  # as if read before the claim
    client.cookies.clear()
    r = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": "123456"})
    assert r.status_code == 401 and error_code(r) == "invalid_mfa_code"
