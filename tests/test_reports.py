"""The vendor's report, added up by the database."""

from collections.abc import Callable
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.auth.models import User
from app.auth.states import UserRole
from app.menu.models import MenuItem
from app.orders.models import Order, OrderItem
from app.orders.pickup import TAIWAN
from app.orders.states import OrderStatus
from app.payments.models import Payment
from app.payments.states import PaymentMethod, PaymentStatus
from app.reports.schemas import ReportRange, ReportRead
from app.reports.service import own_report, periods

Headers = Callable[..., dict[str, str]]

# A Wednesday, 12:40 in Taiwan. In UTC it is still 04:40.
NOW = datetime(2026, 12, 23, 12, 40, tzinfo=TAIWAN)


@pytest.fixture
def sessions(client: TestClient) -> sessionmaker[Session]:
    return client.app.state.session_factory  # type: ignore[attr-defined, no-any-return]


@pytest.fixture
def vendor_id(make_vendor: Callable[..., int]) -> int:
    return make_vendor("Test Bento", "測試便當")


@pytest.fixture
def staff(auth_headers: Headers, vendor_id: int) -> dict[str, str]:
    return auth_headers("staff01", UserRole.STAFF, vendor_id=vendor_id)


@pytest.fixture
def items(sessions: sessionmaker[Session], vendor_id: int) -> dict[str, int]:
    """Six dishes, a to f; name -> id."""
    with sessions() as session:
        rows = [
            MenuItem(
                vendor_id=vendor_id,
                item_name_zh=name,
                item_name_en=name,
                category_zh="便當",
                category_en="Bento",
                price=100,
                prep_minutes=5,
            )
            for name in "abcdef"
        ]
        session.add_all(rows)
        session.commit()
        return {row.item_name_en: row.id for row in rows}


@pytest.fixture
def sell(
    sessions: sessionmaker[Session],
    staff: dict[str, str],
    vendor_id: int,
    items: dict[str, int],
) -> Callable[..., None]:
    def add(
        at: datetime,
        *lines: tuple[str, int, int],  # dish, quantity, unit price
        payment: PaymentStatus | None = None,
        ready_after: int | None = None,
        **fields: object,
    ) -> None:
        with sessions() as session:
            user_id = session.scalars(
                select(User.id).where(User.student_id == "staff01")
            ).one()
            order = Order(
                vendor_id=vendor_id,
                user_id=user_id,
                created_at=at,
                items=[
                    OrderItem(item_id=items[dish], quantity=quantity, unit_price=price)
                    for dish, quantity, price in lines or [("a", 1, 100)]
                ],
                **{"status": OrderStatus.PICKED_UP, **fields},
            )
            if ready_after is not None:
                order.ready_at = at + timedelta(minutes=ready_after)
            session.add(order)
            session.flush()
            if payment is not None:
                session.add(
                    Payment(
                        order_id=order.id,
                        amount=100,
                        status=payment,
                        method=PaymentMethod.MOCK,
                        trade_no=f"test-{order.id}",
                        expires_at=at + timedelta(minutes=15),
                    )
                )
            session.commit()

    return add


@pytest.fixture
def report(
    sessions: sessionmaker[Session], staff: dict[str, str]
) -> Callable[..., ReportRead]:
    def make(range_: ReportRange = ReportRange.TODAY) -> ReportRead:
        with sessions() as session:
            user = session.scalars(select(User).where(User.student_id == "staff01"))
            return own_report(session, user.one(), range_, NOW)

    return make


def test_today_starts_at_midnight_in_taiwan(
    sell: Callable[..., None], report: Callable[..., ReportRead]
) -> None:
    sell(NOW.replace(hour=0, minute=0))  # 16:00 the day before in UTC
    sell(NOW.replace(hour=0, minute=0) - timedelta(minutes=1))
    assert report().current.order_count == 1
    assert report(ReportRange.WEEK).current.order_count == 2


@pytest.mark.parametrize(
    ("range_", "days", "back"),
    [
        (ReportRange.TODAY, 1, 7),
        (ReportRange.WEEK, 7, 7),
        (ReportRange.MONTH, 30, 30),
    ],
)
def test_what_a_report_is_compared_with(
    range_: ReportRange, days: int, back: int
) -> None:
    current, previous = periods(range_, NOW)
    assert current.end == NOW
    assert current.start == datetime(2026, 12, 23, tzinfo=TAIWAN) - timedelta(
        days=days - 1
    )
    # Up to the same time of day: half a day is not compared with a whole one
    assert current.start - previous.start == timedelta(days=back)
    assert current.end - previous.end == timedelta(days=back)


