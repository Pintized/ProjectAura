"""
Password hashing and session-token helpers.

Kept apart from the route handlers so the crypto is easy to unit test and audit.
"""
import hashlib
import secrets

from passlib.context import CryptContext

# bcrypt_sha256 pre-hashes with SHA-256 first, so every character of a long
# password counts (plain bcrypt silently ignores everything past 72 bytes) and
# NUL bytes are safe. Older plain-bcrypt hashes still verify, and are upgraded
# the next time that user signs in (see verify_and_upgrade).
pwd_context = CryptContext(schemes=["bcrypt_sha256", "bcrypt"], deprecated="auto")

# Checking a password against this when the email is unknown keeps sign-in time
# the same for "no such user" and "wrong password", so timing can't reveal which
# emails are registered (§1.9 invalid_credentials).
_DUMMY_HASH = pwd_context.hash("timing-equalizer-not-a-real-password-1")


def hash_password(plain_password: str) -> str:
    return pwd_context.hash(plain_password)


def verify_and_upgrade(plain_password: str, password_hash: str | None) -> tuple[bool, str | None]:
    """
    Returns (matches, new_hash). new_hash is set when the stored hash uses an
    older scheme and should be replaced. Malformed input (e.g. over passlib's
    4096-byte cap) counts as a wrong password, never an error.
    """
    try:
        if password_hash is None:
            pwd_context.verify(plain_password, _DUMMY_HASH)
            return False, None
        return pwd_context.verify_and_update(plain_password, password_hash)
    except (ValueError, TypeError):
        try:
            pwd_context.verify("x", _DUMMY_HASH)  # keep the timing comparable
        except (ValueError, TypeError):
            pass
        return False, None


def new_session_token() -> str:
    """256 bits of randomness, URL-safe. Sent only in the httpOnly cookie."""
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    """Store only this. A leaked sessions table can't be replayed as cookies."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
