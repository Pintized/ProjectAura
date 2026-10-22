"""The financial plan (Charter G-02, SC-03).

The server computes every number and the plan's structure deterministically from the user's data, so
the savings goal, spending adjustment and investment comment are always present and agree with the
rest of the app. The language model then writes the narrative text from the masked context. Its output
is checked (shape, figures, forbidden promises) before anything is saved; if it can't produce an
acceptable plan the request fails with llm_unavailable and the previous plan is left untouched.
"""

import calendar
import json
import math
import re
from datetime import date, datetime

from llm_api import MODEL_LABEL, LLMGateway, LLMUnavailable
from llm_api.grounding import AI_DISCLAIMER, SYSTEM_RULES, dollar_amounts_in, extract_json, figures_in, money, ungrounded_amounts
from sqlalchemy import delete
from sqlalchemy.orm import Session as DbSession

from app.models import FinancialPlan, Preference, User, new_id
from app.schemas import FinancialPlanOut
from app.services import finance
from app.services.budget_tips import CATEGORY_LABEL
from app.services.context import build_context, dollars

PROMPT_VERSION = "plan-v1"

LABEL = {**CATEGORY_LABEL, "income": "income", "transfer": "transfers"}
ESSENTIAL = ("housing", "groceries", "utilities", "transportation", "health")
DISCRETIONARY = ("dining", "shopping", "entertainment", "subscriptions", "travel")
STOCK_RANGE = {"conservative": (0.3, 0.5), "moderate": (0.5, 0.7), "aggressive": (0.7, 0.9)}
# Scope FR19: the plan step each goal brings to the front. Goals with no matching step leave the order alone.
GOAL_AREA = {"emergency_fund": "savings", "pay_off_debt": "debt", "reduce_spending": "spending", "invest_more": "investing"}

_PROMISES = re.compile(
    r"\b(aura economics|we|i)\s+(will|can|'ll|shall|are going to)\s+(automatically\s+)?(transfer|move|buy|sell|trade|invest|pay|send|deposit|withdraw)\b",
    re.IGNORECASE,
)


def _half_up(x: float) -> int:
    return math.floor(x + 0.5)


def _round_to(cents: float, step: int) -> int:
    return _half_up(cents / step) * step


def _pct(ratio: float) -> str:
    return f"{_half_up(ratio * 100)}%"


def _cap(text: str) -> str:
    return text[:1].upper() + text[1:]


def _month_year(d: date) -> str:
    return f"{calendar.month_name[d.month]} {d.year}"


# ---------------------------------------------------------------- the deterministic part


