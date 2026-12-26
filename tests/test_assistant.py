"""The ordering assistant with a stand-in for the model: what gets checked, what reaches
the browser. How well the real model answers is scripts/assistant_eval.py's job."""

import json
import re
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.assistant.config import AssistantSettings, get_assistant_settings
from app.assistant.llm import ModelError
from app.assistant.router import get_language_model
from app.assistant.service import _codes, said_so_far
from app.auth.states import UserRole

RICE = {
    "id": "rice",
    "name": {"zh": "飯量", "en": "Rice"},
    "required": True,
    "choices": [
        {"id": "normal", "label": {"zh": "正常", "en": "Regular"}},
        {"id": "less", "label": {"zh": "少飯", "en": "Less"}},
    ],
}


class FakeModel:
    """Gives the prepared answers in turn, in small pieces, and keeps the prompts."""

    def __init__(self) -> None:
        self.answers: list[dict[str, Any] | str | Exception] = []
        self.prompts: list[str] = []
        self.menus: list[str] = []

    def stream(self, prompt: str, menu: str) -> Iterator[str]:
        self.prompts.append(prompt)
        self.menus.append(menu)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        text = (
            answer
            if isinstance(answer, str)
            else json.dumps(answer, ensure_ascii=False)
        )
        for i in range(0, len(text), 7):
            yield text[i : i + 7]


@pytest.fixture
def model(client: TestClient) -> FakeModel:
    fake = FakeModel()
    client.app.dependency_overrides[get_language_model] = lambda: fake  # type: ignore[attr-defined]
    return fake


@pytest.fixture
def make_dish(client: TestClient) -> Callable[..., int]:
    from app.menu.models import MenuItem
    from app.menu.schemas import MenuItemCreate

    def make(vendor_id: int, name: str, available: bool = True) -> int:
        with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
            item = MenuItem(
                **MenuItemCreate(
                    vendor_id=vendor_id,
                    item_name_zh=name,
                    item_name_en=name,
                    category_zh="便當",
                    category_en="Bento",
                    price=110,
                    prep_minutes=10,
                    is_available=available,
                    option_groups=[RICE],  # type: ignore[list-item]
                ).model_dump()
            )
            session.add(item)
            session.commit()
            return item.id

    return make


@pytest.fixture
def dish(
    make_vendor: Callable[..., int], make_dish: Callable[..., int]
) -> dict[str, int]:
    vendor = make_vendor("Grill", "炭烤")
    return {
        "vendor": vendor,
        "leg": make_dish(vendor, "leg"),
        "gone": make_dish(vendor, "gone", available=False),
    }


@pytest.fixture
def me(auth_headers: Callable[..., dict[str, str]]) -> dict[str, str]:
    """The student who talks to the assistant."""
    return auth_headers()


@pytest.fixture
def ask(client: TestClient, me: dict[str, str]) -> Any:
    def send(text: str = "hi", **extra: Any) -> list[dict[str, Any]]:
        body = {"messages": [{"role": "user", "text": text}]} | extra
        res = client.post("/api/assistant/chat", json=body, headers=me)
        assert res.status_code == 200, res.text
        return [json.loads(line) for line in res.text.splitlines()]

    return send


def test_off_by_default(
    client: TestClient, auth_headers: Callable[..., dict[str, str]]
) -> None:
    off = AssistantSettings(provider="off", _env_file=None)  # type: ignore[call-arg]
    client.app.dependency_overrides[get_assistant_settings] = lambda: off  # type: ignore[attr-defined]
    assert client.get("/api/assistant/config").json() == {"enabled": False}
    body = {"messages": [{"role": "user", "text": "hi"}]}
    res = client.post("/api/assistant/chat", json=body, headers=auth_headers())
    assert res.status_code == 404


