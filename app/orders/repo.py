from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import ColumnElement, and_, exists, or_, select
from sqlalchemy.orm import Session, selectinload

from app.orders.models import Order
from app.orders.states import OrderStatus
from app.payments.models import Payment
from app.payments.states import PaymentStatus


def add(session: Session, order: Order) -> Order:
    session.add(order)  # the OrderItems in order.items are saved along with it
    session.flush()
    return order


def get(session: Session, order_id: int, for_update: bool = False) -> Order | None:
    query = select(Order).where(Order.id == order_id).options(selectinload(Order.items))
    if for_update:
        # Locks the row until commit, so two status changes cannot interleave
        query = query.with_for_update()
    return session.scalar(query)


def get_by_key(session: Session, user_id: int, key: str) -> Order | None:
    """The order this account placed with this Idempotency-Key, unless it was cancelled."""
    return session.scalar(
        select(Order)
        .where(
            Order.user_id == user_id,
            Order.idempotency_key == key,
            Order.status != OrderStatus.CANCELLED,
        )
        .options(selectinload(Order.items))
    )


def list_orders(
    session: Session,
    user_id: int | None = None,
    vendor_id: int | None = None,
    statuses: Sequence[OrderStatus] | None = None,
    limit: int = 50,
    offset: int = 0,
) -> Sequence[Order]:
    query = (
        select(Order)
        .options(selectinload(Order.items))
        .order_by(Order.created_at.desc(), Order.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if user_id is not None:
        query = query.where(Order.user_id == user_id)
    if vendor_id is not None:
        query = query.where(Order.vendor_id == vendor_id)
    if statuses:
        query = query.where(Order.status.in_(statuses))
    return session.scalars(query).all()


def _unpaid(cutoff: datetime, now: datetime) -> ColumnElement[bool]:
    """Nobody has paid the order, or tried to pay it, since cutoff."""
    paid_or_trying = exists().where(
        Payment.order_id == Order.id,
        or_(
            Payment.status == PaymentStatus.PAID,
            Payment.created_at >= cutoff,
            and_(Payment.status == PaymentStatus.PENDING, Payment.expires_at > now),
        ),
    )
    return and_(
        Order.status == OrderStatus.CONFIRMING,
        Order.pay_at_pickup.is_(False),
        Order.created_at < cutoff,
        ~paid_or_trying,
    )


def unpaid_ids(
    session: Session, cutoff: datetime, now: datetime, after: int, limit: int
) -> Sequence[int]:
    """The next unpaid orders with an id above `after`. Not locked."""
    query = select(Order.id).where(_unpaid(cutoff, now), Order.id > after)
    return session.scalars(query.order_by(Order.id).limit(limit)).all()


def lock_unpaid(
    session: Session, cutoff: datetime, now: datetime, order_ids: Sequence[int]
) -> Sequence[Order]:
    """Those of these orders that are still unpaid, locked until commit.

    Orders locked by someone else (being paid or cancelled right now) are skipped, not
    waited for.
    """
    unpaid = select(Order).where(_unpaid(cutoff, now)).order_by(Order.id)
    locked = session.scalars(
        unpaid.where(Order.id.in_(order_ids)).with_for_update(
            of=Order, skip_locked=True
        )
    ).all()
    # Asked again now that nobody else can change these orders: a payment that finished
    # while the first query ran is not in what that query saw
    return session.scalars(unpaid.where(Order.id.in_([o.id for o in locked]))).all()