def build_skeleton(db: DbSession, user: User, prefs: Preference, now: datetime) -> dict:
    day = now.date()
    accounts = finance.user_accounts(db, user.id)
    bal = finance.balances(accounts)
    use_profile = prefs.ai_uses_profile  # FR-LLM-001: profile answers reach the model only while this is on
    risk = user.risk_tolerance if use_profile else None
    goals = list(user.goals or []) if use_profile else []
    reported_income = user.monthly_income_cents if use_profile else None

    w90 = finance.day_window(90, day)
    income_90, spend_90 = finance.sum_income(db, user.id, *w90), finance.sum_spending(db, user.id, *w90)
    monthly_income = reported_income if reported_income is not None else _half_up(income_90 / 3)
    monthly_spend = _half_up(spend_90 / 3)
    savings_rate = (monthly_income - monthly_spend) / monthly_income if monthly_income > 0 else 0.0
    by_cat = {r["category"]: _half_up(r["amount_cents"] / 3) for r in finance.spending_by_category(db, user.id, *w90)}

    # Emergency fund: three months of essentials, or six once three are covered.
    essentials = sum(by_cat.get(c, 0) for c in ESSENTIAL)
    savings_balance = sum(a.current_balance_cents for a in accounts if a.type == "savings")
    months = 6 if savings_balance >= essentials * 3 else 3
    target = max(_round_to(essentials * months, 10_000), 100_000)
    gap = max(0, target - savings_balance)
    surplus = max(0, monthly_income - monthly_spend)
    contribution = 0 if gap == 0 else max(5_000, _round_to(min(gap / 12, max(surplus * 0.5, 5_000)), 1_000))
    months_to_goal = math.ceil(gap / contribution) if contribution > 0 else 0
    target_date = finance.add_months(day, max(1, months_to_goal))

    # Spending adjustment: the largest flexible category, trimmed about 15%.
    top_flex = max(DISCRETIONARY, key=lambda c: by_cat.get(c, 0))
    adj_category = top_flex if by_cat.get(top_flex, 0) > 0 else "dining"
    adj_current = by_cat.get(adj_category, 0)
    adj_suggested = _round_to(adj_current * 0.85, 500)

    # Patterns: last 30 days against the monthly pace of the 60 days before that.
    recent, prior = finance.day_window(30, day), finance.day_window(60, day, 30)
    patterns: list[dict] = []
    for c in ("subscriptions", "dining", "shopping"):
        r = finance.sum_spending(db, user.id, *recent, category=c)
        p = finance.sum_spending(db, user.id, *prior, category=c) / 2
        if p > 0 and abs(r - p) / p >= 0.1:
            up = r > p
            patterns.append({
                "id": new_id("pat"), "trend": "up" if up else "down", "category": c,
                "draft": f"{_cap(LABEL[c])} {'grew' if up else 'fell'} {_pct(abs(r - p) / p)} in the last 30 days "
                         f"({money(r)} vs. about {money(round(p))} a month before).",
            })  # fmt: skip
    top = max(by_cat.items(), key=lambda kv: kv[1], default=None)
    if top and monthly_spend > 0:
        patterns.insert(0, {
            "id": new_id("pat"), "trend": "flat", "category": top[0],
            "draft": f"{_cap(LABEL[top[0]])} is your largest expense at about {money(top[1])} a month ({_pct(top[1] / monthly_spend)} of spending).",
        })  # fmt: skip
    patterns = patterns[:4]

    # Investments.
    inv = finance.investments(db, user.id, now)
    ratio = {a["asset_class"]: a["ratio"] for a in inv["allocation"]}
    stocks, bonds, cash = ratio.get("stocks", 0.0), ratio.get("bonds", 0.0), ratio.get("cash", 0.0)
    out_of_range = False
    if inv["total_value_cents"] == 0:
        invest_draft = ("No investment account is linked yet, so there is no allocation to comment on. "
                        "Linking a brokerage account would let this plan include your investments.")  # fmt: skip
    else:
        mix = f"{_pct(stocks)} stocks, {_pct(bonds)} bonds, and {_pct(cash)} cash"
        if risk:
            lo, hi = STOCK_RANGE[risk]
            out_of_range = stocks < lo or stocks > hi
            position = "leans more growth-oriented than" if stocks > hi else "is more conservative than" if stocks < lo else "is within"
            invest_draft = (
                f"Your {money(inv['total_value_cents'])} portfolio is {mix}. For a {risk} risk tolerance, educational guides commonly describe "
                f"a {_pct(lo)}-{_pct(hi)} stock range, so your mix {position} that range. "
                "Past performance doesn't predict future results; consider reviewing any change with a licensed advisor."
            )
        else:
            invest_draft = f"Your {money(inv['total_value_cents'])} portfolio is {mix}. Set your risk tolerance in your profile to see how this mix compares with common guidelines."

    # Steps, in default order, then the ones that serve the user's goals first.
    steps: list[dict] = []
    if gap > 0:
        steps.append({
            "area": "savings", "title": f"Build a {months}-month emergency fund",
            "detail": f"Setting aside about {money(contribution)} a month would grow savings from {money(savings_balance)} to {money(target)} "
                      f"by around {_month_year(target_date)}, if your income and spending stay similar. You can schedule this as an automatic "
                      "transfer at your bank. Aura Economics is read-only and won't move money.",
        })  # fmt: skip
    if adj_current > 0:
        steps.append({
            "area": "spending", "title": f"Trim {LABEL[adj_category]} to about {money(adj_suggested)} a month",
            "detail": f"You've averaged {money(adj_current)} a month on {LABEL[adj_category]} over the last 90 days. Bringing it to "
                      f"{money(adj_suggested)} frees up about {money(adj_current - adj_suggested)} a month for your goals.",
        })  # fmt: skip
    subs_up = next((p for p in patterns if p["category"] == "subscriptions" and p["trend"] == "up"), None)
    if subs_up:
        steps.append({"area": "spending", "title": "Review recent subscriptions", "detail": f"{subs_up['draft']} Cancel any you don't use regularly."})
    if out_of_range:
        steps.append({
            "area": "investing", "title": "Check that your investment mix matches your comfort level",
            "detail": "Your stock allocation sits outside the common range for your stated risk tolerance. "
                      "Revisit your risk tolerance or your mix, ideally with a licensed advisor.",
        })  # fmt: skip
    if bal["debt_cents"] > 0:
        steps.append({
            "area": "debt", "title": "Keep paying your card in full each month",
            "detail": f"You currently owe {money(bal['debt_cents'])} on credit cards. Paying the full statement balance each month avoids interest charges.",
        })  # fmt: skip
    wanted = {GOAL_AREA[g] for g in goals if g in GOAL_AREA}
    steps = [s for s in steps if s["area"] in wanted] + [s for s in steps if s["area"] not in wanted]
    for i, s in enumerate(steps, start=1):
        s["id"], s["priority"] = new_id("step"), i

    health = "needs_attention" if savings_rate < 0.05 else "on_track" if savings_rate < 0.15 else "strong"
    kept = _pct(max(0.0, savings_rate))
    n = len(accounts)
    if reported_income is None:
        opening = f"Over the last 90 days you brought in about {money(monthly_income)} a month and spent about {money(monthly_spend)}, keeping roughly {kept} of your income. "
    else:
        opening = (f"You told us you take home about {money(reported_income)} a month, so this plan uses that instead of your deposits. "
                   f"Over the last 90 days you spent about {money(monthly_spend)} a month, keeping roughly {kept} of that income. ")  # fmt: skip
    summary = (
        opening
        + (f"Your largest expense is {LABEL[top[0]]}. " if top else "")
        + f"Your net worth across {n} linked account{'' if n == 1 else 's'} is {money(bal['net_worth_cents'])}. "
        + f"These figures are projections based on your recent activity{'' if reported_income is None else ' and the income you entered'}, not guarantees."
    )

    data_as_of = min((a.last_synced_at for a in accounts), default=now)
    return {
        "dataAsOf": data_as_of,
        "healthLabel": health,
        "risk": risk,
        "patterns": patterns,
        "steps": steps,
        "savingsGoal": {
            "title": f"{months}-month emergency fund", "targetCents": target, "currentCents": savings_balance,
            "monthlyContributionCents": contribution, "targetDate": target_date,
            "draftRationale": f"Based on about {money(essentials)} a month in essential costs (housing, groceries, utilities, transportation, and health) over the last 90 days.",
        },  # fmt: skip
        "spendingAdjustment": {
            "category": adj_category, "currentMonthlyCents": adj_current, "suggestedMonthlyCents": adj_suggested,
            "draftRationale": f"{_cap(LABEL[adj_category])} is your largest flexible expense, so a modest 15% reduction has the biggest impact with the least disruption.",
        },  # fmt: skip
        "investmentDraft": invest_draft,
        "summaryDraft": summary,
    }


