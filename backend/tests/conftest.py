import os

# Must be set before the app is imported: settings are read once.
os.environ.update(
    {
        "APP_ENV": "development",
        "DATABASE_URL": "sqlite://",
        "COOKIE_SECURE": "false",  # the test client talks plain http
        "CORS_ORIGINS": "http://localhost:5173",
        "PLAID_CLIENT_ID": "",
        "PLAID_SECRET": "",
        "ANTHROPIC_API_KEY": "",
        "LLM_API_KEY_FILE": os.devnull,  # an always-empty key file: tests never pick up a real LLM_API/APIKey.txt
        "POST_LINK_REFRESH_DELAY_SECONDS": "-1",  # the follow-up refresh is switched on only by the tests that cover it
        # Usage limits are covered in test_throttling.py; elsewhere they would only get in the way of repeated calls.
        "ASSISTANT_MAX_PER_USER": "1000",
        "PLAN_MAX_PER_USER": "1000",
        "REFRESH_MAX_PER_USER": "1000",
    }
)

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

os.environ["TOKEN_ENCRYPTION_KEY"] = Fernet.generate_key().decode()

from app import db as app_db  # noqa: E402
from app.config import Settings, get_settings  # noqa: E402

# Tests never read a developer's backend/.env: settings come only from the environment above. Otherwise a local
# SMTP_HOST, Plaid key or DATABASE_URL could make tests fail, or make them send real email or call real services.
Settings.model_config["env_file"] = None
from app.deps import get_llm  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import Base  # noqa: E402
from app.ratelimit import limiter  # noqa: E402
from app.services.plaid_client import get_plaid  # noqa: E402
from tests.fakes import FakeLLM, FakePlaid  # noqa: E402

CSRF = {"X-Requested-With": "aura-economics"}
PASSWORD = "correct-horse-9"


@pytest.fixture
def plaid() -> FakePlaid:
    return FakePlaid()


@pytest.fixture
def llm() -> FakeLLM:
    return FakeLLM()


@pytest.fixture
def app(plaid, llm):
    get_settings.cache_clear()
    limiter.clear()  # throttling counters are per process; every test starts with none
    engine = app_db.init_engine("sqlite://")
    Base.metadata.create_all(engine)
    application = create_app()
    application.dependency_overrides[get_plaid] = lambda: plaid
    application.dependency_overrides[get_llm] = lambda: llm
    yield application
    engine.dispose()


@pytest.fixture
def client(app) -> TestClient:
    return TestClient(app, base_url="http://localhost", headers=CSRF)


@pytest.fixture
def db_session():
    with app_db.session_factory()() as session:
        yield session


def register(client: TestClient, email="jordan@example.com", name="Jordan Rivera", password=PASSWORD):
    return client.post("/api/v1/auth/register", json={"displayName": name, "email": email, "password": password})


def new_client(app) -> TestClient:
    """A second, independent browser (own cookie jar) against the same app."""
    return TestClient(app, base_url="http://localhost", headers=CSRF)


@pytest.fixture
def user(client):
    """A registered, signed-in user."""
    response = register(client)
    assert response.status_code == 201
    return response.json()


@pytest.fixture
def linked(client, user):
    """The signed-in user with both fake institutions linked."""
    for inst, name in (("ins_bank", "First Fake Bank"), ("ins_broker", "Fake Brokerage")):
        r = client.post("/api/v1/link/exchange", json={"publicToken": f"public-sandbox-{inst}", "institutionId": inst, "institutionName": name})
        assert r.status_code == 201, r.text
    return client
