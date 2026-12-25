"""Group orders: several people add to one order and the app shows who owes what."""

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient

from app.auth.states import UserRole

Headers = Callable[..., dict[str, str]]
H = dict[str, str]


@pytest.fixture
def vendors(make_vendor: Callable[..., int]) -> dict[str, int]:
    return {
        "noodles": make_vendor("Test Noodle House", "測試麵館"),
        "tea": make_vendor("Test Tea Shop", "測試茶飲"),
    }


@pytest.fixture
def staff(auth_headers: Headers, vendors: dict[str, int]) -> H:
    return auth_headers("staff01", UserRole.STAFF, vendor_id=vendors["noodles"])


@pytest.fixture
def menu(
    client: TestClient, staff: H, auth_headers: Headers, vendors: dict[str, int]
) -> dict[str, int]:
    tea_staff = auth_headers("staff02", UserRole.STAFF, vendor_id=vendors["tea"])
    rice = {
        "id": "rice",
        "name": {"zh": "飯量", "en": "Rice"},
        "required": True,
        "max_select": 1,
        "choices": [
            {
                "id": "normal",
                "label": {"zh": "正常", "en": "Regular"},
                "price_delta": 0,
            },
            {
                "id": "more",
                "label": {"zh": "加飯", "en": "Extra rice"},
                "price_delta": 10,
            },
        ],
    }
    rows: dict[str, tuple[str, str, int, dict[str, object]]] = {
        "noodles": ("noodles", "牛肉麵", 120, {}),
        "rice": ("noodles", "滷肉飯", 50, {"option_groups": [rice]}),
        "sold_out": ("noodles", "餛飩", 70, {"is_available": False}),
        "tea": ("tea", "奶茶", 45, {}),
    }
    ids = {}
    for key, (vendor, zh, price, extra) in rows.items():
        body = {
            "vendor_id": vendors[vendor],
            "item_name_zh": zh,
            "item_name_en": zh,
            "category_zh": "主餐",
            "category_en": "Mains",
            "price": price,
            "prep_minutes": 5,
            **extra,
        }
        headers = tea_staff if vendor == "tea" else staff
        response = client.post("/api/menu-items", json=body, headers=headers)
        assert response.status_code == 201, response.text
        ids[key] = response.json()["id"]
    return ids


@pytest.fixture
def people(auth_headers: Headers) -> dict[str, H]:
    return {
        "host": auth_headers("110000001"),
        "amy": auth_headers("110000002"),
        "ben": auth_headers("110000003"),
        "stranger": auth_headers("110000004"),
    }


def start(client: TestClient, headers: H, vendor_id: int, name: str = "Ray") -> dict:
    r = client.post(
        "/api/groups", json={"vendor_id": vendor_id, "name": name}, headers=headers
    )
    assert r.status_code == 201, r.text
    return r.json()


