"""The gateway to the model, exercised against a stand-in client. Nothing here touches the network."""

import logging
from types import SimpleNamespace

import anthropic
import httpx2
import pytest

from llm_api import DEFAULT_MODEL, AnthropicLLM, DisabledLLM, LLMConfig, LLMCutOff, LLMRefused, LLMUnavailable, build_gateway
from llm_api.gateway import THINKING_HEADROOM

QUESTION = [{"role": "user", "content": "q"}]
THINKING = SimpleNamespace(type="thinking", thinking="", signature="sig")  # the model omits thinking text by default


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


def gateway(stub, **config) -> AnthropicLLM:
    llm = AnthropicLLM(LLMConfig(api_key="key-for-tests", model="test-model", **config))
    llm._client = stub
    return llm


def text(value):
    return SimpleNamespace(type="text", text=value)


def message(*blocks, stop_reason="end_turn", **extra):
    return SimpleNamespace(content=list(blocks), stop_reason=stop_reason, **extra)


def test_call_shape_and_text_extraction():
    stub = StubClient(message(THINKING, text(" Hello "), SimpleNamespace(type="tool_use"), text("there")))
    llm = gateway(stub)
    assert llm.complete(system="rules", messages=QUESTION, max_tokens=50) == "Hello there"  # text blocks only, joined, ends trimmed
    call = stub.calls[0]
    assert (call["model"], call["messages"]) == ("test-model", QUESTION)
    assert call["max_tokens"] == 50 + THINKING_HEADROOM["low"]  # room for thinking on top of the answer
    assert call["system"] == [{"type": "text", "text": "rules", "cache_control": {"type": "ephemeral"}}]
    assert call["output_config"] == {"effort": "low"}
    assert not {"temperature", "top_p", "top_k", "thinking"} & call.keys()  # sampling parameters are a 400 on this model
    assert llm.model == "test-model" and llm.is_enabled() is True


def test_effort_reaches_the_request():
    stub = StubClient(message(text("ok")))
    gateway(stub, effort="medium").complete(system="s", messages=QUESTION, max_tokens=10)
    assert stub.calls[0]["output_config"] == {"effort": "medium"} and stub.calls[0]["max_tokens"] == 10 + THINKING_HEADROOM["medium"]


@pytest.mark.parametrize("error", [TimeoutError("slow"), ConnectionError("down"), RuntimeError("500"), ValueError("bad")])
def test_any_failure_becomes_unavailable(error):
    with pytest.raises(LLMUnavailable):
        gateway(StubClient(error=error)).complete(system="s", messages=QUESTION, max_tokens=10)


_REQUEST = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")


def _status(cls, code):
    return cls("error from the API", response=httpx2.Response(code, request=_REQUEST, headers={"request-id": "req_123"}), body=None)


@pytest.mark.parametrize(
    "error,logged",
    [
        (_status(anthropic.AuthenticationError, 401), "rejected the API key (HTTP 401) (request req_123). Check the configured key"),
        (_status(anthropic.PermissionDeniedError, 403), "not allowed to use test-model"),
        (_status(anthropic.NotFoundError, 404), "Model test-model was not found"),
        (_status(anthropic.RateLimitError, 429), "rate limit"),
        (_status(anthropic.BadRequestError, 400), "rejected the request (HTTP 400)"),
        (_status(anthropic.InternalServerError, 529), "returned HTTP 529"),
        (anthropic.APITimeoutError(request=_REQUEST), "did not answer within 12.0s"),
        (anthropic.APIConnectionError(request=_REQUEST), "Could not reach"),
    ],
)
def test_sdk_errors_are_unavailable_and_logged_by_kind(error, logged, caplog):
    with pytest.raises(LLMUnavailable) as exc:
        gateway(StubClient(error=error)).complete(system="s", messages=QUESTION, max_tokens=10)
    assert not isinstance(exc.value, LLMRefused)
    assert logged in caplog.text and "key-for-tests" not in caplog.text


def test_a_refusal_is_its_own_kind_of_unavailable(caplog):
    refused = message(text("Partial"), stop_reason="refusal", stop_details=SimpleNamespace(category="cyber"))
    with pytest.raises(LLMRefused) as exc:
        gateway(StubClient(refused)).complete(system="s", messages=QUESTION, max_tokens=10)
    assert isinstance(exc.value, LLMUnavailable)  # callers that only know LLMUnavailable still see "no answer"
    assert "declined" in caplog.text and "cyber" in caplog.text


@pytest.mark.parametrize("response", [message(text("Half an ans"), stop_reason="max_tokens"), message(), message(THINKING), message(text("  "))])
def test_a_cut_off_or_empty_reply_is_unavailable(response):
    with pytest.raises(LLMUnavailable):
        gateway(StubClient(response)).complete(system="s", messages=QUESTION, max_tokens=10)


def test_a_cut_off_reply_is_its_own_kind_of_unavailable():
    with pytest.raises(LLMCutOff):
        gateway(StubClient(message(text("Half an ans"), stop_reason="max_tokens"))).complete(system="s", messages=QUESTION, max_tokens=10)


def test_disabled_gateway():
    off = DisabledLLM()
    assert off.is_enabled() is False
    with pytest.raises(LLMUnavailable):
        off.complete(system="s", messages=[], max_tokens=1)


def test_client_settings_and_defaults():
    llm = AnthropicLLM(LLMConfig(api_key="k", timeout_seconds=7))
    assert llm._client.timeout == 7 and llm._client.max_retries == 0  # a failure surfaces promptly
    assert (llm.model, llm.effort) == (DEFAULT_MODEL, "low")


def test_config_hides_the_key_and_checks_effort():
    assert "secret-key" not in repr(LLMConfig(api_key="secret-key"))
    with pytest.raises(ValueError):
        LLMConfig(api_key="k", effort="extreme")


def test_build_gateway(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    key_file = tmp_path / "APIKey.txt"
    key_file.write_text("sk-ant-test-123\n")
    llm = build_gateway(model="m", effort="high", timeout_seconds=5, key_file=str(key_file))
    assert isinstance(llm, AnthropicLLM) and (llm.model, llm.effort, llm._client.api_key, llm._client.timeout) == ("m", "high", "sk-ant-test-123", 5)
    assert str(key_file) in caplog.text and "sk-ant-test-123" not in caplog.text  # says where the key came from, never the key

    empty = tmp_path / "empty.txt"
    empty.write_text("")
    assert isinstance(build_gateway(key_file=str(empty)), DisabledLLM)
    assert build_gateway(key_file=str(empty), fallback_key="sk-ant-env")._client.api_key == "sk-ant-env"
    assert "not the default" in caplog.text  # model "m" is not the default


def test_a_rejected_key_names_where_it_came_from(tmp_path, caplog):
    key_file = tmp_path / "team-key.txt"
    key_file.write_text("sk-ant-test-123\n")
    llm = build_gateway(key_file=str(key_file))
    llm._client = StubClient(error=_status(anthropic.AuthenticationError, 401))
    with pytest.raises(LLMUnavailable):
        llm.complete(system="s", messages=QUESTION, max_tokens=10)
    assert f"Check {key_file}." in caplog.text and "sk-ant-test-123" not in caplog.text
    assert "not the default" not in caplog.text
