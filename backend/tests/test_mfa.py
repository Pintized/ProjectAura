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
    assert client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now(), "password": PASSWORD}).status_code == 200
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
    bad = client.post(f"{API}/auth/mfa/verify", json={"code": "000000", "password": PASSWORD})
    assert bad.status_code == 400 and error_code(bad) == "invalid_mfa_code" and "code" in bad.json()["error"]["fieldErrors"]
    assert client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now(), "password": PASSWORD}).status_code == 200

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
    verify = client.post(f"{API}/auth/mfa/verify", json={"code": "123456", "password": PASSWORD})
    assert verify.status_code == 409 and error_code(verify) == "mfa_already_enabled"
    db_session.expire_all()
    user_row = db_session.scalar(select(User))
    assert user_row.mfa_enabled is True and user_row.mfa_secret_encrypted == before


def test_verify_before_enroll_is_refused(client, user):
    r = client.post(f"{API}/auth/mfa/verify", json={"code": "123456", "password": PASSWORD})
    assert r.status_code == 400 and error_code(r) == "mfa_not_enrolled"


def test_mfa_endpoints_need_a_session(client):
    assert client.post(f"{API}/auth/mfa/enroll").status_code == 401
    assert client.post(f"{API}/auth/mfa/verify", json={"code": "123456", "password": PASSWORD}).status_code == 401
    assert client.post(f"{API}/auth/mfa/disable", json={"code": "123456", "password": PASSWORD}).status_code == 401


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


def test_turning_mfa_on_needs_the_password_not_just_a_session(client, user, db_session):
    secret = client.post(f"{API}/auth/mfa/enroll").json()["secret"]
    r = client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now(), "password": "wrong-password-1"})
    assert r.status_code == 401 and error_code(r) == "invalid_credentials" and "password" in r.json()["error"]["fieldErrors"]
    assert db_session.scalar(select(User)).mfa_enabled is False
    assert client.get(f"{API}/auth/me").status_code == 200  # a wrong password here doesn't sign anyone out


def test_wrong_passwords_when_changing_mfa_are_throttled(client, user, monkeypatch):
    monkeypatch.setenv("LOGIN_MAX_FAILURES", "2")
    get_settings.cache_clear()
    secret = client.post(f"{API}/auth/mfa/enroll").json()["secret"]
    for _ in range(2):
        assert client.post(f"{API}/auth/mfa/verify", json={"code": "000000", "password": "wrong-password-1"}).status_code == 401
    r = client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now(), "password": PASSWORD})
    assert r.status_code == 429 and error_code(r) == "too_many_attempts"
    get_settings.cache_clear()


def test_disable_needs_the_password_and_a_fresh_code(client, app, user, db_session, monkeypatch):
    import types

    import app.services.mfa as mfa_module

    secret = enable_mfa(client)  # spends the current step
    other = new_client(app)
    assert other.post(f"{API}/auth/login", json={**CREDS, "mfaCode": next_code(secret)}).status_code == 200  # the next
    wrong_pw = client.post(f"{API}/auth/mfa/disable", json={"code": "000000", "password": "wrong-password-1"})
    assert wrong_pw.status_code == 401 and error_code(wrong_pw) == "invalid_credentials"
    wrong_code = client.post(f"{API}/auth/mfa/disable", json={"code": "000000", "password": PASSWORD})
    assert wrong_code.status_code == 400 and error_code(wrong_code) == "invalid_mfa_code"
    replay = client.post(f"{API}/auth/mfa/disable", json={"code": next_code(secret), "password": PASSWORD})
    assert replay.status_code == 400 and error_code(replay) == "invalid_mfa_code"  # already used by the other browser

    later = time.time() + 30  # one step on, so a step newer than both used ones is within the allowed drift
    monkeypatch.setattr(mfa_module, "time", types.SimpleNamespace(time=lambda: later))
    fresh = pyotp.TOTP(secret).at(later + 30)
    assert client.post(f"{API}/auth/mfa/disable", json={"code": fresh, "password": PASSWORD}).status_code == 204
    db_session.expire_all()
    row = db_session.scalar(select(User))
    assert row.mfa_enabled is False and row.mfa_secret_encrypted is None
    assert other.get(f"{API}/auth/me").status_code == 401  # other browsers are signed out
    assert client.get(f"{API}/auth/me").status_code == 200
    client.cookies.clear()
    assert client.post(f"{API}/auth/login", json=CREDS).status_code == 200  # no code needed any more
    off = client.post(f"{API}/auth/mfa/disable", json={"code": "123456", "password": PASSWORD})
    assert off.status_code == 400 and error_code(off) == "mfa_not_enrolled"


def test_a_sign_in_still_in_progress_when_mfa_turns_on_gets_no_usable_session(client, app, user, db_session):
    """A password-only sign-in that read the account before MFA was turned on must not end up with a session."""
    from fastapi import Response

    from app.deps import start_session

    stale = db_session.scalar(select(User))  # loaded before MFA is turned on, like a racing sign-in
    db_session.expunge(stale)
    enable_mfa(client)
    response = Response()
    start_session(db_session, response, stale, get_settings())
    db_session.commit()
    token = response.headers["set-cookie"].split(";")[0].split("=", 1)[1]
    racer = new_client(app)
    racer.cookies.set("ae_session", token)
    assert racer.get(f"{API}/auth/me").status_code == 401
    assert client.get(f"{API}/auth/me").status_code == 200  # the browser that turned MFA on stays signed in


