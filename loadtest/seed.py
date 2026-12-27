"""Fills the database for a load test and writes the login tokens Locust uses.

    uv run python -m loadtest.seed --students 20000 --history-orders 300000 --stalls 24

loadtest/night.sh runs this by itself.

What it adds (on top of scripts/seed_demo.py's vendors and menus):
- More stalls, as copies of the demo ones, until there are N. The order board shows at
  most 200 unfinished orders; with only the 6 demo stalls, 3,000 students would leave
  each one with more than that, and the test would measure that instead of the speed.
- N student accounts (lt000001, lt000002, ...). They all share one password
  hash, computed once, so seeding 20,000 accounts takes seconds, not minutes.
- One staff account per vendor (lt-staff-<vendor id>), so every stall's order
  board can be simulated.
- Past orders, already picked up or cancelled, spread over the last 30 days.
  Without them the orders table is tiny and slow queries look fast: a full scan
  of 50 rows costs nothing, a full scan of 1,000,000 rows does not.
- loadtest/.tokens.json: a login token for every account above, so the test
  measures ordering and polling, not 20,000 argon2 password checks. (Logging in
  is its own scenario: see the README.)

Only runs when APP_ENV=loadtest, so it cannot be pointed at a real database by
mistake. --reset deletes what an earlier run added first.
"""

import argparse
import json
from pathlib import Path

from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from app.auth.security import create_access_token, hash_password
from app.auth.states import UserRole
from app.core.config import get_settings
from app.core.db import get_engine
from app.menu.models import MenuItem, Vendor

TOKENS_FILE = Path(__file__).resolve().parent / ".tokens.json"
PASSWORD = "loadtest-pass-1"
STALL_MARK = " (load test) "  # in the English name of the copied stalls


def reset(session: Session) -> None:
    lt_users = "SELECT id FROM users WHERE student_id LIKE 'lt%'"
    lt_orders = f"SELECT id FROM orders WHERE user_id IN ({lt_users})"
    session.execute(text(f"DELETE FROM payments WHERE order_id IN ({lt_orders})"))
    session.execute(text(f"DELETE FROM order_items WHERE order_id IN ({lt_orders})"))
    session.execute(text(f"DELETE FROM orders WHERE user_id IN ({lt_users})"))
    session.execute(text("DELETE FROM users WHERE student_id LIKE 'lt%'"))
    lt_vendors = f"SELECT id FROM vendors WHERE name_en LIKE '%{STALL_MARK}%'"
    session.execute(text(f"DELETE FROM menu_items WHERE vendor_id IN ({lt_vendors})"))
    session.execute(text(f"DELETE FROM vendors WHERE id IN ({lt_vendors})"))
    session.commit()


def add_stalls(session: Session, wanted: int) -> None:
    """Copies the demo stalls, menus included, until there are `wanted`."""
    originals = session.scalars(select(Vendor).order_by(Vendor.id)).all()
    menus = {
        vendor.id: session.scalars(
            select(MenuItem).where(MenuItem.vendor_id == vendor.id)
        ).all()
        for vendor in originals
    }
    for n in range(len(originals), wanted):
        original = originals[n % len(originals)]
        vendor = _copy(original, name_en=f"{original.name_en}{STALL_MARK}{n + 1}")
        session.add(vendor)
        session.flush()
        session.add_all(_copy(item, vendor_id=vendor.id) for item in menus[original.id])
    session.flush()


def _copy[T: (Vendor, MenuItem)](row: T, **changes: object) -> T:
    values = {
        column.key: getattr(row, column.key)
        for column in inspect(type(row)).column_attrs
        if column.key != "id"
    }
    return type(row)(**{**values, **changes})


def add_students(session: Session, count: int, password_hash: str) -> None:
    session.execute(
        text(
            """
            INSERT INTO users (student_id, email, phone_number, password_hash, role)
            SELECT 'lt' || lpad(n::text, 6, '0'),
                   'lt' || lpad(n::text, 6, '0') || '@loadtest.invalid',
                   '0900000000', :hash, 'CUSTOMER'
            FROM generate_series(1, :count) AS n
            """
        ),
        {"hash": password_hash, "count": count},
    )


def add_staff(session: Session, password_hash: str) -> None:
    session.execute(
        text(
            """
            INSERT INTO users (student_id, email, phone_number, password_hash, role, vendor_id)
            SELECT 'lt-staff-' || id, 'lt-staff-' || id || '@loadtest.invalid',
                   '0900000000', :hash, 'STAFF', id
            FROM vendors
            """
        ),
        {"hash": password_hash},
    )