def _prompt_view(sk: dict) -> dict:
    """What the model is shown of the skeleton: figures in dollars plus a draft of every text to improve."""
    sg, sa = sk["savingsGoal"], sk["spendingAdjustment"]
    return {
        "healthLabel": sk["healthLabel"],
        **({"riskTolerance": sk["risk"]} if sk["risk"] else {}),  # absent entirely when the profile isn't shared
        "patterns": [{"trend": p["trend"], "category": LABEL.get(p["category"], p["category"])} for p in sk["patterns"]],
        "steps": [{"area": s["area"], "priority": s["priority"]} for s in sk["steps"]],
        "savingsGoal": {
            "title": sg["title"], "targetDollars": dollars(sg["targetCents"]), "currentDollars": dollars(sg["currentCents"]),
            "monthlyContributionDollars": dollars(sg["monthlyContributionCents"]), "targetMonth": _month_year(sg["targetDate"]),
        },  # fmt: skip
        "spendingAdjustment": {
            "category": LABEL.get(sa["category"], sa["category"]), "currentMonthlyDollars": dollars(sa["currentMonthlyCents"]),
            "suggestedMonthlyDollars": dollars(sa["suggestedMonthlyCents"]),
        },  # fmt: skip
        "draft": {
            "summary": sk["summaryDraft"],
            "patterns": [p["draft"] for p in sk["patterns"]],
            "steps": [{"title": s["title"], "detail": s["detail"]} for s in sk["steps"]],
            "savingsRationale": sg["draftRationale"],
            "adjustmentRationale": sa["draftRationale"],
            "investmentText": sk["investmentDraft"],
        },
    }


