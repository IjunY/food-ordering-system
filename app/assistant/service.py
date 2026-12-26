"""One message to the ordering assistant.

The model has no hands of its own: its answer is checked here against the real menu, cart,
orders and group orders, and becomes changes for the browser to make plus cards to show.
Whatever costs money (sending or paying for an order or a group order) the browser asks the
customer first, and only a yes that it recognises itself, or a button, counts: text in a menu
or a note could talk the model into claiming one. So "answer": "yes" only makes the browser
ask again; a "no" is taken at its word. Cancelling an order, and joining, leaving or calling
off a group order, happens at once when the customer's own words say so (confirm.js).
"""

import json
import logging
import re
import threading
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.assistant import prompt
from app.assistant.llm import LanguageModel, ModelBusy, ModelError
from app.assistant.schemas import (
    CartChange,
    CartLine,
    ChatMessage,
    ChatReply,
    ChatRequest,
    Checkout,
    GroupAction,
    How,
    ItemRef,
    ModelCartChange,
    ModelCheckout,
    ModelGroup,
    ModelReply,
    PayFor,
    Pickup,
)
from app.auth.models import User
from app.core.errors import AppError
from app.groups import repo as groups_repo
from app.groups import service as groups_service
from app.groups.schemas import GroupCreate, GroupLines, GroupRead
from app.groups.states import GroupStatus
from app.menu import service as menu_service
from app.menu.models import MenuItem
from app.menu.schemas import VendorRead
from app.orders import repo as orders_repo
from app.orders import service as orders_service
from app.orders.pickup import TAIWAN, check_pickup_time
from app.orders.schemas import OrderItemCreate, OrderRead
from app.orders.states import OrderStatus
from app.payments.states import PaymentMethod

logger = logging.getLogger(__name__)

RECENT_ORDERS = 10
MAX_ITEMS_SHOWN = 4
MAX_NOTE = 60
MAX_NAME = 20
MAX_GROUPS = 5
# Older ones only when the conversation is about them: one that was never sent must not
# come up again every time somebody orders at that stall
GROUPS_SINCE = timedelta(days=3)

# Answers being written at the same time, per copy of the app
_turns = threading.BoundedSemaphore(3)
TURN_WAIT_SECONDS = 20.0


@dataclass(frozen=True)
class Facts:
    """What the assistant may talk about, read before the model is asked so that no
    database connection is held while it writes."""

    now: datetime
    user_id: int
    vendors: dict[int, VendorRead]
    items: dict[int, MenuItem]
    orders: Sequence[OrderRead]
    groups: Sequence[GroupRead]
    nickname: str | None  # what they called themselves in their last group order
    methods: Sequence[PaymentMethod]  # to pay with


_DIGITS = str.maketrans("二三四五六七八九", "23456789")
_PIECES = re.compile(r"[A-Za-z0-9]+")


def _codes(text: str) -> list[str]:
    """What could be a group order's code: in one piece, also at the end of its link, or
    spelled out, the way speech recognition writes it down ("K 7 M q 2 P", "K7 MQ2P")."""
    size = groups_service.CODE_LENGTH
    pieces = _PIECES.findall(text.translate(_DIGITS))
    found = [p for p in pieces if len(p) == size]
    for start in range(len(pieces)):
        for end in range(start + 2, start + size + 1):
            run = pieces[start:end]
            code = "".join(run)
            # Ordinary words add up to six letters too, but have no digit among them
            spelled = all(len(p) == 1 for p in run) or any(c.isdigit() for c in code)
            if len(code) == size and spelled:
                found.append(code)
    allowed = set(groups_service.CODE_ALPHABET)
    codes = dict.fromkeys(c.upper() for c in found)
    return [c for c in codes if set(c) <= allowed]


def _load_groups(
    session: Session,
    user: User,
    messages: Sequence[ChatMessage],
    heard: Iterable[str],
) -> list[GroupRead]:
    """The ones the customer is in, and the ones this conversation is about."""
    since = datetime.now(UTC) - GROUPS_SINCE
    mine = [g for g in groups_service.list_mine(session, user) if g.created_at > since]
    mine = mine[:MAX_GROUPS]
    codes = [c for m in reversed(messages) for c in m.groups]
    said = [m.text for m in reversed(messages) if m.role == "user"]
    codes += [c for text in (*said, *heard) for c in _codes(text)]
    known = {g.code for g in mine}
    others = [c for c in dict.fromkeys(codes) if c not in known]
    return groups_service.to_read(
        session, user, [*mine, *groups_repo.get_many(session, others[:30])]
    )


