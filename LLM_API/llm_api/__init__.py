"""LLM_API: everything Aura Economics needs to talk to the language model.

The backend imports this package; nothing here imports the backend. See LLM_API/README.md.
"""

from llm_api.config import DEFAULT_EFFORT, DEFAULT_MODEL, EFFORT_LEVELS, MODEL_LABEL, LLMConfig
from llm_api.gateway import AnthropicLLM, DisabledLLM, LLMCutOff, LLMGateway, LLMRefused, LLMUnavailable, build_gateway
from llm_api.keys import resolve_api_key

__all__ = [
    "AnthropicLLM", "DEFAULT_EFFORT", "DEFAULT_MODEL", "DisabledLLM", "EFFORT_LEVELS", "LLMConfig", "MODEL_LABEL",
    "LLMCutOff", "LLMGateway", "LLMRefused", "LLMUnavailable", "build_gateway", "resolve_api_key",
]  # fmt: skip
