"""A live check that the key, the model, and Ask AI's prompt work together:

    python -m llm_api.smoke [--effort low] [--timeout 12] [--question "..."]

Defaults come from the LLM_MODEL, LLM_EFFORT, LLM_TIMEOUT_SECONDS and LLM_API_KEY_FILE environment variables when they
are set, else the built-in defaults. It does not read backend/.env.

It sends Ask AI's real prompt with made-up figures to the model (one or two calls; a fraction of a cent),
prints the reply, and exits non-zero if the model couldn't answer. It never prints the API key.
"""

import argparse
import logging
import os
import sys
import time

from llm_api.assistant import generate_reply
from llm_api.config import DEFAULT_EFFORT, DEFAULT_MODEL, DEFAULT_TIMEOUT_SECONDS, EFFORT_LEVELS
from llm_api.gateway import AnthropicLLM, LLMUnavailable, build_gateway

# Shaped like the backend's build_context() output; every figure is made up.
SAMPLE_CONTEXT = {
    "today": "2026-10-21",
    "linkedAccounts": 2,
    "balancesByAccountType": {"checking": {"totalDollars": 2450.12}, "credit": {"totalDollars": 612.4}},
    "netWorthDollars": 1837.72,
    "monthlyIncomeEstimatedFromDepositsDollars": 3200.0,
    "monthlySpendingAverageLast90DaysDollars": 2780.0,
    "spendingLast30DaysDollars": 2915.36,
    "spendingByCategory": [
        {"category": "housing", "monthlyAverageLast90DaysDollars": 1200.0, "last30DaysDollars": 1200.0, "previous30DaysDollars": 1200.0},
        {"category": "groceries", "monthlyAverageLast90DaysDollars": 420.0, "last30DaysDollars": 398.77, "previous30DaysDollars": 441.02},
        {"category": "dining out", "monthlyAverageLast90DaysDollars": 310.0, "last30DaysDollars": 402.18, "previous30DaysDollars": 288.5},
    ],
    "investments": {"totalValueDollars": 0, "mixPercent": {}},
    "budgetsThisMonth": [{"category": "dining out", "monthlyLimitDollars": 350.0, "spentThisMonthDollars": 402.18, "typicalPurchaseDollars": 26.81}],
    "largestPurchasesLast30Days": [{"merchant": "Rent Co", "amountDollars": 1200.0, "date": "2026-10-01"}],
    "recurringSubscriptions": [{"merchant": "StreamFlix", "amountDollars": 15.49, "lastChargedOn": "2026-10-12"}],
    "firstName": "Sam",
}  # fmt: skip
DEFAULT_QUESTION = "Am I overspending on dining out this month?"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m llm_api.smoke", description="Ask the model one Ask AI question with made-up figures.")
    env = os.environ.get
    parser.add_argument("--model", default=env("LLM_MODEL") or DEFAULT_MODEL)
    parser.add_argument("--effort", default=env("LLM_EFFORT") or DEFAULT_EFFORT, choices=EFFORT_LEVELS)
    parser.add_argument("--timeout", type=float, default=float(env("LLM_TIMEOUT_SECONDS") or DEFAULT_TIMEOUT_SECONDS), help="seconds")
    parser.add_argument("--question", default=DEFAULT_QUESTION)
    parser.add_argument("--key-file", default=env("LLM_API_KEY_FILE") or None, help="read the key from this file instead of LLM_API/APIKey.txt")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")
    logging.getLogger("aura_economics.llm").setLevel(logging.DEBUG)  # key location, model, timing, token counts
    llm = build_gateway(model=args.model, effort=args.effort, timeout_seconds=args.timeout, key_file=args.key_file, fallback_key=os.environ.get("ANTHROPIC_API_KEY"))
    if not isinstance(llm, AnthropicLLM):
        print("No API key found. Put it in LLM_API/APIKey.txt (see LLM_API/README.md).", file=sys.stderr)
        return 2

    print(f"Q: {args.question}")
    started = time.monotonic()
    try:
        reply = generate_reply(llm, context=SAMPLE_CONTEXT, history=[], question=args.question)
    except LLMUnavailable as exc:
        print(f"FAILED: the model could not answer ({exc}). The log line above says why.", file=sys.stderr)
        return 1
    print(f"A ({time.monotonic() - started:.1f}s): {reply}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
