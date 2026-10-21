"""Transaction listing (filters and pagination) and manual category edits."""

import re
from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DbSession

from app.db import get_db
from app.deps import current_user
from app.errors import ApiError, not_found
from app.models import Transaction, User
from app.schemas import TransactionOut, TransactionPage, UpdateTransactionInput

router = APIRouter(tags=["transactions"])

DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE = 25, 100
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _int_or(value: str | None, default: int) -> int:
    """Missing or unparsable numbers fall back to the default instead of failing (contract section 1.10)."""
    try:
        return int(value) if value is not None else default
    except ValueError:
        return default


def _parse_date(value: str | None, field: str) -> date | None:
    if not value:
        return None
    try:
        if not _DATE.match(value):
            raise ValueError
        return date.fromisoformat(value)
    except ValueError:
        raise ApiError(422, "validation_error", "Please fix the highlighted fields.", {field: ["Use the format YYYY-MM-DD."]}) from None


@router.get("/transactions", response_model=TransactionPage)
def list_transactions(
    account_id: str | None = Query(None, alias="accountId"),
    category: str | None = None,
    search: str | None = None,
    from_: str | None = Query(None, alias="from"),
    to: str | None = None,
    page: str | None = None,
    page_size: str | None = Query(None, alias="pageSize"),
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
):
    start, end = _parse_date(from_, "from"), _parse_date(to, "to")
    page_no = max(1, _int_or(page, 1))
    size = min(MAX_PAGE_SIZE, max(1, _int_or(page_size, DEFAULT_PAGE_SIZE)))

    filters = [Transaction.user_id == user.id]  # every query is scoped to the signed-in user
    if account_id:
        filters.append(Transaction.account_id == account_id)
    if category:
        filters.append(Transaction.category == category)
    if start:
        filters.append(Transaction.date >= start)
    if end:
        filters.append(Transaction.date <= end)
    if search and search.strip():
        haystack = func.lower(Transaction.description + " " + func.coalesce(Transaction.merchant_name, ""))
        filters.append(haystack.contains(search.strip().lower(), autoescape=True))

    total = db.scalar(select(func.count()).select_from(Transaction).where(*filters))
    rows = db.scalars(
        select(Transaction).where(*filters).order_by(Transaction.date.desc(), Transaction.id.desc()).offset((page_no - 1) * size).limit(size)
    ).all()
    return {"items": rows, "page": page_no, "page_size": size, "total": total}


@router.patch("/transactions/{transaction_id}", response_model=TransactionOut)
def update_transaction(
    transaction_id: str,
    body: UpdateTransactionInput,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
):
    txn = db.scalar(select(Transaction).where(Transaction.id == transaction_id, Transaction.user_id == user.id))
    if txn is None:
        raise not_found("Transaction not found.")
    txn.category = body.category
    txn.category_source = "user"
    db.commit()
    return txn
