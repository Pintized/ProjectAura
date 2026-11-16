"""Scheduled work. Run it once a day from cron or a task scheduler:

    python -m app.jobs daily      # both jobs below
    python -m app.jobs refresh    # refresh users whose refresh cadence preference is "daily"
    python -m app.jobs cleanup    # delete expired sign-in sessions

"Manual" users are left alone by the refresh.
"""

import json
import sys
from datetime import timedelta

from sqlalchemy import delete, or_
from sqlalchemy.orm import Session as DbSession

from app.config import Settings, get_settings
from app.db import session_factory, utcnow
from app.models import PasswordResetToken, Session
from app.services.plaid_client import get_plaid
from app.services.sync import refresh_all_due

COMMANDS = ("daily", "refresh", "cleanup")


def delete_expired_sessions(db: DbSession, settings: Settings) -> int:
    """Removes sessions past their total lifetime or their idle limit. A session is otherwise only deleted when its
    cookie is presented again, so abandoned browsers would keep their rows forever."""
    now = utcnow()
    result = db.execute(
        delete(Session).where(
            or_(Session.expires_at <= now, Session.last_seen_at <= now - timedelta(hours=settings.session_idle_hours))
        )
    )
    db.execute(delete(PasswordResetToken).where(PasswordResetToken.expires_at <= now))  # expired reset links
    db.commit()
    return result.rowcount or 0


def main(argv: list[str]) -> int:
    if len(argv) != 2 or argv[1] not in COMMANDS:
        print(f"usage: python -m app.jobs {{{'|'.join(COMMANDS)}}}", file=sys.stderr)
        return 2
    command = argv[1]
    report: dict[str, object] = {}
    with session_factory()() as db:
        if command in ("daily", "refresh"):
            report["refresh"] = refresh_all_due(db, get_plaid())
        if command in ("daily", "cleanup"):
            report["expiredSessionsDeleted"] = delete_expired_sessions(db, get_settings())
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
