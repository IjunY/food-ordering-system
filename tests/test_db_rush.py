"""More requests at once than database connections must wait in line, not freeze the app."""

import asyncio
from collections.abc import Callable

import httpx2
import pytest
from fastapi.testclient import TestClient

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
