"""Alembic environment: how migrations connect to the database and compare it with the models.

Used two ways:
- From the command line in backend/ (`alembic upgrade head`, `alembic revision --autogenerate -m "..."`), which
  connects to DATABASE_URL from the settings.
- From app.migrate when the server starts, which passes in its own connection.
"""

from logging.config import fileConfig

from alembic import context

import app.models  # noqa: F401  (registers every table on Base.metadata)
from app.config import get_settings
from app.db import Base, UTCDateTime, make_engine

config = context.config
embedded = "connection" in config.attributes  # called by app.migrate, not the alembic command

# Only the command line sets up logging from alembic.ini; inside the server, the app's logging stays as it is.
if config.config_file_name is not None and not embedded:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def render_item(type_, obj, autogen_context):
    """Write the app's UTC datetime column as a plain DateTime, so migration files never import app code that may
    change later. UTCDateTime only converts values in Python; the stored column type is DateTime either way."""
    if type_ == "type" and isinstance(obj, UTCDateTime):
        return "sa.DateTime()"
    return False


def configure(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        render_item=render_item,
        render_as_batch=connection.dialect.name == "sqlite",  # SQLite can only change a table by copying it
        compare_type=True,
    )


def run_offline() -> None:
    """`alembic upgrade head --sql`: print the SQL instead of running it."""
    context.configure(
        url=get_settings().database_url,
        target_metadata=target_metadata,
        render_item=render_item,
        literal_binds=True,
        render_as_batch=get_settings().database_url.startswith("sqlite"),
    )
    with context.begin_transaction():
        context.run_migrations()


def run_online() -> None:
    if embedded:
        configure(config.attributes["connection"])
        with context.begin_transaction():
            context.run_migrations()
        return
    engine = make_engine(get_settings().database_url)
    try:
        with engine.connect() as connection:
            configure(connection)
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()


if context.is_offline_mode():
    run_offline()
else:
    run_online()