def load_menu(session: Session) -> str:
    """The menu as the model gets it."""
    vendors = menu_service.to_read(session, menu_service.list_vendors(session))
    return prompt.menu(vendors, menu_service.list_items(session))


def load_facts(
    session: Session,
    user: User,
    methods: Sequence[PaymentMethod],
    messages: Sequence[ChatMessage] = (),
    heard: Iterable[str] = (),
) -> Facts:
    """heard: the other ways the last message may have been meant, when it was spoken."""
    vendors = menu_service.to_read(session, menu_service.list_vendors(session))
    items = menu_service.list_items(session)
    orders = orders_repo.list_orders(session, user_id=user.id, limit=RECENT_ORDERS)
    nickname = groups_repo.last_name(session, user.id)
    return Facts(
        now=datetime.now(UTC),
        user_id=user.id,
        vendors={v.id: v for v in vendors},
        items={i.id: i for i in items},
        orders=orders_service.to_read(session, orders),
        groups=_load_groups(session, user, messages, heard),
        # The login ID stands in when somebody gives no name
        nickname=nickname if nickname != user.student_id else None,
        methods=methods,
    )


class Problems(Exception):
    """The model's answer cannot be used; the messages are sent back to it."""

    def __init__(self, messages: list[str]) -> None:
        super().__init__("; ".join(messages))
        self.messages = messages


# ---------- Checking the model's answer ----------
def _parse(text: str) -> ModelReply:
    # Tolerates a code fence or a sentence around the object
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < start:
        raise Problems(["The answer was not a JSON object"])
    try:
        return ModelReply.model_validate_json(text[start : end + 1])
    except ValidationError as exc:
        raise Problems(
            [
                f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}"
                for e in exc.errors(include_url=False)
            ]
        ) from exc


def _with_defaults(item: MenuItem, option_ids: Sequence[str]) -> list[str]:
    """The options in menu order; required groups left out get their first choice."""
    result = []
    for group in item.option_groups:
        refs = [f"{group['id']}:{c['id']}" for c in group["choices"]]
        picked = [ref for ref in refs if ref in option_ids]
        result += picked or (refs[:1] if group.get("required") else [])
    known = {f"{g['id']}:{c['id']}" for g in item.option_groups for c in g["choices"]}
    # Unknown ones are kept, so that the check below names them
    return result + [ref for ref in option_ids if ref not in known]


def _dish(
    item: MenuItem, option_ids: Sequence[str], note: str, facts: Facts
) -> tuple[list[str], str]:
    """The options and the note as they can be ordered."""
    name = item.item_name["zh"]
    if not item.is_available:
        raise Problems([f"Item {item.id} {name} is sold out"])
    if not facts.vendors[item.vendor_id].is_accepting_orders:
        raise Problems([f"Stall {item.vendor_id} is not taking orders right now"])
    options = _with_defaults(item, option_ids)
    try:
        # The same check as when the order is placed
        orders_service.pick_options(item, options)
    except (AppError, ValueError) as exc:
        raise Problems([f"Item {item.id} {name}, options {options}: {exc}"]) from exc
    return options, note.strip()[:MAX_NOTE]


def _line(
    change: ModelCartChange, line: OrderItemCreate | None, facts: Facts
) -> tuple[MenuItem, OrderItemCreate | None]:
    """The dish, and its line once this change is made (None: it is gone)."""
    item_id = change.item_id
    if item_id is None and line is not None:
        item_id = line.item_id
    item = facts.items.get(item_id) if item_id is not None else None
    if item is None:
        raise Problems([f"There is no item {item_id} on the menu"])
    if line is not None and item.id != line.item_id:
        raise Problems(
            [f"{change.line} is item {line.item_id}; to swap, remove and add"]
        )
    if change.qty == 0:
        if line is None:
            raise Problems(["qty 0 needs the line to remove"])
        return item, None
    options = change.options
    if options is None:
        options = line.option_ids if line else []
    note = change.note if change.note is not None else (line.note if line else "")
    options, note = _dish(item, options, note, facts)
    return item, OrderItemCreate(
        item_id=item.id, quantity=change.qty, option_ids=options, note=note
    )