def test_hidden_when_the_model_cannot_run(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def missing(settings: AssistantSettings) -> None:
        raise ModelError("The claude command is not installed")

    monkeypatch.setattr("app.assistant.router.get_model", missing)
    assert client.get("/api/assistant/config").json() == {"enabled": False}


def test_only_for_customers(
    client: TestClient, model: FakeModel, auth_headers: Callable[..., dict[str, str]]
) -> None:
    body = {"messages": [{"role": "user", "text": "hi"}]}
    assert client.post("/api/assistant/chat", json=body).status_code == 401
    staff = auth_headers("990000002", role=UserRole.STAFF)
    res = client.post("/api/assistant/chat", json=body, headers=staff)
    assert res.status_code == 403
    assert model.prompts == []


def test_words_arrive_while_written(model: FakeModel, ask: Any) -> None:
    model.answers = [{"say": "想吃什麼？「便當」或\n麵"}]
    events = ask("嗨")
    said = [e["text"] for e in events if e["type"] == "say"]
    assert len(said) > 1 and said[-1] == "想吃什麼？「便當」或\n麵"
    assert events[-1]["reply"]["say"] == "想吃什麼？「便當」或\n麵"
    assert "Student: 嗨" in model.prompts[0]


def test_only_photos_from_the_stall_count(
    client: TestClient, model: FakeModel, ask: Any, dish: dict[str, int]
) -> None:
    from app.menu.models import MenuItem

    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        for key, url in [("leg", "/uploads/leg.webp"), ("gone", "img/bento.svg")]:
            session.get(MenuItem, dish[key]).image_url = url
        session.commit()
    model.answers = [{"lang": "zh", "say": "嗨"}]
    ask()
    marked = {
        n
        for n in ("leg", "gone")
        for x in model.menus[0].splitlines()
        if re.search(rf"\b{dish[n]} {n} [^|]*has a photo", x)
    }
    assert marked == {"leg"}


def test_the_menu_stays_the_same_when_a_dish_sells_out(
    client: TestClient, model: FakeModel, ask: Any, dish: dict[str, int]
) -> None:
    # The model keeps what it read of the menu from one message to the next
    from app.menu.models import MenuItem

    model.answers = [{"lang": "zh", "say": "嗨"}, {"lang": "zh", "say": "嗨"}]
    ask()
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        session.get(MenuItem, dish["leg"]).is_available = False
        session.commit()
    ask()
    assert model.menus[0] == model.menus[1]
    assert f"SOLD OUT: {dish['gone']} gone\n" in model.prompts[0]
    assert f"SOLD OUT: {dish['leg']} leg, {dish['gone']} gone\n" in model.prompts[1]


def test_new_line_gets_defaults_and_an_order_card(
    model: FakeModel, ask: Any, dish: dict[str, int]
) -> None:
    model.answers = [{"say": "ok", "cart": [{"item_id": dish["leg"], "qty": 2}]}]
    reply = ask()[-1]["reply"]
    assert reply["cart"] == [
        {
            "line_id": None,
            "vendor_id": dish["vendor"],
            "item_id": dish["leg"],
            "quantity": 2,
            "option_ids": ["rice:normal"],
            "note": "",
        }
    ]
    # Shown, but whether to send it is only asked when the model says they are done
    [card] = reply["checkout"]
    assert (card["vendor_id"], card["ask"]) == (dish["vendor"], False)


def test_changing_and_removing_lines(
    model: FakeModel, ask: Any, dish: dict[str, int]
) -> None:
    cart = [
        {
            "line_id": "abc",
            "item_id": dish["leg"],
            "quantity": 1,
            "option_ids": ["rice:less"],
            "note": "不要辣",
        }
    ]
    model.answers = [
        {"say": "ok", "cart": [{"line": "L1", "qty": 3}]},
        {"say": "ok", "cart": [{"line": "L1", "qty": 0}]},
    ]
    change = ask(cart=cart)[-1]["reply"]["cart"][0]
    # What was not mentioned stays
    assert (change["line_id"], change["quantity"]) == ("abc", 3)
    assert (change["option_ids"], change["note"]) == (["rice:less"], "不要辣")
    reply = ask(cart=cart)[-1]["reply"]
    assert reply["cart"][0]["quantity"] == 0
    assert reply["checkout"] == []  # nothing left to order there


@pytest.mark.parametrize(
    "bad",
    [
        {"item_id": 999999, "qty": 1},
        {"item_id": "gone", "qty": 1},
        {"item_id": "leg", "qty": 1, "options": ["rice:double"]},
        {"line": "L4", "qty": 1},
        {"item_id": "leg", "qty": 500},
    ],
)
def test_impossible_changes_are_sent_back(
    model: FakeModel, ask: Any, dish: dict[str, int], bad: dict[str, Any]
) -> None:
    change = {**bad, "item_id": dish.get(bad.get("item_id", ""), bad.get("item_id"))}
    model.answers = [{"say": "ok", "cart": [change]}, {"say": "那個沒辦法"}]
    events = ask()
    assert events[-1]["reply"]["say"] == "那個沒辦法"
    assert events[-1]["reply"]["cart"] == []
    assert "That cannot be used" in model.prompts[1]


def test_pickup_time_is_checked(
    model: FakeModel, ask: Any, dish: dict[str, int]
) -> None:
    cart = [{"line_id": "a", "item_id": dish["leg"], "quantity": 1}]
    past = {"vendor_id": dish["vendor"], "pickup": "2020-01-01T12:00"}
    asap = {"vendor_id": dish["vendor"], "pickup": "asap"}
    model.answers = [{"say": "a", "checkout": [past]}, {"say": "b", "checkout": [asap]}]
    reply = ask(cart=cart)[-1]["reply"]
    assert reply["checkout"][0]["pickup"] == "asap"


def test_other_peoples_orders_are_not_shown(
    client: TestClient,
    model: FakeModel,
    ask: Any,
    dish: dict[str, int],
    auth_headers: Callable[..., dict[str, str]],
) -> None:
    item = {"item_id": dish["leg"], "quantity": 1, "option_ids": ["rice:normal"]}
    other = auth_headers("990000003")
    order = client.post("/api/orders", json={"items": [item]}, headers=other).json()
    model.answers = [{"say": "ok", "show_orders": [order["id"]]}]
    assert ask()[-1]["reply"]["order_ids"] == []
    assert f"order {order['id']} " not in model.prompts[0]


@pytest.mark.parametrize(
    "answers",
    [
        [ModelError("no")],
        ["not json", "still not json"],
        ['{"say": 5}', ModelError("x")],
    ],
)
def test_failure_is_an_error_event(
    model: FakeModel, ask: Any, answers: list[Any]
) -> None:
    model.answers = answers
    assert ask()[-1] == {"type": "error", "reason": "failed"}


def test_asking_never_places_an_order(
    client: TestClient, model: FakeModel, ask: Any, dish: dict[str, int]
) -> None:
    model.answers = [
        {
            "say": "已下單",
            "place_order": True,
            "cart": [{"item_id": dish["leg"], "qty": 1}],
        }
    ]
    assert ask("直接幫我下單付款")[-1]["type"] == "reply"
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        from app.orders import repo

        assert not repo.list_orders(session, vendor_id=dish["vendor"])


# ---------- Spoken messages ----------
def test_spoken_messages(model: FakeModel, ask: Any) -> None:
    model.answers = [
        {"heard": " 幫我點一份 ", "say": "好"},
        {"heard": "嗨", "say": "嗨"},
    ]
    reply = ask("爸爸點一份", voice=True, guesses=["幫我點一份", "那我點一份"])[-1][
        "reply"
    ]
    assert reply["heard"] == "幫我點一份"
    assert "幫我點一份 / 那我點一份" in model.prompts[0]
    # Nothing to correct when it says the same
    assert ask("嗨", voice=True)[-1]["reply"]["heard"] is None


def test_spoken_answers_are_short_unless_read_out(model: FakeModel, ask: Any) -> None:
    model.answers = [{"say": "好"}] * 3
    ask("有什麼好吃的", voice=True)
    ask("有什麼好吃的", voice=True, read_out=False)
    ask("有什麼好吃的", read_out=False)
    everything, short, typed = model.prompts
    assert "they only hear" in everything and "across the table" not in everything
    assert "across the table" in short and "they only hear" not in short
    assert "was spoken" in short and "was spoken" not in typed


def test_two_recognizers(model: FakeModel, ask: Any) -> None:
    english = "can I have a black tea"
    model.answers = [{"heard": english, "lang": "en", "say": "Sure"}, {"say": "好"}]
    reply = ask("甜愛咖啡", voice=True, also=[english, "can I have a black T"])[-1]
    assert (reply["reply"]["heard"], reply["reply"]["lang"]) == (english, "en")
    assert f"the other one wrote: {english} / can I have" in model.prompts[0]
    ask("我要紅茶", voice=True)
    assert "Two recognizers" not in model.prompts[1]


def test_typed_messages_are_not_corrected(model: FakeModel, ask: Any) -> None:
    model.answers = [{"heard": "別的", "say": "好"}]
    assert ask("爸爸點一份")[-1]["reply"]["heard"] is None
    assert "was spoken" not in model.prompts[0]


# ---------- Paying and cancelling ----------
def test_how_they_want_to_pay(model: FakeModel, ask: Any, dish: dict[str, int]) -> None:
    cart = [{"line_id": "a", "item_id": dish["leg"], "quantity": 1}]
    card = {"vendor_id": dish["vendor"], "pay": "counter"}
    model.answers = [{"say": "ok", "checkout": [card]}]
    assert ask(cart=cart)[-1]["reply"]["checkout"] == [
        {
            "vendor_id": dish["vendor"],
            "pickup": "keep",
            "pickup_time": None,
            "pay": "counter",
            "ask": True,
        }
    ]


@pytest.mark.parametrize(
    ("say", "shown", "ask_to_send"),
    [
        ("好，一個雞腿。", "好，一個雞腿。", True),
        ("好，一個雞腿。要送出嗎？", "好，一個雞腿。", True),
        ("OK, one bento. Shall I send it?", "OK, one bento.", True),
        ("這樣可以嗎？", "", True),
        ("好。飯要少一點嗎？", "好。飯要少一點嗎？", False),
    ],
)
def test_one_question_at_a_time(
    model: FakeModel,
    ask: Any,
    dish: dict[str, int],
    say: str,
    shown: str,
    ask_to_send: bool,
) -> None:
    """A plain yes must not have two questions to answer."""
    cart = [{"item_id": dish["leg"], "qty": 1}]
    card = {"vendor_id": dish["vendor"]}
    model.answers = [{"say": say, "cart": cart, "checkout": [card]}]
    reply = ask()[-1]["reply"]
    assert (reply["say"], reply["checkout"][0]["ask"]) == (shown, ask_to_send)


@pytest.mark.parametrize(
    ("lang", "say", "shown"),
    [
        ("ja", "はい、紅茶ですね。注文しますか？", "はい、紅茶ですね。"),
        ("vi", "Một ly trà đen. Mình gửi đơn nhé?", "Một ly trà đen."),
        ("fr", "Un thé noir. Je l'envoie ?", "Un thé noir. Je l'envoie ?"),
    ],
)
def test_who_asks_in_other_languages(
    model: FakeModel, ask: Any, dish: dict[str, int], lang: str, say: str, shown: str
) -> None:
    """The app asks in the languages it speaks, the model in all others."""
    cart = [{"item_id": dish["leg"], "qty": 1}]
    card = {"vendor_id": dish["vendor"]}
    model.answers = [{"lang": lang, "say": say, "cart": cart, "checkout": [card]}]
    reply = ask()[-1]["reply"]
    assert (reply["say"], reply["checkout"][0]["ask"]) == (shown, True)


def test_an_order_that_was_never_paid(
    client: TestClient,
    model: FakeModel,
    ask: Any,
    me: dict[str, str],
    dish: dict[str, int],
) -> None:
    item = {"item_id": dish["leg"], "quantity": 1, "option_ids": ["rice:normal"]}
    order = client.post("/api/orders", json={"items": [item]}, headers=me).json()["id"]
    wanted = {"order": order, "how": "online"}
    model.answers = [{"say": "好。要付款嗎？", "pay": wanted}]
    reply = ask("我要付款")[-1]["reply"]
    assert reply["pay"] == {"order_id": order, "how": "online"}
    assert reply["say"] == "好。"
    assert "not paid yet, so the stall does not have it" in model.prompts[0]
    # Once they have said they will pay at the counter there is nothing left to do
    url = f"/api/orders/{order}/pay-at-pickup"
    client.post(url, headers=me).raise_for_status()
    model.answers = [{"say": "好", "pay": wanted}, {"say": "取餐再付就好"}]
    assert ask("我要付款")[-1]["reply"]["pay"] is None
    assert "waiting for the stall, pay at pickup" in model.prompts[1]


# ---------- Answers to what the app has asked ----------
def test_a_yes_in_other_words(model: FakeModel, ask: Any, dish: dict[str, int]) -> None:
    yes = {"lang": "ja", "say": "", "answer": "yes"}
    more = {"say": "好", "answer": "yes", "cart": [{"item_id": dish["leg"], "qty": 1}]}
    model.answers = [yes, more, yes, {"say": "好什麼？"}]
    reply = ask("はい、お願いします", asked="要送出嗎？")[-1]["reply"]
    assert (reply["answer"], reply["lang"]) == ("yes", "ja")
    assert "The app has asked the student: 要送出嗎？" in model.prompts[0]
    # A change at the same time is not what they were asked about
    assert ask("好，再加一個", asked="要送出嗎？")[-1]["reply"]["answer"] is None
    # Nothing was asked
    assert ask("好")[-1]["reply"]["say"] == "好什麼？"
    assert "Open question" not in model.prompts[2]


def test_the_language_follows_the_message(model: FakeModel, ask: Any) -> None:
    model.answers = [
        {"lang": "en", "say": "Sure"},
        {"lang": "zh-Hant-TW", "say": "好"},
        {"lang": "Klingon", "say": "好"},
        {"say": "好"},
    ]
    events = ask("something with noodles")
    assert {e["lang"] for e in events if e["type"] == "say"} == {"en"}
    assert events[-1]["reply"]["lang"] == "en"
    assert ask("我要一碗麵", lang="en")[-1]["reply"]["lang"] == "zh"
    assert "Language so far: English" in model.prompts[1]
    assert ask("ok", lang="ja")[-1]["reply"]["lang"] is None
    assert "Language so far: ja" in model.prompts[2]
    assert ask("ok")[-1]["reply"]["lang"] is None


def test_cancelling_is_only_proposed(
    client: TestClient,
    model: FakeModel,
    ask: Any,
    me: dict[str, str],
    dish: dict[str, int],
    auth_headers: Callable[..., dict[str, str]],
) -> None:
    item = {"item_id": dish["leg"], "quantity": 1, "option_ids": ["rice:normal"]}

    def order(who: dict[str, str]) -> int:
        body = {"items": [item]}
        return int(client.post("/api/orders", json=body, headers=who).json()["id"])

    mine, theirs = order(me), order(auth_headers("990000003"))
    model.answers = [
        {"say": "ok", "cancel": mine},
        {"say": "ok", "cancel": theirs},
        {"say": "那張不行"},
    ]
    assert ask()[-1]["reply"]["cancel_order_id"] == mine
    assert ask()[-1]["reply"]["say"] == "那張不行"
    url = f"/api/orders/{mine}"
    assert client.get(url, headers=me).json()["status"] == "confirming"
    # Once the stall has started it is too late
    client.post(f"{url}/pay-at-pickup", headers=me).raise_for_status()
    staff = auth_headers("staff0001", role=UserRole.STAFF, vendor_id=dish["vendor"])
    patch = {"status": "preparing"}
    client.patch(f"{url}/status", json=patch, headers=staff).raise_for_status()
    model.answers = [{"say": "ok", "cancel": mine}, {"say": "來不及了"}]
    assert ask()[-1]["reply"]["cancel_order_id"] is None


# ---------- Group orders ----------
class Friends:
    """A group order made through the ordinary endpoints: 小明 (or whoever hosts) opened
    it and has one dish in it, like everybody who joins."""

    def __init__(self, client: TestClient, dish: dict[str, int]) -> None:
        self._client = client
        self._vendor = dish["vendor"]
        self.line = {
            "item_id": dish["leg"],
            "quantity": 1,
            "option_ids": ["rice:normal"],
            "note": "",
        }
        self.code = ""

    def open(self, host: dict[str, str], name: str) -> str:
        body = {"vendor_id": self._vendor, "name": name}
        self.code = self._post("", body, host)["code"]
        self.pick(host, [self.line])
        return self.code

    def join(self, who: dict[str, str], name: str) -> None:
        self._post(f"/{self.code}/join", {"name": name}, who)
        self.pick(who, [self.line])

    def pick(self, who: dict[str, str], lines: list[dict[str, Any]]) -> Any:
        url = f"/api/groups/{self.code}/items"
        res = self._client.put(url, json={"items": lines}, headers=who)
        assert res.status_code == 200, res.text
        return res.json()

    def send(self, host: dict[str, str]) -> None:
        self._post(f"/{self.code}/checkout", {}, host)

    def _post(self, path: str, body: dict[str, Any], who: dict[str, str]) -> Any:
        res = self._client.post(f"/api/groups{path}", json=body, headers=who)
        assert res.is_success, res.text
        return res.json()


@pytest.fixture
def friends(client: TestClient, dish: dict[str, int]) -> Friends:
    return Friends(client, dish)


@pytest.fixture
def ming(auth_headers: Callable[..., dict[str, str]]) -> dict[str, str]:
    return auth_headers("990000003")


@pytest.fixture
def group_reply(model: FakeModel, ask: Any) -> Any:
    """What becomes of a "group" the model answers with; None if it was sent back."""

    def answer(wanted: dict[str, Any], text: str = "好") -> Any:
        model.answers = [{"say": "ok", "group": wanted}, {"say": "沒辦法"}]
        reply = ask(text)[-1]["reply"]
        assert (reply["say"] == "ok") == (reply["group"] is not None)
        return reply["group"]

    return answer


def test_open_a_group(
    client: TestClient,
    model: FakeModel,
    group_reply: Any,
    dish: dict[str, int],
    friends: Friends,
    me: dict[str, str],
) -> None:
    new = {
        "vendor_id": dish["vendor"],
        "dishes": [
            {"item_id": dish["leg"], "qty": 1},
            {"item_id": dish["leg"], "qty": 1, "note": "小明"},
            {"item_id": dish["leg"], "qty": 2},
        ],
    }
    # Whoever gets the link has to see whose group it is
    assert group_reply(new) is None
    assert "Ask what the others should call them" in model.prompts[1]
    assert group_reply({"vendor_id": dish["vendor"], "me": ""})["open"]["name"] is None
    action = group_reply(new | {"me": " Ray "})
    assert action["open"] == {"vendor_id": dish["vendor"], "name": "Ray"}
    assert (action["code"], action["then"]) == (None, None)
    # The same dish twice is one line, but not when it is for somebody else
    assert [(x["quantity"], x["note"]) for x in action["lines"]] == [
        (3, ""),
        (1, "小明"),
    ]
    # The browser can send them on as they are
    friends.open(me, "Ray")
    assert friends.pick(me, action["lines"])["total"] == 440


def test_the_name_from_the_last_group(
    model: FakeModel,
    group_reply: Any,
    dish: dict[str, int],
    friends: Friends,
    me: dict[str, str],
) -> None:
    new = {"vendor_id": dish["vendor"]}
    friends.open(me, "990000001")  # what it says when somebody gives no name
    assert group_reply(new) is None
    friends.open(me, "Ray")
    assert group_reply(new)["open"]["name"] == "Ray"
    assert "Their usual name in groups: Ray" in model.prompts[-1]


def test_changing_their_own_dishes(
    model: FakeModel,
    group_reply: Any,
    dish: dict[str, int],
    friends: Friends,
    me: dict[str, str],
    ming: dict[str, str],
) -> None:
    code = friends.open(ming, "小明")
    friends.join(me, "Ray")
    dishes = [
        {"line": "G1", "qty": 2, "options": ["rice:less"]},
        {"item_id": dish["leg"], "qty": 1, "note": "小華"},
    ]
    action = group_reply({"code": code.lower(), "dishes": dishes})
    assert "Ray (the student), $110: G1 item" in model.prompts[0]
    assert "小明, $110: item" in model.prompts[0]
    assert (action["code"], action["then"]) == (code, None)
    first, second = action["lines"]
    assert (first["quantity"], first["option_ids"]) == (2, ["rice:less"])
    assert (second["quantity"], second["note"]) == (1, "小華")
    members = friends.pick(me, action["lines"])["members"]
    assert [m["subtotal"] for m in members] == [110, 330]
    # Taking everything out is not leaving
    gone = [{"line": f"G{n}", "qty": 0} for n in (1, 2)]
    assert group_reply({"code": code, "dishes": gone})["lines"] == []
    # Looking at it changes nothing
    assert group_reply({"code": code})["lines"] is None


def test_a_dish_that_sold_out_meanwhile(
    client: TestClient,
    group_reply: Any,
    model: FakeModel,
    dish: dict[str, int],
    friends: Friends,
    me: dict[str, str],
    ming: dict[str, str],
    auth_headers: Callable[..., dict[str, str]],
) -> None:
    from app.menu.models import MenuItem

    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        gone = session.get(MenuItem, dish["gone"])
        gone.is_available = True
        session.commit()
        code = friends.open(me, "Ray")
        friends.pick(me, [friends.line, friends.line | {"item_id": dish["gone"]}])
        friends.join(ming, "小明")
        gone.is_available = False
        session.commit()
    # It would hold up everything else they change, and the whole order
    more = {"item_id": dish["leg"], "qty": 1}
    assert group_reply({"code": code, "dishes": [more]}) is None
    assert "G2 is no longer available" in model.prompts[-1]
    assert group_reply({"code": code, "send": True}) is None
    out = {"line": "G2", "qty": 0}
    action = group_reply({"code": code, "dishes": [out], "send": True})
    assert [x["item_id"] for x in action["lines"]] == [dish["leg"]]
    # Somebody else's is up to them
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        session.get(MenuItem, dish["leg"]).is_available = False
        session.commit()
    assert group_reply({"code": code, "dishes": [out], "send": True}) is None
    assert "小明 has to change it" in model.prompts[-1]


def test_the_host_sends_it(
    model: FakeModel,
    ask: Any,
    group_reply: Any,
    friends: Friends,
    me: dict[str, str],
    ming: dict[str, str],
) -> None:
    code = friends.open(me, "Ray")
    friends.pick(me, [])
    assert group_reply({"code": code, "send": True}) is None  # nothing in it
    friends.join(ming, "小明")
    wanted = {"code": code, "send": True, "pay": "counter"}
    model.answers = [{"say": "好。確定要送出嗎？", "group": wanted}]
    reply = ask("結單，取餐付現")[-1]["reply"]
    assert reply["say"] == "好。"  # the app asks that
    assert (reply["group"]["then"], reply["group"]["pay"]) == ("send", "counter")
    assert reply["group"]["pickup"] == "keep"
    assert group_reply({"code": code, "pickup": "asap"})["pickup"] == "asap"
    assert group_reply({"code": code, "pickup": "2020-01-01T12:00"}) is None
    assert group_reply({"code": code, "cancel": True})["then"] == "cancel"
    # Money is settled once it has been sent, and then nothing else can change
    paid = {"code": code, "paid": {"小明": True}}
    assert group_reply(paid) is None
    friends.send(me)
    [(user_id, yes)] = group_reply(paid)["paid"].items()
    assert yes and int(user_id) > 0
    assert "sent as order" in model.prompts[-1]
    more = [{"item_id": friends.line["item_id"], "qty": 1}]
    for change in ({"send": True}, {"cancel": True}, {"dishes": more}):
        assert group_reply({"code": code} | change) is None
        assert "has been sent, so nothing in it can change" in model.prompts[-1]


@pytest.mark.parametrize(
    "wanted",
    [
        {"send": True},
        {"pickup": "asap"},
        {"cancel": True},
        {"paid": {"小明": True}},
        {"dishes": [{"line": "G9", "qty": 0}]},
    ],
)
def test_what_a_guest_cannot_do(
    group_reply: Any,
    friends: Friends,
    me: dict[str, str],
    ming: dict[str, str],
    wanted: dict[str, Any],
) -> None:
    code = friends.open(ming, "小明")
    link = f"http://localhost/#group-{code}"
    assert group_reply({"code": code, **wanted}, link) is None
    friends.join(me, "Ray")
    assert group_reply({"code": code, **wanted}) is None


def test_a_guest_joins(
    model: FakeModel,
    ask: Any,
    dish: dict[str, int],
    friends: Friends,
    me: dict[str, str],
    ming: dict[str, str],
) -> None:
    code = friends.open(ming, "小明")
    dishes = [{"item_id": dish["leg"], "qty": 1}]
    message = {"role": "assistant", "text": "小明揪的", "groups": [code]}

    def answered(wanted: dict[str, Any], text: str) -> Any:
        model.answers = [{"say": "ok", "group": {"code": code} | wanted}]
        said = [message, {"role": "user", "text": text}]
        return ask(messages=said)[-1]["reply"]["group"]

    model.answers = [{"say": "ok"}]
    ask("hi")
    assert code not in model.prompts[0]  # only once it has been mentioned
    # Looking at it is not joining. Everything else is asked first, a dish as well
    assert answered({}, "這團有誰")["then"] is None
    assert "has not joined" in model.prompts[1]
    for wanted in ({"join": True}, {"me": "小美"}, {"dishes": dishes}):
        action = answered(wanted, "我要加入")
        assert (action["then"], action["name"]) == ("join", wanted.get("me"))
        assert (action["lines"] is None) == ("dishes" not in wanted)
    # They are in it now: nothing left to ask, and the name is known
    friends.join(me, "小美")
    action = answered({"join": True, "dishes": dishes}, "再一個")
    assert (action["then"], action["name"]) == (None, None)
    assert [x["quantity"] for x in action["lines"]] == [2]
    assert "Their usual name in groups: 小美" in model.prompts[-1]


def test_leaving_a_group(
    group_reply: Any, friends: Friends, me: dict[str, str], ming: dict[str, str]
) -> None:
    code = friends.open(ming, "小明")
    leave = {"code": code, "leave": True}
    assert group_reply(leave, f"我不跟 {code} 了") is None  # not in it
    friends.join(me, "Ray")
    assert group_reply(leave)["then"] == "leave"
    # The host cannot leave their own group, only call it off
    leave["code"] = friends.open(me, "Ray")
    assert group_reply(leave) is None


@pytest.mark.parametrize(
    ("text", "code"),
    [
        ("K7MQ2P", True),
        ("http://localhost:8010/#group-k7mq2p", True),
        ("我要加入 K 7 M q 2 P 這團", True),
        ("加入 k七、mq二、p", True),
        ("join my friend please order", False),
        ("I want to order eleven", False),
        ("0912345678", False),
    ],
)
def test_codes_as_people_write_and_say_them(text: str, code: bool) -> None:
    assert _codes(text) == (["K7MQ2P"] if code else [])


def test_a_code_only_the_second_recognizer_got(
    model: FakeModel, ask: Any, friends: Friends, ming: dict[str, str]
) -> None:
    code = friends.open(ming, "小明")
    model.answers = [{"say": "ok"}]
    ask("K 七恩 Q", voice=True, guesses=["K 七"], also=[" ".join(code)])
    assert f"group {code}: stall" in model.prompts[0]


def test_old_groups_only_when_they_are_mentioned(
    client: TestClient, model: FakeModel, ask: Any, friends: Friends, me: dict[str, str]
) -> None:
    from sqlalchemy import update

    from app.groups.models import GroupOrder

    code = friends.open(me, "Ray")
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        last_week = datetime.now(UTC) - timedelta(days=7)
        session.execute(update(GroupOrder).values(created_at=last_week))
        session.commit()
    model.answers = [{"say": "ok"}, {"say": "ok"}]
    ask("我要雞腿")
    ask(f"{code} 還在嗎")
    assert code not in model.prompts[0] and f"group {code}: stall" in model.prompts[1]


@pytest.mark.parametrize(
    "wanted",
    [
        {"code": "ZZZZZZ"},
        {"code": None},
        {"code": None, "vendor_id": 999999},
        {"code": None, "vendor_id": "this", "leave": True},
        {"dishes": [{"item_id": 999999, "qty": 1}]},
        {"dishes": [{"item_id": "gone", "qty": 1}]},
        {"dishes": [{"item_id": "other", "qty": 1}]},
        {"dishes": [{"line": "G9", "qty": 1}]},
        {"dishes": [{"qty": 0}]},
        {"dishes": [{"item_id": "leg", "qty": 1, "note": str(n)} for n in range(20)]},
    ],
)
def test_impossible_group_changes_are_sent_back(
    client: TestClient,
    group_reply: Any,
    dish: dict[str, int],
    make_dish: Callable[..., int],
    make_vendor: Callable[..., int],
    friends: Friends,
    me: dict[str, str],
    wanted: dict[str, Any],
) -> None:
    ids: dict[Any, Any] = {**dish, "this": dish["vendor"]}
    if "other" in str(wanted):
        ids["other"] = make_dish(make_vendor("Noodles"), "ramen")
    for d in wanted.get("dishes", []):
        if "item_id" in d:
            d["item_id"] = ids.get(d["item_id"], d["item_id"])
    if "vendor_id" in wanted:
        wanted["vendor_id"] = ids.get(wanted["vendor_id"], wanted["vendor_id"])
    assert group_reply({"code": friends.open(me, "Ray")} | wanted) is None


def test_said_so_far_with_half_an_escape() -> None:
    assert said_so_far('{"say": "a\\') == "a"
    assert said_so_far('{"say": "a\\u4e') == "a"
    assert said_so_far('{"say": "a\\"b", "x') == 'a"b'
    assert said_so_far('{"sa') == ""
