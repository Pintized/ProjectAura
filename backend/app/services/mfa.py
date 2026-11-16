"""Two-step sign-in with time-based one-time codes (TOTP, RFC 6238; Google Authenticator, Authy, 1Password)."""

import hashlib
import hmac
import re
import secrets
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


# Backup codes: ten one-time codes, shown once when two-step sign-in is turned on (or the codes are replaced).
RECOVERY_CODE_COUNT = 10
_RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o, 1/l/i, so codes are easy to copy from paper
_RECOVERY_LENGTH = 10  # about 49 bits each


def new_recovery_codes() -> list[str]:
    """Codes formatted for reading, e.g. 'k7m2p-x9qtr'."""
    codes = set()
    while len(codes) < RECOVERY_CODE_COUNT:
        raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(_RECOVERY_LENGTH))
        codes.add(f"{raw[:5]}-{raw[5:]}")
    return sorted(codes)


def normalize_recovery_code(code: str | None) -> str | None:
    """The code without spaces, dashes or capitals, or None if it can't be a backup code."""
    if not code:
        return None
    cleaned = re.sub(r"[\s-]", "", code).lower()
    return cleaned if re.fullmatch(rf"[{_RECOVERY_ALPHABET}]{{{_RECOVERY_LENGTH}}}", cleaned) else None


def hash_recovery_code(normalized: str) -> str:
    return hashlib.sha256(normalized.encode()).hexdigest()
