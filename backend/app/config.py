"""
Centralized app configuration, loaded from environment variables / .env.

Nothing sensitive is hardcoded here. Everything comes from the environment,
so secrets never end up in source control.
"""
from urllib.parse import urlsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # extra="ignore": an older .env that still has JWT_* keys keeps working.
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    database_url: str = "sqlite:///./dev.db"

    # Session cookie (frontend/docs/API_CONTRACT.md §1.6). The value is an opaque
    # random token; only its SHA-256 hash is stored in the database.
    session_cookie_name: str = "ae_session"
    session_expire_days: int = 7
    # Keep True everywhere you can. Browsers accept Secure cookies on http://localhost.
    cookie_secure: bool = True

    # CORS (§1.8): EXACT frontend origins, comma-separated. Never "*".
    frontend_origins: str = "http://localhost:5173"

    # CSRF (§1.7): every POST/PATCH/PUT/DELETE must carry this header value.
    csrf_header_value: str = "aura-economics"

    mfa_issuer_name: str = "Aura Economics"

    # Allow reserved test domains like "@example.test" (local development only).
    allow_test_email_domains: bool = False

    # Brute-force protection (in-memory, per server process).
    login_max_failures: int = 10          # wrong passwords per (IP, email) per window
    login_max_failures_per_ip: int = 50   # wrong passwords per IP per window, any email
    login_window_seconds: int = 15 * 60
    register_max_per_ip: int = 20         # registrations per IP per hour
    register_window_seconds: int = 60 * 60
    mfa_max_failures: int = 5             # wrong MFA codes before a lockout
    mfa_lockout_seconds: int = 15 * 60

    @field_validator("frontend_origins")
    @classmethod
    def _exact_origins_only(cls, value: str) -> str:
        """
        §1.8: CORS must name exact origins. A wildcard with credentials would let
        any site call the API as the user and defeat the CSRF header check.
        """
        for origin in (o.strip() for o in value.split(",")):
            if not origin:
                continue
            parts = urlsplit(origin)
            if (
                "*" in origin
                or origin == "null"
                or parts.scheme not in ("http", "https")
                or not parts.hostname
                or parts.path not in ("", "/")
                or parts.query
                or parts.fragment
                or parts.username
            ):
                raise ValueError(f"FRONTEND_ORIGINS must list exact origins like http://localhost:5173 (got {origin!r})")
        return value

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip().rstrip("/") for origin in self.frontend_origins.split(",") if origin.strip()]


settings = Settings()
