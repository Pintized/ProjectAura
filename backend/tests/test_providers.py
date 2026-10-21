"""The code that talks to Plaid and the text-generation provider, exercised against stand-in transports."""

import json
import logging
from decimal import Decimal
from types import SimpleNamespace

import httpx
import pytest

from app.config import Settings
from app.services.llm import AnthropicLLM, DisabledLLM, LLMUnavailable
from app.services.plaid_client import PlaidError, PlaidHttpClient, UnconfiguredPlaid
from app.services.sync import normalize_mask, to_cents


def plaid_with(handler):
    settings = Settings(plaid_client_id="cid", plaid_secret="secret", plaid_env="sandbox")
    http = httpx.Client(base_url="https://sandbox.plaid.com", transport=httpx.MockTransport(handler),
                        headers={"PLAID-CLIENT-ID": "cid", "PLAID-SECRET": "secret"})  # fmt: skip
    return PlaidHttpClient(settings, http)


def json_response(payload, status=200):
    return httpx.Response(status, text=json.dumps(payload) if not isinstance(payload, str) else payload)


# ------------------------------------------------------------------ money conversion


def test_dollars_become_exact_cents():
    assert to_cents(Decimal("12.35")) == 1235  # a float would give 1234.9999...
    assert to_cents(Decimal("0.29")) == 29 and to_cents(Decimal("19.99")) == 1999 and to_cents(Decimal("1234.50")) == 123450
    assert to_cents(Decimal("-0.005")) == -1 and to_cents(Decimal("0.005")) == 1  # halves round away from zero
    assert isinstance(to_cents(Decimal("5")), int)


def test_plaid_numbers_are_parsed_without_float_error():
    def handler(request):
        # raw text on purpose: 1100.1 and 0.07 are the classic float traps
        return json_response('{"accounts":[{"account_id":"a1","name":"Checking","mask":"0000","type":"depository","subtype":"checking",'
                             '"balances":{"current":1100.1,"available":0.07,"iso_currency_code":"USD"}}]}')  # fmt: skip

    acct = plaid_with(handler).get_accounts("tok")[0]
    assert (to_cents(acct.current), to_cents(acct.available)) == (110010, 7)


@pytest.mark.parametrize("raw,expected", [("1234", "1234"), ("123456", "3456"), ("ab", "ab"), ("x", None), ("", None), (None, None), ("••12", "12"), ("1-2-3", "123")])
def test_masks_are_reduced_to_the_last_four_characters_or_dropped(raw, expected):
    assert normalize_mask(raw) == expected


# ------------------------------------------------------------------ requests and parsing


def test_link_token_request_and_response():
    seen = {}

    def handler(request):
        seen["path"], seen["body"], seen["headers"] = request.url.path, json.loads(request.content), request.headers
        return json_response({"link_token": "link-sandbox-abc", "expiration": "2026-10-21T15:30:00Z"})

    token, expires = plaid_with(handler).create_link_token("usr_1")
    assert (token, expires.isoformat()) == ("link-sandbox-abc", "2026-10-21T15:30:00+00:00")
    assert seen["path"] == "/link/token/create"
    body = seen["body"]
    assert body["user"] == {"client_user_id": "usr_1"} and body["products"] == ["transactions"] and body["country_codes"] == ["US"]
    assert body["optional_products"] == ["investments"]
    assert seen["headers"]["PLAID-SECRET"] == "secret"
    assert "secret" not in json.dumps(body)  # credentials travel in headers, not in the payload


def test_exchange_and_item_lookup():
    def handler(request):
        if request.url.path == "/item/public_token/exchange":
            assert json.loads(request.content) == {"public_token": "public-sandbox-1"}
            return json_response({"access_token": "access-sandbox-1", "item_id": "item-1"})
        return json_response({"item": {"institution_id": "ins_109508"}})

    client = plaid_with(handler)
    assert client.exchange_public_token("public-sandbox-1") == ("access-sandbox-1", "item-1")
    assert client.get_item_institution("access-sandbox-1") == "ins_109508"


