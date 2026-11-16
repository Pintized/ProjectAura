"""Import and refresh of linked-account data.

Two phases keep failures harmless: `fetch_snapshot` only talks to Plaid and writes nothing, and
`apply_snapshot` only writes to our database. A failed fetch therefore leaves the last-known-good
data untouched (NFR-REL-001).
"""

import asyncio
import logging
import re
import threading
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession
from starlette.concurrency import run_in_threadpool

from app.db import session_factory, utcnow
from app.errors import ApiError
from app.models import Account, Holding, InvestmentSnapshot, PlaidItem, Preference, Transaction
from app.security import ConfigError, decrypt_secret
from app.services.categorize import map_account_type, map_asset_class, map_category
from app.services.plaid_client import PlaidError, PlaidGateway, RawAccount, RawHolding, RawTransaction, TransactionDelta

log = logging.getLogger("aura_economics.sync")

# One refresh per connection at a time. Two refreshes that start from the same Plaid cursor (the follow-up after linking
# and a click on Refresh, or two tabs) would both insert the same new transactions and fail on the unique constraint.
_item_locks: dict[str, threading.Lock] = {}
_item_locks_guard = threading.Lock()


@contextmanager
def item_lock(item_id: str) -> Iterator[None]:
    """Serializes refreshes of one connection within this server process. Across processes (the scheduled job next
    to the web server), the unique constraints still hold and `refresh_user` retries once on a conflict."""
    with _item_locks_guard:
        lock = _item_locks.setdefault(item_id, threading.Lock())
    with lock:
        yield


