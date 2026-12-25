"""Group orders: several people add to one order at one vendor, and the app shows
who owes the host how much.

The host opens a group at a vendor and shares its code. Members join with the code
and each keeps their own lines. The host checks out once: that places one ordinary
order (app.orders) in the host's name, each line marked with the member it is for,
and the host pays it as usual. Members pay the host back outside the app; the host
ticks who has.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKey,
    String,
    UniqueConstraint,
    false,
    func,
    text,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base
from app.groups.states import GroupStatus


class GroupOrder(Base):
    __tablename__ = "group_orders"

    id: Mapped[int] = mapped_column(primary_key=True)
    # What members type or open to join, e.g. "K7P2QX" (letters and digits that are
    # hard to mix up). Anyone signed in who has it can join while the group is open.
    code: Mapped[str] = mapped_column(String(8), unique=True)
    vendor_id: Mapped[int] = mapped_column(ForeignKey("vendors.id"))
    host_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    status: Mapped[GroupStatus] = mapped_column(
        SAEnum(GroupStatus, native_enum=False), default=GroupStatus.OPEN
    )
    # Set when the host checks out
    order_id: Mapped[int | None] = mapped_column(
        ForeignKey("orders.id"), default=None, unique=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    members: Mapped[list["GroupMember"]] = relationship(
        back_populates="group",
        cascade="all, delete-orphan",
        order_by="GroupMember.id",
    )


class GroupMember(Base):
    __tablename__ = "group_members"
    __table_args__ = (UniqueConstraint("group_id", "user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("group_orders.id"), index=True)
    # Indexed because "my groups" looks members up by account
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    # The name the others (and the vendor, on the order) see; the member picks it
    # when joining, the login id by default
    name: Mapped[str] = mapped_column(String(20))
    # What this member wants: [{"item_id", "quantity", "option_ids", "note"}, ...]
    # in the same shape as an order line. Checked against the menu when saved and
    # again at checkout.
    lines: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, default=list, server_default=text("'[]'")
    )
    # Ticked by the host once this member has paid their share back
    paid_back: Mapped[bool] = mapped_column(default=False, server_default=false())

    group: Mapped[GroupOrder] = relationship(back_populates="members")


# A group can have at most this many members (host included)
MAX_MEMBERS = 12
# ... and each member this many lines
MAX_LINES = 20
