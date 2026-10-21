"""
Profile and preferences (frontend/docs/API_CONTRACT.md §3.2): onboarding answers
(Scope FR19), account deletion (Scope FR20, DATA-USER), and per-user settings.
"""
from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.auth import sessions
from app.database import get_db
from app.dependencies import get_current_user
from app.models import Preferences, User
from app.schemas import PreferencesOut, UpdatePreferencesInput, UpdateProfileInput, UserOut

router = APIRouter(prefix="/me", tags=["profile"])


@router.patch("", response_model=UserOut)
def update_profile(payload: UpdateProfileInput, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Partial update: only the fields that were sent change. Onboarding ends with onboardingComplete=true."""
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(user, field, value)
    db.commit()
    db.refresh(user)
    return user


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Deletes the user and ALL their data (sessions and preferences today; accounts,
    transactions, budgets, plans and chat once they exist) and ends the session.
    """
    db.delete(user)
    db.commit()
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    sessions.clear_cookie(response)
    return response


def _preferences_for(user: User, db: Session) -> Preferences:
    if user.preferences is None:  # users created before preferences existed
        user.preferences = Preferences()
        db.commit()
        db.refresh(user)
    return user.preferences


@router.get("/preferences", response_model=PreferencesOut)
def get_preferences(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _preferences_for(user, db)


@router.patch("/preferences", response_model=PreferencesOut)
def update_preferences(payload: UpdatePreferencesInput, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Returns the FULL preferences; the Settings page updates optimistically and rolls back on error."""
    prefs = _preferences_for(user, db)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(prefs, field, value)
    db.commit()
    db.refresh(prefs)
    return prefs
