"""Request bodies follow the contract's input rules (section 1.2) and the frontend's form rules (section 3.1-3.2)."""

import json

from sqlalchemy import select

from app.models import User
from tests.conftest import PASSWORD, new_client, register

API = "/api/v1"


def post_json(client, path: str, body: dict):
    """Posts JSON the way a browser's JSON.stringify does: lone surrogates are sent as \\uXXXX escapes."""
    return client.post(f"{API}{path}", content=json.dumps(body), headers={"Content-Type": "application/json"})


def field_errors(r) -> dict:
    assert r.status_code == 422, r.text
    return r.json()["error"]["fieldErrors"]


def test_unknown_and_snake_case_keys_are_refused(client, user):
    body = {"displayName": "B", "email": "b@example.com", "password": PASSWORD, "isAdmin": True}
    assert "isAdmin" in field_errors(client.post(f"{API}/auth/register", json=body))
    assert "display_name" in field_errors(client.patch(f"{API}/me", json={"display_name": "Snake"}))
    assert "monthlyIncome" in field_errors(client.patch(f"{API}/me", json={"monthlyIncome": 5000}))  # a typo'd key
    assert "ai_uses_profile" in field_errors(client.patch(f"{API}/me/preferences", json={"ai_uses_profile": False}))
    assert client.get(f"{API}/auth/me").json()["displayName"] == "Jordan Rivera"  # nothing was applied


def test_wrong_types_are_refused(client, user):
    assert "budgetAlertsEnabled" in field_errors(client.patch(f"{API}/me/preferences", json={"budgetAlertsEnabled": "true"}))
    assert "monthlyIncomeCents" in field_errors(client.patch(f"{API}/me", json={"monthlyIncomeCents": True}))
    assert "displayName" in field_errors(client.patch(f"{API}/me", json={"displayName": 42}))


def test_monthly_income_is_capped_with_the_frontend_message(client, user):
    assert client.patch(f"{API}/me", json={"monthlyIncomeCents": 100_000_000}).status_code == 200
    assert field_errors(client.patch(f"{API}/me", json={"monthlyIncomeCents": 100_000_001})) == {
        "monthlyIncomeCents": ["That looks too high for one month. Check for extra zeros."]}  # fmt: skip
    assert "monthlyIncomeCents" in field_errors(client.patch(f"{API}/me", json={"monthlyIncomeCents": 10**20}))


def test_display_names_use_the_frontend_wording(client, user):
    assert field_errors(client.patch(f"{API}/me", json={"displayName": "   "})) == {"displayName": ["Enter your name"]}
    assert field_errors(client.patch(f"{API}/me", json={"displayName": "x" * 61})) == {"displayName": ["Use 60 characters or fewer"]}
    assert client.patch(f"{API}/me", json={"displayName": "  Jordan  "}).json()["displayName"] == "Jordan"


def test_emails_are_stored_as_ascii_so_the_frontend_can_always_parse_them(client, app, db_session):
    r = register(client, email="Taylor@Bücher.example")
    assert r.status_code == 201 and r.json()["email"] == "taylor@xn--bcher-kva.example"
    other = new_client(app)
    assert register(other, email="taylor@xn--bcher-kva.example").json()["error"]["code"] == "email_taken"  # same account
    assert field_errors(register(new_client(app), email="josé@example.com")) == {"email": ["Enter a valid email address"]}
    assert field_errors(register(new_client(app), email="nope")) == {"email": ["Enter a valid email address"]}
    client.cookies.clear()
    login = client.post(f"{API}/auth/login", json={"email": "TAYLOR@bücher.example", "password": PASSWORD})
    assert login.status_code == 200  # the Unicode spelling finds the same account
    assert db_session.scalar(select(User.email)) == "taylor@xn--bcher-kva.example"


def test_login_never_422s_for_odd_emails_or_overlong_passwords(client, user):
    client.cookies.clear()
    for body in (
        {"email": "not-an-email", "password": "whatever-123"},
        {"email": "demo@auraeconomics.test", "password": "whatever-123"},  # the mock's demo address
        {"email": "josé@example.com", "password": "whatever-123"},
        {"email": "jordan@example.com", "password": "x" * 5_000},
        {"email": "jordan@example.com", "password": "abcdefghi1\ud800"},
    ):
        r = post_json(client, "/auth/login", body)
        assert r.status_code == 401 and r.json()["error"]["code"] == "invalid_credentials", body
    assert client.post(f"{API}/auth/login", json={"email": "", "password": "x"}).status_code == 422  # empty is a form error


def test_passwords_follow_the_frontend_rule_exactly(client):
    for password, message in (
        ("abcdefghi\u0661", "Include at least one number"),  # an Arabic-Indic digit is not a number to the frontend
        ("abcdefghi1\ud800", "Use letters, numbers, spaces and symbols only"),  # a lone surrogate
    ):
        r = post_json(client, "/auth/register", {"displayName": "A", "email": "b@example.com", "password": password})
        assert field_errors(r) == {"password": [message]}, password
