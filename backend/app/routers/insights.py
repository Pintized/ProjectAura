"""The financial plan: read the latest, or generate a new one."""

from fastapi import APIRouter, Depends
from llm_api import LLMGateway, LLMUnavailable
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import get_db, utcnow
from app.deps import current_user, get_llm
from app.errors import ApiError, not_found
from app.models import Account, FinancialPlan, User
from app.ratelimit import check_usage
from app.schemas import FinancialPlanOut
from app.services.plan import generate_plan
from app.services.users import get_preferences

router = APIRouter(tags=["insights"])


def llm_unavailable() -> ApiError:
    return ApiError(503, "llm_unavailable", "The AI assistant is temporarily unavailable. Please try again.")


@router.get("/insights/plan", response_model=FinancialPlanOut)
def get_plan(user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    plan = db.scalar(select(FinancialPlan).where(FinancialPlan.user_id == user.id).order_by(FinancialPlan.generated_at.desc()))
    if plan is None:
        raise not_found("No plan has been generated yet.")  # the app treats this as "no plan yet", not a failure
    return plan.body


@router.post("/insights/plan", status_code=201, response_model=FinancialPlanOut)
def create_plan(
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    llm: LLMGateway = Depends(get_llm),
    settings: Settings = Depends(get_settings),
):
    if not llm.is_enabled():
        raise llm_unavailable()
    if db.scalar(select(Account.id).where(Account.user_id == user.id).limit(1)) is None:
        raise ApiError(409, "no_accounts", "Link an account first so the plan has data to work from.")
    check_usage(f"plan:{user.id}", settings.plan_max_per_user, settings.usage_window_seconds, "new plans")
    try:
        plan = generate_plan(db, user, get_preferences(db, user), llm, utcnow())
    except LLMUnavailable:
        db.rollback()  # the previous plan, if any, stays exactly as it was
        raise llm_unavailable() from None
    return plan.body
