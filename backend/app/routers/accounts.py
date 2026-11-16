"""Linked accounts: Plaid link tokens, public-token exchange, unlink, and refresh."""

import logging
import re

from fastapi import APIRouter, BackgroundTasks, Depends, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import get_db, utcnow
from app.deps import current_user
from app.errors import ApiError, not_found
from app.models import Account, InvestmentSnapshot, PlaidItem, User
from app.ratelimit import check_usage
from app.schemas import AccountList, ExchangeInput, ExchangeResult, LinkTokenOut, RefreshResult
from app.security import ConfigError, decrypt_secret, encrypt_secret
from app.services.plaid_client import PlaidError, PlaidGateway, get_plaid
from app.services.sync import apply_snapshot, fetch_snapshot, followup_refresh, refresh_user

log = logging.getLogger("aura_economics.accounts")
router = APIRouter(tags=["accounts"])

_UNAVAILABLE = "We couldn't reach the bank-data provider. Please try again in a few minutes."
_INSTITUTION_ID = re.compile(r"^ins_[A-Za-z0-9_]+$")  # Plaid's institution id format


def _aggregator_down() -> ApiError:
    return ApiError(503, "aggregator_unavailable", _UNAVAILABLE)


def _already_linked(name: str) -> ApiError:
    return ApiError(409, "already_linked", f"{name} is already linked.")


def _user_accounts(db: DbSession, user_id: str) -> list[Account]:
    return list(db.scalars(select(Account).where(Account.user_id == user_id).order_by(Account.institution_name, Account.name, Account.id)))


def _best_effort_remove(plaid: PlaidGateway, access_token: str) -> None:
    try:
        plaid.remove_item(access_token)
    except PlaidError:
        log.warning("Plaid item removal failed; the item may need to be removed from the Plaid dashboard")


@router.get("/accounts", response_model=AccountList)
def list_accounts(user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    return {"items": _user_accounts(db, user.id)}


def _require_token_storage() -> None:
    """Fail before the user goes through Plaid Link if a linked bank couldn't be stored (no usable encryption key)."""
    try:
        encrypt_secret("probe")
    except ConfigError:
        log.error("TOKEN_ENCRYPTION_KEY is missing or invalid; bank linking is unavailable")
        raise ApiError(503, "aggregator_unavailable", "Bank linking isn’t set up on this server yet.") from None


@router.post("/link/token", response_model=LinkTokenOut)
def create_link_token(user: User = Depends(current_user), plaid: PlaidGateway = Depends(get_plaid)):
    _require_token_storage()
    try:
        token, expires_at = plaid.create_link_token(user.id)
    except PlaidError:
        raise _aggregator_down() from None
    return {"link_token": token, "expires_at": expires_at, "environment": plaid.environment}


@router.post("/link/exchange", status_code=201, response_model=ExchangeResult)
def exchange_public_token(
    body: ExchangeInput,
    background: BackgroundTasks,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    plaid: PlaidGateway = Depends(get_plaid),
    settings: Settings = Depends(get_settings),
):
    name = body.institution_name.strip()
    if not _INSTITUTION_ID.match(body.institution_id):
        raise ApiError(400, "unknown_institution", "That institution is not available.")

    def already_linked(institution_id: str) -> bool:
        return db.scalar(select(PlaidItem.id).where(PlaidItem.user_id == user.id, PlaidItem.institution_id == institution_id)) is not None

    if already_linked(body.institution_id):
        raise _already_linked(name)

    _require_token_storage()  # fail before touching Plaid if tokens can't be stored (misconfiguration)

    try:
        access_token, plaid_item_id = plaid.exchange_public_token(body.public_token)
    except PlaidError as exc:
        if exc.kind == "invalid_public_token":
            raise ApiError(400, "invalid_public_token", "The link session expired. Please try linking again.") from None
        raise _aggregator_down() from None

    # Anything that fails from here on must also disconnect the new Plaid item, so nothing is left behind.
    try:
        institution_id = plaid.get_item_institution(access_token) or body.institution_id
        if institution_id != body.institution_id and already_linked(institution_id):
            raise _already_linked(name)  # trust Plaid's institution over the browser's claim
        snapshot = fetch_snapshot(plaid, access_token, None)
        item = PlaidItem(
            user_id=user.id,
            plaid_item_id=plaid_item_id,
            institution_id=institution_id,
            institution_name=name,
            access_token_encrypted=encrypt_secret(access_token),
            ignored_account_ids=[],
        )
        db.add(item)
        db.flush()
        accounts = apply_snapshot(db, item, snapshot, utcnow())
        if not accounts:
            raise ApiError(400, "no_supported_accounts", f"{name} has no accounts Aura Economics can show yet.")
        db.commit()
    except PlaidError:
        db.rollback()
        _best_effort_remove(plaid, access_token)
        raise _aggregator_down() from None
    except IntegrityError:  # a concurrent request linked the same institution first
        db.rollback()
        _best_effort_remove(plaid, access_token)
        raise _already_linked(name) from None
    except Exception:
        db.rollback()
        _best_effort_remove(plaid, access_token)
        raise
    if settings.post_link_refresh_delay_seconds >= 0:  # picks up the older history Plaid delivers a moment after linking
        background.add_task(followup_refresh, item.id, plaid, settings.post_link_refresh_delay_seconds)
    return {"accounts": accounts}


@router.delete("/accounts/{account_id}", status_code=204, response_class=Response)
def unlink_account(
    account_id: str,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    plaid: PlaidGateway = Depends(get_plaid),
):
    account = db.scalar(select(Account).where(Account.id == account_id, Account.user_id == user.id))
    if account is None:
        raise not_found("Account not found.")  # also what another user's account looks like, so ids can't be probed
    item = db.get(PlaidItem, account.item_id)
    was_investment = account.type == "investment"

    item.ignored_account_ids = [*(item.ignored_account_ids or []), account.plaid_account_id]
    db.delete(account)  # transactions and holdings go with it (foreign-key cascade)
    db.flush()

    token_to_revoke = None
    if db.scalar(select(Account.id).where(Account.item_id == item.id).limit(1)) is None:
        try:
            token_to_revoke = decrypt_secret(item.access_token_encrypted)
        except ConfigError:  # still remove it here; the connection may need removing from the Plaid dashboard
            log.warning("Could not decrypt a bank token while unlinking; skipping its revocation at Plaid")
        db.delete(item)
    if was_investment and db.scalar(select(Account.id).where(Account.user_id == user.id, Account.type == "investment").limit(1)) is None:
        db.execute(delete(InvestmentSnapshot).where(InvestmentSnapshot.user_id == user.id))
    db.commit()
    if token_to_revoke:  # the institution's last account is gone, so disconnect it at Plaid
        _best_effort_remove(plaid, token_to_revoke)
    return Response(status_code=204)


@router.post("/accounts/refresh", response_model=RefreshResult)
def refresh_accounts(
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    plaid: PlaidGateway = Depends(get_plaid),
    settings: Settings = Depends(get_settings),
):
    check_usage(f"refresh:{user.id}", settings.refresh_max_per_user, settings.usage_window_seconds, "account refreshes")
    refreshed_at, accounts = refresh_user(db, user.id, plaid)
    return {"refreshed_at": refreshed_at, "accounts": accounts}
