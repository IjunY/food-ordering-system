import secrets
from collections.abc import Sequence
from typing import Any

from sqlalchemy.orm import Session

from app.auth.models import User
from app.core.errors import (
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
)
from app.groups import repo
from app.groups.models import MAX_MEMBERS, GroupMember, GroupOrder
from app.groups.schemas import (
    GroupCheckout,
    GroupCreate,
    GroupLineRead,
    GroupLines,
    GroupMemberRead,
    GroupRead,
)
from app.groups.states import GroupStatus
from app.menu import repo as menu_repo
from app.menu.models import MenuItem
from app.orders import repo as orders_repo
from app.orders import service as orders_service
from app.orders.schemas import OrderItemCreate

# No 0/O, 1/I/L: the code is read out loud and typed on phones
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 6


def _new_code(session: Session) -> str:
    while True:
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        if not repo.code_taken(session, code):
            return code


def _default_name(user: User) -> str:
    return user.student_id[:20]


def _unique_name(group: GroupOrder, wanted: str) -> str:
    """Names are what tell the lines apart on the order, so two members never share one:
    a second "Ray" becomes "Ray 2"."""
    taken = {m.name for m in group.members}
    if wanted not in taken:
        return wanted
    n = 2
    while f"{wanted[:17]} {n}" in taken:
        n += 1
    return f"{wanted[:17]} {n}"


def _member(group: GroupOrder, user: User) -> GroupMember | None:
    return next((m for m in group.members if m.user_id == user.id), None)


def _get(session: Session, code: str, for_update: bool = False) -> GroupOrder:
    group = repo.get_by_code(session, code.strip().upper(), for_update=for_update)
    if group is None:
        raise NotFoundError("Group not found")
    return group


def _get_member(
    session: Session, user: User, code: str, for_update: bool = False
) -> tuple[GroupOrder, GroupMember]:
    group = _get(session, code, for_update=for_update)
    member = _member(group, user)
    if member is None:
        raise ForbiddenError("Join the group first")
    return group, member


def _require_open(group: GroupOrder) -> None:
    if group.status is GroupStatus.SUBMITTED:
        raise ConflictError("This group has already checked out")
    if group.status is GroupStatus.CANCELLED:
        raise ConflictError("This group was cancelled")


def _require_host(group: GroupOrder, user: User) -> None:
    if group.host_id != user.id:
        raise ForbiddenError("Only the person who started the group can do this")


def create_group(session: Session, user: User, data: GroupCreate) -> GroupOrder:
    vendor = menu_repo.get_vendor(session, data.vendor_id)
    if vendor is None:
        raise NotFoundError("Vendor not found")
    if not vendor.is_accepting_orders:
        raise ConflictError("This vendor is not taking orders right now")
    group = GroupOrder(code=_new_code(session), vendor_id=vendor.id, host_id=user.id)
    group.members.append(
        GroupMember(user_id=user.id, name=data.name or _default_name(user))
    )
    repo.add(session, group)
    session.commit()
    return group


def join_group(session: Session, user: User, code: str, name: str | None) -> GroupOrder:
    group = _get(session, code, for_update=True)
    if _member(group, user) is not None:
        return group  # joining twice changes nothing
    _require_open(group)
    if len(group.members) >= MAX_MEMBERS:
        raise ConflictError(f"A group can have at most {MAX_MEMBERS} people")
    group.members.append(
        GroupMember(
            user_id=user.id, name=_unique_name(group, name or _default_name(user))
        )
    )
    session.commit()
    return group


def _check_lines(
    session: Session, group: GroupOrder, items: Sequence[OrderItemCreate]
) -> None:
    menu_items = {
        m.id: m for m in menu_repo.get_many(session, {i.item_id for i in items})
    }
    for line in items:
        menu_item = menu_items.get(line.item_id)
        if menu_item is None or menu_item.vendor_id != group.vendor_id:
            raise BadRequestError("Every item must be from the group's vendor")
        if not menu_item.is_available:
            raise ConflictError(
                f"'{menu_item.item_name_zh}' is not available right now"
            )
        orders_service.pick_options(menu_item, line.option_ids)


def set_lines(session: Session, user: User, code: str, data: GroupLines) -> GroupOrder:
    group, member = _get_member(session, user, code, for_update=True)
    _require_open(group)
    _check_lines(session, group, data.items)
    member.lines = [line.model_dump() for line in data.items]
    session.commit()
    return group


def leave_group(session: Session, user: User, code: str) -> None:
    group, member = _get_member(session, user, code, for_update=True)
    _require_open(group)
    if group.host_id == user.id:
        raise ConflictError("The host cannot leave; cancel the group instead")
    group.members.remove(member)
    session.commit()


