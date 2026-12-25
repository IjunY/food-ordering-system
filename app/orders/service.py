from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.states import UserRole
from app.core.errors import (
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
)
from app.groups import repo as groups_repo
from app.menu import repo as menu_repo
from app.menu.models import MenuItem
from app.orders import repo
from app.orders.models import Order, OrderItem
from app.orders.pickup import check_pickup_time
from app.orders.schemas import OrderCreate, OrderItemCreate, OrderItemRead, OrderRead
from app.orders.states import ALLOWED_TRANSITIONS, OrderStatus
from app.payments import refunds
from app.payments import repo as payments_repo
from app.payments.provider import PaymentProvider

# How long an order waits to be paid, counted from the last try. Longer than the app
# sends the same Idempotency-Key for (10 minutes, cart.orderKey in store.js), and than a
# payment page stays open (PAYMENT_EXPIRE_MINUTES, 15).
UNPAID_FOR = timedelta(minutes=20)


def _manages(user: User, order: Order) -> bool:
    """True for the staff of the vendor the order was placed with."""
    return (
        user.role is UserRole.STAFF
        and user.vendor_id is not None
        and user.vendor_id == order.vendor_id
    )


def _can_see(user: User, order: Order) -> bool:
    # Admins monitor every order; staff see their own vendor's; everyone sees their own
    return (
        order.user_id == user.id or user.role is UserRole.ADMIN or _manages(user, order)
    )


def pick_options(
    menu_item: MenuItem, option_ids: Sequence[str]
) -> list[dict[str, Any]]:
    """Checks the add-ons picked for one order line against the item's option groups.

    Returns them as they are stored on the order line (names and prices copied
    from the menu, in menu order).
    """
    groups = {group["id"]: group for group in menu_item.option_groups}
    picked: dict[str, set[str]] = {}
    for ref in option_ids:
        group_id, choice_id = ref.split(":", 1)
        group = groups.get(group_id)
        if group is None or all(c["id"] != choice_id for c in group["choices"]):
            raise BadRequestError(f"'{menu_item.item_name_zh}' has no add-on '{ref}'")
        picked.setdefault(group_id, set()).add(choice_id)

    options = []
    for group in menu_item.option_groups:
        chosen = picked.get(group["id"], set())
        if group.get("required") and len(chosen) != 1:
            raise BadRequestError(
                f"Pick one option for '{group['name']['zh']}' ({menu_item.item_name_zh})"
            )
        if len(chosen) > group.get("max_select", 1):
            raise BadRequestError(
                f"Too many options for '{group['name']['zh']}' ({menu_item.item_name_zh})"
            )
        options += [
            {
                "id": f"{group['id']}:{choice['id']}",
                "group": group["name"],
                "label": choice["label"],
                "price_delta": choice.get("price_delta", 0),
            }
            for choice in group["choices"]
            if choice["id"] in chosen
        ]
    return options


# What an order asks for: each line with the group member it is for (None on an
# ordinary order)
LinesIn = Sequence[tuple[OrderItemCreate, str | None]]


def _add_up(
    lines_in: LinesIn,
) -> dict[tuple[int, tuple[str, ...], str, str | None], int]:
    """Quantities by item, add-ons, note and member: the same thing listed twice for the
    same person becomes one line."""
    quantities: dict[tuple[int, tuple[str, ...], str, str | None], int] = {}
    for line, for_name in lines_in:
        key = (line.item_id, tuple(sorted(set(line.option_ids))), line.note, for_name)
        quantities[key] = quantities.get(key, 0) + line.quantity
    return quantities


def _already_placed(
    session: Session,
    user_id: int,
    key: str,
    lines_in: LinesIn,
    requested_pickup: datetime | None,
) -> Order | None:
    """The order an earlier try with this Idempotency-Key made, if it got through."""
    order = repo.get_by_key(session, user_id, key)
    if order is None:
        return None
    placed = {
        (
            item.item_id,
            tuple(sorted(o["id"] for o in item.options)),
            item.note,
            item.for_name,
        ): item.quantity
        for item in order.items
    }
    if placed != _add_up(lines_in) or order.pickup_time != requested_pickup:
        # A client that reuses keys by mistake. Answering with the earlier order would
        # look like the new one was placed.
        raise ConflictError("This Idempotency-Key was used for a different order")
    return order


