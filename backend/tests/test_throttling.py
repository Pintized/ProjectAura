"""Sign-in and registration throttling: 429 too_many_attempts with Retry-After (API contract section 3.1)."""

import pytest

from app.config import get_settings
from tests.conftest import PASSWORD, register

API = "/api/v1"
EMAIL = "jordan@example.com"


@pytest.fixture
def limits(monkeypatch):
    """Lower a limit for one test, so it doesn't need dozens of password hashes."""

    def set_limit(name: str, value: int) -> None:
        monkeypatch.setenv(name, str(value))
        get_settings.cache_clear()

    yield set_limit
    get_settings.cache_clear()


def login(client, email=EMAIL, password="wrong-password-1", **extra):
    return client.post(f"{API}/auth/login", json={"email": email, "password": password, **extra})


def assert_throttled(r):
    assert r.status_code == 429
    assert r.json()["error"]["code"] == "too_many_attempts"
    assert int(r.headers["retry-after"]) > 0


def test_wrong_passwords_are_throttled_per_email_and_a_success_resets_the_count(client, user):
    client.cookies.clear()
    for _ in range(9):
        assert login(client).status_code == 401
    assert login(client, password=PASSWORD).status_code == 200  # the right password resets the count
    client.cookies.clear()
    for _ in range(10):
        assert login(client).status_code == 401
    assert_throttled(login(client, password=PASSWORD))  # over the limit, even the right password waits


def test_unknown_and_known_emails_are_throttled_identically(client, user):
    client.cookies.clear()
    for email in (EMAIL, "nobody@example.com"):
        codes = [login(client, email=email).status_code for _ in range(11)]
        assert codes == [401] * 10 + [429]


def test_the_per_email_limit_ignores_letter_case(client, user):
    client.cookies.clear()
    for i in range(10):
        assert login(client, email=EMAIL.upper() if i % 2 else EMAIL).status_code == 401
    assert_throttled(login(client, email="Jordan@Example.com", password=PASSWORD))


def test_wrong_passwords_are_also_throttled_per_ip_across_emails(client, limits):
    limits("LOGIN_MAX_FAILURES_PER_IP", 3)
    for i in range(3):
        assert login(client, email=f"person{i}@example.com").status_code == 401
    assert_throttled(login(client, email="someone-new@example.com"))


def test_registration_is_throttled_per_ip(client, limits):
    limits("REGISTER_MAX_PER_IP", 3)
    for i in range(3):
        client.cookies.clear()
        assert register(client, email=f"user{i}@example.com").status_code == 201
    assert_throttled(register(client, email="one-too-many@example.com"))


def test_a_throttled_response_is_readable_cross_origin(client, user):
    client.cookies.clear()
    for _ in range(10):
        login(client)
    r = client.post(f"{API}/auth/login", json={"email": EMAIL, "password": PASSWORD}, headers={"Origin": "http://localhost:5173"})
    assert_throttled(r)
    assert r.headers["access-control-allow-origin"] == "http://localhost:5173"