def test_transaction_sync_follows_pagination_and_collects_everything():
    pages = {
        None: {"added": [_txn("t1")], "modified": [], "removed": [], "has_more": True, "next_cursor": "c1"},
        "c1": {"added": [_txn("t2")], "modified": [_txn("t0", amount=9.99)], "removed": [{"transaction_id": "gone"}], "has_more": False, "next_cursor": "c2"},
    }
    requests = []

    def handler(request):
        body = json.loads(request.content)
        requests.append(body.get("cursor"))
        return json_response(pages[body.get("cursor")])

    delta = plaid_with(handler).sync_transactions("tok", None)
    assert requests == [None, "c1"]
    assert [t.plaid_transaction_id for t in delta.added] == ["t1", "t2"]
    assert delta.modified[0].amount == Decimal("9.99") and delta.removed == ["gone"] and delta.next_cursor == "c2"
    first = delta.added[0]
    assert (first.category_primary, first.category_detailed, first.pending) == ("FOOD_AND_DRINK", "FOOD_AND_DRINK_GROCERIES", False)


def test_transaction_sync_restarts_when_data_changes_mid_pagination():
    calls = {"n": 0}

    def handler(request):
        calls["n"] += 1
        if calls["n"] == 2:
            return json_response({"error_type": "TRANSACTIONS_ERROR", "error_code": "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"}, 400)
        has_more = calls["n"] == 1
        return json_response({"added": [], "modified": [], "removed": [], "has_more": has_more, "next_cursor": f"c{calls['n']}"})

    assert plaid_with(handler).sync_transactions("tok", "start").next_cursor == "c3"
    assert calls["n"] == 3


def test_holdings_are_joined_with_their_securities():
    payload = {
        "holdings": [{"account_id": "a1", "security_id": "s1", "quantity": 2.5, "institution_price": 10.1, "institution_value": 25.25, "cost_basis": 20.0},
                     {"account_id": "a1", "security_id": "s2", "quantity": 100, "institution_price": 1, "institution_value": 100}],
        "securities": [{"security_id": "s1", "name": "Index Fund", "ticker_symbol": "IDX", "type": "etf", "is_cash_equivalent": False},
                       {"security_id": "s2", "name": "Cash", "ticker_symbol": None, "type": "cash", "is_cash_equivalent": True}],
    }  # fmt: skip
    h = plaid_with(lambda r: json_response(payload)).get_holdings("tok")
    assert (h[0].symbol, h[0].name, h[0].quantity, h[0].value, h[0].cost_basis) == ("IDX", "Index Fund", Decimal("2.5"), Decimal("25.25"), Decimal("20.0"))
    assert h[1].symbol is None and h[1].is_cash_equivalent and h[1].cost_basis is None


# ------------------------------------------------------------------ errors


@pytest.mark.parametrize(
    "error_type,code,kind",
    [
        ("ITEM_ERROR", "INVALID_PUBLIC_TOKEN", "invalid_public_token"),
        ("INVALID_INPUT", "INVALID_FIELD", "invalid_public_token"),
        ("ITEM_ERROR", "ITEM_LOGIN_REQUIRED", "login_required"),
        ("ITEM_ERROR", "PRODUCT_NOT_READY", "not_ready"),
        ("ITEM_ERROR", "PRODUCTS_NOT_SUPPORTED", "unsupported"),
        ("RATE_LIMIT_EXCEEDED", "TRANSACTIONS_LIMIT", "unavailable"),
        ("API_ERROR", "INTERNAL_SERVER_ERROR", "unavailable"),
        ("INSTITUTION_ERROR", "INSTITUTION_DOWN", "unavailable"),
    ],
)
def test_plaid_errors_are_classified(error_type, code, kind):
    client = plaid_with(lambda r: json_response({"error_type": error_type, "error_code": code, "error_message": "x"}, 400))
    with pytest.raises(PlaidError) as exc:
        client.get_accounts("tok")
    assert exc.value.kind == kind and exc.value.plaid_code == code


def test_network_failures_and_garbage_are_just_unavailable():
    def boom(request):
        raise httpx.ConnectTimeout("slow")

    with pytest.raises(PlaidError) as exc:
        plaid_with(boom).get_accounts("tok")
    assert exc.value.kind == "unavailable"
    with pytest.raises(PlaidError) as exc:
        plaid_with(lambda r: httpx.Response(502, text="<html>bad gateway</html>")).get_accounts("tok")
    assert exc.value.kind == "unavailable"


def test_tokens_and_secrets_are_never_logged(caplog):
    caplog.set_level(logging.DEBUG)
    client = plaid_with(lambda r: json_response({"error_type": "API_ERROR", "error_code": "INTERNAL_SERVER_ERROR", "error_message": "access-sandbox-LEAK"}, 500))
    with pytest.raises(PlaidError):
        client.exchange_public_token("public-sandbox-LEAK")
    with pytest.raises(PlaidError):
        client.get_accounts("access-sandbox-LEAK")
    assert "LEAK" not in caplog.text and "secret" not in caplog.text.replace("PLAID-SECRET", "")