def create_order(
    session: Session, user: User, data: OrderCreate, key: str | None = None
) -> Order:
    """Places an order. With a key (Idempotency-Key), trying again returns the order
    the first try made."""
    lines_in: LinesIn = [(line, None) for line in data.items]
    user_id = user.id
    if key is not None:
        # Before the checks in place_order: a dish that sold out since the first try must
        # not hide that the order was placed
        placed = _already_placed(session, user_id, key, lines_in, data.pickup_time)
        if placed is not None:
            return placed
    try:
        order = place_order(session, user, lines_in, data.pickup_time, key)
        session.commit()
    except IntegrityError:
        # Both tries arrived at the same moment, so neither saw the other above. The
        # unique index let one through; return that one.
        session.rollback()
        if key is None:
            raise
        placed = _already_placed(session, user_id, key, lines_in, data.pickup_time)
        if placed is None:
            raise
        return placed
    return order


def place_order(
    session: Session,
    user: User,
    lines_in: LinesIn,
    requested_pickup: datetime | None,
    key: str | None = None,
) -> Order:
    """Checks the lines against the menu and adds the order, without committing."""
    quantities = _add_up(lines_in)

    item_ids = {item_id for item_id, _, _, _ in quantities}
    menu_items = {m.id: m for m in menu_repo.get_many(session, item_ids)}
    for item_id in item_ids:
        menu_item = menu_items.get(item_id)
        if menu_item is None:
            raise NotFoundError(f"Menu item {item_id} does not exist")
        if not menu_item.is_available:
            raise ConflictError(
                f"'{menu_item.item_name_zh}' is not available right now"
            )
    if len({m.vendor_id for m in menu_items.values()}) > 1:
        raise BadRequestError("An order can only contain items from one vendor")
    # every item has the same vendor (checked just above)
    vendor_id = next(iter(menu_items.values())).vendor_id
    vendor = menu_repo.get_vendor(session, vendor_id)
    if vendor is None or not vendor.is_accepting_orders:
        raise ConflictError("This vendor is not taking orders right now")
    pickup_time = None
    if requested_pickup is not None:
        if not vendor.allow_scheduled_pickup:
            raise ConflictError("This vendor does not take booked pickups")
        pickup_time = check_pickup_time(requested_pickup, periods=vendor.pickup_hours)

    lines = []
    for (item_id, option_ids, note, for_name), quantity in quantities.items():
        menu_item = menu_items[item_id]
        options = pick_options(menu_item, option_ids)
        # unit_price is copied now so later menu price changes do not alter this order
        unit_price = menu_item.price + sum(o["price_delta"] for o in options)
        lines.append(
            OrderItem(
                item_id=item_id,
                quantity=quantity,
                unit_price=unit_price,
                options=options,
                note=note,
                for_name=for_name,
            )
        )
    order = Order(
        user_id=user.id,
        vendor_id=vendor_id,
        items=lines,
        pickup_time=pickup_time,
        idempotency_key=key,
    )
    return repo.add(session, order)


def get_order(
    session: Session, user: User, order_id: int, for_update: bool = False
) -> Order:
    order = repo.get(session, order_id, for_update=for_update)
    # Someone else's order looks the same as a missing one, so order ids cannot be probed
    if order is None or not _can_see(user, order):
        raise NotFoundError("Order not found")
    return order


def list_orders(
    session: Session,
    user: User,
    mine: bool = False,
    statuses: Sequence[OrderStatus] | None = None,
    limit: int = 50,
    offset: int = 0,
) -> Sequence[Order]:
    # mine=true: only orders this account placed, whatever its role.
    # Otherwise admins see every order, staff see their vendor's, customers their own.
    user_id: int | None = None
    vendor_id: int | None = None
    if mine:
        user_id = user.id
    elif user.role is UserRole.ADMIN:
        pass
    elif user.role is UserRole.STAFF and user.vendor_id is not None:
        vendor_id = user.vendor_id
    else:
        user_id = user.id
    return repo.list_orders(
        session,
        user_id=user_id,
        vendor_id=vendor_id,
        statuses=statuses,
        limit=limit,
        offset=offset,
    )


def _change_status(
    session: Session,
    order: Order,
    new_status: OrderStatus,
    provider: PaymentProvider,
) -> Order:
    """Moves the order on (the caller has locked its row). A cancelled order that was
    paid online is refunded first; if the refund fails, nothing changes (502).
    """
    if new_status not in ALLOWED_TRANSITIONS[order.status]:
        raise ConflictError(
            f"Cannot change an order from '{order.status.value}' to '{new_status.value}'"
        )
    if new_status is OrderStatus.CANCELLED:
        refunds.refund_order(session, provider, order.id)
    order.status = new_status
    now = datetime.now(UTC)
    if new_status is OrderStatus.PREPARING:
        order.accepted_at = now
    elif new_status is OrderStatus.READY:
        order.ready_at = now
    elif new_status is OrderStatus.PICKED_UP:
        order.picked_up_at = now
    session.commit()
    return order


