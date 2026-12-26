"""The panda students raise by eating (app/pet), and what kind of food a dish is."""

from collections.abc import Callable
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.auth.states import UserRole
from app.menu.food import FoodKind, food_kind
from app.pet.models import Pet
from app.pet.service import GOAL, WEEKLY, WEEKS, portions
from scripts.seed_demo import load_menu

Headers = Callable[..., dict[str, str]]
H = dict[str, str]


# ---------- what kind of food a dish is ----------
@pytest.mark.parametrize(
    ("name_zh", "name_en", "category_zh", "kind"),
    [
        ("牛肉乾拌麵", "Dry Beef Noodles", "麵食", FoodKind.NOODLE),
        ("招牌叉燒拉麵", "Signature Chashu Ramen", "拉麵", FoodKind.NOODLE),
        ("炒河粉", "Fried Rice Noodles", "主餐", FoodKind.NOODLE),
        ("抹茶蕎麥麵", "Green Tea Soba", "主餐", FoodKind.NOODLE),
        ("牛丼", "Gyudon", "丼飯", FoodKind.RICE),
        ("沙茶牛肉飯", "Satay Beef Rice", "主餐", FoodKind.RICE),
        ("沙茶牛肉", "Beef in Satay Sauce", "熱炒", FoodKind.RICE),
        ("茶葉蛋", "Tea Egg", "小菜", FoodKind.RICE),
        ("鐵板牛排", "Teppan Steak", "主餐", FoodKind.RICE),
        ("咖哩雞腿飯（附紅茶）", "Curry Rice (with tea)", "主餐", FoodKind.RICE),
        ("燙青菜", "Blanched Greens", "小菜", FoodKind.RICE),
        ("奶油麵包", "Butter Bun", "麵包", FoodKind.RICE),
        ("珍珠奶茶", "Bubble Tea", "飲料", FoodKind.TEA),
        ("冬瓜檸檬", "Winter Melon Lemon", "風味茶", FoodKind.TEA),
        ("西瓜汁", "Watermelon Juice", "新鮮果汁", FoodKind.TEA),
        ("木瓜牛奶", "Papaya Milk", "果汁", FoodKind.TEA),
        ("可樂", "Cola", "其他", FoodKind.TEA),
    ],
)
def test_food_kind(
    name_zh: str, name_en: str, category_zh: str, kind: FoodKind
) -> None:
    assert food_kind(name_zh, name_en, category_zh) is kind


def test_food_kind_of_the_whole_campus_menu() -> None:
    rows = load_menu()["items"]
    for r in rows:
        name = r["item_name_zh"]
        kind = food_kind(name, r["item_name_en"], r["category_zh"])
        if r["vendor"] in ("珈名鮮茶", "茗釀茶品") or r["category_zh"] == "飲料":
            assert kind is FoodKind.TEA, name
        elif name.endswith("麵"):
            assert kind is FoodKind.NOODLE, name
        elif name.endswith(("飯", "丼", "粥", "便當", "鍋")):
            assert kind is FoodKind.RICE, name


@pytest.mark.parametrize(
    ("price", "food"), [(0, 1), (30, 1), (74, 1), (75, 2), (124, 2), (125, 3), (160, 3)]
)
def test_portions_follow_the_price(price: int, food: int) -> None:
    assert portions(price) == food
    assert portions(price, 3) == 3 * food


# ---------- feeding ----------
@pytest.fixture
def vendor_id(make_vendor: Callable[..., int]) -> int:
    return make_vendor("Panda Kitchen", "熊貓廚房")


@pytest.fixture
def staff(auth_headers: Headers, vendor_id: int) -> H:
    return auth_headers("staff01", UserRole.STAFF, vendor_id=vendor_id)


@pytest.fixture
def student(auth_headers: Headers) -> H:
    return auth_headers("990000001")


@pytest.fixture
def menu(client: TestClient, staff: H, vendor_id: int) -> dict[str, int]:
    ids = {}
    for key, name, price in [
        ("rice", "雞腿飯", 100),
        ("noodle", "牛肉麵", 125),
        ("tea", "紅茶", 30),
    ]:
        response = client.post(
            "/api/menu-items",
            json={
                "vendor_id": vendor_id,
                "item_name_zh": name,
                "item_name_en": name,
                "category_zh": "主餐",
                "category_en": "Mains",
                "price": price,
                "prep_minutes": 5,
            },
            headers=staff,
        )
        assert response.status_code == 201, response.text
        assert response.json()["food_kind"] == key  # also in the menu itself
        ids[key] = response.json()["id"]
    return ids


