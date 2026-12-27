"""More requests at once than database connections must wait in line, not freeze the app."""

import asyncio
import threading
import time
from collections.abc import Callable

import httpx2
import pytest
from fastapi.testclient import TestClient

from app.auth import service as auth_service
from app.auth.security import PASSWORD_CHECKS
from app.core import db
from app.core.config import Settings
from app.main import create_app


def test_a_rush_does_not_freeze_the_app(settings: Settings) -> None:
    # The real connection pool, unlike the client fixture's single shared connection.
    # Far more requests than threads (40) and connections (15), all at once: before
    # get_db_slot, finished endpoints kept their connections while waiting for a
    # thread to check the response, and every thread was waiting for a connection.
    app = create_app(settings=settings)

    async def rush() -> list[int]:
        transport = httpx2.ASGITransport(app=app)
        async with (
            asyncio.timeout(20),
            httpx2.AsyncClient(transport=transport, base_url="http://test") as http,
        ):
            responses = await asyncio.gather(
                *(http.get("/api/vendors") for _ in range(200))
            )
        return [response.status_code for response in responses]

    try:
        assert asyncio.run(rush()) == [200] * 200
    finally:
        app.state.session_factory.kw["bind"].dispose()


def test_every_request_gives_its_turn_back(
    client: TestClient,
    auth_headers: Callable[..., dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers = auth_headers()
    monkeypatch.setattr(db, "SLOT_WAIT_SECONDS", 0.5)
    client.app.state.db_slots = asyncio.Semaphore(1)  # type: ignore[attr-defined]

    # With a single turn to share, one request that kept it (after an error, or by
    # taking a second one for the login check) would make the next one fail
    for _ in range(2):
        assert client.get("/api/vendors/999999999").status_code == 404
        assert client.get("/api/auth/me").status_code == 401
        assert client.get("/api/orders?mine=true", headers=headers).status_code == 200


def test_waiting_too_long_for_a_turn_is_a_503(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(db, "SLOT_WAIT_SECONDS", 0.01)
    client.app.state.db_slots = asyncio.Semaphore(0)  # type: ignore[attr-defined]

    assert client.get("/api/vendors").status_code == 503
    # Requests that do not use the database are not held up
    assert client.get("/api/health").status_code == 200


def test_checking_a_password_does_not_use_a_database_turn(
    client: TestClient,
    auth_headers: Callable[..., dict[str, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    auth_headers("990000001")
    slots = client.app.state.db_slots = asyncio.Semaphore(1)  # type: ignore[attr-defined]
    turn_was_free: list[bool] = []
    verify = auth_service.verify_password

    def watch(password: str, password_hash: str) -> bool:
        turn_was_free.append(not slots.locked())
        return verify(password, password_hash)

    monkeypatch.setattr(auth_service, "verify_password", watch)
    for password, status in [("correct-horse-battery", 200), ("wrong-password", 401)]:
        body = {"student_id": "990000001", "password": password}
        assert client.post("/api/auth/login", json=body).status_code == status
    assert turn_was_free == [True, True]


def test_only_a_few_passwords_are_checked_at_once(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = create_app(settings=settings)
    lock = threading.Lock()
    running = most = 0

    def slow_no(password: str, password_hash: str) -> bool:
        nonlocal running, most
        with lock:
            running += 1
            most = max(most, running)
        time.sleep(0.01)
        with lock:
            running -= 1
        return False

    monkeypatch.setattr(auth_service, "verify_password", slow_no)

    async def rush() -> list[int]:
        transport = httpx2.ASGITransport(app=app)
        async with (
            asyncio.timeout(20),
            httpx2.AsyncClient(transport=transport, base_url="http://test") as http,
        ):
            responses = await asyncio.gather(
                *(
                    http.post(
                        "/api/auth/login",
                        json={"student_id": f"nobody{n}", "password": "wrong-password"},
                    )
                    for n in range(100)
                )
            )
        return [response.status_code for response in responses]

    try:
        assert asyncio.run(rush()) == [401] * 100
        assert most == PASSWORD_CHECKS
    finally:
        app.state.session_factory.kw["bind"].dispose()


def test_waiting_too_long_for_a_password_check_is_a_503(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(db, "SLOT_WAIT_SECONDS", 0.01)
    client.app.state.password_slots = asyncio.Semaphore(0)  # type: ignore[attr-defined]

    body = {"student_id": "990000001", "password": "correct-horse-battery"}
    assert client.post("/api/auth/login", json=body).status_code == 503
    # Everyone who is signed in already can go on
    assert client.get("/api/vendors").status_code == 200
