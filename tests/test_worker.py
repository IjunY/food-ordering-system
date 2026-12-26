"""The worker cancels the orders whose customer left without paying."""

import threading
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker
from test_ecpay import IV, KEY, MERCHANT, FakeEcpay

from app import worker
from app.auth.states import UserRole
from app.menu.models import MenuItem
from app.orders.models import Order
from app.orders.states import OrderStatus
from app.orders.unpaid import UNPAID_FOR, cancel_unpaid
from app.payments.ecpay import EcpayProvider
from app.payments.models import Payment
from app.payments.states import PaymentMethod, PaymentStatus

Headers = Callable[..., dict[str, str]]


@pytest.fixture
def sessions(client: TestClient) -> sessionmaker[Session]:
    return client.app.state.session_factory  # type: ignore[attr-defined, no-any-return]


@pytest.fixture
def vendor_id(make_vendor: Callable[..., int]) -> int:
    return make_vendor("Test Bento", "測試便當")


@pytest.fixture
def customer(auth_headers: Headers) -> dict[str, str]:
    return auth_headers("990000001")


@pytest.fixture
def place(
    client: TestClient,
    sessions: sessionmaker[Session],
    customer: dict[str, str],
    vendor_id: int,
) -> Callable[..., int]:
    """Places an order that is this old already, and returns its id."""
    with sessions() as session:
        item = MenuItem(
            vendor_id=vendor_id,
            item_name_zh="便當",
            item_name_en="Bento",
            category_zh="便當",
            category_en="Bento",
            price=80,
            prep_minutes=5,
        )
        session.add(item)
        session.commit()
        item_id = item.id

    def make(age: timedelta = UNPAID_FOR + timedelta(minutes=1)) -> int:
        body = {"items": [{"item_id": item_id, "quantity": 1}]}
        response = client.post("/api/orders", json=body, headers=customer)
        assert response.status_code == 201, response.text
        order_id: int = response.json()["id"]
        with sessions() as session:
            order = session.get_one(Order, order_id)
            order.created_at = datetime.now(UTC) - age
            session.commit()
        return order_id

    return make


@pytest.fixture
def add_payment(sessions: sessionmaker[Session]) -> Callable[..., None]:
    def add(
        order_id: int,
        status: PaymentStatus,
        started: timedelta,
        ends: timedelta,
        method: PaymentMethod = PaymentMethod.MOCK,
    ) -> None:
        """A payment started this long ago, whose page closes this far from now."""
        now = datetime.now(UTC)
        with sessions() as session:
            session.add(
                Payment(
                    order_id=order_id,
                    amount=80,
                    status=status,
                    method=method,
                    trade_no=f"test-{order_id}-{status}",
                    created_at=now - started,
                    expires_at=now + ends,
                )
            )
            session.commit()

    return add


def status_after(
    sessions: sessionmaker[Session], order_id: int, ecpay: FakeEcpay | None = None
) -> OrderStatus:
    """The order's status after the worker did its round."""
    provider = (
        EcpayProvider(MERCHANT, KEY, IV, "https://ecpay", "http://testserver", ecpay)
        if ecpay
        else None
    )
    with sessions() as session:
        cancel_unpaid(session, provider)
    with sessions() as session:
        return session.get_one(Order, order_id).status


def test_an_unpaid_order_is_cancelled_and_leaves_the_queue(
    client: TestClient,
    sessions: sessionmaker[Session],
    vendor_id: int,
    place: Callable[..., int],
) -> None:
    order_id = place()
    assert client.get(f"/api/vendors/{vendor_id}").json()["queue_count"] == 1

    assert status_after(sessions, order_id) is OrderStatus.CANCELLED
    assert client.get(f"/api/vendors/{vendor_id}").json()["queue_count"] == 0


def test_a_new_order_has_time_to_be_paid(
    sessions: sessionmaker[Session], place: Callable[..., int]
) -> None:
    order_id = place(UNPAID_FOR - timedelta(minutes=1))
    assert status_after(sessions, order_id) is OrderStatus.CONFIRMING


def test_an_order_to_pay_at_pickup_stays(
    client: TestClient,
    sessions: sessionmaker[Session],
    customer: dict[str, str],
    place: Callable[..., int],
) -> None:
    order_id = place()
    response = client.post(f"/api/orders/{order_id}/pay-at-pickup", headers=customer)
    assert response.status_code == 200, response.text
    assert status_after(sessions, order_id) is OrderStatus.CONFIRMING


def test_an_order_the_kitchen_accepted_stays(
    client: TestClient,
    sessions: sessionmaker[Session],
    auth_headers: Headers,
    vendor_id: int,
    place: Callable[..., int],
    add_payment: Callable[..., None],
) -> None:
    order_id = place()
    started, ends = timedelta(minutes=60), timedelta(minutes=-45)
    add_payment(order_id, PaymentStatus.PAID, started, ends)
    staff = auth_headers("staff01", UserRole.STAFF, vendor_id=vendor_id)
    response = client.patch(
        f"/api/orders/{order_id}/status", json={"status": "preparing"}, headers=staff
    )
    assert response.status_code == 200, response.text
    assert status_after(sessions, order_id) is OrderStatus.PREPARING


