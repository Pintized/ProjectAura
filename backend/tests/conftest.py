"""
Test setup: a throwaway SQLite database, rebuilt before every test. Settings are
read at import time, so the environment is set before importing the app.
"""
import os
import tempfile

_DB_PATH = os.path.join(tempfile.mkdtemp(prefix="aura-economics-tests-"), "test.db")
# Pin EVERY setting: real environment variables beat .env, so a developer's local
# backend/.env can't change how the tests behave.
os.environ.update(
    {
        "DATABASE_URL": f"sqlite:///{_DB_PATH}",
        "COOKIE_SECURE": "true",
        "FRONTEND_ORIGINS": "http://localhost:5173",
        "ALLOW_TEST_EMAIL_DOMAINS": "false",
        "SESSION_COOKIE_NAME": "ae_session",
        "SESSION_EXPIRE_DAYS": "7",
        "CSRF_HEADER_VALUE": "aura-economics",
        "MFA_ISSUER_NAME": "Aura Economics",
        "LOGIN_MAX_FAILURES": "10",
        "LOGIN_MAX_FAILURES_PER_IP": "50",
        "REGISTER_MAX_PER_IP": "20",
        "MFA_MAX_FAILURES": "5",
    }
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import Base, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.ratelimit import limiter  # noqa: E402

CSRF = {"X-Requested-With": "aura-economics"}
PASSWORD = "Password1234"


@pytest.fixture(autouse=True)
def fresh_db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    limiter.clear()
    yield


@pytest.fixture
def client():
    # https base URL: the session cookie is Secure, and the test client (like a
    # browser) only sends Secure cookies over https.
    with TestClient(app, base_url="https://testserver", headers=CSRF) as c:
        yield c


def register(client, email="taylor@aurateam.io", password=PASSWORD, display_name="Taylor Test"):
    return client.post("/api/v1/auth/register", json={"displayName": display_name, "email": email, "password": password})