def add_history(session: Session, count: int) -> None:
    """Past orders with one line each: 95% picked up, 5% cancelled, over 30 days.

    Each is placed by a random load-test student with a random available item, so
    "my orders" lists and every vendor's share look like real use.
    """
    if count <= 0:
        return
    # Order ids are taken from the sequence up front, so the order lines can be
    # inserted with the same picks (one statement per execute: psycopg sends
    # statements with parameters one at a time)
    session.execute(
        text(
            """
            CREATE TEMP TABLE lt_pick ON COMMIT DROP AS
            SELECT nextval('orders_id_seq') AS order_id,
                   s.ids[1 + floor(random() * array_length(s.ids, 1))::int] AS user_id,
                   m.ids[1 + floor(random() * array_length(m.ids, 1))::int] AS item_id,
                   now() - random() * interval '30 days' AS created_at,
                   CASE WHEN random() < 0.95 THEN 'PICKED_UP' ELSE 'CANCELLED' END AS status
            FROM generate_series(1, :count),
                 (SELECT array_agg(id) AS ids FROM users WHERE student_id ~ '^lt[0-9]') AS s,
                 (SELECT array_agg(id) AS ids FROM menu_items WHERE is_available) AS m
            """
        ),
        {"count": count},
    )
    session.execute(
        text(
            """
            INSERT INTO orders (id, status, created_at, vendor_id, user_id, pay_at_pickup)
            SELECT p.order_id, p.status, p.created_at, m.vendor_id, p.user_id, true
            FROM lt_pick p JOIN menu_items m ON m.id = p.item_id
            """
        )
    )
    session.execute(
        text(
            """
            INSERT INTO order_items (order_id, item_id, quantity, unit_price, options, note)
            SELECT p.order_id, p.item_id, 1, m.price, '[]', ''
            FROM lt_pick p JOIN menu_items m ON m.id = p.item_id
            """
        )
    )


def write_tokens(session: Session) -> int:
    settings = get_settings()
    students = [
        create_access_token(
            user_id, settings, token_version=version, role=UserRole.CUSTOMER
        )
        for user_id, version in session.execute(
            text(
                "SELECT id, token_version FROM users "
                "WHERE student_id ~ '^lt[0-9]' ORDER BY id"
            )
        )
    ]
    staff = {
        str(vendor_id): create_access_token(
            user_id, settings, token_version=version, role=UserRole.STAFF
        )
        for user_id, version, vendor_id in session.execute(
            text(
                "SELECT id, token_version, vendor_id FROM users "
                "WHERE student_id LIKE 'lt-staff-%'"
            )
        )
    }
    TOKENS_FILE.write_text(json.dumps({"students": students, "staff": staff}))
    return len(students)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--students", type=int, default=20_000)
    parser.add_argument("--history-orders", type=int, default=300_000)
    parser.add_argument("--stalls", type=int, default=24)
    parser.add_argument(
        "--reset", action="store_true", help="delete earlier load-test data first"
    )
    parser.add_argument(
        "--tokens-only",
        action="store_true",
        help="only rewrite .tokens.json (tokens last 24 h)",
    )
    args = parser.parse_args()

    settings = get_settings()
    if settings.app_env != "loadtest":
        raise SystemExit(
            f"APP_ENV is '{settings.app_env}'. This script adds thousands of fake "
            "accounts and orders; it only runs with APP_ENV=loadtest."
        )

    with Session(get_engine(settings)) as session:
        if not session.scalar(
            text("SELECT 1 FROM menu_items WHERE is_available LIMIT 1")
        ):
            raise SystemExit(
                "No stalls or menus in the database yet. Load them first: start the app "
                "once with DEMO_PASSWORD set, or run `uv run python -m scripts.seed_demo`."
            )
        if not args.tokens_only:
            if args.reset:
                reset(session)
            elif session.scalar(
                text("SELECT 1 FROM users WHERE student_id LIKE 'lt%' LIMIT 1")
            ):
                raise SystemExit(
                    "Load-test data is already there. Use --reset to start over."
                )
            add_stalls(session, args.stalls)
            # Every stall takes orders, so the load spreads like a real lunch hour
            session.execute(text("UPDATE vendors SET is_accepting_orders = true"))
            password_hash = hash_password(PASSWORD)
            add_students(session, args.students, password_hash)
            add_staff(session, password_hash)
            add_history(session, args.history_orders)
            session.commit()
            # Without the commit the statistics are thrown away, and Postgres reads whole
            # tables because it does not know how big they are
            session.execute(text("ANALYZE"))
            session.commit()
        count = write_tokens(session)

    print(f"Load-test data ready: {count} students, tokens in {TOKENS_FILE}")


if __name__ == "__main__":
    main()
