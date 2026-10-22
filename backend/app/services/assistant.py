"""The in-app assistant (UC-LLM-01): the database side. The prompt and the reply loop live in LLM_API (llm_api.assistant)."""

from llm_api import LLMGateway
from llm_api.assistant import HISTORY_TURNS, NO_ACCOUNTS_REPLY, generate_reply
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.models import ChatMessage, Preference, User
from app.services.context import build_context


def answer_question(db: DbSession, user: User, prefs: Preference, llm: LLMGateway, question: str, has_accounts: bool) -> str:
    """The reply text. Raises LLMUnavailable if the model can't give an acceptable answer; nothing is saved here."""
    if not has_accounts:
        return NO_ACCOUNTS_REPLY
    context = build_context(db, user, prefs, include_name=True)
    recent = db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id).order_by(ChatMessage.seq.desc()).limit(HISTORY_TURNS)).all()
    history = [(m.role, m.content) for m in reversed(recent)]
    db.commit()  # end the read transaction; the model call can take seconds
    return generate_reply(llm, context=context, history=history, question=question)
