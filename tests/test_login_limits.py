"""Limits on wrong passwords (app/auth/limits.py), against a fake Redis."""

import asyncio
from typing import Any

import pytest
from fakeredis import FakeAsyncRedis, FakeServer
from fastapi.testclient import TestClient
from httpx import Response
from signup import sign_up

from app.auth import limits
from app.core import db
from app.core.counter import Counter

PASSWORD = "correct-horse-battery"


@pytest.fixture(autouse=True)
def server(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> FakeServer:
    """Turns the limits on for this test's app, with lower numbers."""
    monkeypatch.setattr(limits, "ACCOUNT_TRIES", 3)
    monkeypatch.setattr(limits, "ADDRESS_TRIES", 5)
    server = FakeServer()
    client.app.state.counter = Counter(FakeAsyncRedis(server=server))  # type: ignore[attr-defined]
    for n in (1, 2):
        response = sign_up(
            client,
            {
                "student_id": f"99000000{n}",
                "email": f"student{n}@example.com",
                "phone_number": "0912345678",
                "password": PASSWORD,
            },
        )
        assert response.status_code == 201, response.text
    return server


def login(
    client: TestClient, student_id: str = "990000001", password: str = PASSWORD
) -> Response:
    response: Any = client.post(
        "/api/auth/login", json={"student_id": student_id, "password": password}
    )
    return response


def test_an_account_is_blocked_after_too_many_wrong_passwords(
    client: TestClient,
) -> None:
    for _ in range(3):
        assert login(client, password="wrong").status_code == 401

    # The right password too: otherwise trying on would still tell when it is found
    blocked = login(client)
    assert blocked.status_code == 429
    assert 0 < int(blocked.headers["Retry-After"]) <= limits.LIMIT_SECONDS
    # Writing the ID differently does not start a new count
    assert login(client, " 990000001 ").status_code == 429
    # Other accounts are not affected
    assert login(client, "990000002").status_code == 200


def test_signing_in_starts_the_count_over(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(limits, "ADDRESS_TRIES", 100)  # not what this tests
    for _ in range(3):
        for _ in range(2):
            assert login(client, password="wrong").status_code == 401
        assert login(client).status_code == 200


def test_one_password_on_many_accounts_is_blocked_too(client: TestClient) -> None:
    for n in range(5):
        assert login(client, f"88000000{n}", "123456789").status_code == 401
    assert login(client, "880000009", "123456789").status_code == 429


def test_many_people_signing_in_from_one_address_are_not_blocked(
    client: TestClient,
) -> None:
    for _ in range(10):
        assert login(client, "990000001").status_code == 200
        assert login(client, "990000002").status_code == 200


def test_a_busy_server_does_not_count_as_a_wrong_password(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(db, "SLOT_WAIT_SECONDS", 0.01)
    turns = client.app.state.db_slots  # type: ignore[attr-defined]
    client.app.state.db_slots = asyncio.Semaphore(0)  # type: ignore[attr-defined]
    for _ in range(5):
        assert login(client).status_code == 503

    client.app.state.db_slots = turns  # type: ignore[attr-defined]
    assert login(client).status_code == 200


def test_signing_in_works_while_redis_is_down(
    client: TestClient, server: FakeServer
) -> None:
    server.connected = False
    for _ in range(4):
        assert login(client, password="wrong").status_code == 401
    assert login(client).status_code == 200


def test_emails_from_one_address_are_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Sign-up codes and reset links together; signing up asked for two already."""
    monkeypatch.setattr(limits, "EMAILS", 4)

    def code(n: int) -> Response:
        body = {"email": f"stranger{n}@example.com"}
        response: Any = client.post("/api/auth/register/send-code", json=body)
        return response

    assert code(1).status_code == 202
    forgot = {"account": "990000001"}
    assert client.post("/api/auth/forgot-password", json=forgot).status_code == 202
    blocked = code(2)
    assert blocked.status_code == 429
    assert 0 < int(blocked.headers["Retry-After"]) <= limits.EMAILS_SECONDS
    assert client.post("/api/auth/forgot-password", json=forgot).status_code == 429
    # Signing in is not affected
    assert login(client).status_code == 200
