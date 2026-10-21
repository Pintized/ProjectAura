"""Cross-cutting rules: CSRF (§1.7), CORS (§1.8), error envelope (§1.9)."""
from fastapi.testclient import TestClient

from app.main import app


def test_state_changing_requests_without_the_csrf_header_are_rejected():
    with TestClient(app, base_url="https://testserver") as bare:  # no X-Requested-With
        r = bare.post("/api/v1/auth/register", json={"displayName": "X", "email": "x@aurateam.io", "password": "Password1234"})
        assert r.status_code == 403
        assert r.json()["error"]["code"] == "csrf_failed"
        wrong = bare.post("/api/v1/auth/logout", headers={"X-Requested-With": "XMLHttpRequest"})
        assert wrong.status_code == 403
        # Reads don't need the header.
        assert bare.get("/api/v1/auth/me").status_code == 401


def test_cors_allows_only_the_exact_frontend_origin_with_credentials():
    with TestClient(app, base_url="https://testserver") as c:
        preflight = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-requested-with"}
        ok = c.options("/api/v1/auth/login", headers={"Origin": "http://localhost:5173", **preflight})
        assert ok.status_code == 200
        assert ok.headers["access-control-allow-origin"] == "http://localhost:5173"
        assert ok.headers["access-control-allow-credentials"] == "true"
        assert "x-requested-with" in ok.headers["access-control-allow-headers"].lower()

        evil = c.options("/api/v1/auth/login", headers={"Origin": "https://evil.example", **preflight})
        assert "access-control-allow-origin" not in evil.headers


def test_unknown_routes_and_bad_json_use_the_error_envelope(client):
    r = client.get("/api/v1/nope")
    assert r.status_code == 404 and r.json() == {"error": {"code": "not_found", "message": "Not found."}}
    bad = client.post("/api/v1/auth/login", content="{not json", headers={"Content-Type": "application/json"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "validation_error"


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
