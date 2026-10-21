"""
Centralized app configuration, loaded from environment variables / .env.

Nothing sensitive is hardcoded here — everything comes from the environment
so secrets never end up committed to source control.
"""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    database_url: str = "sqlite:///./dev.db"

    jwt_secret_key: str = "dev-only-insecure-secret-change-me"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 7

    mfa_issuer_name: str = "BankApp"


settings = Settings()
