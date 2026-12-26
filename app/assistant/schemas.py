from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.groups.schemas import GroupCode, GroupCreate
from app.orders.schemas import OrderItemCreate
from app.payments.states import PaymentMethod

LineId = Annotated[str, StringConstraints(min_length=1, max_length=40)]
# As browsers write them: zh, en, ja, pt-BR
Language = Annotated[
    str, StringConstraints(pattern=r"^[a-z]{2,3}(-[A-Za-z]{2,4})?$", max_length=8)
]
Guesses = Annotated[list[Annotated[str, Field(max_length=500)]], Field(max_length=10)]
# Cash at the counter, online, or online in one particular way
How = Literal["counter", "online"] | PaymentMethod


# ---------- What the browser sends ----------
class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    # Long enough for a list of dishes copied from a LINE group
    text: str = Field(max_length=2000)
    # Dishes listed under this message, in order, so "the first one" makes sense
    items: list[int] = Field(default=[], max_length=10)
    # Group orders shown under it
    groups: list[GroupCode] = Field(default=[], max_length=5)


class CartLine(OrderItemCreate):
    line_id: LineId


class ChatRequest(BaseModel):
    # The last one is what the customer just said
    messages: list[ChatMessage] = Field(min_length=1, max_length=30)
    # The cart lives in the browser, like on the cart page
    cart: list[CartLine] = Field(default=[], max_length=50)
    # What the conversation has been in so far
    lang: Language = "zh"
    # The question the app has asked and is waiting for: a yes sends, pays, cancels...
    asked: str | None = Field(default=None, max_length=500)
    # The last message was spoken
    voice: bool = False
    # Then everything is read out too: they may not be able to look at the screen or
    # touch it. False: they look at it, and hear only a short sentence
    read_out: bool = True
    # What else speech recognition thought it could be, most likely first
    guesses: Guesses = []
    # What a second recognizer, set to another language, made of the same sound
    also: Guesses = []


# ---------- What the model answers (checked before anything reaches the browser) ----------
class ModelCartChange(BaseModel):
    line: str | None = None  # "L1" as listed in the prompt; None adds a new line
    item_id: int | None = None  # needed for a new line
    qty: int = Field(ge=0, le=20)  # 0 removes the line
    # None keeps the line's own options (new line: the defaults)
    options: list[str] | None = None
    note: str | None = None


class ModelCheckout(BaseModel):
    vendor_id: int
    # None: leave it as the customer has it; "asap"; or Taiwan time "2026-12-25T12:15"
    pickup: str | None = None
    pay: How | None = None


class ModelPay(BaseModel):
    order: int
    how: How


class ModelGroup(BaseModel):
    code: str | None = None  # None: open a new one
    vendor_id: int | None = None  # for a new one
    me: str | None = None  # the customer's own name in it; "": their login ID
    join: bool = False  # into somebody else's
    pickup: str | None = None  # as in ModelCheckout
    dishes: list[ModelCartChange] = []  # "line" is "G1" here
    paid: dict[str, bool] = {}
    share: bool = False
    leave: bool = False
    send: bool = False
    pay: How | None = None  # with send
    cancel: bool = False


class ModelReply(BaseModel):
    lang: str | None = None
    say: str = ""
    answer: Literal["yes", "no"] | None = None  # to ChatRequest.asked
    heard: str | None = None
    show_items: list[int] = []
    pictures: bool = False
    show_vendors: list[int] = []
    cart: list[ModelCartChange] = []
    checkout: list[ModelCheckout] = []
    pay: ModelPay | None = None
    show_orders: list[int] = []
    cancel: int | None = None
    group: ModelGroup | None = None
    quick_replies: list[str] = []


# ---------- What the browser gets back ----------
Pickup = Literal["keep", "asap", "scheduled"]


class ItemRef(BaseModel):
    id: int
    vendor_id: int


class CartChange(BaseModel):
    line_id: str | None  # None: a new line
    vendor_id: int
    item_id: int
    quantity: int  # 0: remove the line
    option_ids: list[str]
    note: str


class Checkout(BaseModel):
    """A card for one vendor where the customer checks the order and pays, which sends it."""

    vendor_id: int
    pickup: Pickup
    pickup_time: str | None = None
    pay: How | None = None  # how they said they want to pay
    ask: bool = False  # ask right away whether to send it


class PayFor(BaseModel):
    """An order that was placed but never paid: ask whether to do that now."""

    order_id: int
    how: How


class GroupAction(BaseModel):
    """What the browser asks of app/groups, in this order, before it shows the group.
    With "join", all of it waits until the customer has said yes."""

    open: GroupCreate | None = None
    code: str | None = None  # None: the one just opened
    name: str | None = None  # with "join": what the others will see
    # All their own dishes in it from now on; None: as they are
    lines: list[OrderItemCreate] | None = None
    # When the host wants to pick it up: the browser keeps this until the group is sent
    pickup: Pickup = "keep"
    pickup_time: str | None = None
    paid: dict[int, bool] = {}  # who has paid the host back, by user id
    share: bool = False  # copy the invitation
    # What the customer is then asked to confirm
    then: Literal["join", "leave", "send", "cancel"] | None = None
    pay: How | None = None  # with "send"


class ChatReply(BaseModel):
    lang: str | None = None  # what "say" is in; None: as before
    say: str
    answer: Literal["yes", "no"] | None = None  # to what the app had asked
    heard: str | None = None  # what the customer really said, when it was misheard
    items: list[ItemRef] = []
    pictures: bool = False
    vendor_ids: list[int] = []
    cart: list[CartChange] = []
    checkout: list[Checkout] = []
    pay: PayFor | None = None
    order_ids: list[int] = []
    cancel_order_id: int | None = None  # ask whether to cancel this one
    group: GroupAction | None = None
    quick_replies: list[str] = []


class AssistantConfig(BaseModel):
    enabled: bool
