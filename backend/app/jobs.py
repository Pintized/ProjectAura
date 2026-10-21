"""Scheduled work. Run the daily refresh from cron or a task scheduler:

    python -m app.jobs refresh

Only users whose refresh cadence preference is "daily" are refreshed; "manual" users are left alone.
"""

import json
import sys

from app.db import session_factory
from app.services.plaid_client import get_plaid
from app.services.sync import refresh_all_due


def main(argv: list[str]) -> int:
    if argv[1:] != ["refresh"]:
        print("usage: python -m app.jobs refresh", file=sys.stderr)
        return 2
    with session_factory()() as db:
        print(json.dumps(refresh_all_due(db, get_plaid())))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
