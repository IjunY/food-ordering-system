"""The numbers Prometheus collects (app/core/metrics.py)."""

import asyncio
from pathlib import Path

import pytest
from fakeredis import FakeAsyncRedis, FakeServer
from fastapi.testclient import TestClient
from prometheus_client import REGISTRY

from app.core import db
from app.core.cache import Cache


def requests(method: str, route: str, status: int) -> float:
    labels = {"method": method, "route": route, "status": str(status)}
    name = "http_request_duration_seconds_count"
    return REGISTRY.get_sample_value(name, labels) or 0


def test_requests_are_counted_by_endpoint_not_by_address(client: TestClient) -> None:
    # The numbers belong to the whole process, so other tests have added to them too
    route = "/api/vendors/{vendor_id}"
    before = requests("GET", route, 404)
    files = requests("GET", "files", 404)

    client.get("/api/vendors/999999998")
    client.get("/api/vendors/999999999")
    client.get("/api/no-such-thing")

    assert requests("GET", route, 404) == before + 2
    assert requests("GET", "files", 404) == files + 1
    page = client.get("/metrics").text
    assert f'route="{route}",status="404"' in page
    # With the path: the number alone can also be part of a measured time, such as
    # 50.269999999999996 seconds
    assert "/api/vendors/999999999" not in page
    assert "no-such-thing" not in page


def test_a_crash_counts_as_a_500(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(client.app.state, "session_factory", None)  # type: ignore[attr-defined]
    before = requests("GET", "/api/vendors/{vendor_id}", 500)
    with pytest.raises(TypeError):
        client.get("/api/vendors/1")
    assert requests("GET", "/api/vendors/{vendor_id}", 500) == before + 1
    assert REGISTRY.get_sample_value("http_requests_in_progress") == 0


def test_waiting_for_the_database_is_measured(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def waited() -> float:
        return REGISTRY.get_sample_value("db_turn_wait_seconds_sum") or 0

    before = waited()
    monkeypatch.setattr(db, "SLOT_WAIT_SECONDS", 0.05)
    client.app.state.db_slots = asyncio.Semaphore(0)  # type: ignore[attr-defined]
    assert client.get("/api/vendors").status_code == 503
    assert waited() >= before + 0.05
    assert REGISTRY.get_sample_value("db_turns_in_use") == 0


def test_cache_reads_are_counted(client: TestClient) -> None:
    def reads() -> list[float]:
        return [
            REGISTRY.get_sample_value(
                "cache_reads_total", {"cache": "counted", "result": result}
            )
            or 0
            for result in ("hit", "miss", "down")
        ]

    server = FakeServer()
    client.app.state.menu_cache = Cache(  # type: ignore[attr-defined]
        FakeAsyncRedis(server=server), "counted"
    )
    for _ in range(3):
        client.get("/api/vendors")
    assert reads() == [2, 1, 0]

    server.connected = False
    for _ in range(2):  # the second one does not even ask Redis
        assert client.get("/api/vendors").status_code == 200
    assert reads() == [2, 1, 2]


def test_visitors_cannot_open_the_numbers() -> None:
    nginx = (Path(__file__).parent.parent / "nginx.conf").read_text()
    assert "location = /metrics {\n        return 404;" in nginx


def test_the_menu_is_compressed_but_the_assistants_answers_are_not() -> None:
    nginx = (Path(__file__).parent.parent / "nginx.conf").read_text()
    assert "    gzip on;\n" in nginx
    [types] = [line for line in nginx.splitlines() if "gzip_types" in line]
    assert "application/json" in types
    # They are shown while they are being written
    assert "x-ndjson" not in types