# ---------------------------------------------------------------- the model's part


_FORMAT = (
    "Return ONLY a JSON object with exactly these keys: "
    '{"summary": string, "patterns": [{"text": string}], "steps": [{"title": string, "detail": string}], '
    '"savingsRationale": string, "adjustmentRationale": string, "investmentText": string}. '
    "Use the same number of patterns and steps, in the same order, as the draft. Keep every figure from the draft or the context; do not add new ones. "
    "Improve clarity and tone for a non-expert, keep each text under 600 characters (summary under 900), and keep the projection wording."
)


def _check_text(text: str, allowed: set[int], what: str) -> str:
    text = text.strip()
    if not text:
        raise ValueError(f"{what} is empty")
    if _PROMISES.search(text):
        raise ValueError(f"{what} implies Aura Economics moves money")
    bad = ungrounded_amounts(text, allowed)
    if bad:
        raise ValueError(f"{what} states figures that are not in the data: {sorted(bad)}")
    return text


def parse_narrative(raw: str, view: dict, context: dict) -> dict:
    """Validate the model's JSON against the skeleton. Raises ValueError with the reason."""
    try:
        data = json.loads(extract_json(raw))
    except ValueError as exc:
        raise ValueError("reply was not valid JSON") from exc
    if not isinstance(data, dict):
        raise ValueError("reply was not a JSON object")
    draft = view["draft"]
    allowed = figures_in(view) | figures_in(context)
    for text in [draft["summary"], *draft["patterns"], *(s["detail"] + " " + s["title"] for s in draft["steps"]),
                 draft["savingsRationale"], draft["adjustmentRationale"], draft["investmentText"]]:  # fmt: skip
        allowed |= set(dollar_amounts_in(text))  # figures the server wrote itself are fine to repeat

    def text_of(value, what):
        if not isinstance(value, str):
            raise ValueError(f"{what} must be text")
        return _check_text(value, allowed, what)

    patterns, steps = data.get("patterns"), data.get("steps")
    if not isinstance(patterns, list) or len(patterns) != len(draft["patterns"]):
        raise ValueError("wrong number of patterns")
    if not isinstance(steps, list) or len(steps) != len(draft["steps"]):
        raise ValueError("wrong number of steps")
    try:
        return {
            "summary": text_of(data.get("summary"), "summary"),
            "patterns": [text_of(p.get("text") if isinstance(p, dict) else None, "pattern") for p in patterns],
            "steps": [
                {"title": text_of(s.get("title") if isinstance(s, dict) else None, "step title"),
                 "detail": text_of(s.get("detail") if isinstance(s, dict) else None, "step detail")}
                for s in steps
            ],  # fmt: skip
            "savingsRationale": text_of(data.get("savingsRationale"), "savings rationale"),
            "adjustmentRationale": text_of(data.get("adjustmentRationale"), "adjustment rationale"),
            "investmentText": text_of(data.get("investmentText"), "investment comment"),
        }
    except AttributeError as exc:
        raise ValueError("malformed reply") from exc


