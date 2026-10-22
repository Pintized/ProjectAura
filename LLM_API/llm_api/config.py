"""Which model to call, and how."""

from dataclasses import dataclass, field

DEFAULT_MODEL = "claude-haiku-5-5"
# What saved plans record and the Plan page shows as their model (NFR15), so the model itself is never named to users.
MODEL_LABEL = "aura-ai"

# How much the model thinks before it answers. The model's own default is "medium"; "low" keeps Ask AI quick.
EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max")
DEFAULT_EFFORT = "low"

DEFAULT_TIMEOUT_SECONDS = 12.0


@dataclass(frozen=True)
class LLMConfig:
    api_key: str = field(repr=False)  # never printed, even when the config is logged
    model: str = DEFAULT_MODEL
    effort: str = DEFAULT_EFFORT
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS
    # No SDK-level retries: the plan endpoint has a 15 s target, so a failure should surface promptly.
    max_retries: int = 0

    def __post_init__(self):
        if self.effort not in EFFORT_LEVELS:
            raise ValueError(f"effort must be one of: {', '.join(EFFORT_LEVELS)}")
