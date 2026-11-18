"""Database migrations (backend/migrations, app/migrate.py)."""

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from fastapi.testclient import TestClient
from sqlalchemy import inspect, text

import app.models  # noqa: F401  (registers the tables)
from app import db as app_db
from app.config import get_settings
from app.db import Base
from app.main import create_app
from app.migrate import BASELINE, alembic_config, current_revision, head_revision, prepare_database


@pytest.fixture
def engine(tmp_path):
    engine = app_db.init_engine(f"sqlite:///{tmp_path / 'aura.db'}")
    yield engine
    engine.dispose()


def schema_differences(engine) -> list:
    with engine.connect() as connection:
        context = MigrationContext.configure(connection, opts={"compare_type": True})
        return compare_metadata(context, Base.metadata)


def test_the_migrations_create_exactly_what_the_models_define(engine):
    """If this fails, a model changed without a migration. From backend/, run
    `alembic revision --autogenerate -m "what changed"`, check the new file, and commit it."""
    prepare_database(engine)
    assert schema_differences(engine) == []
    assert current_revision(engine) == head_revision()


def test_the_server_runs_migrations_when_it_starts(engine):
    with TestClient(create_app()) as client:
        assert client.get("/api/v1/health").json() == {"status": "ok"}
    assert current_revision(engine) == head_revision()
    assert "users" in inspect(engine).get_table_names()


def test_running_them_again_changes_nothing(engine):
    prepare_database(engine)
    prepare_database(engine)
    assert current_revision(engine) == head_revision() and schema_differences(engine) == []


def test_every_migration_can_be_undone_and_redone(engine):
    prepare_database(engine)
    with engine.begin() as connection:
        command.downgrade(alembic_config(connection), "base")
    assert set(inspect(engine).get_table_names()) <= {"alembic_version"}
    with engine.begin() as connection:
        command.upgrade(alembic_config(connection), "head")
    assert schema_differences(engine) == []


def test_a_database_made_before_migrations_keeps_its_data(engine):
    """Databases created straight from the models (before migrations existed) are adopted: missing tables are added,
    the database is marked as being at the first migration, and nothing in it is lost."""
    Base.metadata.create_all(engine)
    with engine.begin() as connection:  # as an older version left it: no backup-code or reset-link tables yet
        connection.execute(text("DROP TABLE mfa_recovery_codes"))
        connection.execute(text("DROP TABLE password_reset_tokens"))
        connection.execute(text(
            "INSERT INTO users (id, email, display_name, password_hash, created_at, onboarding_complete, goals, mfa_enabled, "
            "mfa_failed_count, session_epoch) VALUES ('usr_old', 'old@example.com', 'Old', 'x', '2026-10-01 00:00:00', 1, '[]', 0, 0, 0)"
        ))  # fmt: skip
    assert "alembic_version" not in inspect(engine).get_table_names()

    prepare_database(engine)

    assert current_revision(engine) == head_revision()
    assert {"mfa_recovery_codes", "password_reset_tokens"} <= set(inspect(engine).get_table_names())
    with engine.connect() as connection:
        assert connection.execute(text("SELECT email FROM users")).scalar_one() == "old@example.com"
    assert schema_differences(engine) == []


def test_a_database_missing_columns_still_stops_with_a_clear_message(engine):
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE users (id VARCHAR(40) PRIMARY KEY, email VARCHAR(320))"))
    with pytest.raises(RuntimeError, match="missing columns: .*users.mfa_enabled"):
        prepare_database(engine)
    assert "alembic_version" not in inspect(engine).get_table_names()  # not marked as migrated


def test_with_auto_migrate_off_the_server_only_checks(engine, monkeypatch):
    monkeypatch.setenv("DB_AUTO_MIGRATE", "false")
    get_settings.cache_clear()
    try:
        with pytest.raises(RuntimeError, match="alembic upgrade head"):
            with TestClient(create_app()):
                pass
        assert "users" not in inspect(engine).get_table_names()  # nothing was changed
        with engine.begin() as connection:
            command.upgrade(alembic_config(connection), "head")  # what a deploy step would run
        with TestClient(create_app()) as client:
            assert client.get("/api/v1/health").status_code == 200
    finally:
        get_settings.cache_clear()


def test_the_baseline_is_the_first_migration():
    from alembic.script import ScriptDirectory

    script = ScriptDirectory.from_config(alembic_config())
    assert script.get_revision(BASELINE).down_revision is None
