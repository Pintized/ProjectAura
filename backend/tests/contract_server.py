"""Runs the real API over HTTP with the test doubles for Plaid and the model, for the contract check.

    python -m tests.contract_server            # listens on 127.0.0.1:8765
    node --experimental-strip-types contract/check.mts

This file is a development tool. The fault switch below exists only here, never in the application.
"""

import os
import tempfile

from cryptography.fernet import Fernet

os.environ.setdefault("DATABASE_URL", f"sqlite:///{tempfile.gettempdir()}/aura_economics_contract.db")
os.environ["COOKIE_SECURE"] = "false"
os.environ["CORS_ORIGINS"] = "http://localhost:5173"
os.environ["POST_LINK_REFRESH_DELAY_SECONDS"] = "-1"  # no background refresh while the check runs its outage scenarios
os.environ["TOKEN_ENCRYPTION_KEY"] = Fernet.generate_key().decode()

import uvicorn  # noqa: E402
from fastapi import APIRouter  # noqa: E402

from app.main import create_app  # noqa: E402
from app.services.llm import get_llm  # noqa: E402
from app.services.plaid_client import get_plaid  # noqa: E402
from tests.fakes import FakeLLM, FakePlaid  # noqa: E402

plaid, llm = FakePlaid(), FakeLLM()
app = create_app()
app.dependency_overrides[get_plaid] = lambda: plaid
app.dependency_overrides[get_llm] = lambda: llm

faults = APIRouter()


@faults.post("/__test/faults")
def set_faults(body: dict):
    plaid.down = bool(body.get("plaidDown", False))
    llm.available = not bool(body.get("llmDown", False))
    llm._tips_down_until = 0
    return {"ok": True}


app.include_router(faults)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning")
