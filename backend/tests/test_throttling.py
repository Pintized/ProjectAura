"""Sign-in and registration throttling: 429 too_many_attempts with Retry-After (API contract section 3.1)."""

import pytest

from app.config import get_settings
from tests.conftest import PASSWORD, new_client, register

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


def test_attempts_sent_together_cannot_exceed_the_limit():
    """Check and count are one step, so 50 simultaneous attempts against a limit of 10 let exactly 10 through."""
    import threading

    from app.ratelimit import SlidingWindowLimiter

    limiter, results, start = SlidingWindowLimiter(), [], threading.Barrier(50)

    def attempt():
        start.wait()
        results.append(limiter.acquire("login:1.2.3.4:a@example.com", 10, 900))

    threads = [threading.Thread(target=attempt) for _ in range(50)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert results.count(None) == 10 and all(wait and wait > 0 for wait in results if wait is not None)


def test_expired_keys_are_swept_so_memory_stays_bounded(monkeypatch):
    import app.ratelimit as ratelimit

    clock = [1000.0]
    monkeypatch.setattr(ratelimit.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(ratelimit, "_SWEEP_EVERY", 10)
    limiter = ratelimit.SlidingWindowLimiter()
    for i in range(9):
        limiter.acquire(f"login:ip:user{i}@example.com", 10, window_s=60)
    assert len(limiter) == 9
    clock[0] += 61  # every window has passed
    limiter.acquire("login:ip:new@example.com", 10, window_s=60)  # the 10th attempt triggers a sweep
    assert len(limiter) == 1


def test_release_gives_back_only_the_last_attempt():
    from app.ratelimit import SlidingWindowLimiter

    limiter = SlidingWindowLimiter()
    for _ in range(3):
        limiter.acquire("k", 3, 60)
    assert limiter.acquire("k", 3, 60) is not None
    limiter.release("k")
    assert limiter.acquire("k", 3, 60) is None  # one slot back
    assert limiter.acquire("k", 3, 60) is not None



def test_correct_passwords_do_not_use_up_the_per_ip_limit(client, user, limits):
    limits("LOGIN_MAX_FAILURES_PER_IP", 3)
    for _ in range(5):  # a shared IP (an office, a campus) with people signing in correctly
        client.cookies.clear()
        assert login(client, password=PASSWORD).status_code == 200
    assert login(client).status_code == 401  # a wrong password is still checked, not throttled


def assert_rate_limited(r):
    assert r.status_code == 429, r.text
    assert r.json()["error"]["code"] == "rate_limited"
    assert int(r.headers["retry-after"]) > 0


@pytest.mark.parametrize(
    ("setting", "method", "path", "body"),
    [
        ("ASSISTANT_MAX_PER_USER", "post", "/assistant/messages", {"content": "How much did I spend?"}),
        ("PLAN_MAX_PER_USER", "post", "/insights/plan", None),
        ("REFRESH_MAX_PER_USER", "post", "/accounts/refresh", None),
    ],
)
def test_costly_endpoints_have_a_per_user_limit(limits, linked, app, setting, method, path, body):
    """Each call costs a model or Plaid request, so a signed-in user can't run up the bill."""
    limits(setting, 2)
    call = lambda c: getattr(c, method)(f"{API}{path}", **({"json": body} if body else {}))  # noqa: E731
    for _ in range(2):
        assert call(linked).status_code != 429
    assert_rate_limited(call(linked))

    other = new_client(app)  # the limit is per user, not global
    register(other, email="casey@example.com", name="Casey Lee")
    assert call(other).status_code != 429


def test_asking_without_linked_accounts_does_not_use_the_limit(limits, client, user):
    limits("ASSISTANT_MAX_PER_USER", 1)
    for _ in range(3):  # a fixed reply, no model call
        assert client.post(f"{API}/assistant/messages", json={"content": "Hi"}).status_code == 201
