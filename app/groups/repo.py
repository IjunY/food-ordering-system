from collections.abc import Iterable, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.groups.models import GroupMember, GroupOrder


def add(session: Session, group: GroupOrder) -> GroupOrder:
    session.add(group)
    session.flush()
    return group


def get_by_code(
    session: Session, code: str, for_update: bool = False
) -> GroupOrder | None:
    query = (
        select(GroupOrder)
        .where(GroupOrder.code == code)
        .options(selectinload(GroupOrder.members))
    )
    if for_update:
        # Locks the group so two checkouts (or a join during checkout) cannot interleave
        query = query.with_for_update()
    return session.scalar(query)


def code_taken(session: Session, code: str) -> bool:
    return (
        session.scalar(select(GroupOrder.id).where(GroupOrder.code == code)) is not None
    )


def list_for_user(
    session: Session, user_id: int, limit: int = 20
) -> Sequence[GroupOrder]:
    """Groups the account is in (hosting or not), newest first."""
    query = (
        select(GroupOrder)
        .join(GroupMember, GroupMember.group_id == GroupOrder.id)
        .where(GroupMember.user_id == user_id)
        .options(selectinload(GroupOrder.members))
        .order_by(GroupOrder.created_at.desc(), GroupOrder.id.desc())
        .limit(limit)
    )
    return session.scalars(query).all()


def codes_by_order(session: Session, order_ids: Iterable[int]) -> dict[int, str]:
    ids = list(order_ids)
    if not ids:
        return {}
    rows = session.execute(
        select(GroupOrder.order_id, GroupOrder.code).where(GroupOrder.order_id.in_(ids))
    )
    return {order_id: code for order_id, code in rows if order_id is not None}
