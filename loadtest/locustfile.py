"""Lunch-rush load test: the requests the real frontend makes, at the rate it makes them.

Every interval and request here copies frontend/js (pages/customer.js,
pages/admin.js, real/api.js), because at this scale most of the load is the
screens checking for updates, not people ordering. If the frontend's polling
changes, change it here too, or the test measures an app nobody runs.

Two kinds of simulated users:

Student (everyone except the staff below), one lunch at a time:
  1. Home page: GET /vendors, GET /menu-items, GET /orders?mine=true&limit=100
  2. A stall's page: GET /vendors/{id}, GET /menu-items?vendor_id=...
  3. Picks food for 5-20 s, POST /orders, then POST /orders/{id}/pay-at-pickup
     (online payment is not simulated: never load-test LINE Pay's sandbox)
  4. Waits for the food. Most of the time on the order page, which asks again
     3 s after each answer (GET /orders/{id}, plus the catalog every 30 s); some
     of the time on the home page, 5 s after each answer (step 1 again).
  5. Picks up, closes the app for 30-90 s, and orders again.

Like the frontend, a screen asks again only after its last answer came back,
and stops asking when a request fails until the person reloads (see
Api.pause).

VendorStaff (one per stall, fixed): the order board, 4 s after each refresh:
  GET /vendors/me, GET /menu-items?vendor_id=..., every page of today's orders
  (GET /orders?limit=200&offset=..., for the "orders today" count), and
  GET /orders?limit=200 for the board itself. It moves orders along like a
  kitchen: accepts at once, ready after LT_PREP_SECONDS, picked up
  LT_PICKUP_SECONDS later.

Besides the HTTP requests, flows.txt (in the results folder) has what a student
sees, apart from Locust's own stats so it does not skew their averages:
  - order placed -> ready seen: how long from ordering until the screen shows
    "ready". About LT_PREP_SECONDS when the system keeps up; more when the board
    or the polling falls behind.
  - gave up waiting: orders not ready after LT_GIVE_UP_SECONDS.

Settings (environment variables): LT_PREP_SECONDS (180), LT_PICKUP_SECONDS (60),
LT_GIVE_UP_SECONDS (900), LT_HOME_SHARE (0.3: share of waiting time on the home
page). Needs loadtest/.tokens.json from `python -m loadtest.seed`.
"""

import itertools
import json
import os
import random
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import gevent
from locust import FastHttpUser, between, constant, events, task

TOKENS_FILE = Path(__file__).resolve().parent / ".tokens.json"
if not TOKENS_FILE.exists():
    raise SystemExit(
        "No loadtest/.tokens.json yet: run `uv run python -m loadtest.seed` first."
    )
TOKENS: dict[str, Any] = json.loads(TOKENS_FILE.read_text())

PREP_SECONDS = float(os.getenv("LT_PREP_SECONDS", "180"))
PICKUP_SECONDS = float(os.getenv("LT_PICKUP_SECONDS", "60"))
GIVE_UP_SECONDS = float(os.getenv("LT_GIVE_UP_SECONDS", "900"))
HOME_SHARE = float(os.getenv("LT_HOME_SHARE", "0.3"))

# The frontend's polling intervals (seconds)
ORDER_PAGE_POLL = 3  # pages/customer.js orderStatusPage
HOME_PAGE_POLL = 5  # pages/customer.js homePage, with an active order
BOARD_POLL = 4  # pages/admin.js adminBoard
CATALOG_TTL = 30  # real/api.js getCatalog
TAIWAN = timezone(timedelta(hours=8))
DONE = {"picked up", "cancelled"}

_student_numbers = itertools.count()
_staff_vendors = iter(sorted(TOKENS["staff"], key=int))


# Whole student journeys, kept apart from Locust's request stats so they do not
# skew the "Aggregated" response times (written to $LT_OUT/flows.txt at the end)
READY_SECONDS: list[float] = []
GAVE_UP = 0


def flow(name: str, started: float, error: str | None = None) -> None:
    global GAVE_UP
    if error:
        GAVE_UP += 1
    else:
        READY_SECONDS.append(time.monotonic() - started)


