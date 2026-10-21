"""Two-step sign-in with time-based one-time codes (TOTP, RFC 6238; Google Authenticator, Authy, 1Password)."""

import hmac
import re
import time

import pyotp


def new_totp_secret() -> str:
    return pyotp.random_base32()


def otpauth_url(email: str, secret: str, issuer: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=issuer)


def match_totp_step(secret: str, code: str | None, last_step: int | None = None, now: float | None = None) -> int | None:
    """The 30-second time step the code belongs to, or None if it doesn't match.

    Accepts the previous, current, and next step to tolerate clock drift. Refuses any step at or before
    `last_step`, so a code that was already used can't be replayed (RFC 6238 section 5.2). Compares in
    constant time.
    """
    if not code:
        return None
    code = code.strip()
    if not re.fullmatch(r"[0-9]{6}", code):  # ASCII digits only: other digits can't match, and compare_digest needs ASCII
        return None
    totp = pyotp.TOTP(secret)
    current = int((time.time() if now is None else now) // totp.interval)
    for step in (current - 1, current, current + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(totp.generate_otp(step), code):
            return step
    return None