def test_unconfigured_plaid_reports_unavailable_instead_of_crashing():
    for call in (lambda p: p.create_link_token("u"), lambda p: p.exchange_public_token("x"), lambda p: p.get_accounts("x")):
        with pytest.raises(PlaidError) as exc:
            call(UnconfiguredPlaid())
        assert exc.value.kind == "unavailable"


def _txn(tid, amount=12.5):
    return {"transaction_id": tid, "account_id": "a1", "date": "2026-10-01", "name": "Fresh Market", "merchant_name": "Fresh Market", "amount": amount,
            "pending": False, "personal_finance_category": {"primary": "FOOD_AND_DRINK", "detailed": "FOOD_AND_DRINK_GROCERIES"}}  # fmt: skip


# ------------------------------------------------------------------ text-generation provider


class StubClient:
    def __init__(self, result=None, error=None):
        self.calls = []
        self.messages = SimpleNamespace(create=self._create)
        self._result, self._error = result, error

    def _create(self, **kwargs):
        self.calls.append(kwargs)
        if self._error:
            raise self._error
        return self._result


def provider(stub):
    llm = AnthropicLLM(Settings(anthropic_api_key="key-for-tests", llm_model="test-model"))
    llm._client = stub
    return llm


def test_provider_call_shape_and_text_extraction():
    stub = StubClient(SimpleNamespace(content=[SimpleNamespace(type="text", text=" Hello "), SimpleNamespace(type="tool_use"), SimpleNamespace(type="text", text="there")]))
    llm = provider(stub)
    assert llm.complete(system="rules", messages=[{"role": "user", "content": "q"}], max_tokens=50) == "Hello there"  # text blocks only, joined, ends trimmed
    call = stub.calls[0]
    assert (call["model"], call["max_tokens"], call["system"], call["messages"]) == ("test-model", 50, "rules", [{"role": "user", "content": "q"}])
    assert llm.model == "test-model" and llm.is_enabled() is True


@pytest.mark.parametrize("error", [TimeoutError("slow"), ConnectionError("down"), RuntimeError("500"), ValueError("bad")])
def test_any_provider_failure_becomes_unavailable(error):
    with pytest.raises(LLMUnavailable):
        provider(StubClient(error=error)).complete(system="s", messages=[{"role": "user", "content": "q"}], max_tokens=10)


def test_empty_provider_reply_is_unavailable():
    with pytest.raises(LLMUnavailable):
        provider(StubClient(SimpleNamespace(content=[]))).complete(system="s", messages=[{"role": "user", "content": "q"}], max_tokens=10)


def test_disabled_provider_and_key_handling():
    off = DisabledLLM()
    assert off.is_enabled() is False
    with pytest.raises(LLMUnavailable):
        off.complete(system="s", messages=[], max_tokens=1)
    assert Settings(anthropic_api_key="").anthropic_api_key is None  # a blank key means "off", not an empty credential
    client = AnthropicLLM(Settings(anthropic_api_key="k", llm_timeout_seconds=7))
    assert client._client.timeout == 7 and client._client.max_retries == 0  # a failure surfaces promptly


# ------------------------------------------------------------------ card payments are transfers


@pytest.mark.parametrize(
    "name",
    ["AUTOMATIC PAYMENT - THANK YOU", "Automatic Payment - Thank You", "CREDIT CARD 3333 PAYMENT *//", "Card Payment", "AUTOPAY 1234", "ONLINE PAYMENT - THANK YOU"],
)
def test_card_payment_lines_labelled_as_loan_payments_are_transfers(name):
    from app.services.categorize import map_category

    assert map_category("LOAN_PAYMENTS", "LOAN_PAYMENTS_OTHER_PAYMENT", name) == "transfer"


def test_real_loan_payments_and_other_categories_are_untouched():
    from app.services.categorize import map_category

    assert map_category("LOAN_PAYMENTS", "LOAN_PAYMENTS_OTHER_PAYMENT", "Student Loan Servicing") == "other"  # genuine spending stays spending
    assert map_category("LOAN_PAYMENTS", "LOAN_PAYMENTS_MORTGAGE_PAYMENT", "Home Loan") == "housing"
    assert map_category("FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "Payment Thank You Cafe") == "dining"  # only loan-payment lines are reinterpreted
    assert map_category(None, None, "Thank you for your payment") == "other"  # no payment-thanks wording match without a loan category
    assert map_category("LOAN_PAYMENTS", None) == "other"  # no name given: behaves as before
