"""Assistant chat history and sending a message."""

from datetime import timedelta

from fastapi import APIRouter, Depends, Response
from llm_api import LLMGateway, LLMUnavailable
from llm_api.grounding import AI_DISCLAIMER
from sqlalchemy import delete, select
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import get_db, utcnow
from app.deps import current_user, get_llm
from app.errors import ApiError
from app.models import Account, ChatMessage, User
from app.ratelimit import check_usage
from app.schemas import ChatHistory, SendMessageInput, SendMessageResult
from app.services.assistant import answer_question
from app.services.users import get_preferences

router = APIRouter(tags=["assistant"])


def _unavailable() -> ApiError:
    return ApiError(503, "llm_unavailable", "AI assistant is temporarily unavailable.")


@router.get("/assistant/messages", response_model=ChatHistory)
def get_history(user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    rows = db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id).order_by(ChatMessage.seq)).all()
    return {"items": rows}


@router.post("/assistant/messages", status_code=201, response_model=SendMessageResult)
def send_message(
    body: SendMessageInput,
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    llm: LLMGateway = Depends(get_llm),
    settings: Settings = Depends(get_settings),
):
    if not llm.is_enabled():
        raise _unavailable()
    has_accounts = db.scalar(select(Account.id).where(Account.user_id == user.id).limit(1)) is not None
    if has_accounts:  # without accounts the reply is fixed text and the model isn't called
        check_usage(f"assistant:{user.id}", settings.assistant_max_per_user, settings.usage_window_seconds, "AI questions")
    try:
        reply_text = answer_question(db, user, get_preferences(db, user), llm, body.content, has_accounts)
    except LLMUnavailable:
        db.rollback()
        raise _unavailable() from None  # UC-LLM-01 alt 3a: neither message is saved, so the history is unchanged

    now = utcnow()
    user_message = ChatMessage(user_id=user.id, role="user", content=body.content, created_at=now, disclaimer=None)
    reply = ChatMessage(user_id=user.id, role="assistant", content=reply_text, created_at=now + timedelta(milliseconds=1), disclaimer=AI_DISCLAIMER)
    db.add_all([user_message, reply])  # both are saved together or not at all
    db.commit()
    return {"user_message": user_message, "reply": reply}


@router.delete("/assistant/messages", status_code=204, response_class=Response)
def clear_history(user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    db.execute(delete(ChatMessage).where(ChatMessage.user_id == user.id))
    db.commit()
    return Response(status_code=204)
