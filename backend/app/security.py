"""Password hashing, session tokens, and encryption of third-party access tokens."""

import hashlib
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.config import get_settings

_hasher = PasswordHasher()  # argon2id with the library's recommended parameters


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


# Verified against when the email is unknown, so login takes about the same time either way.
_DUMMY_HASH = _hasher.hash("not-a-real-password")


def burn_password_check(password: str) -> None:
    verify_password(password, _DUMMY_HASH)


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def session_id_for(token: str) -> str:
    """Only a hash of the cookie value is stored, so a leaked database cannot be replayed as sessions."""
    return hashlib.sha256(token.encode()).hexdigest()


class ConfigError(RuntimeError):
    pass


def _fernet() -> MultiFernet:
    raw = get_settings().token_encryption_key
    if not raw:
        raise ConfigError("TOKEN_ENCRYPTION_KEY is not set; bank access tokens cannot be stored.")
    try:
        return MultiFernet([Fernet(k.strip().encode()) for k in raw.split(",") if k.strip()])
    except (ValueError, TypeError) as exc:  # a malformed key (binascii.Error is a ValueError) or no key at all
        raise ConfigError("TOKEN_ENCRYPTION_KEY is not a valid Fernet key or comma-separated list of keys.") from exc


def encrypt_secret(plain: str) -> str:
    return _fernet().encrypt(plain.encode()).decode()


def decrypt_secret(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken as exc:
        raise ConfigError("Stored token could not be decrypted with the configured key(s).") from exc