def update_status(
    session: Session,
    user: User,
    order_id: int,
    new_status: OrderStatus,
    provider: PaymentProvider,
) -> Order:
    """The vendor's staff moving an order forward (or cancelling it)."""
    order = get_order(session, user, order_id, for_update=True)
    if not _manages(user, order):
        # e.g. staff looking at an order they placed themselves at another vendor
        raise ForbiddenError("Only the vendor's staff can change this order")
    return _change_status(session, order, new_status, provider)


def cancel_order(
    session: Session, user: User, order_id: int, provider: PaymentProvider
) -> Order:
    """Cancels the order; if it was paid online, the payment is refunded in full."""
    order = get_order(session, user, order_id, for_update=True)
    if not _manages(user, order):
        if order.user_id != user.id:
            # Only admins get here (anyone else could not see the order): they monitor only
            raise ForbiddenError("Admins can view orders but not change them")
        # Once the kitchen has started, only the vendor's staff can cancel.
        # (Finished or already-cancelled orders fall through to the 409 in _change_status.)
        if order.status in (OrderStatus.PREPARING, OrderStatus.READY):
            raise ForbiddenError(
                "This order is already being prepared and can no longer be cancelled"
            )
    return _change_status(session, order, OrderStatus.CANCELLED, provider)


def choose_pay_at_pickup(session: Session, user: User, order_id: int) -> Order:
    """The customer will pay at the counter instead of online; the order then shows
    up on the vendor's board as unpaid."""
    order = get_order(session, user, order_id, for_update=True)
    if order.user_id != user.id:
        # staff and admins can see the order, but only the customer decides how to pay
        raise ForbiddenError("Only the customer who placed the order can choose this")
    if order.status is not OrderStatus.CONFIRMING:
        raise ConflictError("This order is no longer waiting for payment")
    if payments_repo.has_paid_payment(session, order.id):
        raise ConflictError("This order is already paid")
    order.pay_at_pickup = True
    session.commit()
    return order


def cancel_unpaid(
    session: Session, now: datetime | None = None, batch: int = 100
) -> int:
    """Cancels the orders whose customer left without paying, and says how many. They
    never reach the vendor's board, but do count as orders waiting there.

    app/worker.py calls this every minute.
    """
    now = now or datetime.now(UTC)
    cancelled = 0
    while orders := repo.lock_unpaid(session, now - UNPAID_FOR, now, batch):
        for order in orders:
            order.status = OrderStatus.CANCELLED  # nothing was paid: no refund
        session.commit()
        cancelled += len(orders)
    return cancelled


def options_label(options: list[dict[str, Any]]) -> dict[str, str] | None:
    if not options:
        return None
    return {
        "zh": "、".join(option["label"]["zh"] for option in options),
        "en": ", ".join(option["label"]["en"] for option in options),
    }


def to_read(session: Session, orders: Sequence[Order]) -> list[OrderRead]:
    """Builds the API response, adding item names, vendor and totals from the menu."""
    item_ids = {item.item_id for order in orders for item in order.items}
    menu_items = {m.id: m for m in menu_repo.get_many(session, item_ids)}
    vendor_ids = {order.vendor_id for order in orders}
    vendors = {v.id: v for v in menu_repo.get_vendors(session, vendor_ids)}
    payment_status = {
        order_id: status.value
        for order_id, status in payments_repo.latest_status_by_order(
            session, [o.id for o in orders]
        ).items()
    }

    group_codes = groups_repo.codes_by_order(session, [o.id for o in orders])

    result = []
    for order in orders:
        lines = [
            OrderItemRead(
                id=item.id,
                item_id=item.item_id,
                item_name=menu_items[item.item_id].item_name,
                quantity=item.quantity,
                unit_price=item.unit_price,
                subtotal=item.quantity * item.unit_price,
                option_ids=[option["id"] for option in item.options],
                options_label=options_label(item.options),
                note=item.note,
                for_name=item.for_name,
            )
            for item in sorted(order.items, key=lambda i: i.id)
        ]
        result.append(
            OrderRead(
                id=order.id,
                status=order.status,
                created_at=order.created_at,
                user_id=order.user_id,
                vendor_id=order.vendor_id,
                vendor_name=vendors[order.vendor_id].name,
                items=lines,
                total=sum(line.subtotal for line in lines),
                payment_status=payment_status.get(order.id, "unpaid"),
                pay_at_pickup=order.pay_at_pickup,
                pickup_time=order.pickup_time,
                accepted_at=order.accepted_at,
                ready_at=order.ready_at,
                picked_up_at=order.picked_up_at,
                group_code=group_codes.get(order.id),
            )
        )
    return result
