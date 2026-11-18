"""Bringing the database schema up to date with Alembic migrations (backend/migrations).

The server calls `prepare_database` at startup. It handles three kinds of database:

- **Empty:** every migration runs, creating all tables.
- **Already migrated:** any newer migrations run; usually there are none.
- **Made before migrations existed** (tables created directly from the models, no `alembic_version` table): missing
  tables are added, and if no columns are missing the database is marked as being at the first migration
  (`BASELINE`), then upgraded from there. A database with missing columns can't be matched to any migration, so
  startup stops with the same clear message as before.

With DB_AUTO_MIGRATE=false (several server processes sharing one database), the server only checks that the
database is up to date and asks for `alembic upgrade head` otherwise.
"""

from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import inspect
from sqlalchemy.engine import Engine

from app.db import Base, missing_columns

BACKEND_DIR = Path(__file__).resolve().parent.parent
BASELINE = "0001"  # the first migration: the schema as it was when migrations were introduced
VERSION_TABLE = "alembic_version"


def alembic_config(connection=None) -> Config:
    """The Alembic configuration from backend/alembic.ini, optionally running on an existing connection."""
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    if connection is not None:
        config.attributes["connection"] = connection
    return config


def head_revision() -> str | None:
    return ScriptDirectory.from_config(alembic_config()).get_current_head()


def current_revision(engine: Engine) -> str | None:
    with engine.connect() as connection:
        return MigrationContext.configure(connection).get_current_revision()


def _adopt_unversioned_database(engine: Engine) -> None:
    """A database created from the models before migrations existed: add missing tables, then mark it as being at
    the baseline, so the migrations after it apply normally."""
    import app.models  # noqa: F401  (registers the tables)

    Base.metadata.create_all(engine)  # only creates tables that don't exist; never changes existing ones
    if missing := missing_columns(engine):
        raise RuntimeError(
            f"The database was created by an older version and is missing columns: {', '.join(missing)}. "
            "For a local SQLite database, delete the file and restart; otherwise add the columns by hand and restart."
        )
    with engine.begin() as connection:
        command.stamp(alembic_config(connection), BASELINE)


def prepare_database(engine: Engine, *, auto_migrate: bool = True) -> None:
    tables = set(inspect(engine).get_table_names())
    if auto_migrate:
        if tables - {VERSION_TABLE} and VERSION_TABLE not in tables:
            _adopt_unversioned_database(engine)
        with engine.begin() as connection:
            command.upgrade(alembic_config(connection), "head")
        return
    current, head = current_revision(engine), head_revision()
    if current != head:
        raise RuntimeError(
            f"The database schema is at {current or 'no migration'}, but this version needs {head}. "
            "Run `alembic upgrade head` from backend/ (or set DB_AUTO_MIGRATE=true) and restart."
        )
