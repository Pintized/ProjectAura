import json

from sqlalchemy import func, select

from llm_api import MODEL_LABEL

from app.models import FinancialPlan
from app.services.finance import add_months, today
from tests.conftest import new_client, register
from tests.helpers import add_txn, make_account

API = "/api/v1"
DISCLAIMER = "This is an AI-generated educational summary, not licensed financial advice."
PLAN_KEYS = {"id", "generatedAt", "dataAsOf", "model", "promptVersion", "summary", "healthLabel", "patterns", "steps", "savingsGoal", "spendingAdjustment", "investmentComment", "disclaimer"}


def uid_of(client):
    return client.get(f"{API}/auth/me").json()["id"]


def seed_known_user(client, db, credit_owed=0):
    """Income $5,000/month; housing $1,500, groceries $300, dining $300 a month; $1,000 in savings."""
    uid = uid_of(client)
    chk = make_account(db, uid, "checking", 300000)
    make_account(db, uid, "savings", 100000)
    if credit_owed:
        make_account(db, uid, "credit", credit_owed)
    for ago in (5, 35, 65):
        add_txn(db, uid, chk.id, ago, 500000, "income")
        add_txn(db, uid, chk.id, ago, -150000, "housing")
        add_txn(db, uid, chk.id, ago, -30000, "groceries")
        add_txn(db, uid, chk.id, ago, -30000, "dining")
    return uid


def plan_count(db):
    return db.scalar(select(func.count()).select_from(FinancialPlan))


def prompts(llm):
    return " ".join(c["system"] + " " + " ".join(m["content"] for m in c["messages"]) for c in llm.calls)


# ------------------------------------------------------------------ availability and ordering


def test_no_plan_yet_is_404(client, user):
    r = client.get(f"{API}/insights/plan")
    assert r.status_code == 404
    assert r.json()["error"] == {"code": "not_found", "message": "No plan has been generated yet."}


def test_plan_requires_auth(client):
    assert client.get(f"{API}/insights/plan").status_code == 401
    assert client.post(f"{API}/insights/plan").status_code == 401


def test_generating_without_accounts_is_409_and_calls_nothing(client, user, llm):
    r = client.post(f"{API}/insights/plan")
    assert r.status_code == 409 and r.json()["error"]["code"] == "no_accounts"
    assert llm.calls == []


def test_switched_off_model_is_503_before_the_accounts_check(client, user, llm):
    llm.enabled = False  # contract order: 503 llm_unavailable, then 409 no_accounts
    r = client.post(f"{API}/insights/plan")
    assert r.status_code == 503 and r.json()["error"]["code"] == "llm_unavailable"


# ------------------------------------------------------------------ the plan itself


def test_plan_has_every_required_part(linked, llm):
    r = linked.post(f"{API}/insights/plan")
    assert r.status_code == 201
    p = r.json()
    assert set(p) == PLAN_KEYS
    assert p["disclaimer"] == DISCLAIMER
    assert (p["model"], p["promptVersion"]) == (MODEL_LABEL, "plan-v1")  # a neutral label, never the model id
    assert p["generatedAt"].endswith("Z") and p["dataAsOf"].endswith("Z")
    assert p["healthLabel"] in {"needs_attention", "on_track", "strong"}
    assert set(p["savingsGoal"]) == {"title", "targetCents", "currentCents", "monthlyContributionCents", "targetDate", "rationale"}  # SC-03
    assert set(p["spendingAdjustment"]) == {"category", "currentMonthlyCents", "suggestedMonthlyCents", "rationale"}
    assert set(p["investmentComment"]) == {"riskTolerance", "text"} and p["investmentComment"]["text"]
    assert [s["priority"] for s in p["steps"]] == list(range(1, len(p["steps"]) + 1))  # numbered 1..n
    assert len({s["id"] for s in p["steps"]}) == len(p["steps"]) and p["steps"]
    for s in p["steps"]:
        assert set(s) == {"id", "priority", "title", "detail", "area"} and s["area"] in {"savings", "spending", "investing", "debt"}
    for pat in p["patterns"]:
        assert set(pat) == {"id", "text", "trend", "category"} and pat["trend"] in {"up", "down", "flat"}
    assert len(p["patterns"]) <= 4
    assert len(p["savingsGoal"]["targetDate"]) == 10  # a date, not a timestamp
    for key in ("targetCents", "currentCents", "monthlyContributionCents"):
        assert isinstance(p["savingsGoal"][key], int)


def test_get_returns_the_same_plan_and_regenerating_replaces_it(linked, db_session):
    first = linked.post(f"{API}/insights/plan").json()
    assert linked.get(f"{API}/insights/plan").json() == first
    second = linked.post(f"{API}/insights/plan").json()
    assert second["id"] != first["id"]
    assert linked.get(f"{API}/insights/plan").json()["id"] == second["id"]
    assert plan_count(db_session) == 1  # the new plan replaces the old one