def _cart_change(
    change: ModelCartChange, cart: Sequence[CartLine], facts: Facts
) -> CartChange:
    line = None
    if change.line is not None:
        match = re.fullmatch(r"L(\d+)", change.line)
        n = int(match[1]) if match else 0
        if not 1 <= n <= len(cart):
            raise Problems([f"There is no cart line {change.line}"])
        line = cart[n - 1]
    item, after = _line(change, line, facts)
    return CartChange(
        line_id=line.line_id if line else None,
        vendor_id=item.vendor_id,
        item_id=item.id,
        quantity=after.quantity if after else 0,
        option_ids=after.option_ids if after else [],
        note=after.note if after else "",
    )


def _taiwan(text: str) -> datetime:
    at = datetime.fromisoformat(text)
    return (at if at.tzinfo else at.replace(tzinfo=TAIWAN)).astimezone(UTC)


def _iso(at: datetime) -> str:
    """Written like the browser's slots (Date.toISOString)."""
    return at.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _pickup(text: str, vendor: VendorRead, facts: Facts) -> datetime | None:
    """None is as soon as possible."""
    if text == "asap":
        return None
    if not vendor.allow_scheduled_pickup:
        raise Problems([f"Stall {vendor.id} does not take booked pickups"])
    try:
        hours = [p.model_dump() for p in vendor.pickup_hours]
        return check_pickup_time(_taiwan(text), facts.now, hours)
    except (AppError, ValueError) as exc:
        raise Problems([f"Pickup {text} at stall {vendor.id}: {exc}"]) from exc


def _when(
    text: str | None, vendor: VendorRead, facts: Facts
) -> tuple[Pickup, str | None]:
    if text is None:
        return "keep", None
    at = _pickup(text, vendor, facts)
    return ("scheduled", _iso(at)) if at else ("asap", None)


def _way(how: How, facts: Facts) -> How:
    """How they want to pay, if they can."""
    if isinstance(how, PaymentMethod) and how not in facts.methods:
        cards = (PaymentMethod.STRIPE, PaymentMethod.CREDIT_CARD)  # no longer offered
        if PaymentMethod.MOCK in facts.methods and how not in cards:
            return "online"  # the test page stands in for all of them
        ways = ", ".join(facts.methods)
        raise Problems([f"They cannot pay with {how} here, only with: {ways}"])
    return how


def _checkout(checkout: ModelCheckout, facts: Facts) -> Checkout:
    vendor = facts.vendors.get(checkout.vendor_id)
    if vendor is None:
        raise Problems([f"There is no stall {checkout.vendor_id}"])
    pickup, at = _when(checkout.pickup, vendor, facts)
    return Checkout(
        vendor_id=vendor.id,
        pickup=pickup,
        pickup_time=at,
        pay=_way(checkout.pay, facts) if checkout.pay else None,
    )


# ---------- Group orders ----------
def _own_dishes(
    wanted: ModelGroup, group: GroupRead | None, vendor: VendorRead, facts: Facts
) -> list[OrderItemCreate]:
    """Everything the student has in the group once the changes are made."""
    me = prompt.me_in(group, facts.user_id) if group else None
    had = me.lines if me else []
    lines: list[OrderItemCreate | None] = [
        OrderItemCreate(
            item_id=x.item_id,
            quantity=x.quantity,
            option_ids=x.option_ids,
            note=x.note,
        )
        for x in had
    ]
    labels = prompt.own_lines(facts.groups, facts.user_id)
    here = {label: n for label, (g, n) in labels.items() if g is group}
    problems: list[str] = []
    changed: set[int] = set()
    for dish in wanted.dishes:
        n = None
        if dish.line is not None:
            n = here.get(dish.line)
            if n is None:
                problems.append(f"{dish.line} is not a dish of theirs in this group")
                continue
            changed.add(n)
        try:
            item, after = _line(dish, lines[n] if n is not None else None, facts)
        except Problems as exc:
            problems += exc.messages
            continue
        if item.vendor_id != vendor.id:
            problems.append(f"Item {item.id} is not on the menu of stall {vendor.id}")
        elif n is None:
            lines.append(after)
        else:
            lines[n] = after
    # They are sent on all together, so one that has sold out would hold up the others
    for label, n in here.items():
        if n not in changed and not had[n].available:
            problems.append(f"{label} is no longer available: take it out, and say so")
    if problems:
        raise Problems(problems)
    kept: dict[tuple[int, str, str], OrderItemCreate] = {}
    for line in filter(None, lines):
        same = (line.item_id, " ".join(line.option_ids), line.note)
        if same in kept:
            kept[same].quantity += line.quantity
        else:
            kept[same] = line
    return GroupLines(items=list(kept.values())).items