@events.quitting.add_listener
def write_flows(environment: Any, **_kwargs: Any) -> None:
    times = sorted(READY_SECONDS)

    def pct(p: float) -> str:
        return (
            f"{times[min(len(times) - 1, int(p * len(times)))]:.0f}s" if times else "-"
        )

    summary = (
        f"Orders that reached 'ready' on the student's screen: {len(times)}\n"
        f"  order placed -> ready seen: median {pct(0.5)}, p95 {pct(0.95)}, max {pct(1.0)}"
        f"  (kitchen time is LT_PREP_SECONDS={PREP_SECONDS:.0f}s)\n"
        f"Students who gave up waiting (> {GIVE_UP_SECONDS:.0f}s): {GAVE_UP}\n"
    )
    print(summary)
    if out := os.getenv("LT_OUT"):
        Path(out, "flows.txt").write_text(summary)


class Api(FastHttpUser):
    abstract = True
    token = ""
    failed = False  # a request on the current screen failed (see pause)

    def pause(self, every: float) -> None:
        """Waits before the screen checks again, the way the frontend does.

        router.js starts a page's next timer only after the page has loaded
        (render() clears the timers, awaits the page, and the page calls poll()
        at the end), so the next check comes `every` seconds after the answer,
        not on a fixed clock. When a request fails, the page throws before it
        calls poll(), so it stops checking until the person reloads or moves on:
        modelled as 10-30 s.
        """
        if self.failed:
            self.failed = False
            gevent.sleep(random.uniform(10, 30))
        else:
            gevent.sleep(every)

    def call(
        self, method: str, path: str, name: str | None = None, body: Any = None
    ) -> Any:
        """One request; returns the JSON body, or None when it failed (counted as a failure)."""
        with self.client.request(
            method,
            "/api" + path,
            headers={"Authorization": f"Bearer {self.token}"},
            json=body,
            name=name or path,
            catch_response=True,
        ) as response:
            if not 200 <= (response.status_code or 0) < 300:
                response.failure(
                    f"{response.status_code}: {(response.text or '')[:200]}"
                )
                self.failed = True
                return None
            try:
                return response.json() if response.text else {}
            except ValueError:
                response.failure("response is not JSON")
                self.failed = True
                return None