def finish(
    client: TestClient, student: H, staff: H, order_id: int, last: str = "picked up"
) -> None:
    paying = client.post(f"/api/orders/{order_id}/pay-at-pickup", headers=student)
    assert paying.status_code == 200, paying.text
    for status in ("preparing", "ready", "picked up"):
        response = client.patch(
            f"/api/orders/{order_id}/status", json={"status": status}, headers=staff
        )
        assert response.status_code == 200, response.text
        if status == last:
            return


def eat(
    client: TestClient,
    student: H,
    staff: H,
    items: dict[int, int],
    last: str = "picked up",
) -> int:
    response = client.post(
        "/api/orders",
        json={"items": [{"item_id": i, "quantity": n} for i, n in items.items()]},
        headers=student,
    )
    assert response.status_code == 201, response.text
    finish(client, student, staff, response.json()["id"], last)
    order_id: int = response.json()["id"]
    return order_id


def home(client: TestClient, student: H) -> dict:
    response = client.get("/api/pet", headers=student)
    assert response.status_code == 200, response.text
    return response.json()


def adopt(client: TestClient, student: H, name: str = "竹竹") -> dict:
    response = client.post("/api/pet", json={"name": name}, headers=student)
    assert response.status_code == 201, response.text
    return response.json()


def feed(client: TestClient, student: H, food: str):
    return client.post("/api/pet/feed", json={"food": food}, headers=student)


def change(client: TestClient, **values: object) -> None:
    """Changes the panda directly, e.g. to one that was adopted weeks ago."""
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        pet = session.scalars(select(Pet).order_by(Pet.id.desc())).first()
        weeks_ago = values.pop("weeks_ago", None)
        if isinstance(weeks_ago, int):
            pet.adopted_at -= timedelta(weeks=weeks_ago)
        for key, value in values.items():
            setattr(pet, key, value)
        session.commit()


def test_no_panda_at_first(client: TestClient, student: H) -> None:
    assert client.get("/api/pet").status_code == 401
    page = home(client, student)
    assert page["pet"] is None and page["garden"] == []
    assert page["bag"] == {"rice": 0, "noodle": 0, "tea": 0}
    assert (page["goal"], page["weeks"]) == (GOAL, WEEKS) == (256, 16)
    assert feed(client, student, "rice").status_code == 404


def test_food_comes_from_orders_that_were_picked_up(
    client: TestClient, student: H, staff: H, menu: dict[str, int]
) -> None:
    adopt(client, student)
    order = eat(client, student, staff, {menu["rice"]: 2, menu["tea"]: 1}, "ready")
    assert home(client, student)["bag"] == {"rice": 0, "noodle": 0, "tea": 0}

    client.patch(
        f"/api/orders/{order}/status", json={"status": "picked up"}, headers=staff
    )
    # NT$100 is two portions, NT$30 one
    assert home(client, student)["bag"] == {"rice": 4, "noodle": 0, "tea": 1}

    page = feed(client, student, "rice").json()
    assert page["bag"] == {"rice": 3, "noodle": 0, "tea": 1}
    assert page["pet"]["ate"] == {"rice": 1, "noodle": 0, "tea": 0}
    assert page["pet"]["grown"] == 1
    assert feed(client, student, "tea").status_code == 200
    # that kind is gone, the other one is not
    assert feed(client, student, "tea").status_code == 409
    assert feed(client, student, "bamboo").status_code == 422


def test_someone_elses_food_stays_theirs(
    client: TestClient,
    student: H,
    staff: H,
    menu: dict[str, int],
    auth_headers: Headers,
) -> None:
    other = auth_headers("990000002")
    eat(client, other, staff, {menu["rice"]: 1})
    adopt(client, student)
    assert home(client, student)["bag"]["rice"] == 0
    assert home(client, other)["bag"]["rice"] == 2
    # a panda belongs to its account too
    assert home(client, other)["pet"] is None


def test_in_a_group_order_everyone_gets_their_own_food(
    client: TestClient,
    student: H,
    staff: H,
    menu: dict[str, int],
    vendor_id: int,
    auth_headers: Headers,
) -> None:
    friend = auth_headers("990000002")
    code = client.post(
        "/api/groups", json={"vendor_id": vendor_id, "name": "Ray"}, headers=student
    ).json()["code"]
    client.post(f"/api/groups/{code}/join", json={"name": "Amy"}, headers=friend)
    for who, item in ((student, "noodle"), (friend, "rice")):
        response = client.put(
            f"/api/groups/{code}/items",
            json={"items": [{"item_id": menu[item], "quantity": 1}]},
            headers=who,
        )
        assert response.status_code == 200, response.text
    placed = client.post(f"/api/groups/{code}/checkout", json={}, headers=student)
    assert placed.status_code in (200, 201), placed.text
    finish(client, student, staff, home_order(client, student))

    # the host placed and paid for all of it, but only ate the noodles
    assert home(client, student)["bag"] == {"rice": 0, "noodle": 3, "tea": 0}
    assert home(client, friend)["bag"] == {"rice": 2, "noodle": 0, "tea": 0}


