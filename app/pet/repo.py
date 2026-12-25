from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.groups.models import GroupMember, GroupOrder
from app.menu.models import MenuItem
from app.orders.models import Order, OrderItem
from app.orders.states import OrderStatus
from app.pet.models import Pet


def add(session: Session, pet: Pet) -> Pet:
    session.add(pet)
    session.flush()
    return pet


def get_growing(session: Session, user_id: int, for_update: bool = False) -> Pet | None:
    query = select(Pet).where(Pet.user_id == user_id, Pet.finished_at.is_(None))
    if for_update:
        # Two taps on "feed" (maybe answered by two copies of the app) take turns
        query = query.with_for_update()
    return session.scalar(query)


def list_garden(session: Session, user_id: int) -> Sequence[Pet]:
    """Grown-up pandas, the first one first."""
    return session.scalars(
        select(Pet)
        .where(Pet.user_id == user_id, Pet.finished_at.is_not(None))
        .order_by(Pet.finished_at, Pet.id)
    ).all()


def total_eaten(session: Session, user_id: int) -> tuple[int, int, int]:
    """Portions of rice, noodles and tea eaten by all of the account's pandas."""
    rice, noodle, tea = session.execute(
        select(
            func.coalesce(func.sum(Pet.ate_rice), 0),
            func.coalesce(func.sum(Pet.ate_noodle), 0),
            func.coalesce(func.sum(Pet.ate_tea), 0),
        ).where(Pet.user_id == user_id)
    ).one()
    return rice, noodle, tea


def dishes_picked_up(session: Session, user_id: int) -> list[tuple[MenuItem, int, int]]:
    """(dish, unit price, quantity) of everything this account ate: its own orders,
    and its own lines in group orders, whoever placed them. Picked-up orders only."""
    # Lines of an ordinary order have no name on them; in a group order every line
    # says whose it is, so the host does not get the food of the whole group
    own = (
        select(OrderItem.item_id, OrderItem.unit_price, OrderItem.quantity)
        .join(Order, OrderItem.order_id == Order.id)
        .where(
            Order.user_id == user_id,
            Order.status == OrderStatus.PICKED_UP,
            OrderItem.for_name.is_(None),
        )
    )
    in_groups = (
        select(OrderItem.item_id, OrderItem.unit_price, OrderItem.quantity)
        .join(Order, OrderItem.order_id == Order.id)
        .join(GroupOrder, GroupOrder.order_id == Order.id)
        .join(GroupMember, GroupMember.group_id == GroupOrder.id)
        .where(
            GroupMember.user_id == user_id,
            OrderItem.for_name == GroupMember.name,
            Order.status == OrderStatus.PICKED_UP,
        )
    )
    lines = own.union_all(in_groups).subquery()
    rows = session.execute(
        select(MenuItem, lines.c.unit_price, func.sum(lines.c.quantity))
        .join(lines, lines.c.item_id == MenuItem.id)
        .group_by(MenuItem.id, lines.c.unit_price)
    )
    return [(item, price, quantity) for item, price, quantity in rows]
