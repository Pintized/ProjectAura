"""
App entrypoint for the Aura Economics API.

Implements the account part of frontend/docs/API_CONTRACT.md: everything under
/api/v1, camelCase JSON, cookie sessions, the CSRF header check, exact-origin
CORS, and the standard error envelope.
"""
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect

from app import models  # noqa: F401  (registers the models before create_all)
from app.auth.routes import router as auth_router
from app.config import settings
from app.database import Base, engine
from app.errors import install_error_handlers
from app.middleware import CatchUnexpectedErrorsMiddleware, CsrfHeaderMiddleware
from app.profile.routes import router as profile_router


def check_schema(bind=engine) -> None:
    """
    create_all creates missing tables but never adds columns to existing ones.
    An old dev.db would start fine and then fail on every request, so refuse to
    start with a clear message instead.
    """
    inspector = inspect(bind)
    missing = {}
    for name, table in Base.metadata.tables.items():
        if inspector.has_table(name):
            existing = {column["name"] for column in inspector.get_columns(name)}
            gaps = sorted(set(table.columns.keys()) - existing)
            if gaps:
                missing[name] = gaps
    if missing:
        raise RuntimeError(
            f"The database schema is older than the code (missing columns: {missing}). "
            "For local SQLite, delete dev.db and restart. For Postgres, migrate with Alembic."
        )


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Local-dev convenience. Switch to Alembic migrations before this touches a
    # real Postgres database.
    Base.metadata.create_all(bind=engine)
    check_schema()
    yield


app = FastAPI(title="Aura Economics API", version="0.3.0", lifespan=lifespan)

# Middleware runs outermost-last-added. Order, from the outside in:
# CORS -> catch unexpected errors -> CSRF -> routes. So every response, even a
# 403 or a 500, carries CORS headers and the frontend can read its envelope.
app.add_middleware(CsrfHeaderMiddleware)
app.add_middleware(CatchUnexpectedErrorsMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,  # exact origins only (validated in config.py)
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Accept", "X-Requested-With"],
)

install_error_handlers(app)

api = APIRouter(prefix="/api/v1")
api.include_router(auth_router)
api.include_router(profile_router)
app.include_router(api)


@app.get("/health")
def health():
    return {"status": "ok"}
