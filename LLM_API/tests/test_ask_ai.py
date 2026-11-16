"""Ask AI's prompt and reply loop, with a scripted stand-in for the model."""

import json
import logging

import pytest

from llm_api import LLMCutOff, LLMRefused, LLMUnavailable
from llm_api.assistant import MAX_REPLY_CHARS, REFUSAL_REPLY, REPLY_MAX_TOKENS, allowed_figures, conversation, generate_reply, system_prompt
from llm_api.grounding import SYSTEM_RULES

CONTEXT = {
    "today": "2026-10-21",
    "spendingLast30DaysDollars": 1250.5,
    "budgetsThisMonth": [{"category": "dining out", "monthlyLimitDollars": 300, "spentThisMonthDollars": 320}],
    "firstName": "Sam",
}
QUESTION = "How much did I spend?"


class ScriptedLLM:
    """Answers with the replies it was given, in order; an exception in the script is raised instead."""

    model = "scripted"

    def __init__(self, *replies):
        self.replies, self.calls = list(replies), []

    def is_enabled(self) -> bool:
        return True

    def complete(self, *, system: str, messages: list[dict], max_tokens: int, json_mode: bool = False) -> str:
        self.calls.append({"system": system, "messages": messages, "max_tokens": max_tokens})
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


def ask(llm, history=()):
    return generate_reply(llm, context=CONTEXT, history=list(history), question=QUESTION)


def test_a_grounded_reply_is_returned():
    llm = ScriptedLLM("  Sam, you spent $1,251 in the last 30 days.  ")
    assert ask(llm) == "Sam, you spent $1,251 in the last 30 days."  # $1,250.50 rounded is fine
    call = llm.calls[0]
    assert call["system"] == system_prompt(CONTEXT) and call["system"].startswith(SYSTEM_RULES) and call["system"].endswith(json.dumps(CONTEXT))
    assert call["messages"] == [{"role": "user", "content": QUESTION}] and call["max_tokens"] == REPLY_MAX_TOKENS


def test_an_invented_figure_gets_one_retry_with_a_note():
    llm = ScriptedLLM("You spent $9,999.", "You spent $1,251.")
    assert ask(llm) == "You spent $1,251."
    assert "figures that are not in the context" in last_turn(llm.calls[1])
    assert llm.calls[1]["system"] == llm.calls[0]["system"]  # unchanged, so the cached system prompt is reused
    assert "figures that are not in the context" not in last_turn(llm.calls[0])


def test_a_too_long_reply_gets_one_retry_with_a_note():
    llm = ScriptedLLM("x" * (MAX_REPLY_CHARS + 1), "Short.")
    assert ask(llm) == "Short."
    assert "too long" in last_turn(llm.calls[1])


def test_a_cut_off_reply_gets_one_retry_asking_for_a_shorter_answer():
    llm = ScriptedLLM(LLMCutOff("reply cut off"), "Short.")
    assert ask(llm) == "Short."
    assert "too long" in last_turn(llm.calls[1])


def test_rejected_replies_are_logged(caplog):
    caplog.set_level(logging.INFO, logger="aura_economics.llm")
    with pytest.raises(LLMUnavailable):
        ask(ScriptedLLM("You spent $9,999.", "Still $9,999."))
    assert caplog.text.count("dollar figure(s) not in the user's data") == 2 and "gave up" in caplog.text
    assert "9,999" not in caplog.text  # counts only, never the reply


def test_the_figures_retry_note_explains_what_ifs():
    llm = ScriptedLLM("Halving it saves $124.", "That's about half of your $320.")
    assert ask(llm) == "That's about half of your $320."
    assert "describe the change in words" in last_turn(llm.calls[1])


def last_turn(call: dict) -> str:
    assert call["messages"][-1]["role"] == "user"
    return call["messages"][-1]["content"]


def test_two_unusable_replies_mean_unavailable():
    with pytest.raises(LLMUnavailable):
        ask(ScriptedLLM("You spent $9,999.", ""))


def test_a_refusal_is_answered_politely_and_not_retried():
    llm = ScriptedLLM(LLMRefused("cyber"))
    assert ask(llm) == REFUSAL_REPLY and len(llm.calls) == 1


def test_an_outage_is_not_mistaken_for_a_refusal():
    with pytest.raises(LLMUnavailable) as exc:
        ask(ScriptedLLM(LLMUnavailable("APITimeoutError")))
    assert not isinstance(exc.value, LLMRefused)


def test_history_is_sent_as_alternating_turns():
    llm = ScriptedLLM("Fine.")
    ask(llm, [("user", "Hi"), ("assistant", "Hello Sam.")])
    assert llm.calls[0]["messages"] == [{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "Hello Sam."}, {"role": "user", "content": QUESTION}]


def test_conversation_starts_with_the_user_merges_repeats_and_ends_with_the_question():
    history = [("assistant", "orphan reply"), ("user", "q1"), ("assistant", "a1"), ("assistant", "a1b"), ("user", "q2")]
    assert conversation(history, "q3") == [
        {"role": "user", "content": "q1"},
        {"role": "assistant", "content": "a1\na1b"},
        {"role": "user", "content": "q2\nq3"},  # never ends on an assistant turn: the model rejects a prefill
    ]
    assert conversation([], "hi") == [{"role": "user", "content": "hi"}]


def test_allowed_figures_include_typed_amounts_and_simple_sums():
    allowed = allowed_figures({"aDollars": 100, "bDollars": 40}, "Can I afford $25?")
    assert {10000, 4000, 2500} <= allowed  # context and question
    assert {14000, 12500, 6500, 6000, 7500, 1500} <= allowed  # pairwise sums and differences
