"""FastAPI application. All routes live under /api/v1."""

from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.db import Base, get_engine, missing_columns
from app.errors import install_error_handlers
from app.middleware import CsrfHeaderMiddleware
from app.routers import accounts, assistant, auth, budgets, insights, profile, summary, transactions

API_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(_: FastAPI):
    get_settings().validate_for_startup()
    import app.models  # noqa: F401  (registers the tables)

    engine = get_engine()
    Base.metadata.create_all(engine)
    if missing := missing_columns(engine):
        raise RuntimeError(
            f"The database was created by an older version and is missing columns: {', '.join(missing)}. "
            "For a local SQLite database, delete the file and restart; otherwise migrate it."
        )
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Aura Economics API", version="1.0.0", lifespan=lifespan)

    # Middleware added last runs first, so CORS wraps the CSRF check and its 403 still carries CORS headers.
    app.add_middleware(CsrfHeaderMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "Accept", "X-Requested-With"],
        max_age=600,
    )
    install_error_handlers(app)

    api = APIRouter(prefix=API_PREFIX)
    for module in (auth, profile, accounts, transactions, summary, budgets, insights, assistant):
        api.include_router(module.router)

    @api.get("/health", tags=["meta"])
    def health():
        return {"status": "ok"}

    app.include_router(api)
    return app


app = create_app()
