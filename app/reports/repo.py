"""The sums behind a vendor's report. Postgres adds them up, so the answer is as small
for a month of orders as for a day."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import ColumnElement, and_, exists, extract, func, or_, select
from sqlalchemy.orm import Session

from app.menu.models import MenuItem
from app.orders.models import Order, OrderItem
from app.orders.states import OrderStatus
from app.payments.models import Payment
from app.payments.states import PaymentStatus


@dataclass(frozen=True)
class Period:
    start: datetime
    end: datetime  # not included


@dataclass(frozen=True)
class OrderNumbers:
    placed: int
    cancelled: int
    avg_wait_seconds: float | None


# Orders the vendor got to see: paid online, already accepted, or
# (older orders) to be paid at pickup.
# An order whose customer left without paying is no sale, and no cancellation either.
_REAL = or_(
    Order.pay_at_pickup,
    Order.accepted_at.is_not(None),
    # (accepted before accepted_at was recorded)
    Order.status.in_([OrderStatus.PREPARING, OrderStatus.READY, OrderStatus.PICKED_UP]),
    exists().where(
        Payment.order_id == Order.id,
        Payment.status.in_([PaymentStatus.PAID, PaymentStatus.REFUNDED]),
    ),
)
_NOT_CANCELLED = Order.status != OrderStatus.CANCELLED


def _placed_in(vendor_id: int, period: Period) -> ColumnElement[bool]:
    return and_(
        Order.vendor_id == vendor_id,
        Order.created_at >= period.start,
        Order.created_at < period.end,
        _REAL,
    )


def order_numbers(session: Session, vendor_id: int, period: Period) -> OrderNumbers:
    wait = func.avg(extract("epoch", Order.ready_at - Order.created_at)).filter(
        # Someone who books lunch in the morning is not waiting all that time
        _NOT_CANCELLED,
        Order.pickup_time.is_(None),
    )
    placed, cancelled, avg_wait = session.execute(
        select(
            func.count(),
            func.count().filter(Order.status == OrderStatus.CANCELLED),
            wait,
        ).where(_placed_in(vendor_id, period))
    ).one()
    return OrderNumbers(
        placed=placed,
        cancelled=cancelled,
        avg_wait_seconds=None if avg_wait is None else float(avg_wait),
    )


def revenue(session: Session, vendor_id: int, period: Period) -> int:
    return (
        session.scalar(
            select(func.sum(OrderItem.quantity * OrderItem.unit_price))
            .join(Order, Order.id == OrderItem.order_id)
            .where(_placed_in(vendor_id, period), _NOT_CANCELLED)
        )
        or 0
    )


def orders_by_half_hour(
    session: Session, vendor_id: int, period: Period
) -> dict[int, int]:
    """Half hour of the day (23 is 11:30) -> orders placed in it, days added together."""
    # The database works in UTC; stalls think in Taiwan time
    local = func.timezone("Asia/Taipei", Order.created_at)
    half_hour = extract("hour", local) * 2 + func.floor(extract("minute", local) / 30)
    rows = session.execute(
        select(half_hour, func.count())
        .where(_placed_in(vendor_id, period), _NOT_CANCELLED)
        .group_by(half_hour)
    ).all()
    return {int(slot): count for slot, count in rows}


def top_items(
    session: Session, vendor_id: int, period: Period, limit: int
) -> Sequence[tuple[MenuItem, int, int]]:
    """(item, how many were sold, what they brought in), most sold first."""
    sold = func.sum(OrderItem.quantity)
    earned = func.sum(OrderItem.quantity * OrderItem.unit_price)
    best = (
        select(OrderItem.item_id, sold.label("sold"), earned.label("earned"))
        .join(Order, Order.id == OrderItem.order_id)
        .where(_placed_in(vendor_id, period), _NOT_CANCELLED)
        .group_by(OrderItem.item_id)
        .order_by(sold.desc(), earned.desc(), OrderItem.item_id)
        .limit(limit)
        .subquery()
    )
    rows = session.execute(
        select(MenuItem, best.c.sold, best.c.earned)
        .join(best, best.c.item_id == MenuItem.id)
        .order_by(best.c.sold.desc(), best.c.earned.desc(), MenuItem.id)
    ).all()
    return [(item, quantity, amount) for item, quantity, amount in rows]