def cancel_group(session: Session, user: User, code: str) -> GroupOrder:
    group = _get(session, code, for_update=True)
    _require_host(group, user)
    _require_open(group)
    group.status = GroupStatus.CANCELLED
    session.commit()
    return group


def checkout(
    session: Session, user: User, code: str, data: GroupCheckout
) -> GroupOrder:
    """Places one order in the host's name with everyone's lines, each marked with
    the member it is for. The host then pays it like any order."""
    group = _get(session, code, for_update=True)
    _require_host(group, user)
    _require_open(group)
    lines = [
        (OrderItemCreate(**line), member.name)
        for member in group.members
        for line in member.lines
    ]
    if not lines:
        raise BadRequestError("Nobody in the group has added anything yet")
    order = orders_service.place_order(session, user, lines, data.pickup_time)
    group.status = GroupStatus.SUBMITTED
    group.order_id = order.id
    session.commit()
    return group


def set_paid_back(
    session: Session, user: User, code: str, member_user_id: int, paid_back: bool
) -> GroupOrder:
    group = _get(session, code, for_update=True)
    _require_host(group, user)
    if group.status is not GroupStatus.SUBMITTED:
        raise ConflictError("Paying back is tracked after the group checks out")
    member = next((m for m in group.members if m.user_id == member_user_id), None)
    if member is None:
        raise NotFoundError("Member not found")
    member.paid_back = paid_back
    session.commit()
    return group


def get_group(session: Session, code: str) -> GroupOrder:
    return _get(session, code)


def list_mine(session: Session, user: User) -> Sequence[GroupOrder]:
    return repo.list_for_user(session, user.id)


# ---------- building the response ----------


def _open_line(menu_item: MenuItem | None, line: dict[str, Any]) -> GroupLineRead:
    """A line of a group that is still open: priced from today's menu."""
    available = menu_item is not None and menu_item.is_available
    options: list[dict[str, Any]] = []
    if menu_item is not None:
        try:
            options = orders_service.pick_options(menu_item, line["option_ids"])
        except BadRequestError:
            available = False  # the add-ons changed since; checkout would fail
    price = (menu_item.price if menu_item else 0) + sum(
        o["price_delta"] for o in options
    )
    return GroupLineRead(
        item_id=line["item_id"],
        item_name=menu_item.item_name if menu_item else {"zh": "", "en": ""},
        quantity=line["quantity"],
        unit_price=price,
        subtotal=price * line["quantity"],
        option_ids=list(line["option_ids"]),
        options_label=orders_service.options_label(options),
        note=line["note"],
        available=available,
    )


def to_read(
    session: Session, user: User, groups: Sequence[GroupOrder]
) -> list[GroupRead]:
    vendors = {
        v.id: v for v in menu_repo.get_vendors(session, {g.vendor_id for g in groups})
    }
    item_ids = {line["item_id"] for g in groups for m in g.members for line in m.lines}
    menu_items = {m.id: m for m in menu_repo.get_many(session, item_ids)}
    result = []
    for group in groups:
        me = _member(group, user)
        host = next(m for m in group.members if m.user_id == group.host_id)
        order = orders_repo.get(session, group.order_id) if group.order_id else None
        members: list[GroupMemberRead] = []
        if me is not None:
            # Lines that were ordered show what they were ordered at
            ordered: dict[str, list[GroupLineRead]] = {}
            if order is not None:
                for read_line in orders_service.to_read(session, [order])[0].items:
                    ordered.setdefault(read_line.for_name or "", []).append(
                        GroupLineRead(
                            item_id=read_line.item_id,
                            item_name=read_line.item_name,
                            quantity=read_line.quantity,
                            unit_price=read_line.unit_price,
                            subtotal=read_line.subtotal,
                            option_ids=read_line.option_ids,
                            options_label=read_line.options_label,
                            note=read_line.note,
                            available=True,
                        )
                    )
            for m in group.members:
                lines = (
                    ordered.get(m.name, [])
                    if order is not None
                    else [
                        _open_line(menu_items.get(line["item_id"]), line)
                        for line in m.lines
                    ]
                )
                members.append(
                    GroupMemberRead(
                        user_id=m.user_id,
                        name=m.name,
                        is_host=m.user_id == group.host_id,
                        lines=lines,
                        subtotal=sum(line.subtotal for line in lines),
                        paid_back=m.paid_back,
                    )
                )
        result.append(
            GroupRead(
                code=group.code,
                status=group.status,
                created_at=group.created_at,
                vendor_id=group.vendor_id,
                vendor_name=vendors[group.vendor_id].name,
                host_name=host.name,
                is_host=group.host_id == user.id,
                joined=me is not None,
                members=members,
                total=sum(m.subtotal for m in members),
                order_id=group.order_id if me is not None else None,
                order_status=order.status
                if order is not None and me is not None
                else None,
            )
        )
    return result