def test_numbers_are_computed_by_the_server_from_the_data(client, user, db_session):
    seed_known_user(client, db_session)
    p = client.post(f"{API}/insights/plan").json()
    sg, sa = p["savingsGoal"], p["spendingAdjustment"]
    # essentials are $1,800 a month, so three months is $5,400; $1,000 is saved; the gap of $4,400 is closed over about a year
    assert (sg["targetCents"], sg["currentCents"], sg["monthlyContributionCents"]) == (540000, 100000, 37000)
    assert sg["title"] == "3-month emergency fund"
    expected_date = add_months(today(), 12)
    assert sg["targetDate"] == expected_date.isoformat()
    assert (sa["category"], sa["currentMonthlyCents"], sa["suggestedMonthlyCents"]) == ("dining", 30000, 25500)  # 15% off $300
    assert p["healthLabel"] == "strong"  # keeps 58% of income
    assert "$5,000" in p["summary"] and "$2,100" in p["summary"]
    assert [s["area"] for s in p["steps"]] == ["savings", "spending"]


def test_health_label_follows_the_savings_rate(client, user, db_session):
    uid = uid_of(client)
    chk = make_account(db_session, uid, "checking", 1000)
    add_txn(db_session, uid, chk.id, 5, 300000, "income")
    add_txn(db_session, uid, chk.id, 5, -295000, "housing")  # keeps under 2%
    assert client.post(f"{API}/insights/plan").json()["healthLabel"] == "needs_attention"
    add_txn(db_session, uid, chk.id, 6, 300000, "income")  # 600k in, 295k out over three months: ~51%
    assert client.post(f"{API}/insights/plan").json()["healthLabel"] == "strong"


def test_a_credit_balance_adds_a_debt_step(client, user, db_session):
    seed_known_user(client, db_session, credit_owed=84213)
    steps = client.post(f"{API}/insights/plan").json()["steps"]
    debt = [s for s in steps if s["area"] == "debt"]
    assert len(debt) == 1 and "$842" in debt[0]["detail"]


def test_the_models_wording_is_used_but_the_numbers_stay_the_servers(client, user, db_session, llm):
    seed_known_user(client, db_session)

    def reply(prompt):
        draft = json.loads(prompt.split("PLAN_SKELETON:", 1)[1].split("\n", 1)[0])["draft"]
        return json.dumps({
            "summary": "A plain summary: you keep roughly 58% of your $5,000 a month.",
            "patterns": [{"text": t} for t in draft["patterns"]],
            "steps": [{"title": "Custom title", "detail": s["detail"]} for s in draft["steps"]],
            "savingsRationale": "Because it covers three months of essentials.",
            "adjustmentRationale": draft["adjustmentRationale"],
            "investmentText": draft["investmentText"],
        })  # fmt: skip

    llm.plan_override = reply
    p = client.post(f"{API}/insights/plan").json()
    assert p["summary"].startswith("A plain summary") and p["steps"][0]["title"] == "Custom title"
    assert p["savingsGoal"]["targetCents"] == 540000  # unchanged by anything the model wrote
    assert p["savingsGoal"]["rationale"] == "Because it covers three months of essentials."


# ------------------------------------------------------------------ profile use (FR-LLM-001, FR19)


def test_profile_reaches_the_model_only_when_allowed(client, user, db_session, llm):
    seed_known_user(client, db_session)
    client.patch(f"{API}/me", json={"riskTolerance": "aggressive", "goals": ["retirement"], "monthlyIncomeCents": 800000})
    on = client.post(f"{API}/insights/plan").json()
    sent_on = prompts(llm)
    assert "aggressive" in sent_on and "retirement" in sent_on and "8000" in sent_on
    assert on["investmentComment"]["riskTolerance"] == "aggressive"
    assert "You told us you take home about $8,000" in on["summary"]

    llm.calls.clear()
    client.patch(f"{API}/me/preferences", json={"aiUsesProfile": False})
    off = client.post(f"{API}/insights/plan").json()
    sent_off = prompts(llm)
    for private in ("aggressive", "retirement", "riskTolerance", "selfReportedMonthlyIncome", "8000", '"goals"', '"profile"'):
        assert private not in sent_off, private
    assert off["investmentComment"]["riskTolerance"] is None
    assert "You told us" not in off["summary"] and "$5,000" in off["summary"]  # income is estimated from deposits instead


def test_goals_reorder_the_steps_only_when_the_profile_is_used(client, user, db_session):
    seed_known_user(client, db_session)
    default = [s["area"] for s in client.post(f"{API}/insights/plan").json()["steps"]]
    assert default == ["savings", "spending"]
    client.patch(f"{API}/me", json={"goals": ["reduce_spending"]})
    assert [s["area"] for s in client.post(f"{API}/insights/plan").json()["steps"]] == ["spending", "savings"]
    client.patch(f"{API}/me/preferences", json={"aiUsesProfile": False})
    assert [s["area"] for s in client.post(f"{API}/insights/plan").json()["steps"]] == default


# ------------------------------------------------------------------ masking (FR-LLM-001)


