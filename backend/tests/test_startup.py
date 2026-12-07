"""Startup refuses a database created by an older version instead of failing on every request."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import db as app_db
from app.main import create_app


def test_a_database_missing_new_columns_stops_startup_with_a_clear_message(tmp_path):
    engine = app_db.init_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with engine.begin() as conn:  # the users table as an older version created it
        conn.execute(text("CREATE TABLE users (id VARCHAR(40) PRIMARY KEY, email VARCHAR(320))"))
    assert "users.mfa_enabled" in app_db.missing_columns(engine)
    with pytest.raises(RuntimeError, match="missing columns: .*users.mfa_enabled"):
        with TestClient(create_app()):
            pass
    engine.dispose()


def test_a_fresh_database_starts(tmp_path):
    engine = app_db.init_engine(f"sqlite:///{tmp_path / 'new.db'}")
    with TestClient(create_app()) as client:
        assert client.get("/api/v1/health").json() == {"status": "ok"}
    assert app_db.missing_columns(engine) == []
    engine.dispose()


def test_a_malformed_encryption_key_stops_startup(monkeypatch):
    from app.config import Settings

    with pytest.raises(RuntimeError, match="not a valid Fernet key"):
        Settings(token_encryption_key="change-me-please").validate_for_startup()
    Settings(token_encryption_key=None).validate_for_startup()  # unset is fine in development



@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("postgres://u:p@host/db?sslmode=require", "postgresql+psycopg://u:p@host/db?sslmode=require"),
        ("postgresql://u:p@host/db", "postgresql+psycopg://u:p@host/db"),
        ("postgresql+psycopg://u:p@host/db", "postgresql+psycopg://u:p@host/db"),
        ("sqlite:///./aura_economics.db", "sqlite:///./aura_economics.db"),
    ],
)
def test_hosted_postgres_urls_use_the_installed_psycopg_driver(given, expected):
    from app.config import Settings

    assert Settings(database_url=given).database_url == expected


def test_tests_ignore_a_local_env_file(tmp_path, monkeypatch):
    """A developer's backend/.env (SMTP, Plaid, database) must never leak into the test settings."""
    from app.config import Settings

    (tmp_path / ".env").write_text("SMTP_HOST=smtp.example.com\nPLAID_ENV=production\n")
    monkeypatch.chdir(tmp_path)
    settings = Settings()
    assert settings.smtp_host is None
    assert settings.plaid_env == "sandbox"