def test_codes_checked_together_cannot_exceed_the_attempt_limit(client, user, db_session):
    """In-flight checks have already taken every attempt (count at the limit, no lock yet): the next check is refused."""
    secret = enable_mfa(client)
    row = db_session.scalar(select(User))
    row.mfa_failed_count = 5
    db_session.commit()
    client.cookies.clear()
    r = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": next_code(secret)})  # even the right code
    assert r.status_code == 429 and error_code(r) == "too_many_attempts"
    db_session.expire_all()
    assert db_session.scalar(select(User)).mfa_locked_until is not None


def test_non_ascii_digits_are_a_wrong_code_not_a_crash(client, user):
    enable_mfa(client)
    client.cookies.clear()
    for code in ("１２３４５６", "١٢٣٤٥٦"):
        r = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": code})
        assert r.status_code == 401 and error_code(r) == "invalid_mfa_code"


def test_a_malformed_encryption_key_makes_mfa_unavailable_not_broken(client, user, monkeypatch):
    for bad in ("not-a-fernet-key", "abc,", ","):
        monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", bad)
        get_settings.cache_clear()
        r = client.post(f"{API}/auth/mfa/enroll")
        assert r.status_code == 503 and error_code(r) == "mfa_unavailable", bad
    get_settings.cache_clear()



# ---------------------------------------------------------------- backup codes


def enable_mfa_with_codes(client) -> tuple[str, list[str]]:
    secret = client.post(f"{API}/auth/mfa/enroll").json()["secret"]
    r = client.post(f"{API}/auth/mfa/verify", json={"code": pyotp.TOTP(secret).now(), "password": PASSWORD})
    assert r.status_code == 200, r.text
    return secret, r.json()["recoveryCodes"]


def test_turning_mfa_on_returns_ten_single_use_backup_codes(client, user, db_session):
    from app.models import MfaRecoveryCode

    assert client.get(f"{API}/auth/mfa").json() == {"enabled": False, "recoveryCodesLeft": 0}
    _, codes = enable_mfa_with_codes(client)
    assert len(codes) == len(set(codes)) == 10 and all(len(c) == 11 and c[5] == "-" for c in codes)
    assert client.get(f"{API}/auth/mfa").json() == {"enabled": True, "recoveryCodesLeft": 10}
    stored = [row.code_hash for row in db_session.scalars(select(MfaRecoveryCode))]
    assert len(stored) == 10 and not any(c.replace("-", "") in h for c in codes for h in stored)  # hashes only

    client.cookies.clear()
    typed = f"  {codes[0].upper().replace('-', ' ')} "  # spaces and capitals are forgiven
    assert client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": typed}).status_code == 200
    assert client.get(f"{API}/auth/mfa").json()["recoveryCodesLeft"] == 9
    client.cookies.clear()
    again = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": codes[0]})
    assert again.status_code == 401 and error_code(again) == "invalid_mfa_code"  # each code works once


def test_wrong_backup_codes_count_toward_the_lockout(client, user):
    _, codes = enable_mfa_with_codes(client)
    client.cookies.clear()
    for _ in range(get_settings().mfa_max_failures):
        assert error_code(client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": "aaaaa-bbbbb"})) == "invalid_mfa_code"
    locked = client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": codes[1]})
    assert locked.status_code == 429  # even a real code waits out the lockout


def test_a_backup_code_can_turn_mfa_off_and_the_codes_go_with_it(client, user, db_session):
    from app.models import MfaRecoveryCode

    _, codes = enable_mfa_with_codes(client)
    assert client.post(f"{API}/auth/mfa/disable", json={"code": codes[2], "password": PASSWORD}).status_code == 204
    db_session.expire_all()
    assert db_session.scalars(select(MfaRecoveryCode)).all() == []
    assert client.get(f"{API}/auth/mfa").json() == {"enabled": False, "recoveryCodesLeft": 0}


def test_new_backup_codes_replace_the_old_ones(client, user):
    secret, old = enable_mfa_with_codes(client)
    wrong = client.post(f"{API}/auth/mfa/recovery-codes", json={"code": next_code(secret), "password": "wrong-password-1"})
    assert wrong.status_code == 401
    r = client.post(f"{API}/auth/mfa/recovery-codes", json={"code": next_code(secret), "password": PASSWORD})
    new = r.json()["recoveryCodes"]
    assert r.status_code == 200 and len(new) == 10 and not set(new) & set(old)
    client.cookies.clear()
    assert error_code(client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": old[3]})) == "invalid_mfa_code"
    assert client.post(f"{API}/auth/login", json={**CREDS, "mfaCode": new[0]}).status_code == 200


def test_new_backup_codes_need_mfa_on(client, user):
    r = client.post(f"{API}/auth/mfa/recovery-codes", json={"code": "123456", "password": PASSWORD})
    assert r.status_code == 400 and error_code(r) == "mfa_not_enrolled"
