from tests.conftest import PASSWORD, new_client, register

API = "/api/v1"


def test_profile_requires_a_session(client):
    for method, path in (("patch", "/me"), ("delete", "/me"), ("get", "/me/preferences"), ("patch", "/me/preferences")):
        r = getattr(client, method)(f"{API}{path}")
        assert r.status_code == 401, (method, path)
        assert r.json()["error"]["code"] == "unauthorized"


def test_onboarding_answers_and_state_are_saved(client, user):
    r = client.patch(
        f"{API}/me",
        json={"riskTolerance": "moderate", "goals": ["emergency_fund", "invest_more", "emergency_fund"], "monthlyIncomeCents": 520000, "onboardingComplete": True},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["riskTolerance"] == "moderate" and body["monthlyIncomeCents"] == 520000 and body["onboardingComplete"] is True
    assert body["goals"] == ["emergency_fund", "invest_more"]  # duplicates dropped, order kept
    assert client.get(f"{API}/auth/me").json() == body


def test_patch_only_changes_the_fields_sent(client, user):
    client.patch(f"{API}/me", json={"riskTolerance": "aggressive", "monthlyIncomeCents": 100})
    r = client.patch(f"{API}/me", json={"displayName": "  Sam  "})
    assert r.json()["displayName"] == "Sam"
    assert r.json()["riskTolerance"] == "aggressive" and r.json()["monthlyIncomeCents"] == 100


def test_monthly_income_can_be_cleared_with_null_but_other_fields_cannot(client, user):
    client.patch(f"{API}/me", json={"monthlyIncomeCents": 100})
    assert client.patch(f"{API}/me", json={"monthlyIncomeCents": None}).json()["monthlyIncomeCents"] is None
    for field in ("displayName", "riskTolerance", "goals", "onboardingComplete"):
        r = client.patch(f"{API}/me", json={field: None})
        assert r.status_code == 422 and field in r.json()["error"]["fieldErrors"], field


def test_profile_validation_errors_name_the_camel_case_field(client, user):
    cases = {
        "displayName": "",
        "riskTolerance": "reckless",
        "goals": ["win_lottery"],
        "monthlyIncomeCents": -1,
        "onboardingComplete": "yes",
    }
    for field, value in cases.items():
        r = client.patch(f"{API}/me", json={field: value})
        assert r.status_code == 422, field
        assert r.json()["error"]["code"] == "validation_error"
        assert field in r.json()["error"]["fieldErrors"], field
    assert client.patch(f"{API}/me", json={"monthlyIncomeCents": 12.5}).status_code == 422  # money is whole cents
    too_many = ["emergency_fund", "pay_off_debt", "save_for_home", "retirement", "invest_more", "reduce_spending", "travel", "education", "travel"]
    assert client.patch(f"{API}/me", json={"goals": too_many}).status_code == 422


def test_cannot_change_email_or_id_through_profile(client, user):
    r = client.patch(f"{API}/me", json={"email": "evil@example.com", "id": "usr_other", "passwordHash": "x"})
    assert r.status_code == 422  # unknown keys are refused (contract section 1.2), not silently ignored
    assert set(r.json()["error"]["fieldErrors"]) == {"email", "id", "passwordHash"}
    me = client.get(f"{API}/auth/me").json()
    assert me["email"] == user["email"] and me["id"] == user["id"]


def test_preferences_defaults_and_partial_update(client, user):
    assert client.get(f"{API}/me/preferences").json() == {"budgetAlertsEnabled": True, "aiUsesProfile": True, "refreshCadence": "daily"}
    r = client.patch(f"{API}/me/preferences", json={"aiUsesProfile": False})
    assert r.status_code == 200
    assert r.json() == {"budgetAlertsEnabled": True, "aiUsesProfile": False, "refreshCadence": "daily"}  # the full object comes back
    assert client.patch(f"{API}/me/preferences", json={"refreshCadence": "manual", "budgetAlertsEnabled": False}).json() == {
        "budgetAlertsEnabled": False, "aiUsesProfile": False, "refreshCadence": "manual",
    }  # fmt: skip
    assert client.get(f"{API}/me/preferences").json()["refreshCadence"] == "manual"


def test_preferences_validation(client, user):
    for body in ({"refreshCadence": "hourly"}, {"aiUsesProfile": "no"}, {"budgetAlertsEnabled": None}):
        r = client.patch(f"{API}/me/preferences", json=body)
        assert r.status_code == 422, body
        assert r.json()["error"]["code"] == "validation_error"


def test_preferences_and_profile_are_per_user(client, app, user):
    client.patch(f"{API}/me/preferences", json={"aiUsesProfile": False})
    client.patch(f"{API}/me", json={"riskTolerance": "aggressive"})
    other = new_client(app)
    register(other, email="sam@example.com", name="Sam")
    assert other.get(f"{API}/me/preferences").json()["aiUsesProfile"] is True
    assert other.get(f"{API}/auth/me").json()["riskTolerance"] is None


def test_delete_account_ends_session_and_blocks_old_credentials(client, app, user):
    r = client.delete(f"{API}/me")
    assert r.status_code == 204 and r.content == b""
    assert client.get(f"{API}/auth/me").status_code == 401
    login = new_client(app).post(f"{API}/auth/login", json={"email": user["email"], "password": PASSWORD})
    assert login.status_code == 401 and login.json()["error"]["code"] == "invalid_credentials"
    # the email is free to register again, as a brand-new user
    again = register(new_client(app), email=user["email"])
    assert again.status_code == 201 and again.json()["id"] != user["id"]
