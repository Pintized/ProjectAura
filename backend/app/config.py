"""Settings, read from the environment (or a local .env file)."""

from functools import lru_cache

from llm_api.config import DEFAULT_EFFORT, DEFAULT_MODEL, DEFAULT_TIMEOUT_SECONDS, EFFORT_LEVELS
from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict
from typing import Annotated


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "development"
    database_url: str = "sqlite:///./aura_economics.db"
    # Run pending migrations when the server starts. Turn off when several server processes share one database: then
    # run `alembic upgrade head` once per deploy, and the server only checks that the database is up to date.
    db_auto_migrate: bool = True
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173"]

    cookie_secure: bool = True
    cookie_name: str = "ae_session"
    session_idle_hours: int = 24
    session_max_days: int = 14

    token_encryption_key: str | None = None

    plaid_client_id: str | None = None
    plaid_secret: str | None = None
    plaid_env: str = "sandbox"
    plaid_products: Annotated[list[str], NoDecode] = ["transactions"]
    plaid_optional_products: Annotated[list[str], NoDecode] = ["investments"]
    plaid_timeout_seconds: float = 15
    # Seconds to wait before the extra refresh that picks up history Plaid delivers after linking. Negative disables it.
    post_link_refresh_delay_seconds: float = 15

    # Sign-in throttling (in memory, per server process). Over a limit: 429 too_many_attempts with Retry-After.
    login_max_failures: int = 10  # wrong passwords per (IP, email) per window
    login_max_failures_per_ip: int = 50  # wrong passwords per IP per window, any email
    login_window_seconds: int = 15 * 60
    register_max_per_ip: int = 20  # registrations per IP per window
    register_window_seconds: int = 60 * 60

    # Per-user limits on the endpoints that cost money (model calls, Plaid calls). Over a limit: 429 rate_limited.
    assistant_max_per_user: int = 30  # Ask AI questions per user per window
    plan_max_per_user: int = 5  # plan generations per user per window
    refresh_max_per_user: int = 10  # manual account refreshes per user per window
    usage_window_seconds: int = 60 * 60

    # Two-step sign-in (TOTP). Secrets are encrypted with TOKEN_ENCRYPTION_KEY, like bank tokens.
    mfa_issuer_name: str = "Aura Economics"  # the account name authenticator apps show
    mfa_max_failures: int = 5  # wrong codes at sign-in before a lockout
    mfa_lockout_seconds: int = 15 * 60

    # Password reset by emailed link.
    frontend_base_url: str = "http://localhost:5173"  # where the link in the email points
    password_reset_minutes: int = 30  # how long a link works
    forgot_max_per_email: int = 3  # reset emails per address per window
    forgot_max_per_ip: int = 20  # reset requests per IP per window
    forgot_window_seconds: int = 60 * 60
    # Outgoing email. With no SMTP_HOST, development servers write the email (and its link) to the server log instead.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "Aura Economics <no-reply@localhost>"
    smtp_starttls: bool = True

    # Language model (LLM_API/README.md). The key comes from ANTHROPIC_API_KEY (or LLM_API_KEY_FILE); never commit it.
    anthropic_api_key: str | None = None
    llm_api_key_file: str | None = None  # read the key from this file instead (and only from it)
    llm_model: str = DEFAULT_MODEL
    llm_effort: str = DEFAULT_EFFORT
    llm_timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS

    @field_validator("cors_origins", "plaid_products", "plaid_optional_products", mode="before")
    @classmethod
    def _split_csv(cls, value):
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        return value

    @field_validator("database_url", mode="after")
    @classmethod
    def _postgres_driver(cls, value: str) -> str:
        """Hosts such as Neon, Render and Supabase hand out `postgres://` or `postgresql://` URLs. SQLAlchemy reads
        those as the psycopg2 driver, which isn't installed, so point them at psycopg (version 3) instead."""
        for prefix in ("postgres://", "postgresql://"):
            if value.startswith(prefix):
                return "postgresql+psycopg://" + value[len(prefix):]
        return value

    @field_validator("plaid_env", mode="before")
    @classmethod
    def _plaid_env(cls, value):
        value = str(value).strip().lower()
        if value not in ("sandbox", "production"):  # Plaid's old "development" environment no longer exists
            raise ValueError("PLAID_ENV must be sandbox or production")
        return value

    @field_validator("llm_effort", mode="before")
    @classmethod
    def _llm_effort(cls, value):
        value = str(value).strip().lower()
        if value not in EFFORT_LEVELS:
            raise ValueError(f"LLM_EFFORT must be one of: {', '.join(EFFORT_LEVELS)}")
        return value

    @field_validator(
        "token_encryption_key", "plaid_client_id", "plaid_secret", "anthropic_api_key", "llm_api_key_file",
        "smtp_host", "smtp_username", "smtp_password", mode="after",
    )  # fmt: skip
    @classmethod
    def _blank_is_none(cls, value):
        return value or None

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() == "production"

    @property
    def plaid_configured(self) -> bool:
        return bool(self.plaid_client_id and self.plaid_secret)

    def validate_for_startup(self) -> None:
        """Refuse to run a process that would send credentials to every origin or store secrets unsafely."""
        if self.token_encryption_key:
            from cryptography.fernet import Fernet

            try:
                for key in [k.strip() for k in self.token_encryption_key.split(",") if k.strip()] or [""]:
                    Fernet(key.encode())
            except (ValueError, TypeError):
                raise RuntimeError(
                    "TOKEN_ENCRYPTION_KEY is not a valid Fernet key. Generate one with: "
                    'python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"'
                ) from None
        if self.plaid_configured and not self.token_encryption_key:
            raise RuntimeError(
                "PLAID_CLIENT_ID and PLAID_SECRET are set, but TOKEN_ENCRYPTION_KEY is not, so linked banks couldn't be "
                "stored. Generate a key with: "
                'python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"'
            )
        if "*" in self.cors_origins:
            raise RuntimeError("CORS_ORIGINS must list exact origins; a wildcard cannot be combined with credentials.")
        if self.is_production:
            if not self.cookie_secure:
                raise RuntimeError("COOKIE_SECURE must be true in production.")
            if not self.token_encryption_key:
                raise RuntimeError("TOKEN_ENCRYPTION_KEY is required in production.")


@lru_cache
def get_settings() -> Settings:
    return Settings()
