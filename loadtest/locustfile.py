"""Lunch-rush load test: the requests the real frontend makes, at the rate it makes them.

Every request and interval here copies frontend/js (pages/customer.js, pages/admin.js,
real/api.js, router.js) as of 2026-12-25, because at this scale most of the load is
screens checking for updates, not people ordering. If the frontend changes what it asks
for or how often, change it here too, or the test measures an app nobody runs.

Two kinds of simulated users:

Student (everyone except the staff below), one lunch at a time:
  1. Opens the app: the home page
  2. A stall's page, 5-20 s of choosing, the cart, POST /orders, the payment page, and
     paying on the backend's own mock page (never load-test LINE Pay's or Stripe's)
  3. Waits for the food, most of the time on the order page (checks every 6 s), some of
     the time on the home page (every 10 s)
  4. Picks up, closes the app for 30-90 s, and orders again

VendorStaff (one per stall, always there): the order board, every 4 s, and again right
after each button they press. They move orders along like a kitchen: accept at once,
ready after LT_PREP_SECONDS, picked up LT_PICKUP_SECONDS later.

Like the frontend, a screen asks again only after its last answer came back, and waits
longer when a request fails (see Api.pause).

Besides the HTTP requests, flows.txt (in the results folder) has what a student sees,
apart from Locust's own stats so it does not skew their averages:
  - order placed -> ready seen: how long from ordering until the screen shows "ready".
    About LT_PREP_SECONDS when the system keeps up; more when the board or the polling
    falls behind.
  - gave up waiting: orders not ready after LT_GIVE_UP_SECONDS.

Settings (environment variables): LT_PREP_SECONDS (180), LT_PICKUP_SECONDS (60),
LT_GIVE_UP_SECONDS (900), LT_HOME_SHARE (0.3: share of waiting time on the home page).
Needs loadtest/.tokens.json from `python -m loadtest.seed`.
"""

import itertools
import json
import os
import random
import secrets
import time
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

# The frontend's intervals (seconds)
ORDER_PAGE_POLL = 6  # pages/customer.js orderStatusPage
HOME_PAGE_POLL = 10  # pages/customer.js homePage, with an active order
BOARD_POLL = 4  # pages/admin.js adminBoard
RETRY_SECONDS = 10  # router.js, after a failed request
ALL_ITEMS_TTL = 60  # real/api.js getAllItems
CATALOG_TTL = 30  # real/api.js getCatalog
DONE = {"picked up", "cancelled"}

_student_numbers = itertools.count()
_staff_vendors = iter(sorted(TOKENS["staff"], key=int))


# Whole student journeys, kept apart from Locust's request stats so they do not
# skew the "Aggregated" response times (written to $LT_OUT/flows.txt at the end)
READY_SECONDS: list[float] = []
GAVE_UP = 0


