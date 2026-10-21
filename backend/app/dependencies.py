"""
Shared FastAPI dependencies: the signed-in user. (The CSRF check lives in
app/middleware.py so it runs before the request body is parsed.)
"""
from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.auth import sessions
from app.config import settings
from app.database import get_db
from app.errors import ApiError
from app.models import User


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    user = sessions.user_for_token(db, request.cookies.get(settings.session_cookie_name))
    if user is None:
        raise ApiError(401, "unauthorized", "Please sign in to continue.")
    return user
