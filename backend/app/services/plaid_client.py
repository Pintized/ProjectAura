"""Plaid access over its REST API, normalized into plain records.

Everything past this module (sync, tests) sees only the dataclasses below, never Plaid's wire format.
Access tokens pass through here but are never logged or returned to the browser.
"""

import json
import logging
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Protocol

import httpx

from app.config import Settings, get_settings

log = logging.getLogger("aura_economics.plaid")

BASE_URLS = {  # Plaid retired its separate Development environment in 2024
    "sandbox": "https://sandbox.plaid.com",
    "production": "https://production.plaid.com",
}


class PlaidError(Exception):
    """kind is one of: unavailable, invalid_public_token, login_required, not_ready, unsupported."""

    def __init__(self, kind: str, plaid_code: str | None = None):
        super().__init__(f"{kind} ({plaid_code})" if plaid_code else kind)
        self.kind = kind
        self.plaid_code = plaid_code


@dataclass
class RawAccount:
    plaid_account_id: str
    name: str
    mask: str | None
    type: str  # Plaid type: depository | credit | investment | loan | other
    subtype: str | None
    current: Decimal | None  # dollars
    available: Decimal | None
    currency: str | None


@dataclass
class RawTransaction:
    plaid_transaction_id: str
    plaid_account_id: str
    date: date
    name: str
    merchant_name: str | None
    amount: Decimal  # dollars, Plaid sign: positive = money out
    pending: bool
    category_primary: str | None
    category_detailed: str | None
    pending_transaction_id: str | None = None  # on a posted transaction: the pending one it replaces


@dataclass
class TransactionDelta:
    added: list[RawTransaction] = field(default_factory=list)
    modified: list[RawTransaction] = field(default_factory=list)
    removed: list[str] = field(default_factory=list)
    next_cursor: str | None = None


@dataclass
class RawHolding:
    plaid_account_id: str
    security_key: str
    symbol: str | None
    name: str
    security_type: str | None
    is_cash_equivalent: bool
    quantity: Decimal
    price: Decimal
    value: Decimal
    cost_basis: Decimal | None


class PlaidGateway(Protocol):
    def create_link_token(self, user_id: str) -> tuple[str, datetime]: ...
    def exchange_public_token(self, public_token: str) -> tuple[str, str]: ...  # (access_token, plaid_item_id)
    def get_item_institution(self, access_token: str) -> str | None: ...
    def get_accounts(self, access_token: str) -> list[RawAccount]: ...
    def sync_transactions(self, access_token: str, cursor: str | None) -> TransactionDelta: ...
    def get_holdings(self, access_token: str) -> list[RawHolding]: ...
    def remove_item(self, access_token: str) -> None: ...
    @property
    def environment(self) -> str: ...


def _classify(error_type: str | None, code: str | None) -> str:
    if code in {"INVALID_PUBLIC_TOKEN", "INVALID_LINK_TOKEN"} or error_type == "INVALID_INPUT":
        return "invalid_public_token"
    if code in {"ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION", "PENDING_DISCONNECT", "USER_PERMISSION_REVOKED", "ACCESS_NOT_GRANTED"}:
        return "login_required"
    if code == "PRODUCT_NOT_READY":
        return "not_ready"
    if code in {"PRODUCTS_NOT_SUPPORTED", "NO_INVESTMENT_ACCOUNTS", "ADDITIONAL_CONSENT_REQUIRED", "INVALID_PRODUCT", "NO_INVESTMENT_AUTH_ACCOUNTS"}:
        return "unsupported"
    return "unavailable"


def _dec(value) -> Decimal | None:
    return None if value is None else Decimal(str(value))


