"""
TOTP-based MFA (Google Authenticator / Authy compatible) using pyotp.
"""
import pyotp

from app.config import settings


def generate_mfa_secret() -> str:
    return pyotp.random_base32()


def get_otpauth_url(email: str, secret: str) -> str:
    return pyotp.totp.TOTP(secret).provisioning_uri(
        name=email, issuer_name=settings.mfa_issuer_name
    )


def verify_totp_code(secret: str, code: str) -> bool:
    totp = pyotp.TOTP(secret)
    # valid_window=1 tolerates minor clock drift (accepts the previous/next 30s step)
    return totp.verify(code, valid_window=1)
