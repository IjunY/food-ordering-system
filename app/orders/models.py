from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    false,
    func,
    text,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base
from app.orders.states import OrderStatus


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        # The home page's "orders waiting" count per vendor (confirming or preparing),
        # every few seconds for every student on it: reads only those orders
        Index("ix_orders_vendor_id_status", "vendor_id", "status"),
        # A vendor's order board, newest first, a page at a time: reads just that page
        # instead of sorting all the vendor's orders on every refresh
        Index("ix_orders_vendor_id_created_at", "vendor_id", "created_at", "id"),
        # The same "place order" sent twice makes one order (service.create_order).
        # Cancelled orders do not count, so the same cart can be ordered again.
        Index(
            "uq_orders_user_id_idempotency_key",
            "user_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("status <> 'CANCELLED'"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    status: Mapped[OrderStatus] = mapped_column(
        SAEnum(OrderStatus, native_enum=False), default=OrderStatus.CONFIRMING
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    vendor_id: Mapped[int] = mapped_column(ForeignKey("vendors.id"))

    # The account that placed the order. Each order has exactly one, so the link
    # lives on this table (no table in between). No ON DELETE: an account that has
    # placed orders cannot be deleted, so order and payment history keeps its owner.
    # Indexed because "my orders" filters on it.
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)

    # The customer paid at the counter. Only older orders: this is no longer offered, but
    # they still show up in the history and the vendor's reports.
    pay_at_pickup: Mapped[bool] = mapped_column(default=False, server_default=false())

    # The time the customer booked to pick up (on a 15-minute mark); None means
    # "as soon as possible". See app/orders/pickup.py for the rules.
    pickup_time: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=None
    )

    # When the order became preparing / ready / picked up. None: not there yet, or it
    # happened before these times were recorded.
    accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=None
    )
    ready_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=None
    )
    picked_up_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=None
    )

    # The Idempotency-Key header this order was placed with; None without one
    idempotency_key: Mapped[str | None] = mapped_column(String(64), default=None)

    # Link between OrderItem.order
    # back_populates: adding an OrderItem to a list also makes the item belong to the order
    # "all, delete-orphan": Items are deleted when an order is deleted. Also, an item no longer belongs to an order when the item is deleted.
    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", cascade="all, delete-orphan"
    )


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (CheckConstraint("quantity > 0", name="quantity_positive"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    # Indexed because every order shown loads its items by this column. Postgres does
    # not index foreign keys by itself; without it each load read the whole table.
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("menu_items.id"))
    quantity: Mapped[int] = mapped_column()
    # Item price plus the add-ons picked, at the time of ordering
    unit_price: Mapped[int] = mapped_column()
    # The add-ons picked, copied from the menu when ordering (so later menu edits do
    # not change the order): [{"id": "group:choice", "group": {zh, en},
    # "label": {zh, en}, "price_delta": int}, ...]
    options: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, default=list, server_default=text("'[]'")
    )
    # The customer's note for this line ("less onion"); empty when there is none
    note: Mapped[str] = mapped_column(String(60), default="", server_default="")
    # Group orders (app/groups): the name of the member this line is for, so the
    # vendor can bag each person's food. None on an ordinary order.
    for_name: Mapped[str | None] = mapped_column(String(20), default=None)

    # link between Order.items
    order: Mapped["Order"] = relationship(back_populates="items")
