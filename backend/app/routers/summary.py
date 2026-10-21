"""Dashboard summary and investment figures. Totals are always computed on the server."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session as DbSession

from app.db import get_db
from app.deps import current_user
from app.models import User
from app.schemas import SUMMARY_RANGES, InvestmentsOut, SummaryOut
from app.services import finance

router = APIRouter(tags=["summary"])


@router.get("/summary", response_model=SummaryOut)
def get_summary(range: str = "30d", user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    chosen = range if range in SUMMARY_RANGES else "30d"  # an unknown value is treated as the default
    return finance.summary(db, user.id, chosen)


@router.get("/investments", response_model=InvestmentsOut)
def get_investments(user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    return finance.investments(db, user.id)