def _refusals(wanted: ModelGroup, group: GroupRead, facts: Facts) -> list[str]:
    """Why a group that exists cannot be changed that way."""
    joining = not group.joined and (wanted.join or wanted.me or wanted.dishes)
    for_host = wanted.pickup or wanted.send or wanted.cancel
    if group.status is GroupStatus.CANCELLED:
        if joining or for_host or wanted.dishes or wanted.leave or wanted.paid:
            return [f"Group {group.code} was called off"]
    elif group.status is GroupStatus.SUBMITTED:
        if joining or for_host or wanted.dishes or wanted.leave:
            too_late = f"Group {group.code} has been sent, so nothing in it can change."
            return [f"{too_late} The host may still be able to cancel the order"]
    elif wanted.paid:
        return ["Who has paid the host back is only kept once the group has been sent"]
    if (for_host or wanted.paid) and not group.is_host:
        return [f"Only the host, {group.host_name}, can do that"]
    if wanted.leave and group.is_host:
        return ["The host cannot leave, only call the whole group off (cancel)"]
    if wanted.leave and not group.joined:
        return [f"They are not in group {group.code}"]
    if wanted.send:
        return [
            f"{m.name}'s {x.item_name['zh']} is no longer available: {m.name} has to "
            "change it before the group can be sent"
            for m in group.members
            for x in m.lines
            if not x.available and m.user_id != facts.user_id
        ]
    return []


def _group(wanted: ModelGroup, facts: Facts) -> GroupAction:
    group: GroupRead | None = None
    if wanted.code is not None:
        code = wanted.code.strip().upper()
        group = next((g for g in facts.groups if g.code == code), None)
        if group is None:
            raise Problems(
                [f"There is no group {wanted.code}. Ask for its link or code"]
            )
    vendor = facts.vendors.get(group.vendor_id if group else wanted.vendor_id or 0)
    if vendor is None:
        raise Problems(["A new group needs the vendor_id of its stall"])
    if (group is None or wanted.send) and not vendor.is_accepting_orders:
        raise Problems([f"Stall {vendor.id} is not taking orders right now"])
    if group is None and (wanted.leave or wanted.cancel or wanted.paid):
        raise Problems(["Which group? That needs its code"])
    if group is not None and (refusals := _refusals(wanted, group, facts)):
        raise Problems(refusals)

    name = (wanted.me or "").strip()[:MAX_NAME] or None
    if wanted.me is None:
        name = facts.nickname
        if group is None and name is None:
            # Whoever gets the link has to be able to tell whose group it is
            ask = "Ask what the others should call them before you open it."
            raise Problems([f'{ask} If they do not mind, "me": "" uses their login ID'])
    lines = None
    if wanted.dishes or (wanted.send and group is not None):
        lines = _own_dishes(wanted, group, vendor, facts)
    others = group is not None and any(
        m.lines for m in group.members if m.user_id != facts.user_id
    )
    if wanted.send and not (lines or others):
        raise Problems(["Nobody has picked a dish yet, so there is nothing to send"])

    members = {m.name.casefold(): m.user_id for m in group.members} if group else {}
    paid: dict[int, bool] = {}
    for who, yes in wanted.paid.items():
        user_id = members.get(who.strip().casefold())
        if user_id is None:
            raise Problems([f"Nobody in the group is called {who}"])
        paid[user_id] = yes

    joining = group is not None and not group.joined
    joining = joining and bool(wanted.join or wanted.me or wanted.dishes)
    pickup, at = _when(wanted.pickup, vendor, facts)
    return GroupAction(
        open=None if group else GroupCreate(vendor_id=vendor.id, name=name),
        code=group.code if group else None,
        name=name if joining else None,
        lines=lines if wanted.dishes else None,
        pickup=pickup,
        pickup_time=at,
        paid=paid,
        share=wanted.share,
        then="join"
        if joining
        else "leave"
        if wanted.leave
        else "cancel"
        if wanted.cancel
        else "send"
        if wanted.send
        else None,
        pay=_way(wanted.pay, facts) if wanted.send and wanted.pay else None,
    )


