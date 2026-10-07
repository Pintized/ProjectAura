"""
App entrypoint. Creates tables on startup for local dev convenience —
swap to Alembic migrations before this touches a real Postgres instance
(see backend-build-plan.md Phase 1 note).
"""
from fastapi import FastAPI

from app.auth.routes import router as auth_router
from app.database import Base, engine
from app import models  # noqa: F401  (ensures models are registered before create_all)

app = FastAPI(title="Bank App API", version="0.1.0")

app.include_router(auth_router)


@app.on_event("startup")
def on_startup():
    Base.metadata.create_all(bind=engine)


@app.get("/health")
def health():
    return {"status": "ok"}
