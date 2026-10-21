"""
TOTP-based MFA (Google Authenticator / Authy compatible) using pyotp.
"""
import hmac
import re
import time

import pyotp

from app.config import settings


def generate_mfa_secret() -> str:
    return pyotp.random_base32()


def get_otpauth_url(email: str, secret: str) -> str:
    return pyotp.totp.TOTP(secret).provisioning_uri(name=email, issuer_name=settings.mfa_issuer_name)


def match_totp_step(secret: str, code: str | None, last_step: int | None = None, now: float | None = None) -> int | None:
    """
    Returns the 30-second time step the code belongs to, or None if it doesn't match.

    - Accepts the previous, current, and next step to tolerate clock drift.
    - Rejects any step at or before `last_step`, so a code that was already used
      can't be replayed (RFC 6238 §5.2).
    - Compares in constant time.
    """
    if not code:
        return None
    code = code.strip()
    if not re.fullmatch(r"\d{6}", code):
        return None
    totp = pyotp.TOTP(secret)
    current = int((time.time() if now is None else now) // totp.interval)
    for step in (current - 1, current, current + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(totp.generate_otp(step), code):
            return step
    return None
