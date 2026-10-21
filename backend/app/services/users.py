"""Small user helpers shared by routers."""

from sqlalchemy.orm import Session as DbSession

from app.models import Preference, User


def get_preferences(db: DbSession, user: User) -> Preference:
    prefs = db.get(Preference, user.id)
    if prefs is None:  # defensive: registration always creates one
        prefs = Preference(user_id=user.id)
        db.add(prefs)
        db.flush()
    return prefs
