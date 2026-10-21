"""Every error the browser can get is the contract's envelope with a contract code, and carries CORS headers."""

from fastapi.testclient import TestClient

from app.deps import current_user

API = "/api/v1"
ORIGIN = {"Origin": "http://localhost:5173"}


def assert_readable_error(r, status: int, code: str):
    assert r.status_code == status
    assert r.json()["error"]["code"] == code
    assert r.headers["access-control-allow-origin"] == "http://localhost:5173"  # so the browser can read it


def test_an_unexpected_error_is_a_500_envelope_with_cors_headers(app, client):
    def boom():
        raise RuntimeError("database exploded")

    app.dependency_overrides[current_user] = boom
    r = client.get(f"{API}/auth/me", headers=ORIGIN)
    assert_readable_error(r, 500, "internal_error")
    assert r.json() == {"error": {"code": "internal_error", "message": "Something went wrong on our side. Please try again."}}
    assert "exploded" not in r.text  # details go to the log only


def test_a_405_keeps_its_allow_header(client):
    r = client.put(f"{API}/auth/me", headers=ORIGIN)
    assert_readable_error(r, 405, "method_not_allowed")
    assert "GET" in r.headers["allow"]


def test_bodies_must_be_json(client):
    r = client.post(f"{API}/auth/login", content=b"email=a@example.com", headers={**ORIGIN, "Content-Type": "text/plain"})
    assert_readable_error(r, 415, "unsupported_media_type")
    r = client.post(f"{API}/auth/login", content=b'{"email": "a@example.com"}', headers={**ORIGIN, "Content-Type": ""})
    assert_readable_error(r, 415, "unsupported_media_type")
    ok = client.post(f"{API}/auth/login", content=b'{"email":"a@example.com","password":"x"}',
                     headers={"Content-Type": "application/json; charset=utf-8"})  # fmt: skip
    assert ok.status_code == 401  # parameters on the media type are fine


def test_bodies_without_content_are_not_checked(client, user):
    assert client.post(f"{API}/auth/logout").status_code == 204  # no body, no Content-Type needed


def test_oversized_bodies_are_refused(client):
    big = b'{"email": "a@example.com", "password": "' + b"x" * 70_000 + b'"}'
    r = client.post(f"{API}/auth/login", content=big, headers={**ORIGIN, "Content-Type": "application/json"})
    assert_readable_error(r, 413, "payload_too_large")

    def chunks():  # no Content-Length: the size is counted while reading
        yield b'{"email": "a@example.com", "password": "'
        for _ in range(80):
            yield b"x" * 1_000
        yield b'"}'

    r = client.post(f"{API}/auth/login", content=chunks(), headers={**ORIGIN, "Content-Type": "application/json"})
    assert_readable_error(r, 413, "payload_too_large")


def test_invalid_json_is_a_plain_validation_error(client):
    r = client.post(f"{API}/auth/login", content=b"{not json", headers={**ORIGIN, "Content-Type": "application/json"})
    assert_readable_error(r, 422, "validation_error")
    assert r.json()["error"] == {"code": "validation_error", "message": "The request body isn't valid JSON."}


def test_the_frontend_only_http_error_code_is_never_sent(client):
    for r in (client.put(f"{API}/auth/me"), client.get(f"{API}/nope"), client.post(f"{API}/auth/login", content=b"x", headers={"Content-Type": "text/plain"})):
        assert r.json()["error"]["code"] != "http_error"


def test_the_csrf_403_also_carries_cors_headers(app):
    bare = TestClient(app, base_url="http://localhost")  # no X-Requested-With
    assert_readable_error(bare.post(f"{API}/auth/logout", headers=ORIGIN), 403, "csrf_failed")
