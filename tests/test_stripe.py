"""Stripe (Apple Pay on our own page), against a fake Stripe."""

from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import select
from test_linepay import customer, order  # noqa: F401  (fixtures)

from app.orders.unpaid import cancel_unpaid
from app.payments.config import PaymentSettings, get_payment_settings
from app.payments.models import Payment
from app.payments.provider import PaymentProviderError
from app.payments.router import get_stripe_provider
from app.payments.states import PaymentMethod, PaymentStatus
from app.payments.stripe import StripeProvider

Headers = dict[str, str]

GOOD, DECLINED, SECURE = "ctoken_good", "ctoken_declined", "ctoken_secure"


class FakeStripe:
    """Answers like Stripe's test environment did when tried by hand."""

    def __init__(self) -> None:
        self.intents: dict[str, dict[str, Any]] = {}
        self.calls: list[tuple[str, dict[str, str]]] = []
        self.headers: dict[str, str] = {}
        self.down = False
        self.lose_capture_answer = False
        self.refunded: set[str] = set()

    @staticmethod
    def error(code: str, kind: str = "invalid_request_error") -> dict[str, Any]:
        return {"error": {"type": kind, "code": code, "message": code}}

    def __call__(
        self, method: str, path: str, headers: dict[str, str], fields: dict[str, str]
    ) -> dict[str, Any]:
        self.calls.append((f"{method} {path}", fields))
        self.headers = headers
        if self.down:
            raise PaymentProviderError("Could not reach Stripe")
        if path == "refunds":
            intent_id = fields["payment_intent"]
            if intent_id in self.refunded:
                return self.error("charge_already_refunded")
            assert self.intents[intent_id]["status"] == "succeeded"
            self.refunded.add(intent_id)
            return {"id": "re_1", "status": "succeeded"}
        if path == "payment_intents":
            if int(fields["amount"]) < 1700:
                return self.error("amount_too_small")
            number = f"pi_{len(self.intents) + 1}"
            self.intents[number] = {
                "id": number,
                "status": "requires_payment_method",
                "amount": int(fields["amount"]),
                "client_secret": f"{number}_secret",
            }
            return self.intents[number]
        _, intent_id, *action = path.split("/")
        intent = self.intents[intent_id]
        if action == ["confirm"]:
            token = fields["confirmation_token"]
            if token == DECLINED:
                return self.error("card_declined", "card_error")
            secure = token == SECURE
            intent["status"] = "requires_action" if secure else "requires_capture"
        elif action == ["capture"]:
            assert intent["status"] == "requires_capture"
            intent["status"] = "succeeded"
            if self.lose_capture_answer:
                self.down = True
                raise PaymentProviderError("Timed out")
        elif action == ["cancel"]:
            if intent["status"] == "succeeded":
                return self.error("payment_intent_unexpected_state")
            intent["status"] = "canceled"
        return dict(intent)

    def did(self, action: str) -> int:
        return sum(call.endswith(action) for call, _ in self.calls)


def make_settings(provider: str = "stripe", **keys: str) -> PaymentSettings:
    public = keys.get("public", "pk_test_abc")
    secret = keys.get("secret", "sk_test_abc")
    return PaymentSettings(
        webhook_secret=SecretStr("test-only-webhook-secret-0123456789abcdef"),
        provider=provider,
        stripe_publishable_key=public,
        stripe_secret_key=SecretStr(secret),
        _env_file=None,  # pyright: ignore[reportCallIssue]
    )


@pytest.fixture
def stripe(client: TestClient) -> Iterator[FakeStripe]:
    fake = FakeStripe()
    overrides = client.app.dependency_overrides  # type: ignore[attr-defined]
    overrides[get_payment_settings] = lambda: make_settings()
    overrides[get_stripe_provider] = lambda: StripeProvider("sk_test_abc", fake)
    yield fake
    overrides.clear()


@pytest.fixture
def db(client: TestClient) -> Iterator[Any]:
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        yield session


def start(client: TestClient, who: Headers, order_id: int) -> str:
    response = client.post("/api/payments", json={"order_id": order_id}, headers=who)
    assert response.status_code == 201, response.text
    url = response.json()["checkout_url"]
    assert url.startswith("/#card-")  # our own page
    return url.removeprefix("/#card-")


def pay(client: TestClient, who: Headers, no: str, token: str | None = GOOD) -> Any:
    return client.post(
        f"/api/payments/stripe/{no}/pay",
        json={"confirmation_token": token},
        headers=who,
    )


def order_now(client: TestClient, who: Headers, order_id: int) -> dict:
    return client.get(f"/api/orders/{order_id}", headers=who).json()


