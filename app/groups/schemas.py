from datetime import datetime
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints

from app.groups.models import MAX_LINES
from app.groups.states import GroupStatus
from app.orders.schemas import OrderItemCreate
from app.orders.states import OrderStatus

MemberName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)
]
GroupCode = Annotated[
    str,
    StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Z0-9]{4,8}$"),
]


class GroupCreate(BaseModel):
    vendor_id: int
    name: MemberName | None = None  # the host's name in the group; login id if left out


class GroupJoin(BaseModel):
    name: MemberName | None = None  # login id if left out


class GroupLines(BaseModel):
    # Replaces everything this member has in the group ([] removes it all)
    items: list[OrderItemCreate] = Field(max_length=MAX_LINES)


class GroupCheckout(BaseModel):
    # Same as an ordinary order: None picks up as soon as it is ready
    pickup_time: AwareDatetime | None = None


class PaidBack(BaseModel):
    paid_back: bool


class GroupLineRead(BaseModel):
    item_id: int
    item_name: dict[str, str]
    quantity: int
    # Today's price with add-ons while the group is open; the price ordered at
    # after checkout
    unit_price: int
    subtotal: int
    option_ids: list[str]
    options_label: dict[str, str] | None
    note: str
    # False when the item is sold out or gone from the menu (checkout would fail)
    available: bool


class GroupMemberRead(BaseModel):
    user_id: int
    name: str
    is_host: bool
    lines: list[GroupLineRead]
    subtotal: int  # what this member's food costs, i.e. what they owe the host
    paid_back: bool


class GroupRead(BaseModel):
    code: str
    status: GroupStatus
    created_at: datetime
    vendor_id: int
    vendor_name: dict[str, str]
    host_name: str
    is_host: bool  # whether the account asking is the host
    joined: bool  # whether the account asking is a member
    members: list[GroupMemberRead]  # empty for someone who has not joined
    total: int
    order_id: int | None
    order_status: OrderStatus | None
