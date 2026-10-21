"""CSRF header, CORS, and the error envelope."""

from fastapi.testclient import TestClient

API = "/api/v1"
ORIGIN = "http://localhost:5173"


def test_state_changing_requests_need_the_csrf_header(app):
    bare = TestClient(app, base_url="http://localhost")  # no X-Requested-With
    body = {"displayName": "A", "email": "a@example.com", "password": "correct-horse-9"}
    for method, path in (("post", "/auth/register"), ("post", "/auth/logout"), ("patch", "/me"), ("delete", "/me")):
        r = getattr(bare, method)(f"{API}{path}", json=body) if method != "delete" else bare.delete(f"{API}{path}")
        assert r.status_code == 403, (method, path)
        assert r.json()["error"]["code"] == "csrf_failed"
    wrong = TestClient(app, base_url="http://localhost", headers={"X-Requested-With": "XMLHttpRequest"})
    assert wrong.post(f"{API}/auth/register", json=body).status_code == 403


def test_csrf_check_runs_before_authentication_and_does_not_block_reads(app):
    bare = TestClient(app, base_url="http://localhost")
    assert bare.delete(f"{API}/budgets/x").json()["error"]["code"] == "csrf_failed"  # 403, not 401
    assert bare.get(f"{API}/auth/me").status_code == 401  # reads don't need the header


def test_cors_preflight_allows_the_frontend_origin_with_credentials(client):
    r = client.options(
        f"{API}/auth/login",
        headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-requested-with"},
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == ORIGIN  # exact origin, never *
    assert r.headers["access-control-allow-credentials"] == "true"
    allowed = {m.strip() for m in r.headers["access-control-allow-methods"].split(",")}
    assert {"GET", "POST", "PATCH", "DELETE"} <= allowed
    headers = r.headers["access-control-allow-headers"].lower()
    assert "x-requested-with" in headers and "content-type" in headers


def test_cors_rejects_unknown_origins(client):
    r = client.options(
        f"{API}/auth/login",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-requested-with"},
    )
    assert r.status_code == 400
    assert "access-control-allow-origin" not in r.headers


def test_actual_responses_carry_cors_headers_including_errors(client):
    ok = client.get(f"{API}/auth/me", headers={"Origin": ORIGIN})
    assert ok.status_code == 401
    assert ok.headers["access-control-allow-origin"] == ORIGIN and ok.headers["access-control-allow-credentials"] == "true"
    blocked = TestClient(client.app, base_url="http://localhost").post(f"{API}/auth/logout", headers={"Origin": ORIGIN})
    assert blocked.status_code == 403 and blocked.headers["access-control-allow-origin"] == ORIGIN


def test_wildcard_cors_origin_is_refused_at_startup(monkeypatch):
    import pytest

    from app.config import Settings

    with pytest.raises(RuntimeError):
        Settings(cors_origins="*").validate_for_startup()
    monkeypatch.setenv("APP_ENV", "production")
    with pytest.raises(RuntimeError):
        Settings(token_encryption_key=None).validate_for_startup()
    with pytest.raises(RuntimeError):
        Settings(cookie_secure=False, token_encryption_key="x").validate_for_startup()


def test_unknown_routes_and_methods_use_the_envelope(client):
    r = client.get(f"{API}/nope")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    r = client.put(f"{API}/auth/me")
    assert r.status_code in (403, 405) and "error" in r.json()


def test_malformed_json_is_a_validation_error_not_a_crash(client):
    r = client.post(f"{API}/auth/login", content=b"{not json", headers={"Content-Type": "application/json"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
