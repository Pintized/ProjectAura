"""Profile, onboarding state, preferences, and account deletion."""

import logging

from fastapi import APIRouter, Depends, Response
from pydantic.alias_generators import to_camel
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import get_db
from app.deps import clear_session_cookie, current_user
from app.errors import validation_failed
from app.models import PlaidItem, User
from app.schemas import PreferencesOut, UpdatePreferencesInput, UpdateProfileInput, UserOut
from app.security import ConfigError, decrypt_secret
from app.services.plaid_client import PlaidError, PlaidGateway, get_plaid
from app.services.users import get_preferences

log = logging.getLogger("aura_economics.profile")
router = APIRouter(tags=["profile"])


@router.patch("/me", response_model=UserOut)
def update_profile(body: UpdateProfileInput, user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    # Only fields the client sent are changed; an explicit null is allowed for the income alone.
    for name in body.model_fields_set:
        value = getattr(body, name)
        if value is None and name != "monthly_income_cents":
            raise validation_failed(to_camel(name), "This field cannot be empty.")
        setattr(user, name, value)
    db.commit()
    return user


@router.delete("/me", status_code=204, response_class=Response)
def delete_account(
    user: User = Depends(current_user),
    db: DbSession = Depends(get_db),
    plaid: PlaidGateway = Depends(get_plaid),
    settings: Settings = Depends(get_settings),
):
    """Remove the user and all their data (database cascades), then disconnect their banks at Plaid."""
    tokens = []
    for item in db.scalars(select(PlaidItem).where(PlaidItem.user_id == user.id)):
        try:
            tokens.append(decrypt_secret(item.access_token_encrypted))
        except ConfigError:
            log.warning("Could not decrypt a bank token while deleting an account; skipping its revocation")
    db.delete(user)
    db.commit()
    for token in tokens:  # after the data is gone, so a Plaid outage can't block deletion
        try:
            plaid.remove_item(token)
        except PlaidError:
            log.warning("Plaid item removal failed during account deletion")
    response = Response(status_code=204)
    clear_session_cookie(response, settings)
    return response


@router.get("/me/preferences", response_model=PreferencesOut)
def read_preferences(user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    prefs = get_preferences(db, user)
    db.commit()
    return prefs


@router.patch("/me/preferences", response_model=PreferencesOut)
def update_preferences(body: UpdatePreferencesInput, user: User = Depends(current_user), db: DbSession = Depends(get_db)):
    prefs = get_preferences(db, user)
    for name in body.model_fields_set:
        value = getattr(body, name)
        if value is None:
            raise validation_failed(to_camel(name), "This field cannot be empty.")
        setattr(prefs, name, value)
    db.commit()
    return prefs
