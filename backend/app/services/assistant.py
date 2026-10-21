"""The in-app assistant (UC-LLM-01): answers questions from the user's masked, aggregated data."""

import json
from itertools import combinations

from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.models import ChatMessage, Preference, User
from app.services.context import build_context, figures_in
from app.services.grounding import SYSTEM_RULES, dollar_amounts_in, ungrounded_amounts
from app.services.llm import LLMGateway, LLMUnavailable

HISTORY_TURNS = 10
MAX_REPLY_CHARS = 4000
NO_ACCOUNTS_REPLY = (
    "I don't see any linked accounts yet. Link an account from the Accounts page and I can answer questions "
    "about your spending, income, and budgets."
)

_STYLE = (
    " You are the assistant inside Aura Economics. Answer the user's question about their own finances using only the context below. "
    "Be concise (about 150 words at most). If the context doesn't contain what is needed, say so plainly instead of guessing. "
    "Use their first name only to greet them. Context about the user (masked and aggregated):\nCONTEXT: "
)


def allowed_figures(context: dict, question: str) -> set[int]:
    """Figures a reply may state: those in the context, those the user typed, and sums or differences of two of them."""
    base = figures_in(context) | set(dollar_amounts_in(question))
    derived = set()
    for a, b in combinations(sorted(base), 2):
        derived.add(a + b)
        derived.add(abs(a - b))
    return base | derived


def _conversation(history: list[ChatMessage], question: str) -> list[dict]:
    """Alternating user/assistant turns that start with a user turn and end with the new question."""
    turns: list[dict] = []
    for m in history:
        if turns and turns[-1]["role"] == m.role:
            turns[-1]["content"] += "\n" + m.content
        elif turns or m.role == "user":
            turns.append({"role": m.role, "content": m.content})
    if turns and turns[-1]["role"] == "user":
        turns[-1]["content"] += "\n" + question
    else:
        turns.append({"role": "user", "content": question})
    return turns


def answer_question(db: DbSession, user: User, prefs: Preference, llm: LLMGateway, question: str, has_accounts: bool) -> str:
    """The reply text. Raises LLMUnavailable if the model can't give an acceptable answer; nothing is saved here."""
    if not has_accounts:
        return NO_ACCOUNTS_REPLY
    context = build_context(db, user, prefs, include_name=True)
    history = list(
        reversed(
            db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id).order_by(ChatMessage.seq.desc()).limit(HISTORY_TURNS)).all()
        )
    )
    messages = _conversation(history, question)
    allowed = allowed_figures(context, question)
    system = SYSTEM_RULES + _STYLE + json.dumps(context)
    db.commit()  # end the read transaction; the model call can take seconds
    note = ""
    for _attempt in range(2):
        reply = llm.complete(system=system + note, messages=messages, max_tokens=700).strip()
        if reply and len(reply) <= MAX_REPLY_CHARS and not ungrounded_amounts(reply, allowed):
            return reply
        note = "\nYour previous answer stated dollar figures that are not in the context. Answer again using only figures from the context."
    raise LLMUnavailable("reply did not match the data")