class Student(Api):
    wait_time = between(30, 90)  # app closed between one lunch and the next

    def on_start(self) -> None:
        students = TOKENS["students"]
        self.token = students[next(_student_numbers) % len(students)]
        self.catalog_at = 0.0
        self.call("GET", "/payments/config")  # real/api.js asks once per page load

    def catalog(self, force: bool = False) -> list[dict[str, Any]] | None:
        """real/api.js getCatalog: vendors + every menu item, reused for 30 s."""
        if not force and time.monotonic() - self.catalog_at < CATALOG_TTL:
            return None
        self.call("GET", "/vendors")
        items = self.call("GET", "/menu-items")
        self.catalog_at = time.monotonic()
        return items

    def home_page(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        """Returns (every menu item, my orders)."""
        self.call("GET", "/vendors", name="/vendors (home)")
        items = self.call("GET", "/menu-items", name="/menu-items (home)") or []
        mine = self.call(
            "GET", "/orders?mine=true&limit=100", name="/orders?mine=true (home)"
        )
        return items, mine or []

    def stall_page(self, vendor_id: int) -> None:
        self.call("GET", f"/vendors/{vendor_id}", name="/vendors/[id]")
        self.call(
            "GET",
            f"/menu-items?vendor_id={vendor_id}",
            name="/menu-items?vendor_id=[id]",
        )
        # getWaitEstimate, called once when the page opens
        self.call("GET", f"/vendors/{vendor_id}", name="/vendors/[id]")
        self.call(
            "GET",
            f"/menu-items?vendor_id={vendor_id}",
            name="/menu-items?vendor_id=[id]",
        )

    @task
    def lunch(self) -> None:
        items = [i for i in self.home_page()[0] if i.get("is_available")]
        if not items:
            return
        vendor_id = random.choice(items)["vendor_id"]
        self.stall_page(vendor_id)
        gevent.sleep(random.uniform(5, 20))  # choosing

        stall_items = [i for i in items if i["vendor_id"] == vendor_id]
        lines = [
            {
                "item_id": item["id"],
                "quantity": random.randint(1, 2),
                "option_ids": [
                    f"{group['id']}:{group['choices'][0]['id']}"
                    for group in item["option_groups"]
                    if group.get("required")
                ],
            }
            for item in random.sample(
                stall_items, k=min(len(stall_items), random.randint(1, 2))
            )
        ]
        order = self.call("POST", "/orders", body={"items": lines})
        if order is None:
            return
        started = time.monotonic()
        order_id = order["id"]
        self.call(
            "POST",
            f"/orders/{order_id}/pay-at-pickup",
            name="/orders/[id]/pay-at-pickup",
        )
        self.wait_for(order_id, started)

    def wait_for(self, order_id: int, started: float) -> None:
        ready_seen = False
        while time.monotonic() - started < GIVE_UP_SECONDS:
            # Switch screens now and then; stay 20-60 s on each
            on_home = random.random() < HOME_SHARE
            screen_until = time.monotonic() + random.uniform(20, 60)
            if not on_home:
                self.catalog(force=True)
            while time.monotonic() < screen_until:
                self.failed = False
                if on_home:
                    mine = self.home_page()[1]
                    status = next(
                        (o["status"] for o in mine if o["id"] == order_id), None
                    )
                else:
                    order = self.call("GET", f"/orders/{order_id}", name="/orders/[id]")
                    self.catalog()
                    status = order["status"] if order else None
                if status == "ready" and not ready_seen:
                    ready_seen = True
                    flow("order placed -> ready seen", started)
                if status in DONE:
                    return
                self.pause(HOME_PAGE_POLL if on_home else ORDER_PAGE_POLL)
        flow(
            "gave up waiting", started, error=f"not ready after {GIVE_UP_SECONDS:.0f} s"
        )


class VendorStaff(Api):
    fixed_count = len(TOKENS["staff"])
    wait_time = constant(0)  # paced inside board()

    def on_start(self) -> None:
        self.vendor_id = int(next(_staff_vendors))
        self.token = TOKENS["staff"][str(self.vendor_id)]
        self.seen: dict[tuple[int, str], float] = {}  # (order id, status) -> first seen
        self.catalog_at = 0.0

    @task
    def board(self) -> None:
        self.failed = False
        # adminGetRestaurant
        self.call("GET", "/vendors/me")
        self.call(
            "GET",
            f"/menu-items?vendor_id={self.vendor_id}",
            name="/menu-items?vendor_id=[id]",
        )
        today = datetime.now(TAIWAN).replace(hour=0, minute=0, second=0, microsecond=0)
        for offset in range(0, 2000, 200):  # vendorOrders(startOfToday())
            page = self.call(
                "GET",
                f"/orders?limit=200&offset={offset}",
                name="/orders?limit=200&offset=[n] (today count)",
            )
            if (
                not page
                or len(page) < 200
                or datetime.fromisoformat(page[-1]["created_at"]) < today
            ):
                break
        # adminListOrders
        orders = (
            self.call("GET", "/orders?limit=200", name="/orders?limit=200 (board)")
            or []
        )
        if time.monotonic() - self.catalog_at > CATALOG_TTL:
            self.call("GET", "/vendors")
            self.call("GET", "/menu-items")
            self.catalog_at = time.monotonic()
        self.advance(orders)
        self.pause(BOARD_POLL)

    def advance(self, orders: list[dict[str, Any]]) -> None:
        now = time.monotonic()
        for order in orders:
            status = order["status"]
            since = self.seen.setdefault((order["id"], status), now)
            if status == "confirming" and (
                order["pay_at_pickup"] or order["payment_status"] == "paid"
            ):
                to = "preparing"
            elif status == "preparing" and now - since >= PREP_SECONDS:
                to = "ready"
            elif status == "ready" and now - since >= PICKUP_SECONDS:
                to = "picked up"
            else:
                continue
            self.call(
                "PATCH",
                f"/orders/{order['id']}/status",
                name="/orders/[id]/status",
                body={"status": to},
            )
