"""Waits until one of the databases in DATABASE_URL accepts changes.

Used by scripts/docker-entrypoint.sh. After a start it takes a moment until Patroni has
agreed on a primary, and on the very first start until the database exists.
"""

import sys
import time

from sqlalchemy import create_engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.pool import NullPool

from app.core.config import get_settings
from app.core.db import CONNECT_ARGS, get_database_url

WAIT_SECONDS = 180


def main() -> None:
    engine = create_engine(
        get_database_url(get_settings()), poolclass=NullPool, connect_args=CONNECT_ARGS
    )
    deadline = time.monotonic() + WAIT_SECONDS
    while True:
        try:
            engine.connect().close()
            return
        except OperationalError as exc:
            if time.monotonic() > deadline:
                sys.exit(f"No database accepts changes after {WAIT_SECONDS} s: {exc}")
        time.sleep(1)


if __name__ == "__main__":
    main()
