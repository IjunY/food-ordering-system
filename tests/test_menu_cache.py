"""The menu cache (app/core/cache.py, app/menu/cache.py), against a fake Redis."""

import asyncio
from collections.abc import Callable
from typing import Any

import pytest
from fakeredis import FakeAsyncRedis, FakeServer
from fastapi.testclient import TestClient
from sqlalchemy import update

from app.auth.states import UserRole
from app.core.cache import Cache
from app.menu.models import MenuItem, Vendor

Headers = Callable[..., dict[str, str]]


@pytest.fixture
def server(client: TestClient) -> FakeServer:
    """Turns the cache on for this test's app."""
    server = FakeServer()
    client.app.state.menu_cache = Cache(  # type: ignore[attr-defined]
        FakeAsyncRedis(server=server), "menu"
    )
    return server


@pytest.fixture
def vendor_id(make_vendor: Callable[..., int]) -> int:
    return make_vendor("Cached Noodles", "快取麵館")


@pytest.fixture
def staff(auth_headers: Headers, vendor_id: int) -> dict[str, str]:
    return auth_headers("staff01", UserRole.STAFF, vendor_id=vendor_id)


def add_item(client: TestClient, staff: dict[str, str], vendor_id: int) -> int:
    response = client.post(
        "/api/menu-items",
        json={
            "vendor_id": vendor_id,
            "item_name_zh": "牛肉麵",
            "item_name_en": "Beef Noodles",
            "category_zh": "主餐",
            "category_en": "Mains",
            "price": 120,
            "prep_minutes": 5,
        },
        headers=staff,
    )
    assert response.status_code == 201, response.text
    item_id: int = response.json()["id"]
    return item_id


def change_directly(client: TestClient, statement: Any) -> None:
    """Changes the database behind the app's back, so the cache is not cleared."""
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        session.execute(statement)
        session.commit()


def prices(client: TestClient, vendor_id: int) -> list[int]:
    items = client.get("/api/menu-items", params={"vendor_id": vendor_id}).json()
    return [item["price"] for item in items]


def names(client: TestClient) -> list[str]:
    return [v["name"]["en"] for v in client.get("/api/vendors").json()]


def test_menu_is_reused_until_staff_edit_it(
    client: TestClient, server: FakeServer, staff: dict[str, str], vendor_id: int
) -> None:
    assert prices(client, vendor_id) == []
    item_id = add_item(client, staff, vendor_id)
    assert prices(client, vendor_id) == [120]  # adding an item cleared the empty menu

    # Not read from the database again
    change_directly(client, update(MenuItem).values(price=999))
    assert prices(client, vendor_id) == [120]

    path = f"/api/menu-items/{item_id}"
    client.get("/api/menu-items")  # the whole menu is a separate entry
    assert client.patch(path, json={"price": 130}, headers=staff).status_code == 200
    assert prices(client, vendor_id) == [130]
    everything = client.get("/api/menu-items").json()
    assert [i["price"] for i in everything if i["id"] == item_id] == [130]

    assert client.delete(path, headers=staff).status_code == 204
    assert prices(client, vendor_id) == []


def test_cached_answers_equal_fresh_ones(
    client: TestClient, server: FakeServer, staff: dict[str, str], vendor_id: int
) -> None:
    item_id = add_item(client, staff, vendor_id)
    for path, one in (
        ("/api/vendors", f"/api/vendors/{vendor_id}"),
        ("/api/menu-items", f"/api/menu-items/{item_id}"),
    ):
        first, second = client.get(path), client.get(path)
        assert first.headers["content-type"] == "application/json"
        assert first.content == second.content
        # Same shape as the single-row endpoints, which are not cached
        assert client.get(one).json() in second.json()


def test_vendor_list_follows_edits_and_new_vendors(
    client: TestClient,
    server: FakeServer,
    staff: dict[str, str],
    vendor_id: int,
    auth_headers: Headers,
) -> None:
    assert "Cached Noodles" in names(client)
    change_directly(client, update(Vendor).values(name_en="Behind The Back"))
    assert "Cached Noodles" in names(client)

    renamed = client.patch(
        f"/api/vendors/{vendor_id}", json={"name_en": "Renamed"}, headers=staff
    )
    assert renamed.status_code == 200
    assert "Renamed" in names(client)

    # A staff account registers its own vendor
    body = {"name_zh": "新店", "name_en": "Registered"}
    newcomer = auth_headers("staff02", UserRole.STAFF)
    assert client.post("/api/vendors", json=body, headers=newcomer).status_code == 201
    assert "Registered" in names(client)

    # An admin opens one, through another module
    opened = client.post(
        "/api/admin/vendors",
        json={
            "vendor": {"name_zh": "又一家", "name_en": "Opened"},
            "staff": {
                "student_id": "opened01",
                "email": "opened01@example.com",
                "phone_number": "0912345678",
                "password": "first-password-1",
            },
        },
        headers=auth_headers("admin01", UserRole.ADMIN),
    )
    assert opened.status_code == 201, opened.text
    assert "Opened" in names(client)


def test_app_works_while_redis_is_down(
    client: TestClient, server: FakeServer, staff: dict[str, str], vendor_id: int
) -> None:
    server.connected = False
    item_id = add_item(client, staff, vendor_id)
    assert prices(client, vendor_id) == [120]
    edited = client.patch(
        f"/api/menu-items/{item_id}", json={"price": 130}, headers=staff
    )
    assert edited.status_code == 200
    assert prices(client, vendor_id) == [130]
    assert "Cached Noodles" in names(client)


def test_a_slow_read_cannot_bring_the_old_menu_back() -> None:
    """Someone loads the old menu, staff save an edit, and only then is the old menu
    stored: nobody may get it afterwards."""

    async def scenario() -> bytes:
        cache = Cache(FakeAsyncRedis(server=FakeServer()), "menu")

        async def slow_load() -> bytes:
            await cache.clear()  # the edit happens while the old menu is loading
            return b"old"

        async def load() -> bytes:
            return b"new"

        assert await cache.get_or_load("items", 60, slow_load) == b"old"
        return await cache.get_or_load("items", 60, load)

    assert asyncio.run(scenario()) == b"new"
