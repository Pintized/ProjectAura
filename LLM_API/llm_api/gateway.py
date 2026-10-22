"""The gateway to the language model. The model is only ever called from the server; the key never reaches the browser."""

import logging
import time
from typing import Protocol

import anthropic

from llm_api.config import DEFAULT_EFFORT, DEFAULT_MODEL, DEFAULT_TIMEOUT_SECONDS, LLMConfig
from llm_api.keys import DEFAULT_KEY_FILES, resolve_api_key

log = logging.getLogger("aura_economics.llm")

# The model thinks before it answers, and its thinking counts toward max_tokens. Callers size max_tokens for the
# answer alone; this much is added on top so the thinking can't crowd the answer out.
THINKING_HEADROOM = {"low": 1024, "medium": 2048, "high": 4096, "xhigh": 8192, "max": 8192}


class LLMUnavailable(Exception):
    """The model failed, timed out, returned something unusable, or is switched off."""


class LLMRefused(LLMUnavailable):
    """The model's safety checks declined the request (stop_reason "refusal"). Asking again won't change that."""


class LLMCutOff(LLMUnavailable):
    """The reply hit max_tokens before it finished (stop_reason "max_tokens"). Asking for a shorter answer may help."""


class LLMGateway(Protocol):
    model: str

    def is_enabled(self) -> bool: ...

    def complete(self, *, system: str, messages: list[dict], max_tokens: int, json_mode: bool = False) -> str: ...


def reply_text(response) -> str:
    """The text of a Messages API reply: text blocks only (the model can put thinking blocks first), joined and
    trimmed. Raises LLMRefused for a refusal and LLMUnavailable for a reply that is cut off or empty."""
    stop = getattr(response, "stop_reason", None)
    if stop == "refusal":
        category = getattr(getattr(response, "stop_details", None), "category", None)
        log.warning("The model declined the request (category: %s)", category or "unspecified")
        raise LLMRefused(category or "refusal")
    text = "".join(block.text for block in response.content if getattr(block, "type", None) == "text").strip()
    if stop == "max_tokens":
        log.warning("The model's reply was cut off at max_tokens")
        raise LLMCutOff("reply cut off")
    if not text:
        raise LLMUnavailable("empty response")
    return text


class AnthropicLLM:
    """The model through the official SDK: adaptive thinking at a set effort, the system prompt cached, text blocks only."""

    def __init__(self, config: LLMConfig, key_source: str = "the configured key"):
        self.model = config.model
        self.key_source = key_source  # where the key came from (a path or a setting name), never the key
        self.effort = config.effort
        self.timeout_seconds = config.timeout_seconds
        self._client = anthropic.Anthropic(api_key=config.api_key, timeout=config.timeout_seconds, max_retries=config.max_retries)

    def is_enabled(self) -> bool:
        return True

    def create(self, *, system: str, messages: list[dict], max_tokens: int):
        """One Messages API call with this gateway's settings; returns the SDK's Message. Raises LLMUnavailable if the
        call fails for any reason (key, network, timeout, rate limit, server error)."""
        started = time.monotonic()
        try:
            response = self._client.messages.create(
                model=self.model,
                max_tokens=max_tokens + THINKING_HEADROOM[self.effort],
                # Cached: the rules and the user's context repeat on every turn of a conversation.
                system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
                messages=messages,
                output_config={"effort": self.effort},
            )
        except Exception as exc:  # noqa: BLE001  any SDK, network, or timeout failure means "unavailable"
            self._log_failure(exc)
            raise LLMUnavailable(type(exc).__name__) from exc
        usage = getattr(response, "usage", None)
        log.debug(
            "Model %s answered in %.1fs: stop=%s, input=%s (+ cache write %s, cache read %s), output=%s",
            getattr(response, "model", self.model), time.monotonic() - started, getattr(response, "stop_reason", None),
            getattr(usage, "input_tokens", None), getattr(usage, "cache_creation_input_tokens", None),
            getattr(usage, "cache_read_input_tokens", None), getattr(usage, "output_tokens", None),
        )  # fmt: skip
        return response

    def complete(self, *, system: str, messages: list[dict], max_tokens: int, json_mode: bool = False) -> str:
        """The reply text. `json_mode` marks callers that asked for JSON in the prompt; it is used by test doubles."""
        return reply_text(self.create(system=system, messages=messages, max_tokens=max_tokens))

    def _log_failure(self, exc: Exception) -> None:
        """One log line that says what went wrong, without the key or the prompt."""
        request = f" (request {exc.request_id})" if getattr(exc, "request_id", None) else ""
        if isinstance(exc, anthropic.AuthenticationError):
            log.error("Anthropic rejected the API key (HTTP 401)%s. Check %s.", request, self.key_source)
        elif isinstance(exc, anthropic.PermissionDeniedError):
            log.error("This API key is not allowed to use %s (HTTP 403)%s.", self.model, request)
        elif isinstance(exc, anthropic.NotFoundError):
            log.error("Model %s was not found (HTTP 404)%s. Check LLM_MODEL.", self.model, request)
        elif isinstance(exc, anthropic.RateLimitError):
            log.warning("Anthropic rate limit reached (HTTP 429)%s.", request)
        elif isinstance(exc, anthropic.BadRequestError):
            log.error("Anthropic rejected the request (HTTP 400)%s: %s", request, str(getattr(exc, "message", ""))[:300])
        elif isinstance(exc, anthropic.APIStatusError):
            log.warning("Anthropic returned HTTP %s%s.", exc.status_code, request)
        elif isinstance(exc, anthropic.APITimeoutError):  # before APIConnectionError, its parent class
            log.warning("The model did not answer within %ss.", self.timeout_seconds)
        elif isinstance(exc, anthropic.APIConnectionError):
            log.warning("Could not reach the Anthropic API.")
        else:
            log.warning("Model call failed: %s", type(exc).__name__)


class DisabledLLM:
    """Used when no API key is configured: every call reports the model as unavailable."""

    model = "disabled"

    def is_enabled(self) -> bool:
        return False

    def complete(self, **_) -> str:
        raise LLMUnavailable("not configured")


def build_gateway(
    *,
    model: str = DEFAULT_MODEL,
    effort: str = DEFAULT_EFFORT,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    key_file: str | None = None,
    fallback_key: str | None = None,
) -> LLMGateway:
    """The gateway the app should use: the model when a key is found, otherwise DisabledLLM (AI features switch off).
    See keys.resolve_api_key for where the key is looked for."""
    key, source = resolve_api_key(key_file, fallback_key)
    if not key:
        looked = key_file or " and ".join(str(p) for p in DEFAULT_KEY_FILES)
        log.warning("No Anthropic API key found in %s or ANTHROPIC_API_KEY; the assistant, plan and budget tips are off.", looked)
        return DisabledLLM()
    log.info("Language model %s (effort %s), API key from %s", model, effort, source)
    if model != DEFAULT_MODEL:
        log.warning("LLM_MODEL is %s, not the default %s. Remove LLM_MODEL from backend/.env unless that is deliberate.", model, DEFAULT_MODEL)
    return AnthropicLLM(LLMConfig(api_key=key, model=model, effort=effort, timeout_seconds=timeout_seconds), key_source=source)