def flow(started: float, gave_up: bool = False) -> None:
    global GAVE_UP
    if gave_up:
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
    """One open browser tab: requests, and what real/api.js remembers between them."""

    abstract = True
    token = ""
    failed = False  # a request on the current screen failed (see pause)

    def open_app(self) -> None:
        """A fresh page load: nothing remembered yet."""
        self.items: list[dict[str, Any]] = []
        self.items_at = self.catalog_at = float("-inf")
        self.payment_config_known = False

    def pause(self, every: float) -> None:
        """Waits before the screen checks again, the way the frontend does.

        router.js starts a page's next timer only after the page has loaded
        (render() clears the timers, awaits the page, and the page calls poll()
        at the end), so the next check comes `every` seconds after the answer,
        not on a fixed clock. After a failed request, router.js tries the page
        again RETRY_SECONDS later.
        """
        if self.failed:
            self.failed = False
            gevent.sleep(RETRY_SECONDS)
        else:
            gevent.sleep(every)

    def call(
        self,
        method: str,
        path: str,
        name: str | None = None,
        body: Any = None,
        headers: dict[str, str] | None = None,
    ) -> Any:
        """One request; returns the JSON body, or None when it failed (counted as a failure)."""
        with self.client.request(
            method,
            "/api" + path,
            headers={"Authorization": f"Bearer {self.token}", **(headers or {})},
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

    def all_items(self) -> list[dict[str, Any]]:
        """getAllItems: the whole menu, asked for again after a minute."""
        if time.monotonic() - self.items_at > ALL_ITEMS_TTL:
            items = self.call("GET", "/menu-items")
            if items is None:
                return []
            self.items, self.items_at = items, time.monotonic()
        return self.items

    def show_orders(self) -> None:
        """toOrder: what turning an order into a ticket needs besides the order."""
        if time.monotonic() - self.catalog_at > CATALOG_TTL:
            self.call("GET", "/vendors")
            self.all_items()
            self.catalog_at = time.monotonic()
        if not self.payment_config_known:
            self.call("GET", "/payments/config")
            self.payment_config_known = True

    def vendor(self, vendor_id: int) -> None:
        self.call("GET", f"/vendors/{vendor_id}", name="/vendors/[id]")

    def menu(self, vendor_id: int) -> None:
        self.call(
            "GET",
            f"/menu-items?vendor_id={vendor_id}",
            name="/menu-items?vendor_id=[id]",
        )


class Student(Api):
    wait_time = between(30, 90)  # app closed between one lunch and the next

    def on_start(self) -> None:
        students = TOKENS["students"]
        self.token = students[next(_student_numbers) % len(students)]

    def home_page(self) -> list[dict[str, Any]]:
        """homePage. Returns my orders."""
        self.call("GET", "/vendors")
        self.all_items()
        mine = self.call("GET", "/orders?mine=true&limit=100") or []
        if mine:
            self.show_orders()
        return mine

    def order_page(self, order_id: int) -> str | None:
        """orderStatusPage, and the parts of other pages that read one order."""
        order = self.call("GET", f"/orders/{order_id}", name="/orders/[id]")
        if order is None:
            return None
        self.show_orders()
        return order["status"]

    @task
    def lunch(self) -> None:
        self.failed = False
        self.open_app()
        self.home_page()
        available = [i for i in self.items if i["is_available"]]
        if not available:
            return
        vendor_id = random.choice(available)["vendor_id"]

        # restaurantPage: getRestaurant, getMenu, getWaitEstimate
        self.vendor(vendor_id)
        self.menu(vendor_id)
        self.menu(vendor_id)
        self.vendor(vendor_id)
        self.menu(vendor_id)
        gevent.sleep(random.uniform(5, 20))  # choosing

        # cartPage: getRestaurant, getWaitEstimate
        self.vendor(vendor_id)
        self.menu(vendor_id)
        self.vendor(vendor_id)
        self.menu(vendor_id)
        gevent.sleep(random.uniform(1, 3))
        order = self.place_order([i for i in available if i["vendor_id"] == vendor_id])
        if order is None:
            return
        started = time.monotonic()
        order_id = order["id"]
        self.show_orders()

        # payPage, the mock payment page, paidPage
        self.order_page(order_id)
        self.vendor(vendor_id)
        self.menu(vendor_id)
        gevent.sleep(random.uniform(1, 3))
        self.pay(order_id)
        self.order_page(order_id)

        self.wait_for(order_id, started)

    def pay(self, order_id: int) -> None:
        started = self.call("POST", "/payments", body={"order_id": order_id})
        if started is None:
            return
        # The page itself is HTML, so not through call()
        page = started["checkout_url"]
        name = "/api/payments/mock-checkout/[no]"
        self.client.get(page, name=name)
        self.client.post(f"{page}/complete?success=true", name=f"{name}/complete")

    def place_order(self, menu: list[dict[str, Any]]) -> dict[str, Any] | None:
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
            for item in random.sample(menu, k=min(len(menu), random.randint(1, 2)))
        ]
        # Versions of the app from before Idempotency-Key ignore it
        order: dict[str, Any] | None = self.call(
            "POST",
            "/orders",
            body={"items": lines},
            headers={"Idempotency-Key": secrets.token_hex(16)},
        )
        return order

    def wait_for(self, order_id: int, started: float) -> None:
        ready_seen = False
        while time.monotonic() - started < GIVE_UP_SECONDS:
            # Switch screens now and then; stay 20-60 s on each
            on_home = random.random() < HOME_SHARE
            screen_until = time.monotonic() + random.uniform(20, 60)
            while time.monotonic() < screen_until:
                self.failed = False
                if on_home:
                    status = next(
                        (o["status"] for o in self.home_page() if o["id"] == order_id),
                        None,
                    )
                else:
                    status = self.order_page(order_id)
                if status == "ready" and not ready_seen:
                    ready_seen = True
                    flow(started)
                if status in DONE:
                    return
                self.pause(HOME_PAGE_POLL if on_home else ORDER_PAGE_POLL)
        flow(started, gave_up=True)


class VendorStaff(Api):
    fixed_count = len(TOKENS["staff"])
    wait_time = constant(0)  # paced inside board()

    def on_start(self) -> None:
        self.vendor_id = int(next(_staff_vendors))
        self.token = TOKENS["staff"][str(self.vendor_id)]
        self.seen: dict[tuple[int, str], float] = {}  # (order id, status) -> first seen
        self.open_app()

    @task
    def board(self) -> None:
        self.failed = False
        orders = self.board_page()
        while change := self.next_change(orders):
            order_id, status = change
            done = self.call(
                "PATCH",
                f"/orders/{order_id}/status",
                name="/orders/[id]/status",
                body={"status": status},
            )
            if done is None:
                break
            orders = self.board_page()  # changeStatus shows the board again at once
        self.pause(BOARD_POLL)

    def board_page(self) -> list[dict[str, Any]]:
        """adminBoard. Returns the orders on it."""
        self.call("GET", "/vendors/me")
        orders = (
            self.call(
                "GET",
                "/orders?status=confirming&status=preparing&status=ready&limit=200",
                name="/orders?status=... (board)",
            )
            or []
        )
        if orders:
            self.show_orders()
        # The bar at the top of every staff page (layout -> getMe)
        self.call("GET", "/auth/me")
        self.vendor(self.vendor_id)
        return orders

    def next_change(self, orders: list[dict[str, Any]]) -> tuple[int, str] | None:
        """The next button to press: (order id, its new status)."""
        now = time.monotonic()
        change = None
        for order in orders:
            status = order["status"]
            since = self.seen.setdefault((order["id"], status), now)
            if change is not None:
                continue
            if status == "confirming" and order["payment_status"] == "paid":
                change = (order["id"], "preparing")
            elif status == "preparing" and now - since >= PREP_SECONDS:
                change = (order["id"], "ready")
            elif status == "ready" and now - since >= PICKUP_SECONDS:
                change = (order["id"], "picked up")
        return change
