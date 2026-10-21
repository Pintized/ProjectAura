"""The language-model gateway. The model is only ever called from the server; the key never reaches the browser."""

import logging
from typing import Protocol

import anthropic

from app.config import Settings, get_settings

log = logging.getLogger("aura_economics.llm")


class LLMUnavailable(Exception):
    """The model failed, timed out, returned something unusable, or is switched off."""


class LLMGateway(Protocol):
    model: str

    def is_enabled(self) -> bool: ...

    def complete(self, *, system: str, messages: list[dict], max_tokens: int, json_mode: bool = False) -> str: ...


class AnthropicLLM:
    def __init__(self, settings: Settings):
        self.model = settings.llm_model
        # No SDK-level retries: the plan endpoint has a 15 s target, so a failure should surface promptly.
        self._client = anthropic.Anthropic(api_key=settings.anthropic_api_key, timeout=settings.llm_timeout_seconds, max_retries=0)

    def is_enabled(self) -> bool:
        return True

    def complete(self, *, system: str, messages: list[dict], max_tokens: int, json_mode: bool = False) -> str:
        try:
            response = self._client.messages.create(model=self.model, max_tokens=max_tokens, system=system, messages=messages)
        except Exception as exc:  # noqa: BLE001  any SDK, network, or timeout failure means "unavailable"
            log.warning("Model call failed: %s", type(exc).__name__)
            raise LLMUnavailable(type(exc).__name__) from exc
        text = "".join(block.text for block in response.content if getattr(block, "type", None) == "text").strip()
        if not text:
            raise LLMUnavailable("empty response")
        return text


class DisabledLLM:
    """Used when no API key is configured: every call reports the model as unavailable."""

    model = "disabled"

    def is_enabled(self) -> bool:
        return False

    def complete(self, **_) -> str:
        raise LLMUnavailable("not configured")


_client: LLMGateway | None = None


def get_llm() -> LLMGateway:
    """FastAPI dependency. Tests replace it with a fake."""
    global _client
    if _client is None:
        settings = get_settings()
        _client = AnthropicLLM(settings) if settings.anthropic_api_key else DisabledLLM()
    return _client