def to_cents(amount: Decimal) -> int:
    return int((amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def normalize_mask(mask: str | None) -> str | None:
    """Keep the last four letters or digits. Accounts without a usable mask are not imported."""
    cleaned = re.sub(r"[^A-Za-z0-9]", "", mask or "")[-4:]
    return cleaned if len(cleaned) >= 2 else None


@dataclass
class ItemSnapshot:
    accounts: list[RawAccount]
    delta: TransactionDelta | None  # None when Plaid has no transaction data ready yet
    holdings: list[RawHolding] | None  # None when the item has no investment data (or it isn't ready)


def fetch_snapshot(plaid: PlaidGateway, access_token: str, cursor: str | None) -> ItemSnapshot:
    accounts = plaid.get_accounts(access_token)
    try:
        delta = plaid.sync_transactions(access_token, cursor)
    except PlaidError as exc:
        if exc.kind not in {"not_ready", "unsupported"}:
            raise
        delta = None
    holdings = None
    if any(a.type == "investment" for a in accounts):
        try:
            holdings = plaid.get_holdings(access_token)
        except PlaidError as exc:
            if exc.kind not in {"not_ready", "unsupported"}:
                raise
    return ItemSnapshot(accounts=accounts, delta=delta, holdings=holdings)


def _importable(raw: RawAccount) -> tuple[str, str, int] | None:
    account_type = map_account_type(raw.type, raw.subtype)
    mask = normalize_mask(raw.mask)
    if account_type is None or mask is None or raw.current is None:
        return None
    if raw.currency not in (None, "USD"):
        return None
    return account_type, mask, to_cents(raw.current)


def apply_snapshot(db: DbSession, item: PlaidItem, snapshot: ItemSnapshot, now: datetime) -> list[Account]:
    existing = {a.plaid_account_id: a for a in db.scalars(select(Account).where(Account.item_id == item.id))}
    by_plaid_id: dict[str, Account] = {}

    ignored = set(item.ignored_account_ids or [])
    for raw in snapshot.accounts:
        parsed = _importable(raw)
        if parsed is None or raw.plaid_account_id in ignored:
            continue
        account_type, mask, current = parsed
        account = existing.get(raw.plaid_account_id)
        if account is None:
            account = Account(
                user_id=item.user_id,
                item_id=item.id,
                plaid_account_id=raw.plaid_account_id,
                institution_id=item.institution_id,
                institution_name=item.institution_name,
            )
            db.add(account)
        account.name = raw.name[:200]
        account.mask = mask
        account.type = account_type
        account.current_balance_cents = current
        account.available_balance_cents = None if raw.available is None else to_cents(raw.available)
        account.currency = "USD"
        account.status = "ok"
        account.last_synced_at = now
        by_plaid_id[raw.plaid_account_id] = account
    db.flush()

    if snapshot.delta is not None:
        _apply_transactions(db, item, snapshot.delta, {**existing, **by_plaid_id})
    if snapshot.holdings is not None:
        _apply_holdings(db, item.user_id, snapshot.holdings, {**existing, **by_plaid_id})
    record_investment_snapshot(db, item.user_id, now.date())
    db.flush()
    return list(by_plaid_id.values())


def _apply_transactions(db: DbSession, item: PlaidItem, delta: TransactionDelta, accounts: dict[str, Account]) -> None:
    carried = _carry_pending_into_posted(db, item, delta, accounts)
    removed = [plaid_id for plaid_id in delta.removed if plaid_id not in carried]
    if removed:
        db.execute(
            delete(Transaction).where(
                Transaction.user_id == item.user_id,
                Transaction.plaid_transaction_id.in_(removed),
            )
        )
    rows = {
        (t.account_id, t.plaid_transaction_id): t
        for t in db.scalars(select(Transaction).where(Transaction.account_id.in_([a.id for a in accounts.values()])))
    }
    for raw in [*delta.added, *delta.modified]:
        account = accounts.get(raw.plaid_account_id)
        if account is None:
            continue
        row = rows.get((account.id, raw.plaid_transaction_id))
        if row is None:
            row = Transaction(user_id=item.user_id, account_id=account.id, plaid_transaction_id=raw.plaid_transaction_id)
            db.add(row)
            rows[(account.id, raw.plaid_transaction_id)] = row
            row.category_source = "auto"
        _fill_transaction(row, raw)
    item.transactions_cursor = delta.next_cursor


def _carry_pending_into_posted(db: DbSession, item: PlaidItem, delta: TransactionDelta, accounts: dict[str, Account]) -> set[str]:
    """When a pending charge posts, Plaid removes the pending transaction and adds the posted one under a new id that
    names it in pending_transaction_id. Moving the pending row onto the new id keeps its id and a category the user
    chose (Scope FR5). Returns the pending ids that were carried over, so they aren't deleted."""
    if not delta.removed:
        return set()
    pending = {
        t.plaid_transaction_id: t
        for t in db.scalars(
            select(Transaction).where(Transaction.user_id == item.user_id, Transaction.plaid_transaction_id.in_(delta.removed))
        )
    }
    carried: set[str] = set()
    for raw in delta.added:
        row = pending.get(raw.pending_transaction_id or "")
        account = accounts.get(raw.plaid_account_id)
        if row is None or account is None or row.account_id != account.id:
            continue
        already_there = db.scalar(
            select(Transaction.id).where(Transaction.account_id == account.id, Transaction.plaid_transaction_id == raw.plaid_transaction_id)
        )
        if already_there:
            continue
        row.plaid_transaction_id = raw.plaid_transaction_id
        carried.add(raw.pending_transaction_id)
    db.flush()
    return carried


def _fill_transaction(row: Transaction, raw: RawTransaction) -> None:
    row.date = raw.date
    row.description = raw.name[:500]
    row.merchant_name = raw.merchant_name[:300] if raw.merchant_name else None
    row.amount_cents = -to_cents(raw.amount)  # Plaid: positive = money out. Ours: negative = money out.
    row.pending = raw.pending
    if row.category_source != "user":  # a manual choice is never overwritten by a re-sync (Scope FR5)
        row.category = map_category(raw.category_primary, raw.category_detailed, raw.name)


def _apply_holdings(db: DbSession, user_id: str, holdings: list[RawHolding], accounts: dict[str, Account]) -> None:
    investment_ids = [a.id for a in accounts.values() if a.type == "investment"]
    if not investment_ids:
        return
    current = {(h.account_id, h.security_key): h for h in db.scalars(select(Holding).where(Holding.account_id.in_(investment_ids)))}
    seen: set[tuple[str, str]] = set()
    for raw in holdings:
        account = accounts.get(raw.plaid_account_id)
        if account is None or account.type != "investment":
            continue
        key = (account.id, raw.security_key)
        seen.add(key)
        row = current.get(key)
        if row is None:
            row = Holding(user_id=user_id, account_id=account.id, security_key=raw.security_key)
            db.add(row)
        row.symbol = (raw.symbol or ("CASH" if raw.is_cash_equivalent else raw.name[:12]))[:40]
        row.name = raw.name[:300]
        row.asset_class = map_asset_class(raw.security_type, raw.is_cash_equivalent)
        row.quantity = float(raw.quantity)
        row.price_cents = to_cents(raw.price)
        row.value_cents = to_cents(raw.value)
        row.cost_basis_cents = None if raw.cost_basis is None else to_cents(raw.cost_basis)
    for key, row in current.items():
        if key not in seen:
            db.delete(row)


def record_investment_snapshot(db: DbSession, user_id: str, today: date) -> None:
    """Keep one portfolio-value point per ISO week; the newest reading in a week replaces the older one."""
    total = sum(db.scalars(select(Holding.value_cents).where(Holding.user_id == user_id)))
    if not total:
        total = sum(
            db.scalars(select(Account.current_balance_cents).where(Account.user_id == user_id, Account.type == "investment"))
        )
        has_investments = db.scalar(select(Account.id).where(Account.user_id == user_id, Account.type == "investment").limit(1))
        if not has_investments:
            return
    week_start = today - timedelta(days=today.weekday())
    db.execute(
        delete(InvestmentSnapshot).where(
            InvestmentSnapshot.user_id == user_id,
            InvestmentSnapshot.date >= week_start,
            InvestmentSnapshot.date < week_start + timedelta(days=7),
        )
    )
    db.add(InvestmentSnapshot(user_id=user_id, date=today, value_cents=total))


def refresh_item(db: DbSession, plaid: PlaidGateway, item: PlaidItem, now: datetime) -> bool:
    """Refresh one connection. Returns True if it could not be reached (its accounts are then marked stale).

    The caller commits. A connection that needs relinking is marked `error`, or left alone if it already is.
    """
    if item.plaid_item_id.startswith("demo-"):  # fabricated data from app.demo_seed: there is no Plaid to ask
        return False
    accounts = list(db.scalars(select(Account).where(Account.item_id == item.id)))
    if accounts and all(a.status == "error" for a in accounts):
        return False  # needs relinking; a refresh can't repair it
    try:
        access_token = decrypt_secret(item.access_token_encrypted)
    except ConfigError:  # the encryption key changed: only linking the bank again can fix it
        log.warning("A bank token can't be decrypted with TOKEN_ENCRYPTION_KEY; its accounts need relinking")
        for a in accounts:
            a.status = "error"
        return False
    try:
        snapshot = fetch_snapshot(plaid, access_token, item.transactions_cursor)
    except PlaidError as exc:
        if exc.kind == "login_required":
            for a in accounts:
                a.status = "error"
            return False
        for a in accounts:
            if a.status == "ok":
                a.status = "stale"
        return True
    apply_snapshot(db, item, snapshot, now)
    return False


async def followup_refresh(item_id: str, plaid: PlaidGateway, delay_seconds: float) -> None:
    """Runs shortly after a bank is linked. Plaid delivers older history a little after the first import, so a
    second pull fills it in. Failures are only logged: the user already has their accounts, and the daily
    refresh will catch up.

    The wait is asynchronous, so it doesn't hold one of the server's worker threads; only the refresh itself runs on one."""
    await asyncio.sleep(delay_seconds)
    await run_in_threadpool(_followup_refresh_now, item_id, plaid)


def _followup_refresh_now(item_id: str, plaid: PlaidGateway) -> None:
    try:
        with item_lock(item_id), session_factory()() as db:
            item = db.get(PlaidItem, item_id)
            if item is None:  # unlinked or deleted in the meantime
                return
            unreachable = refresh_item(db, plaid, item, utcnow())
            if unreachable:  # a hiccup right after linking shouldn't leave brand-new accounts marked stale
                db.rollback()
            else:
                db.commit()
    except Exception:  # noqa: BLE001  never let a background task crash the worker
        log.warning("Follow-up refresh after linking failed", exc_info=True)


def refresh_user(db: DbSession, user_id: str, plaid: PlaidGateway) -> tuple[datetime, list[Account]]:
    """Refresh every linked item. Raises 503 after saving the stale marks if any item could not be reached.

    Each connection is locked while it refreshes, and its cursor is re-read under the lock, so a refresh that waited
    for another one continues from where that one stopped instead of importing the same transactions again."""
    now = utcnow()
    for attempt in range(2):
        items = db.scalars(select(PlaidItem).where(PlaidItem.user_id == user_id).order_by(PlaidItem.id)).all()
        try:
            with ExitStack() as locks:
                for item in items:  # always in id order, so two refreshes can't wait on each other
                    locks.enter_context(item_lock(item.id))
                unreachable = False
                for item in items:
                    db.refresh(item)  # the cursor another refresh may have just moved
                    unreachable |= refresh_item(db, plaid, item, now)
                db.commit()
            break
        except IntegrityError:  # another process refreshed the same connection at the same moment
            db.rollback()
            if attempt:
                raise ApiError(409, "refresh_in_progress", "Your accounts are already being updated. Try again in a moment.") from None
    if unreachable:
        raise ApiError(503, "aggregator_unavailable", "We couldn't reach your bank. Showing your last successful update.")
    return now, list(db.scalars(select(Account).where(Account.user_id == user_id).order_by(Account.institution_name, Account.name)))


def refresh_all_due(db: DbSession, plaid: PlaidGateway) -> dict[str, int]:
    """Scheduled refresh for every user whose cadence is 'daily'. One user failing never stops the rest."""
    done = failed = 0
    user_ids = db.scalars(select(Preference.user_id).where(Preference.refresh_cadence == "daily")).all()
    for user_id in user_ids:
        try:
            refresh_user(db, user_id, plaid)
            done += 1
        except ApiError:
            failed += 1
        except Exception:  # noqa: BLE001  keep the batch going; the error is logged
            db.rollback()
            log.exception("Scheduled refresh failed for a user")
            failed += 1
    return {"refreshed": done, "failed": failed}