def test_the_model_never_receives_identifying_account_details(linked, db_session, llm):
    me = linked.get(f"{API}/auth/me").json()
    linked.post(f"{API}/insights/plan")
    linked.post(f"{API}/assistant/messages", json={"content": "Where does my money go?"})
    sent = prompts(llm)
    assert llm.calls
    accounts = linked.get(f"{API}/accounts").json()["items"]
    txn_ids = [t["id"] for t in linked.get(f"{API}/transactions", params={"pageSize": 100}).json()["items"]]
    private = [me["email"], me["id"], "Rivera", "Everyday Checking", "Rainy Day Savings", "Rewards Card", "Brokerage", "First Fake Bank", "Fake Brokerage",
               "4821", "0001", "0002", "7777", "p_chk", "p_crd", "access-sandbox", "ins_bank", *[a["id"] for a in accounts], *txn_ids[:20]]  # fmt: skip
    for secret in private:
        assert secret not in sent, secret
    assert "Fresh Market" in sent or "Taco Place" in sent  # merchant names are shared (contract 6.1)... without any account details
    assert '"firstName": "Jordan"' in llm.calls[-1]["system"]  # the first name is for the chat greeting only
    assert "firstName" not in llm.calls[0]["system"]


def test_digit_runs_in_descriptions_are_scrubbed_from_what_the_model_sees(client, user, db_session, llm):
    uid = uid_of(client)
    chk = make_account(db_session, uid, "checking", 1000)
    add_txn(db_session, uid, chk.id, 1, -5000, "shopping", "ONLINE PMT 123456789012 REF 99", None)
    client.post(f"{API}/insights/plan")
    assert "123456789012" not in prompts(llm)


# ------------------------------------------------------------------ failure keeps existing data (UC-LLM-01 alt 3a)


def test_model_failure_is_503_and_keeps_the_previous_plan(linked, db_session, llm):
    before = linked.post(f"{API}/insights/plan").json()
    llm.available = False
    r = linked.post(f"{API}/insights/plan")
    assert r.status_code == 503 and r.json()["error"]["code"] == "llm_unavailable"
    assert linked.get(f"{API}/insights/plan").json() == before  # untouched
    assert plan_count(db_session) == 1


def test_model_failure_with_no_previous_plan_creates_nothing(linked, db_session, llm):
    llm.available = False
    assert linked.post(f"{API}/insights/plan").status_code == 503
    assert linked.get(f"{API}/insights/plan").status_code == 404 and plan_count(db_session) == 0


def test_unusable_model_output_is_rejected_and_keeps_the_previous_plan(linked, db_session, llm):
    before = linked.post(f"{API}/insights/plan").json()
    good = llm.plan_override
    bad_outputs = {
        "not json": lambda p: "Sorry, I can't do that.",
        "wrong step count": lambda p: json.dumps({"summary": "s", "patterns": [], "steps": [], "savingsRationale": "a", "adjustmentRationale": "b", "investmentText": "c"}),
        "invented figure": lambda p: _with_summary(p, "You will have $999,999 by spring."),
        "promised action": lambda p: _with_summary(p, "Aura Economics will transfer your savings each month."),
        "empty text": lambda p: _with_summary(p, "   "),
    }
    for name, override in bad_outputs.items():
        llm.calls.clear()
        llm.plan_override = override
        r = linked.post(f"{API}/insights/plan")
        assert r.status_code == 503 and r.json()["error"]["code"] == "llm_unavailable", name
        assert len(llm.calls) == 2, name  # one retry, then give up
        assert linked.get(f"{API}/insights/plan").json() == before, name
    llm.plan_override = good


def _with_summary(prompt, summary):
    draft = json.loads(prompt.split("PLAN_SKELETON:", 1)[1].split("\n", 1)[0])["draft"]
    return json.dumps({
        "summary": summary, "patterns": [{"text": t} for t in draft["patterns"]],
        "steps": [{"title": s["title"], "detail": s["detail"]} for s in draft["steps"]],
        "savingsRationale": draft["savingsRationale"], "adjustmentRationale": draft["adjustmentRationale"], "investmentText": draft["investmentText"],
    })  # fmt: skip


def test_one_bad_reply_is_retried_with_the_reason(linked, llm):
    attempts = {"n": 0}

    def flaky(prompt):
        attempts["n"] += 1
        return "oops" if attempts["n"] == 1 else _with_summary(prompt, "Fine now.")

    llm.plan_override = flaky
    r = linked.post(f"{API}/insights/plan")
    assert r.status_code == 201 and r.json()["summary"] == "Fine now."
    assert "rejected" in llm.calls[1]["user"]


def test_the_api_key_and_model_calls_stay_on_the_server(linked, llm):
    r = linked.post(f"{API}/insights/plan")
    assert "api" not in r.text.lower().replace("apikey", "") or "key" not in r.text.lower()
    assert "sk-ant" not in r.text and "ANTHROPIC" not in r.text


def test_plans_are_private_to_each_user(linked, app):
    mine = linked.post(f"{API}/insights/plan").json()
    other = new_client(app)
    register(other, email="sam@example.com", name="Sam")
    assert other.get(f"{API}/insights/plan").status_code == 404
    assert other.post(f"{API}/insights/plan").status_code == 409  # Sam has no accounts
    assert linked.get(f"{API}/insights/plan").json()["id"] == mine["id"]