class PlaidHttpClient:
    def __init__(self, settings: Settings, http: httpx.Client | None = None):
        self._settings = settings
        self._http = http or httpx.Client(
            base_url=BASE_URLS[settings.plaid_env],  # validated in Settings
            timeout=settings.plaid_timeout_seconds,
            headers={"PLAID-CLIENT-ID": settings.plaid_client_id or "", "PLAID-SECRET": settings.plaid_secret or ""},
        )

    @property
    def environment(self) -> str:
        return self._settings.plaid_env

    def _post(self, path: str, body: dict) -> dict:
        try:
            response = self._http.post(path, json=body)
        except httpx.HTTPError as exc:
            log.warning("Plaid request to %s failed: %s", path, type(exc).__name__)
            raise PlaidError("unavailable") from exc
        try:
            payload = json.loads(response.text, parse_float=Decimal)
        except ValueError:
            raise PlaidError("unavailable") from None
        if response.status_code >= 400:
            error_type, code = payload.get("error_type"), payload.get("error_code")
            kind = _classify(error_type, code)
            log.warning("Plaid %s returned %s/%s", path, error_type, code)  # codes only; never tokens or bodies
            raise PlaidError(kind, code)
        return payload

    def create_link_token(self, user_id: str) -> tuple[str, datetime]:
        body = {
            "client_name": "Aura Economics",
            "language": "en",
            "country_codes": ["US"],
            "user": {"client_user_id": user_id},
            "products": self._settings.plaid_products,
        }
        if self._settings.plaid_optional_products:
            body["optional_products"] = self._settings.plaid_optional_products
        data = self._post("/link/token/create", body)
        expiration = datetime.fromisoformat(data["expiration"].replace("Z", "+00:00"))
        return data["link_token"], expiration.astimezone(timezone.utc)

    def exchange_public_token(self, public_token: str) -> tuple[str, str]:
        data = self._post("/item/public_token/exchange", {"public_token": public_token})
        return data["access_token"], data["item_id"]

    def get_item_institution(self, access_token: str) -> str | None:
        data = self._post("/item/get", {"access_token": access_token})
        return data.get("item", {}).get("institution_id")

    def get_accounts(self, access_token: str) -> list[RawAccount]:
        data = self._post("/accounts/get", {"access_token": access_token})
        return [
            RawAccount(
                plaid_account_id=a["account_id"],
                name=a.get("name") or a.get("official_name") or "Account",
                mask=a.get("mask"),
                type=a.get("type", "other"),
                subtype=a.get("subtype"),
                current=_dec(a.get("balances", {}).get("current")),
                available=_dec(a.get("balances", {}).get("available")),
                currency=a.get("balances", {}).get("iso_currency_code"),
            )
            for a in data.get("accounts", [])
        ]

    def sync_transactions(self, access_token: str, cursor: str | None) -> TransactionDelta:
        # If Plaid reports the data changed mid-pagination, start the whole pass again (a few times at most).
        for _ in range(3):
            delta, current = TransactionDelta(), cursor
            try:
                while True:
                    body = {"access_token": access_token, "count": 500}
                    if current:
                        body["cursor"] = current
                    data = self._post("/transactions/sync", body)
                    delta.added += [self._txn(t) for t in data.get("added", [])]
                    delta.modified += [self._txn(t) for t in data.get("modified", [])]
                    delta.removed += [t["transaction_id"] for t in data.get("removed", [])]
                    current = data["next_cursor"]
                    if not data.get("has_more"):
                        delta.next_cursor = current
                        return delta
            except PlaidError as exc:
                if exc.plaid_code != "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION":
                    raise
        raise PlaidError("unavailable", "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION")

    @staticmethod
    def _txn(t: dict) -> RawTransaction:
        pfc = t.get("personal_finance_category") or {}
        return RawTransaction(
            plaid_transaction_id=t["transaction_id"],
            plaid_account_id=t["account_id"],
            date=date.fromisoformat(t["date"]),
            name=t.get("name") or t.get("merchant_name") or "Transaction",
            merchant_name=t.get("merchant_name"),
            amount=Decimal(str(t["amount"])),
            pending=bool(t.get("pending")),
            category_primary=pfc.get("primary"),
            category_detailed=pfc.get("detailed"),
            pending_transaction_id=t.get("pending_transaction_id"),
        )

    def get_holdings(self, access_token: str) -> list[RawHolding]:
        data = self._post("/investments/holdings/get", {"access_token": access_token})
        securities = {s["security_id"]: s for s in data.get("securities", [])}
        out = []
        for h in data.get("holdings", []):
            sec = securities.get(h["security_id"], {})
            out.append(
                RawHolding(
                    plaid_account_id=h["account_id"],
                    security_key=h["security_id"],
                    symbol=sec.get("ticker_symbol"),
                    name=sec.get("name") or "Holding",
                    security_type=sec.get("type"),
                    is_cash_equivalent=bool(sec.get("is_cash_equivalent")),
                    quantity=Decimal(str(h.get("quantity", 0))),
                    price=Decimal(str(h.get("institution_price", 0))),
                    value=Decimal(str(h.get("institution_value", 0))),
                    cost_basis=_dec(h.get("cost_basis")),
                )
            )
        return out

    def remove_item(self, access_token: str) -> None:
        self._post("/item/remove", {"access_token": access_token})


class UnconfiguredPlaid:
    """Used when no Plaid keys are set: every call reports the provider as unavailable."""

    environment = "sandbox"

    def _fail(self, *_, **__):
        raise PlaidError("unavailable", "NOT_CONFIGURED")

    create_link_token = exchange_public_token = get_item_institution = get_accounts = _fail
    sync_transactions = get_holdings = remove_item = _fail


_client: PlaidGateway | None = None


def get_plaid() -> PlaidGateway:
    """FastAPI dependency. Tests replace it with a fake."""
    global _client
    if _client is None:
        settings = get_settings()
        _client = PlaidHttpClient(settings) if settings.plaid_configured else UnconfiguredPlaid()
    return _client
