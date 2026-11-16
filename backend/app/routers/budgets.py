"""Budgets: one monthly limit per spending category, with spent / level computed for the requested month."""

from fastapi import APIRouter, Depends, Response
from llm_api import LLMGateway
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession

from app.db import get_db
from app.deps import current_user, get_llm
from app.errors import ApiError, not_found
from app.models import Budget, User
from app.schemas import BudgetList, BudgetStatusOut, CreateBudgetInput, UpdateBudgetInput
from app.services import finance
from app.services.budget_tips import TipSession

router = APIRouter(tags=["budgets"])


def _already_exists() -> ApiError:
    return ApiError(
        409, "budget_exists", "You already have a budget for this category.",
        {"category": ["You already have a budget for this category. Edit it instead."]},
    )  # fmt: skip


def _status(db: DbSession, tips: TipSession, budget: Budget, month: str) -> dict:
    figures = finance.budget_figures(db, budget, month)
    return _status_with(budget, month, figures, tips.tip_for(budget, month, figures))


def _status_with(budget: Budget, month: str, figures: finance.BudgetFigures, recommendation) -> dict:
    return {
        "id": budget.id,
        "category": budget.category,
        "limit_cents": budget.limit_cents,
        "month": month,
        "spent_cents": figures.spent_cents,
        "ratio": figures.ratio,
        "level": figures.level,
        "recommendation": recommendation,  # null when ok, or when the model is unavailable
        "created_at": budget.created_at,
    }


def _owned(db: DbSession, user: User, budget_id: str) -> Budget:
    budget = db.scalar(select(Budget).where(Budget.id == budget_id, Budget.user_id == user.id))
    if budget is None:
        raise not_found("Budget not found.")
    return budget


@router.get("/budgets", response_model=BudgetList)
def list_budgets(
    month: str | None = None,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    llm: LLMGateway = Depends(get_llm),
):
    day = finance.today()
    chosen = month if month else finance.month_of(day)
    if not finance.MONTH_RE.match(chosen):
        raise ApiError(422, "validation_error", "Month must be YYYY-MM.", {"month": ["Expected YYYY-MM"]})
    tips = TipSession(db, llm, day)
    budgets = db.scalars(select(Budget).where(Budget.user_id == user.id).order_by(Budget.created_at, Budget.id)).all()
    entries = [(b, chosen, finance.budget_figures(db, b, chosen)) for b in budgets]
    recommendations = tips.tips_for(entries)  # the model calls for missing tips run side by side, not one after another
    return {"month": chosen, "items": [_status_with(b, m, f, r) for (b, m, f), r in zip(entries, recommendations)]}


@router.post("/budgets", status_code=201, response_model=BudgetStatusOut)
def create_budget(
    body: CreateBudgetInput,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    llm: LLMGateway = Depends(get_llm),
):
    # Everything is validated by now (422 before anything is written), so a rejected request never leaves a partial record.
    if db.scalar(select(Budget.id).where(Budget.user_id == user.id, Budget.category == body.category)):
        raise _already_exists()
    budget = Budget(user_id=user.id, category=body.category, limit_cents=body.limit_cents)
    db.add(budget)
    try:
        db.commit()
    except IntegrityError:  # a concurrent request created it first
        db.rollback()
        raise _already_exists() from None
    day = finance.today()
    return _status(db, TipSession(db, llm, day), budget, finance.month_of(day))


@router.patch("/budgets/{budget_id}", response_model=BudgetStatusOut)
def update_budget(
    budget_id: str,
    body: UpdateBudgetInput,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    llm: LLMGateway = Depends(get_llm),
):
    budget = _owned(db, user, budget_id)
    budget.limit_cents = body.limit_cents
    db.commit()
    day = finance.today()
    return _status(db, TipSession(db, llm, day), budget, finance.month_of(day))


@router.delete("/budgets/{budget_id}", status_code=204, response_class=Response)
def delete_budget(budget_id: str, user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    db.delete(_owned(db, user, budget_id))
    db.commit()
    return Response(status_code=204)