def generate_plan(db: DbSession, user: User, prefs: Preference, llm: LLMGateway, now: datetime) -> FinancialPlan:
    """Build, narrate, validate and save a plan. Nothing is written unless every step succeeds."""
    context = build_context(db, user, prefs, now=now.date())
    skeleton = build_skeleton(db, user, prefs, now)
    view = _prompt_view(skeleton)
    system = (
        SYSTEM_RULES
        + " You are writing a personal financial plan. Context about the user (masked and aggregated):\nCONTEXT: "
        + json.dumps(context)
    )
    prompt = f"{_FORMAT}\nPLAN_SKELETON:{json.dumps(view)}\n"
    db.commit()  # end the read transaction; the model call can take seconds
    narrative, problem = None, None
    for _attempt in range(2):
        note = f"\nYour previous reply was rejected: {problem}. Fix that and reply again." if problem else ""
        raw = llm.complete(system=system, messages=[{"role": "user", "content": prompt + note}], max_tokens=3000, json_mode=True)
        try:
            narrative = parse_narrative(raw, view, context)
            break
        except ValueError as exc:
            problem = str(exc)
    if narrative is None:
        raise LLMUnavailable(f"unusable plan output: {problem}")

    sg, sa = skeleton["savingsGoal"], skeleton["spendingAdjustment"]
    plan_id = new_id("plan")
    body = FinancialPlanOut.model_validate(
        {
            "id": plan_id,
            "generated_at": now,
            "data_as_of": skeleton["dataAsOf"],
            "model": MODEL_LABEL,
            "prompt_version": PROMPT_VERSION,
            "summary": narrative["summary"],
            "health_label": skeleton["healthLabel"],
            "patterns": [
                {"id": p["id"], "text": narrative["patterns"][i], "trend": p["trend"], "category": p["category"]}
                for i, p in enumerate(skeleton["patterns"])
            ],
            "steps": [
                {"id": s["id"], "priority": s["priority"], "title": narrative["steps"][i]["title"], "detail": narrative["steps"][i]["detail"], "area": s["area"]}
                for i, s in enumerate(skeleton["steps"])
            ],
            "savings_goal": {
                "title": sg["title"], "target_cents": sg["targetCents"], "current_cents": sg["currentCents"],
                "monthly_contribution_cents": sg["monthlyContributionCents"], "target_date": sg["targetDate"],
                "rationale": narrative["savingsRationale"],
            },  # fmt: skip
            "spending_adjustment": {
                "category": sa["category"], "current_monthly_cents": sa["currentMonthlyCents"],
                "suggested_monthly_cents": sa["suggestedMonthlyCents"], "rationale": narrative["adjustmentRationale"],
            },  # fmt: skip
            "investment_comment": {"risk_tolerance": skeleton["risk"], "text": narrative["investmentText"]},
            "disclaimer": AI_DISCLAIMER,
        }
    )
    # Only now touch the database: replace the previous plan with the new one in a single commit.
    db.execute(delete(FinancialPlan).where(FinancialPlan.user_id == user.id))
    row = FinancialPlan(
        id=plan_id, user_id=user.id, generated_at=now, model=MODEL_LABEL, prompt_version=PROMPT_VERSION,
        body=body.model_dump(mode="json", by_alias=True),
    )  # fmt: skip
    db.add(row)
    db.commit()
    return row
