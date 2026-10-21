"""Registration, sign-in, sign-out, and session lookup."""

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import get_db
from app.deps import clear_session_cookie, current_user, end_session, start_session
from app.errors import ApiError
from app.models import Preference, User
from app.schemas import LoginInput, RegisterInput, UserOut
from app.security import burn_password_check, hash_password, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])

_EMAIL_TAKEN = "An account with this email already exists."


@router.post("/register", status_code=201, response_model=UserOut)
def register(
    body: RegisterInput,
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    email = str(body.email).lower()
    if db.scalar(select(User.id).where(User.email == email)):
        raise ApiError(409, "email_taken", _EMAIL_TAKEN, {"email": [_EMAIL_TAKEN]})
    user = User(email=email, display_name=body.display_name, password_hash=hash_password(body.password))
    user.preferences = Preference()
    db.add(user)
    try:
        db.flush()
    except IntegrityError:  # two registrations for one email raced past the check above
        db.rollback()
        raise ApiError(409, "email_taken", _EMAIL_TAKEN, {"email": [_EMAIL_TAKEN]}) from None
    end_session(db, request, settings)
    start_session(db, response, user, settings)
    db.commit()
    return user


@router.post("/login", response_model=UserOut)
def login(
    body: LoginInput,
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    user = db.scalar(select(User).where(User.email == str(body.email).lower()))
    # One message and similar timing for an unknown email and a wrong password, so accounts can't be discovered.
    if user is None:
        burn_password_check(body.password)
    if user is None or not verify_password(body.password, user.password_hash):
        raise ApiError(401, "invalid_credentials", "Email or password is incorrect.")
    end_session(db, request, settings)
    start_session(db, response, user, settings)
    db.commit()
    return user


@router.post("/logout", status_code=204, response_class=Response)
def logout(request: Request, db: DbSession = Depends(get_db), settings: Settings = Depends(get_settings)):
    end_session(db, request, settings)
    db.commit()
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user
