from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.orders.models import Order
from app.orders.states import OrderStatus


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
