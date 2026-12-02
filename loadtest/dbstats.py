"""What the database did during a load test.

    uv run python -m loadtest.dbstats reset    # before the run (run.sh does this)
    uv run python -m loadtest.dbstats report   # after it

The report has the queries that took the most database time in total
(pg_stat_statements), and for each table how often it was read in full
("seq scans") versus through an index. A big table with many seq scans is
usually a missing index.

pg_stat_statements has to be loaded when Postgres starts
(shared_preload_libraries); loadtest/compose.yml does that for Docker.
"""

import sys

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_engine

TOP_QUERIES = """
SELECT calls,
       round(total_exec_time::numeric / 1000, 1) AS total_s,
       round(mean_exec_time::numeric, 2) AS mean_ms,
       rows,
       left(regexp_replace(query, '\\s+', ' ', 'g'), 150) AS query
FROM pg_stat_statements
WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
ORDER BY total_exec_time DESC
LIMIT 12
"""

TABLES = """
SELECT s.relname AS table, c.reltuples::bigint AS rows_about, s.seq_scan,
       s.seq_tup_read AS rows_read_by_seq_scans, coalesce(s.idx_scan, 0) AS idx_scan
FROM pg_stat_user_tables s JOIN pg_class c ON c.oid = s.relid
ORDER BY s.seq_tup_read DESC
LIMIT 8
"""


def print_table(session: Session, sql: str) -> None:
    result = session.execute(text(sql))
    columns = list(result.keys())
    rows = [[str(v) for v in row] for row in result]
    widths = [
        max(len(c), *(len(r[i]) for r in rows)) if rows else len(c)
        for i, c in enumerate(columns)
    ]
    print("  ".join(c.ljust(w) for c, w in zip(columns, widths)))
    for row in rows:
        print("  ".join(v.ljust(w) for v, w in zip(row, widths)))


def main() -> None:
    action = sys.argv[1] if len(sys.argv) > 1 else "report"
    settings = get_settings()
    if settings.app_env != "loadtest":
        raise SystemExit(
            f"APP_ENV is '{settings.app_env}'; this only runs with APP_ENV=loadtest."
        )
    with Session(get_engine(settings)) as session:
        if action == "reset":
            session.execute(text("SELECT pg_stat_reset()"))
            try:
                session.execute(
                    text("CREATE EXTENSION IF NOT EXISTS pg_stat_statements")
                )
                session.execute(text("SELECT pg_stat_statements_reset()"))
            except DBAPIError:
                print(
                    "pg_stat_statements is not loaded: the report will only have table scans."
                )
            session.commit()
            return

        print("== Queries that took the most database time ==")
        try:
            with session.begin_nested():
                print_table(session, TOP_QUERIES)
        except DBAPIError:
            print(
                "(pg_stat_statements is not loaded; see the top of loadtest/dbstats.py)"
            )
        print("\n== Tables: full scans vs index use ==")
        print_table(session, TABLES)


if __name__ == "__main__":
    main()