def join(client: TestClient, headers: H, code: str, name: str | None = None) -> dict:
    r = client.post(f"/api/groups/{code}/join", json={"name": name}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def put(client: TestClient, headers: H, code: str, *items: dict):
    return client.put(
        f"/api/groups/{code}/items", json={"items": list(items)}, headers=headers
    )


def line(item_id: int, quantity: int = 1, **extra: object) -> dict:
    return {"item_id": item_id, "quantity": quantity, **extra}


def test_friends_order_together_and_see_who_owes_what(
    client: TestClient,
    people: dict[str, H],
    menu: dict[str, int],
    vendors: dict[str, int],
    staff: H,
) -> None:
    group = start(client, people["host"], vendors["noodles"])
    code = group["code"]
    assert len(code) == 6 and group["is_host"] and group["status"] == "open"
    assert [m["name"] for m in group["members"]] == ["Ray"]

    # a friend sees who started it before joining, but not what anyone ordered
    peek = client.get(f"/api/groups/{code.lower()}", headers=people["amy"]).json()
    assert (
        peek["joined"] is False and peek["host_name"] == "Ray" and peek["members"] == []
    )

    join(client, people["amy"], code, "Amy")
    join(client, people["ben"], code)  # no name: the login id
    assert put(client, people["host"], code, line(menu["noodles"])).status_code == 200
    r = put(
        client,
        people["amy"],
        code,
        line(menu["rice"], 2, option_ids=["rice:more"], note="不要香菜"),
    )
    assert r.status_code == 200, r.text
    put(
        client,
        people["ben"],
        code,
        line(menu["noodles"]),
        line(menu["rice"], option_ids=["rice:normal"]),
    )

    seen = client.get(f"/api/groups/{code}", headers=people["ben"]).json()
    owes = {m["name"]: m["subtotal"] for m in seen["members"]}
    assert owes == {"Ray": 120, "Amy": 120, "110000003": 170}
    assert seen["total"] == 410

    # only the host checks out; it becomes one order in the host's name
    assert (
        client.post(
            f"/api/groups/{code}/checkout", json={}, headers=people["amy"]
        ).status_code
        == 403
    )
    done = client.post(f"/api/groups/{code}/checkout", json={}, headers=people["host"])
    assert done.status_code == 200, done.text
    order_id = done.json()["order_id"]
    assert (
        done.json()["status"] == "submitted"
        and done.json()["order_status"] == "confirming"
    )

    order = client.get(f"/api/orders/{order_id}", headers=people["host"]).json()
    assert order["total"] == 410 and order["group_code"] == code
    # the two beef noodles stay two lines: one for each person
    by_person = sorted(
        (i["for_name"], i["item_name"]["zh"], i["quantity"], i["note"])
        for i in order["items"]
    )
    assert by_person == [
        ("110000003", "滷肉飯", 1, ""),
        ("110000003", "牛肉麵", 1, ""),
        ("Amy", "滷肉飯", 2, "不要香菜"),
        ("Ray", "牛肉麵", 1, ""),
    ]
    # the vendor sees it on the board like any order, lines marked by person
    board = client.get(f"/api/orders/{order_id}", headers=staff).json()
    assert {i["for_name"] for i in board["items"]} == {"Ray", "Amy", "110000003"}
    # members cannot open the order itself (it is the host's), but see it through the group
    assert (
        client.get(f"/api/orders/{order_id}", headers=people["amy"]).status_code == 404
    )
    after = client.get(f"/api/groups/{code}", headers=people["amy"]).json()
    assert {m["name"]: m["subtotal"] for m in after["members"]} == owes
    assert after["order_status"] == "confirming"

    # the host ticks who has paid them back
    path = f"/api/groups/{code}/members/{after['members'][1]['user_id']}/paid-back"
    assert (
        client.put(path, json={"paid_back": True}, headers=people["amy"]).status_code
        == 403
    )
    r = client.put(path, json={"paid_back": True}, headers=people["host"])
    assert r.status_code == 200
    assert [m["paid_back"] for m in r.json()["members"]] == [False, True, False]

    # nothing changes once it has checked out
    assert put(client, people["amy"], code, line(menu["noodles"])).status_code == 409
    assert (
        client.post(
            f"/api/groups/{code}/join", json={}, headers=people["stranger"]
        ).status_code
        == 409
    )
    mine = client.get("/api/groups", headers=people["ben"]).json()
    assert [g["code"] for g in mine] == [code]


def test_prices_follow_the_menu_until_checkout(
    client: TestClient,
    people: dict[str, H],
    menu: dict[str, int],
    vendors: dict[str, int],
    staff: H,
) -> None:
    code = start(client, people["host"], vendors["noodles"])["code"]
    put(client, people["host"], code, line(menu["noodles"], 2))
    client.patch(
        f"/api/menu-items/{menu['noodles']}", json={"price": 130}, headers=staff
    )
    assert (
        client.get(f"/api/groups/{code}", headers=people["host"]).json()["total"] == 260
    )
    order_id = client.post(
        f"/api/groups/{code}/checkout", json={}, headers=people["host"]
    ).json()["order_id"]
    client.patch(
        f"/api/menu-items/{menu['noodles']}", json={"price": 999}, headers=staff
    )
    group = client.get(f"/api/groups/{code}", headers=people["host"]).json()
    assert group["total"] == 260
    assert (
        client.get(f"/api/orders/{order_id}", headers=people["host"]).json()["total"]
        == 260
    )


def test_group_rules(
    client: TestClient,
    people: dict[str, H],
    menu: dict[str, int],
    vendors: dict[str, int],
    staff: H,
) -> None:
    code = start(client, people["host"], vendors["noodles"])["code"]
    # only members add items; items must be on this vendor's menu and available
    assert put(client, people["amy"], code, line(menu["noodles"])).status_code == 403
    join(client, people["amy"], code, "Ray")  # name taken: becomes "Ray 2"
    group = join(client, people["amy"], code)  # joining twice changes nothing
    assert [m["name"] for m in group["members"]] == ["Ray", "Ray 2"]
    assert put(client, people["amy"], code, line(menu["tea"])).status_code == 400
    assert put(client, people["amy"], code, line(menu["sold_out"])).status_code == 409
    assert (
        put(client, people["amy"], code, line(menu["rice"])).status_code == 400
    )  # rice needs a pick
    assert (
        put(
            client, people["amy"], code, line(menu["rice"], option_ids=["rice:more"])
        ).status_code
        == 200
    )
    # nobody but the host checks out, and not with nothing in it... (amy has something now)
    assert (
        client.post(f"/api/groups/{code}/leave", headers=people["host"]).status_code
        == 409
    )
    assert (
        client.post(f"/api/groups/{code}/leave", headers=people["amy"]).status_code
        == 204
    )
    empty = client.post(f"/api/groups/{code}/checkout", json={}, headers=people["host"])
    assert empty.status_code == 400  # amy left with her lines; nothing left to order
    # an item that sells out after being added blocks checkout, and the group shows it
    put(client, people["host"], code, line(menu["noodles"]))
    client.patch(
        f"/api/menu-items/{menu['noodles']}",
        json={"is_available": False},
        headers=staff,
    )
    seen = client.get(f"/api/groups/{code}", headers=people["host"]).json()
    assert seen["members"][0]["lines"][0]["available"] is False
    assert (
        client.post(
            f"/api/groups/{code}/checkout", json={}, headers=people["host"]
        ).status_code
        == 409
    )
    assert (
        client.get(f"/api/groups/{code}", headers=people["host"]).json()["status"]
        == "open"
    )
    # the host can call it off; then nobody can join
    assert (
        client.post(f"/api/groups/{code}/cancel", headers=people["amy"]).status_code
        == 403
    )
    assert (
        client.post(f"/api/groups/{code}/cancel", headers=people["host"]).json()[
            "status"
        ]
        == "cancelled"
    )
    assert (
        client.post(
            f"/api/groups/{code}/join", json={}, headers=people["ben"]
        ).status_code
        == 409
    )
    assert client.get("/api/groups/NOPE99", headers=people["ben"]).status_code == 404


def test_cannot_start_a_group_where_orders_are_off(
    client: TestClient,
    people: dict[str, H],
    vendors: dict[str, int],
    make_vendor: Callable[..., int],
) -> None:
    closed = make_vendor("Closed", is_accepting_orders=False)
    r = client.post("/api/groups", json={"vendor_id": closed}, headers=people["host"])
    assert r.status_code == 409
    assert (
        client.post(
            "/api/groups", json={"vendor_id": 999999}, headers=people["host"]
        ).status_code
        == 404
    )
    assert (
        client.post("/api/groups", json={"vendor_id": vendors["tea"]}).status_code
        == 401
    )