def test_sums(sell: Callable[..., None], report: Callable[..., ReportRead]) -> None:
    sell(NOW - timedelta(hours=1), ("a", 2, 120), ("b", 1, 60), ready_after=10)
    sell(NOW - timedelta(hours=2), ("b", 3, 60), ready_after=15)
    # Booked in the morning for noon: nobody waited two hours
    booked = NOW - timedelta(hours=3)
    sell(booked, ready_after=120, pickup_time=NOW)
    sell(NOW - timedelta(hours=1), status=OrderStatus.CANCELLED, pay_at_pickup=True)
    sell(NOW - timedelta(days=7, hours=1), ("a", 1, 100), ready_after=20)

    result = report()
    assert result.current.order_count == 3
    assert result.current.revenue == 300 + 180 + 100
    assert result.current.avg_wait_minutes == 12.5
    assert result.current.cancelled_count == 1
    assert result.previous.order_count == 1
    assert result.previous.revenue == 100
    assert result.previous.avg_wait_minutes == 20


def test_orders_nobody_paid_are_no_sale_and_no_cancellation(
    sell: Callable[..., None], report: Callable[..., ReportRead]
) -> None:
    at = NOW - timedelta(hours=1)
    waiting, cancelled = OrderStatus.CONFIRMING, OrderStatus.CANCELLED
    sell(at, status=waiting)
    sell(at, status=waiting, payment=PaymentStatus.FAILED)
    sell(at, status=cancelled)  # what the worker makes of them
    assert report().current.order_count == 0
    assert report().current.revenue == 0
    assert report().current.cancelled_count == 0
    assert report().top_items == []

    sell(at, status=waiting, payment=PaymentStatus.PAID)
    sell(at, status=waiting, pay_at_pickup=True)
    sell(at, status=cancelled, payment=PaymentStatus.REFUNDED)
    assert report().current.order_count == 2
    assert report().current.revenue == 200
    assert report().current.cancelled_count == 1


def test_half_hours(
    sell: Callable[..., None], report: Callable[..., ReportRead]
) -> None:
    empty = [slot.slot for slot in report().orders_by_slot]
    assert empty == ["11:00", "11:30", "12:00", "12:30", "13:00", "13:30"]

    for hour, minute in [(10, 59), (11, 0), (11, 29), (12, 30)]:
        sell(NOW.replace(hour=hour, minute=minute))
    assert [(slot.slot, slot.count) for slot in report().orders_by_slot] == [
        ("10:30", 1),
        ("11:00", 2),
        ("11:30", 0),
        ("12:00", 0),
        ("12:30", 1),
    ]


def test_top_items(
    sell: Callable[..., None],
    report: Callable[..., ReportRead],
    items: dict[str, int],
) -> None:
    at = NOW - timedelta(hours=1)
    sell(at, ("a", 1, 100), ("b", 5, 10), ("c", 2, 50), ("d", 2, 80), ("e", 3, 10))
    sell(at, ("b", 1, 20), ("f", 1, 30))
    top = [(i.item_id, i.quantity, i.revenue) for i in report().top_items]
    # c and d sold equally often: the one that brought in more comes first
    assert top == [
        (items["b"], 6, 70),
        (items["e"], 3, 30),
        (items["d"], 2, 160),
        (items["c"], 2, 100),
        (items["a"], 1, 100),
    ]


def test_more_orders_than_the_browser_could_download(
    sell: Callable[..., None],
    report: Callable[..., ReportRead],
    sessions: sessionmaker[Session],
    vendor_id: int,
    items: dict[str, int],
) -> None:
    sell(NOW - timedelta(days=20))
    with sessions() as session:
        user_id = session.scalars(
            select(User.id).where(User.student_id == "staff01")
        ).one()
        session.add_all(
            Order(
                vendor_id=vendor_id,
                user_id=user_id,
                created_at=NOW - timedelta(days=1),
                status=OrderStatus.PICKED_UP,
                items=[OrderItem(item_id=items["a"], quantity=1, unit_price=10)],
            )
            for _ in range(2100)
        )
        session.commit()
    result = report(ReportRange.MONTH)
    assert result.current.order_count == 2101
    assert result.current.revenue == 21_000 + 100


def test_each_vendor_sees_its_own_report(
    client: TestClient,
    auth_headers: Headers,
    make_vendor: Callable[..., int],
    staff: dict[str, str],
    sell: Callable[..., None],
) -> None:
    sell(datetime.now(TAIWAN) - timedelta(seconds=1))
    url = "/api/vendors/me/report?range=week"
    mine = client.get(url, headers=staff)
    assert mine.status_code == 200, mine.text
    assert mine.json()["current"]["order_count"] == 1
    assert mine.json()["top_items"][0]["item_name"] == {"zh": "a", "en": "a"}

    other = auth_headers(
        "staff02", UserRole.STAFF, vendor_id=make_vendor("Test Tea Shop")
    )
    assert client.get(url, headers=other).json()["current"]["order_count"] == 0


def test_who_can_ask_for_a_report(
    client: TestClient, auth_headers: Headers, staff: dict[str, str]
) -> None:
    url = "/api/vendors/me/report"
    assert client.get(url).status_code == 401
    assert client.get(url, headers=auth_headers("990000001")).status_code == 403
    new_staff = auth_headers("staff03", UserRole.STAFF)
    assert client.get(url, headers=new_staff).status_code == 404
    assert client.get(f"{url}?range=year", headers=staff).status_code == 422