@pytest.mark.parametrize(
    ("status", "started", "ends", "expected"),
    [
        # Paid, however long ago
        (PaymentStatus.PAID, 60, -45, OrderStatus.CONFIRMING),
        # On the payment page right now, also when that page stays open very long
        (PaymentStatus.PENDING, 5, 10, OrderStatus.CONFIRMING),
        (PaymentStatus.PENDING, 30, 30, OrderStatus.CONFIRMING),
        # Just failed: the customer is probably about to try again
        (PaymentStatus.FAILED, 5, 10, OrderStatus.CONFIRMING),
        # Tried once, then left
        (PaymentStatus.FAILED, 30, -15, OrderStatus.CANCELLED),
        (PaymentStatus.PENDING, 30, -15, OrderStatus.CANCELLED),
    ],
)
def test_the_last_try_to_pay_counts(
    sessions: sessionmaker[Session],
    place: Callable[..., int],
    add_payment: Callable[..., None],
    status: PaymentStatus,
    started: int,
    ends: int,
    expected: OrderStatus,
) -> None:
    order_id = place(timedelta(hours=2))
    add_payment(order_id, status, timedelta(minutes=started), timedelta(minutes=ends))
    assert status_after(sessions, order_id) is expected


@pytest.fixture
def card_order(place: Callable[..., int], add_payment: Callable[..., None]):
    """An old order whose card payment we never heard the result of. Returns the order's
    id and the payment's trade number."""

    def make(status: PaymentStatus = PaymentStatus.PENDING) -> tuple[int, str]:
        order_id = place(timedelta(hours=2))
        started, ends = timedelta(minutes=30), timedelta(minutes=-15)
        add_payment(order_id, status, started, ends, PaymentMethod.CREDIT_CARD)
        return order_id, f"test-{order_id}-{status}"

    return make


def payment_of(sessions: sessionmaker[Session], order_id: int) -> Payment:
    with sessions() as session:
        return session.scalars(
            select(Payment).where(Payment.order_id == order_id)
        ).one()


def test_paid_at_ecpay_and_then_closed_the_browser(
    sessions: sessionmaker[Session], card_order: Callable[..., tuple[int, str]]
) -> None:
    ecpay = FakeEcpay()
    order_id, trade_no = card_order()
    ecpay.paid[trade_no] = 80
    assert status_after(sessions, order_id, ecpay) is OrderStatus.CONFIRMING
    assert payment_of(sessions, order_id).status is PaymentStatus.PAID
    assert ecpay.refund_actions() == []


def test_paid_at_ecpay_but_already_marked_as_expired(
    sessions: sessionmaker[Session], card_order: Callable[..., tuple[int, str]]
) -> None:
    # Looking at the order after 15 minutes marks the payment as expired, for good. So
    # the money goes back
    ecpay = FakeEcpay()
    order_id, trade_no = card_order(PaymentStatus.EXPIRED)
    ecpay.paid[trade_no] = 80
    assert status_after(sessions, order_id, ecpay) is OrderStatus.CANCELLED
    assert payment_of(sessions, order_id).refunded_at is not None
    assert ecpay.refund_actions() == ["N"]


def test_left_ecpay_without_paying(
    sessions: sessionmaker[Session], card_order: Callable[..., tuple[int, str]]
) -> None:
    ecpay = FakeEcpay()
    order_id, _ = card_order()
    assert status_after(sessions, order_id, ecpay) is OrderStatus.CANCELLED


def test_no_answer_from_ecpay_leaves_the_order_for_later(
    sessions: sessionmaker[Session],
    place: Callable[..., int],
    card_order: Callable[..., tuple[int, str]],
) -> None:
    ecpay = FakeEcpay()
    ecpay.down = True
    order_id, _ = card_order()
    other_id = place()  # never got as far as ECPay
    assert status_after(sessions, order_id, ecpay) is OrderStatus.CONFIRMING
    with sessions() as session:
        assert session.get_one(Order, other_id).status is OrderStatus.CANCELLED

    ecpay.down = False
    assert status_after(sessions, order_id, ecpay) is OrderStatus.CANCELLED


def test_more_orders_than_fit_in_one_batch(
    sessions: sessionmaker[Session], place: Callable[..., int]
) -> None:
    order_ids = [place() for _ in range(3)]
    with sessions() as session:
        assert cancel_unpaid(session, batch=2) >= 3
    with sessions() as session:
        for order_id in order_ids:
            assert session.get_one(Order, order_id).status is OrderStatus.CANCELLED


def test_an_error_does_not_stop_the_worker(
    sessions: sessionmaker[Session], monkeypatch: pytest.MonkeyPatch
) -> None:
    stop = threading.Event()
    rounds: list[int] = []

    def flaky(_: sessionmaker[Session]) -> None:
        rounds.append(1)
        if len(rounds) == 1:
            raise ConnectionError("the database is restarting")
        stop.set()

    monkeypatch.setattr(worker, "run_once", flaky)
    worker.run(sessions, stop, every_seconds=0.01)
    assert len(rounds) == 2
