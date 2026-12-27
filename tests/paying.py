"""Paying an order on the pretend payment page, for tests that need a paid one."""

from fastapi.testclient import TestClient


def pay_order(client: TestClient, headers: dict[str, str], order_id: int) -> None:
    started = client.post("/api/payments", json={"order_id": order_id}, headers=headers)
    assert started.status_code == 201, started.text
    page = started.json()["checkout_url"]
    done = client.post(f"{page}/complete", params={"success": True})
    assert done.status_code == 200, done.text