def _cart_after(
    cart: Sequence[CartLine], changes: Sequence[CartChange], facts: Facts
) -> set[int]:
    """The stalls that still have something in the cart once the changes are made."""
    gone = {c.line_id for c in changes if c.quantity == 0}
    left = {
        facts.items[line.item_id].vendor_id
        for line in cart
        if line.line_id not in gone and line.item_id in facts.items
    }
    return left | {c.vendor_id for c in changes if c.quantity > 0}


def _language(code: str | None) -> str | None:
    """As browsers write it (zh, en, ja, pt-BR); None when it is not a language."""
    head, _, region = (code or "").strip().replace("_", "-").partition("-")
    head = head.lower()
    if not re.fullmatch(r"[a-z]{2,3}", head):
        return None
    if head == "zh" or not re.fullmatch(r"[A-Za-z]{2}", region):
        return head
    return f"{head}-{region.upper()}"


# Whether to send, pay for, cancel or join something is asked by the app, right after the
# words. If the model asks the same thing, a "yes" would have two questions to answer.
_QUESTION = re.compile(r"(?:[^。！!？?\n.]|\.(?!\s))*[？?]\s*")
# In the languages the app speaks (frontend/js/phrases); in others the model asks itself.
_APP_SPEAKS = ("zh", "en", "ja", "ko", "vi", "id", "th")
_WHETHER_TO_SEND = re.compile(
    r"送出|下單|結帳|結單|付款|確認|這樣(?:就)?(?:可以|好|對)"
    r"|\b(?:send|order|pay|confirm|proceed|check ?out|go ahead|correct|look right)\b"
    r"|注文し|支払|よろしい|いいですか|주문할|결제|보낼|괜찮"
    r"|\b(?:gửi|đặt|thanh toán|xác nhận|kirim|pesan|bayar|lanjut)\b",
    re.IGNORECASE,
)


def _without_questions(say: str, only: re.Pattern[str] | None = None) -> str:
    """Without its questions, or only without those about one thing."""

    def keep(match: re.Match[str]) -> str:
        return match[0] if only and not only.search(match[0]) else ""

    return _QUESTION.sub(keep, say).strip()


def check_reply(text: str, request: ChatRequest, facts: Facts) -> ChatReply:
    """Turns the model's answer into what the browser does, or raises Problems."""
    reply = _parse(text)
    problems: list[str] = []
    changes: list[CartChange] = []
    checkouts: dict[int, Checkout] = {}
    for proposed in reply.cart:
        try:
            changes.append(_cart_change(proposed, request.cart, facts))
        except Problems as exc:
            problems += exc.messages
    for wanted in reply.checkout:
        try:
            checkouts[wanted.vendor_id] = _checkout(wanted, facts)
        except Problems as exc:
            problems += exc.messages
    group = None
    if reply.group is not None:
        try:
            group = _group(reply.group, facts)
        except ValidationError as exc:
            problems.append(f"group: {exc.errors(include_url=False)[0]['msg']}")
        except Problems as exc:
            problems += exc.messages
    if reply.cancel is not None:
        order = next((o for o in facts.orders if o.id == reply.cancel), None)
        if order is None or order.status is not OrderStatus.CONFIRMING:
            state = order.status if order else "not one of theirs"
            problems.append(f"Order {reply.cancel} cannot be cancelled: it is {state}")
    pay = None
    if reply.pay is not None:
        order = next((o for o in facts.orders if o.id == reply.pay.order), None)
        if order is None or not prompt.to_be_paid(order):
            problems.append(f"Order {reply.pay.order} is not waiting to be paid")
        try:
            pay = PayFor(order_id=reply.pay.order, how=_way(reply.pay.how, facts))
        except Problems as exc:
            problems += exc.messages
    if problems:
        raise Problems(problems)

    # Whatever changed is always shown, and an order card never without dishes
    filled = _cart_after(request.cart, changes, facts)
    for card in checkouts.values():
        card.ask = True
    for change in changes:
        checkouts.setdefault(
            change.vendor_id, Checkout(vendor_id=change.vendor_id, pickup="keep")
        )
    cards = [c for v, c in checkouts.items() if v in filled]
    lang = _language(reply.lang)
    say = reply.say.strip()
    asks = bool(reply.cancel or reply.pay or (group and group.then))
    if (lang or request.lang).partition("-")[0] in _APP_SPEAKS:
        if asks:
            say = _without_questions(say)
        elif any(c.ask for c in cards):
            say = _without_questions(say, _WHETHER_TO_SEND)
        if "？" in say or "?" in say:
            # It wants to know something else first
            for card in cards:
                card.ask = False
    does_something = bool(cards or changes or group or asks)
    answer = reply.answer if request.asked and not does_something else None
    if not (say or answer or asks or any(c.ask for c in cards)):
        raise Problems(['"say" is empty, and there is no open question to answer'])

    order_ids = {o.id for o in facts.orders}
    # Ids that do not exist are only cards that cannot be drawn: left out quietly
    shown = [
        facts.items[i] for i in dict.fromkeys(reply.show_items) if i in facts.items
    ]
    heard = (reply.heard or "").strip()[:500] if request.voice else ""
    return ChatReply(
        lang=lang,
        say=say,
        answer=answer,
        heard=heard if heard and heard != request.messages[-1].text else None,
        items=[
            ItemRef(id=i.id, vendor_id=i.vendor_id) for i in shown[:MAX_ITEMS_SHOWN]
        ],
        pictures=reply.pictures,
        vendor_ids=[v for v in dict.fromkeys(reply.show_vendors) if v in facts.vendors],
        cart=changes,
        checkout=cards,
        pay=pay,
        order_ids=[o for o in dict.fromkeys(reply.show_orders) if o in order_ids],
        cancel_order_id=reply.cancel,
        group=group,
        quick_replies=[q.strip()[:40] for q in reply.quick_replies if q.strip()][:3],
    )