@pytest.mark.parametrize(
    "keys",
    [
        {"public": "", "secret": ""},
        {"secret": ""},
        {"public": "pk_live_abc"},
        {"secret": "sk_live_abc"},
        {"public": "sk_test_abc", "secret": "pk_test_abc"},  # swapped
    ],
)
def test_only_complete_test_keys_are_accepted(keys: dict[str, str]) -> None:
    with pytest.raises(ValidationError) as error:
        make_settings(**keys)
    assert "_abc" not in str(error.value).replace("pk_live_abc", "")


def test_live_keys_are_refused_even_when_stripe_is_off() -> None:
    with pytest.raises(ValidationError):
        make_settings(provider="mock", secret="sk_live_abc")


def test_paying_and_refunding(
    client: TestClient,
    stripe: FakeStripe,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    config = client.get("/api/payments/config").json()
    assert config == {"methods": ["stripe_apple"]}
    no = start(client, customer, order["id"])
    created = stripe.calls[0][1]
    assert created["amount"] == "16000"  # NT$160 in cents
    assert (created["currency"], created["capture_method"]) == ("twd", "manual")
    assert stripe.headers["Idempotency-Key"] == no

    page = client.get(f"/api/payments/stripe/{no}", headers=customer)
    assert page.json()["publishable_key"] == "pk_test_abc"
    assert "sk_test" not in page.text

    assert pay(client, customer, no).json()["result"] == "paid"
    now = order_now(client, customer, order["id"])
    assert (now["payment_status"], now["payment_method"]) == ("paid", "stripe_apple")
    # Sent again: nothing happens twice
    assert pay(client, customer, no).json()["result"] == "paid"
    assert (stripe.did("/confirm"), stripe.did("/capture")) == (1, 1)

    done = client.post(f"/api/orders/{order['id']}/cancel", headers=customer)
    assert done.status_code == 200, done.text
    assert done.json()["payment_status"] == "refunded"
    assert stripe.refunded == {"pi_1"}


def test_declined_card_can_be_replaced(
    client: TestClient,
    stripe: FakeStripe,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    no = start(client, customer, order["id"])
    assert pay(client, customer, no, DECLINED).json()["result"] == "declined"
    assert stripe.did("/capture") == 0
    assert pay(client, customer, no).json()["result"] == "paid"


def test_3d_secure(
    client: TestClient,
    stripe: FakeStripe,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    no = start(client, customer, order["id"])
    asked = pay(client, customer, no, SECURE).json()
    assert asked == {"result": "action", "client_secret": "pi_1_secret"}
    # Saying "I am done" without doing it does not count
    assert pay(client, customer, no, None).json()["result"] == "action"
    assert stripe.did("/capture") == 0

    stripe.intents["pi_1"]["status"] = "requires_payment_method"  # failed it
    assert pay(client, customer, no, None).json()["result"] == "card"

    stripe.intents["pi_1"]["status"] = "requires_capture"  # passed it
    assert pay(client, customer, no, None).json()["result"] == "paid"


def test_cancelled_order_is_not_charged(
    client: TestClient,
    stripe: FakeStripe,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    no = start(client, customer, order["id"])
    pay(client, customer, no, SECURE)
    client.post(f"/api/orders/{order['id']}/cancel", headers=customer)
    stripe.intents["pi_1"]["status"] = "requires_capture"
    assert pay(client, customer, no, None).json()["result"] == "closed"
    assert stripe.did("/capture") == 0
    assert stripe.intents["pi_1"]["status"] == "canceled"  # the hold is released


def test_expired_payment_is_not_charged(
    client: TestClient,
    stripe: FakeStripe,
    db: Any,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    no = start(client, customer, order["id"])
    payment = db.scalar(select(Payment).where(Payment.trade_no == no))
    payment.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db.commit()
    assert pay(client, customer, no).json()["result"] == "closed"
    assert (stripe.did("/confirm"), stripe.did("/capture")) == (0, 0)
    db.refresh(payment)
    assert payment.status is PaymentStatus.EXPIRED
    assert start(client, customer, order["id"]) != no  # and can start over


def test_pressing_pay_again_keeps_the_same_payment(
    client: TestClient,
    stripe: FakeStripe,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    assert start(client, customer, order["id"]) == start(client, customer, order["id"])
    assert len(stripe.intents) == 1


def test_lost_answer_is_not_paid_twice(
    client: TestClient,
    stripe: FakeStripe,
    db: Any,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    """Stripe charged the card, but we never heard."""
    no = start(client, customer, order["id"])
    stripe.lose_capture_answer = True
    assert pay(client, customer, no).status_code == 502
    again = client.post(
        "/api/payments", json={"order_id": order["id"]}, headers=customer
    )
    assert again.status_code == 502  # still down: no second payment
    # Even long after the payment ran out
    payment = db.scalar(select(Payment).where(Payment.trade_no == no))
    payment.expires_at = datetime.now(UTC) - timedelta(minutes=5)
    db.commit()
    order_now(client, customer, order["id"])
    client.get(f"/api/payments/order/{order['id']}", headers=customer)
    stripe.down = False
    again = client.post(
        "/api/payments", json={"order_id": order["id"]}, headers=customer
    )
    assert again.status_code == 409  # already paid
    assert order_now(client, customer, order["id"])["payment_status"] == "paid"
    assert len(stripe.intents) == 1


@pytest.mark.parametrize("charged", [True, False])
def test_worker_asks_stripe_before_cancelling(
    client: TestClient,
    stripe: FakeStripe,
    db: Any,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
    charged: bool,
) -> None:
    start(client, customer, order["id"])
    if charged:
        stripe.intents["pi_1"]["status"] = "succeeded"
    provider = StripeProvider("sk_test_abc", stripe)
    later = datetime.now(UTC) + timedelta(minutes=30)

    stripe.down = True
    cancel_unpaid(db, provider, now=later)
    now = order_now(client, customer, order["id"])
    assert (now["status"], now["payment_status"]) == ("confirming", "pending")

    stripe.down = False
    cancel_unpaid(db, provider, now=later)
    now = order_now(client, customer, order["id"])
    if charged:
        assert (now["status"], now["payment_status"]) == ("confirming", "paid")
    else:
        assert (now["status"], now["payment_status"]) == ("cancelled", "expired")
        assert stripe.intents["pi_1"]["status"] == "canceled"


def test_typing_in_a_card_is_no_longer_offered(
    client: TestClient,
    stripe: FakeStripe,
    db: Any,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    refused = client.post(
        "/api/payments",
        json={"order_id": order["id"], "method": "stripe"},
        headers=customer,
    )
    assert refused.status_code == 400

    # One that was open when the option was taken out: closed, not charged
    card = start(client, customer, order["id"])
    payment = db.scalar(select(Payment).where(Payment.trade_no == card))
    payment.method = PaymentMethod.STRIPE
    db.commit()
    assert pay(client, customer, card).json()["result"] == "closed"
    assert (stripe.did("/confirm"), stripe.did("/capture")) == (0, 0)
    assert stripe.intents["pi_1"]["status"] == "canceled"

    # The order can still be paid
    assert pay(client, customer, start(client, customer, order["id"])).json() == {
        "result": "paid",
        "client_secret": None,
    }


def test_older_card_payments_can_still_be_refunded(
    client: TestClient,
    stripe: FakeStripe,
    db: Any,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    no = start(client, customer, order["id"])
    pay(client, customer, no)
    payment = db.scalar(select(Payment).where(Payment.trade_no == no))
    payment.method = PaymentMethod.STRIPE
    db.commit()
    assert order_now(client, customer, order["id"])["payment_method"] == "stripe"
    done = client.post(f"/api/orders/{order['id']}/cancel", headers=customer)
    assert done.json()["payment_status"] == "refunded"
    assert stripe.refunded == {"pi_1"}


def test_other_people_cannot_see_or_pay_it(
    client: TestClient,
    stripe: FakeStripe,
    auth_headers: Callable[..., Headers],
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    no = start(client, customer, order["id"])
    other = auth_headers("990000002")
    assert client.get(f"/api/payments/stripe/{no}").status_code == 401
    assert client.get(f"/api/payments/stripe/{no}", headers=other).status_code == 404
    assert pay(client, other, no).status_code == 404
    assert pay(client, customer, no, "../refunds").status_code == 422
    assert stripe.did("/confirm") == 0


def test_too_small_for_a_card(
    client: TestClient,
    stripe: FakeStripe,
    db: Any,
    customer: Headers,  # noqa: F811
    order: dict,  # noqa: F811
) -> None:
    provider = StripeProvider("sk_test_abc", stripe)
    with pytest.raises(PaymentProviderError) as error:
        provider.create_checkout("a" * 20, 10)
    assert error.value.code == "amount_too_small"


def test_refunding_twice_is_fine(stripe: FakeStripe) -> None:
    provider = StripeProvider("sk_test_abc", stripe)
    ref = provider.create_checkout("a" * 20, 160).provider_ref
    assert ref is not None
    stripe.intents[ref]["status"] = "succeeded"
    assert provider.refund("a" * 20, ref, 160) == "re_1"
    assert provider.refund("a" * 20, ref, 160) is None


def test_stripe_pages_are_gone_when_it_is_off(
    client: TestClient,
    customer: Headers,  # noqa: F811
) -> None:
    assert client.get("/api/payments/stripe/abc", headers=customer).status_code == 404