def home_order(client: TestClient, student: H) -> int:
    orders = client.get("/api/orders", headers=student).json()
    order_id: int = orders[0]["id"]
    return order_id


def test_it_eats_one_weeks_share_a_week(
    client: TestClient, student: H, staff: H, menu: dict[str, int]
) -> None:
    eat(client, student, staff, {menu["rice"]: 10})
    page = adopt(client, student)
    assert (page["pet"]["week"], page["pet"]["allowed"]) == (1, WEEKLY)
    for _ in range(WEEKLY):
        assert feed(client, student, "rice").status_code == 200
    full = feed(client, student, "rice")
    assert full.status_code == 409 and "week" in full.json()["detail"]
    assert home(client, student)["bag"]["rice"] == 20 - WEEKLY  # nothing is lost

    # the next week starts seven days after adoption
    change(client, weeks_ago=1)
    page = home(client, student)
    assert (page["pet"]["week"], page["pet"]["allowed"]) == (2, 2 * WEEKLY)
    assert feed(client, student, "rice").status_code == 200

    # after the semester the limit stays at a full-grown panda
    change(client, weeks_ago=40)
    page = home(client, student)
    assert (page["pet"]["week"], page["pet"]["allowed"]) == (WEEKS, GOAL)


def test_what_it_ate_most_decides_its_form(
    client: TestClient, student: H, staff: H, menu: dict[str, int]
) -> None:
    eat(client, student, staff, {menu["noodle"]: 1, menu["tea"]: 1})
    adopt(client, student)
    # it ate more noodles and tea than were ever ordered: the bag is empty, not negative
    change(client, weeks_ago=16, ate_rice=0, ate_noodle=100, ate_tea=2)
    assert home(client, student)["bag"] == {"rice": 0, "noodle": 0, "tea": 0}
    # two more portions make 204 of 256, still just under 80 %
    change(client, ate_rice=202, ate_noodle=0, ate_tea=0)
    feed(client, student, "noodle")
    page = feed(client, student, "noodle").json()
    assert page["pet"]["grown"] == 204 and page["pet"]["form"] is None
    page = feed(client, student, "tea").json()
    assert page["pet"]["grown"] == 205 and page["pet"]["form"] == "rice"
    # from then on it stays what it is
    change(client, ate_rice=0, ate_noodle=220)
    assert home(client, student)["pet"]["form"] == "rice"


def test_a_grown_up_panda_moves_to_the_garden(
    client: TestClient, student: H, staff: H, menu: dict[str, int]
) -> None:
    eat(client, student, staff, {menu["rice"]: 1})
    adopt(client, student, "竹竹")
    # one at a time: the first has to grow up
    assert (
        client.post("/api/pet", json={"name": "二號"}, headers=student).status_code
        == 409
    )
    change(client, weeks_ago=16, ate_tea=GOAL - 1, form=FoodKind.TEA)
    page = feed(client, student, "rice").json()
    assert page["pet"]["grown"] == GOAL
    # grown up: the rest of the food is for the next one
    assert feed(client, student, "rice").status_code == 409

    page = adopt(client, student, "圓圓")
    assert page["pet"]["name"] == "圓圓" and page["pet"]["grown"] == 0
    assert page["pet"]["week"] == 1 and page["pet"]["form"] is None
    assert [(p["name"], p["form"]) for p in page["garden"]] == [("竹竹", "tea")]
    assert page["bag"]["rice"] == 1
    assert feed(client, student, "rice").json()["pet"]["grown"] == 1


def test_a_garden_panda_always_has_a_form(client: TestClient, student: H) -> None:
    adopt(client, student, "竹竹")
    # Raised while GOAL was higher: grown up now, but it never passed 80 % by eating
    change(client, weeks_ago=16, ate_noodle=GOAL)
    page = adopt(client, student, "圓圓")
    assert [(p["name"], p["form"]) for p in page["garden"]] == [("竹竹", "noodle")]


def test_names(client: TestClient, student: H) -> None:
    assert (
        client.post("/api/pet", json={"name": "  "}, headers=student).status_code == 422
    )
    assert adopt(client, student, " 竹竹 ")["pet"]["name"] == "竹竹"
    rename = client.patch("/api/pet", json={"name": "麻糬"}, headers=student)
    assert rename.status_code == 200 and rename.json()["pet"]["name"] == "麻糬"
    too_long = client.patch("/api/pet", json={"name": "熊" * 13}, headers=student)
    assert too_long.status_code == 422
