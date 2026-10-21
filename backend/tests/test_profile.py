"""Profile and preferences: frontend/docs/API_CONTRACT.md §3.2, §4.2 (Scope FR19/FR20, DATA-USER)."""
from app.database import SessionLocal
from app.models import AuthSession, Preferences, User
from tests.conftest import PASSWORD, register

DEFAULT_PREFS = {"budgetAlertsEnabled": True, "aiUsesProfile": True, "refreshCadence": "daily"}


def test_onboarding_patch_updates_only_sent_fields(client):
    register(client)
    r = client.patch(
        "/api/v1/me",
        json={"riskTolerance": "moderate", "goals": ["emergency_fund", "invest_more"], "monthlyIncomeCents": 450000, "onboardingComplete": True},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["riskTolerance"] == "moderate"
    assert body["goals"] == ["emergency_fund", "invest_more"]
    assert body["monthlyIncomeCents"] == 450000 and body["onboardingComplete"] is True
    assert body["displayName"] == "Taylor Test"  # untouched

    r = client.patch("/api/v1/me", json={"displayName": "Taylor T."})
    assert r.json()["displayName"] == "Taylor T." and r.json()["riskTolerance"] == "moderate"
    # Income can be cleared with an explicit null.
    assert client.patch("/api/v1/me", json={"monthlyIncomeCents": None}).json()["monthlyIncomeCents"] is None


def test_profile_validation_errors_use_camel_case_fields(client):
    register(client)
    cases = [
        ({"riskTolerance": "yolo"}, "riskTolerance"),
        ({"goals": ["buy_a_boat"]}, "goals"),
        ({"monthlyIncomeCents": -1}, "monthlyIncomeCents"),
        ({"monthlyIncomeCents": 12.5}, "monthlyIncomeCents"),
        ({"displayName": ""}, "displayName"),
        ({"onboardingComplete": None}, "onboardingComplete"),
    ]
    for body, field in cases:
        r = client.patch("/api/v1/me", json=body)
        assert r.status_code == 422, body
        assert field in r.json()["error"]["fieldErrors"], (body, r.json())


def test_delete_account_removes_everything_and_ends_the_session(client):
    register(client)
    r = client.delete("/api/v1/me")
    assert r.status_code == 204
    assert client.get("/api/v1/auth/me").status_code == 401
    relogin = client.post("/api/v1/auth/login", json={"email": "taylor@aurateam.io", "password": PASSWORD})
    assert relogin.status_code == 401 and relogin.json()["error"]["code"] == "invalid_credentials"
    with SessionLocal() as db:
        assert db.query(User).count() == 0
        assert db.query(AuthSession).count() == 0
        assert db.query(Preferences).count() == 0


def test_preferences_defaults_and_partial_update_returns_full_object(client):
    register(client)
    assert client.get("/api/v1/me/preferences").json() == DEFAULT_PREFS
    r = client.patch("/api/v1/me/preferences", json={"refreshCadence": "manual"})
    assert r.status_code == 200
    assert r.json() == {**DEFAULT_PREFS, "refreshCadence": "manual"}
    bad = client.patch("/api/v1/me/preferences", json={"refreshCadence": "hourly"})
    assert bad.status_code == 422 and "refreshCadence" in bad.json()["error"]["fieldErrors"]


def test_profile_routes_require_a_session(client):
    for method, path in [("patch", "/api/v1/me"), ("delete", "/api/v1/me"), ("get", "/api/v1/me/preferences"), ("patch", "/api/v1/me/preferences")]:
        r = getattr(client, method)(path, **({"json": {}} if method == "patch" else {}))
        assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized", (method, path)