# ---------- Answering ----------
_SAY = re.compile(r'"say"\s*:\s*"((?:[^"\\]|\\.)*)')
_LANG = re.compile(r'"lang"\s*:\s*"([^"]*)"')


def said_so_far(text: str) -> str:
    """The "say" text in a JSON object that is still being written."""
    match = _SAY.search(text)
    if match is None:
        return ""
    raw = re.sub(r"\\u[0-9a-fA-F]{0,3}$", "", match[1])  # half an escape at the end
    try:
        said: str = json.loads(f'"{raw}"', strict=False)
    except ValueError:
        return ""
    return said


def answer(
    model: LanguageModel, request: ChatRequest, facts: Facts
) -> Iterator[dict[str, Any]]:
    """Events for the browser: {"type": "say", "text", "lang"} while it is being written
    (the whole text so far), then {"type": "reply", ...} or {"type": "error"}."""
    if not _turns.acquire(timeout=TURN_WAIT_SECONDS):
        yield {"type": "error", "reason": "busy"}
        return
    try:
        menu = prompt.menu(list(facts.vendors.values()), list(facts.items.values()))
        question = prompt.build(
            now=facts.now,
            user_id=facts.user_id,
            lang=request.lang,
            vendors=list(facts.vendors.values()),
            items=list(facts.items.values()),
            orders=facts.orders,
            cart=request.cart,
            groups=facts.groups,
            nickname=facts.nickname,
            methods=facts.methods,
            messages=request.messages,
            asked=request.asked,
            voice=request.voice,
            read_out=request.read_out,
            guesses=request.guesses,
            also=request.also,
        )
        text = ""
        said = ""
        for piece in model.stream(question, menu):
            text += piece
            now_said = said_so_far(text)
            if now_said != said:
                said = now_said
                lang = _LANG.search(text)
                yield {
                    "type": "say",
                    "text": said,
                    "lang": _language(lang[1]) if lang else None,
                }
        try:
            reply = check_reply(text, request, facts)
        except Problems as exc:
            logger.info("Assistant answer sent back: %s", exc)
            # One more try, told what was wrong. Its words only show when it is done:
            # the customer is already reading the first ones.
            again = (
                f"{question}\n\nYou answered:\n{text}\n\nThat cannot be used:\n"
                + "\n".join(f"- {m}" for m in exc.messages)
                + "\nAnswer again with a corrected JSON object. If it is not possible, "
                "tell the student why and offer something else."
            )
            reply = check_reply("".join(model.stream(again, menu)), request, facts)
        yield {"type": "reply", "reply": reply.model_dump(mode="json")}
    except (ModelError, Problems) as exc:
        logger.warning("Assistant failed: %s", exc)
        reason = "busy" if isinstance(exc, ModelBusy) else "failed"
        yield {"type": "error", "reason": reason}
    finally:
        _turns.release()
