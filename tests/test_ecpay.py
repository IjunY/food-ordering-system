"""ECPay (credit card and Apple Pay) as the payment provider, against a fake ECPay."""

import re
from collections.abc import Callable, Iterator
from urllib.parse import urlencode

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import select

from app.auth.states import UserRole
from app.payments.config import PaymentSettings, get_payment_settings
from app.payments.ecpay import EcpayProvider, check_mac_value
from app.payments.models import Payment
from app.payments.provider import LinePayProvider, PaymentProviderError
from app.payments.router import get_ecpay_provider, get_linepay_provider

Headers = Callable[..., dict[str, str]]

# ECPay's public test shop (https://developers.ecpay.com.tw/?p=2856)
MERCHANT = "3002607"
KEY = "pwFHCqoQZGmho4w6"
IV = "EkRm7iFT261dpevs"
ECPAY_NO = "2612251721571062"
NO_AUTHORIZATION = "10000002&RtnMsg=更新失敗.(error_nopay)"


def signed(fields: dict[str, str]) -> dict[str, str]:
    return {**fields, "CheckMacValue": check_mac_value(fields, KEY, IV)}


class FakeEcpay:
    """Answers like ECPay's test environment did when tried by hand."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, str]]] = []
        self.paid: dict[str, int] = {}  # trade_no -> amount
        self.down = False
        # What each refund action answers after "RtnCode="
        self.actions = {"N": "1&RtnMsg=Succeeded.", "E": "0", "R": "0"}

    def __call__(self, url: str, fields: dict[str, str]) -> str:
        if self.down:
            raise PaymentProviderError("Could not reach ECPay")
        self.calls.append((url, fields))
        assert fields["CheckMacValue"] == check_mac_value(fields, KEY, IV)
        trade_no = fields["MerchantTradeNo"]
        if url.endswith("/CreditDetail/DoAction"):
            answer = self.actions[fields["Action"]]
            return f"MerchantID={MERCHANT}&MerchantTradeNo={trade_no}&RtnCode={answer}"
        assert url.endswith("/Cashier/QueryTradeInfo/V5")
        # The values are not URL-encoded in the real answer either
        answer_fields = {
            "ItemName": "NTHU 點餐訂單",
            "MerchantID": MERCHANT,
            "MerchantTradeNo": trade_no,
            "PaymentDate": "2026/12/25 17:22:12" if trade_no in self.paid else "",
            "TradeAmt": str(self.paid.get(trade_no, 160)),
            "TradeNo": ECPAY_NO,
            "TradeStatus": "1" if trade_no in self.paid else "0",
        }
        return "&".join(f"{k}={v}" for k, v in signed(answer_fields).items())

    def refund_actions(self) -> list[str]:
        return [fields["Action"] for _, fields in self.calls if "Action" in fields]


@pytest.fixture
def ecpay(client: TestClient) -> Iterator[FakeEcpay]:
    """ECPay and LINE Pay both switched on."""
    fake = FakeEcpay()
    settings = PaymentSettings(
        webhook_secret=SecretStr("test-only-webhook-secret-0123456789abcdef"),
        provider="linepay, ecpay",
        linepay_channel_id="1234567890",
        linepay_channel_secret=SecretStr("line-secret"),
        ecpay_merchant_id=MERCHANT,
        ecpay_hash_key=SecretStr(KEY),
        ecpay_hash_iv=SecretStr(IV),
        _env_file=None,  # pyright: ignore[reportCallIssue]
    )

    def line_pay(url: str, headers: dict[str, str], body: bytes) -> dict:
        info = {"paymentUrl": {"web": "https://line.example/pay"}, "transactionId": 77}
        return {"returnCode": "0000", "info": info}

    overrides = client.app.dependency_overrides  # type: ignore[attr-defined]
    overrides[get_payment_settings] = lambda: settings
    overrides[get_ecpay_provider] = lambda: EcpayProvider(
        MERCHANT, KEY, IV, settings.ecpay_api_url, "http://testserver/", send=fake
    )
    overrides[get_linepay_provider] = lambda: LinePayProvider(
        "1234567890",
        "line-secret",
        "https://line.example",
        "http://testserver/",
        line_pay,
    )
    yield fake
    overrides.clear()


@pytest.fixture
def customer(auth_headers: Headers) -> dict[str, str]:
    return auth_headers("990000001")


@pytest.fixture
def order(
    client: TestClient,
    auth_headers: Headers,
    customer: dict[str, str],
    make_vendor: Callable[..., int],
) -> dict:
    """An order of two 80-dollar bentos (160)."""
    vendor_id = make_vendor("Test Bento", "測試便當")
    staff = auth_headers("staff01", UserRole.STAFF, vendor_id=vendor_id)
    item = client.post(
        "/api/menu-items",
        json={
            "vendor_id": vendor_id,
            "item_name_zh": "雞腿便當",
            "item_name_en": "Chicken Bento",
            "category_zh": "便當",
            "category_en": "Bento",
            "price": 80,
            "prep_minutes": 5,
        },
        headers=staff,
    ).json()
    response = client.post(
        "/api/orders",
        json={"items": [{"item_id": item["id"], "quantity": 2}]},
        headers=customer,
    )
    assert response.status_code == 201, response.text
    return response.json()


def start(
    client: TestClient,
    customer: dict[str, str],
    order_id: int,
    method: str = "credit_card",
) -> dict:
    response = client.post(
        "/api/payments", json={"order_id": order_id, "method": method}, headers=customer
    )
    assert response.status_code == 201, response.text
    return response.json()


def trade_no_of(created: dict) -> str:
    return created["checkout_url"].rsplit("/", 1)[-1]


def result_body(trade_no: str, **changes: str) -> str:
    """The result ECPay sends, with the fields it really sent in the test environment."""
    fields = {
        "CustomField1": "",
        "MerchantID": MERCHANT,
        "MerchantTradeNo": trade_no,
        "PaymentDate": "2026/12/25 17:22:12",
        "PaymentType": "Credit_CreditCard",
        "RtnCode": "1",
        "RtnMsg": "Succeeded",
        "SimulatePaid": "0",
        "TradeAmt": "160",
        "TradeNo": ECPAY_NO,
        **changes,
    }
    return urlencode(signed(fields))


def send_result(client: TestClient, body: str, path: str = "result"):
    return client.post(
        f"/api/payments/ecpay/{path}",
        content=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        follow_redirects=False,
    )


def read_order(client: TestClient, customer: dict[str, str], order_id: int) -> dict:
    return client.get(f"/api/orders/{order_id}", headers=customer).json()


def payment_row(client: TestClient, payment_id: int) -> Payment:
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        return session.scalars(select(Payment).where(Payment.id == payment_id)).one()


# ---------- The checksum and the settings ----------


def test_checksum_matches_the_example_in_ecpays_documentation() -> None:
    # https://developers.ecpay.com.tw/?p=2902
    fields = {
        "TradeDesc": "促銷方案",
        "PaymentType": "aio",
        "MerchantTradeDate": "2023/03/12 15:30:23",
        "MerchantTradeNo": "ecpay20230312153023",
        "MerchantID": MERCHANT,
        "ReturnURL": "https://www.ecpay.com.tw/receive.php",
        "ItemName": "Apple iphone 15",
        "TotalAmount": "30000",
        "ChoosePayment": "ALL",
        "EncryptType": "1",
    }
    assert (
        check_mac_value(fields, KEY, IV)
        == "6C51C9E6888DE861FD62FB1DD17029FC742634498FD813DC43D4243B5685B840"
    )


@pytest.mark.parametrize("provider", ["ecpay", "paypal", "mock,ecpay", "", "mock,mock"])
def test_settings_that_cannot_work_are_refused(provider: str) -> None:
    # ecpay: without its keys; mock: anyone could press "success" on its page
    with pytest.raises(ValidationError):
        PaymentSettings(
            webhook_secret=SecretStr("test-only-webhook-secret-0123456789abcdef"),
            provider=provider,
            _env_file=None,  # pyright: ignore[reportCallIssue]
        )


# ---------- Paying ----------


@pytest.mark.parametrize(
    ("method", "choose"), [("credit_card", "Credit"), ("apple_pay", "ApplePay")]
)
def test_customer_pays(
    client: TestClient,
    ecpay: FakeEcpay,
    customer: dict[str, str],
    order: dict,
    method: str,
    choose: str,
) -> None:
    assert client.get("/api/payments/config").json() == {
        "methods": ["line_pay", "credit_card", "apple_pay"]
    }
    created = start(client, customer, order["id"], method)
    trade_no = trade_no_of(created)
    assert len(trade_no) == 20  # the longest ECPay accepts

    # The page that takes the browser to ECPay
    page = client.get(created["checkout_url"])
    assert 'action="https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5"' in (
        page.text
    )
    fields = dict(re.findall(r'name="(\w+)" value="([^"]*)"', page.text))
    assert fields["ChoosePayment"] == choose
    assert fields["TotalAmount"] == "160"
    assert fields["MerchantTradeNo"] == trade_no
    assert fields["OrderResultURL"] == "http://testserver/api/payments/ecpay/result"
    assert fields["CheckMacValue"] == check_mac_value(fields, KEY, IV)
    assert "Language" not in fields
    assert 'name="Language" value="ENG"' in (
        client.get(created["checkout_url"], params={"lang": "en"}).text
    )

    # The browser comes back with the result, then ECPay's server says the same
    back = send_result(client, result_body(trade_no))
    assert back.status_code == 303
    assert back.headers["location"] == f"/#paid-{order['id']}"
    notified = send_result(client, result_body(trade_no), "notify")
    assert notified.text == "1|OK"

    paid = read_order(client, customer, order["id"])
    assert (paid["payment_status"], paid["payment_method"]) == ("paid", method)
    assert ecpay.refund_actions() == []

    # Opening the payment page again goes to the pass instead of to ECPay
    again = client.get(created["checkout_url"], follow_redirects=False)
    assert again.headers["location"] == f"/#paid-{order['id']}"


def test_results_that_ecpay_did_not_send_are_refused(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    created = start(client, customer, order["id"])
    trade_no = trade_no_of(created)

    failed = result_body(trade_no, RtnCode="10100058")
    tampered = failed.replace("RtnCode=10100058", "RtnCode=1")
    assert send_result(client, tampered).status_code == 400
    assert send_result(client, "").status_code == 400
    assert send_result(client, result_body(trade_no, TradeAmt="1")).status_code == 400
    assert send_result(client, result_body("0" * 20)).status_code == 404
    # The "simulate payment" button in ECPay's back office: answered, but nobody paid
    simulated = result_body(trade_no, SimulatePaid="1")
    assert send_result(client, simulated, "notify").text == "1|OK"

    assert read_order(client, customer, order["id"])["payment_status"] == "pending"


def test_refused_card_can_be_retried(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    created = start(client, customer, order["id"])
    refused = result_body(trade_no_of(created), RtnCode="10100058")
    assert send_result(client, refused).headers["location"] == f"/#pay-{order['id']}"
    assert read_order(client, customer, order["id"])["payment_status"] == "failed"

    retry = start(client, customer, order["id"])
    assert trade_no_of(retry) != trade_no_of(created)


def test_pressing_pay_again_makes_a_new_ecpay_trade(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    # ECPay refuses a trade number it has seen before
    first = start(client, customer, order["id"])
    second = start(client, customer, order["id"])
    assert trade_no_of(first) != trade_no_of(second)
    gone = client.get(first["checkout_url"], follow_redirects=False)
    assert gone.headers["location"] == f"/#pay-{order['id']}"


def test_a_payment_we_never_heard_about_is_found_before_paying_twice(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    # Paid, but the browser was closed before it came back
    first = start(client, customer, order["id"])
    ecpay.paid[trade_no_of(first)] = 160

    again = client.post(
        "/api/payments",
        json={"order_id": order["id"], "method": "line_pay"},
        headers=customer,
    )
    assert again.status_code == 409
    assert read_order(client, customer, order["id"])["payment_status"] == "paid"


def test_ecpay_down_does_not_risk_a_second_payment(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    start(client, customer, order["id"])
    ecpay.down = True
    again = client.post(
        "/api/payments", json={"order_id": order["id"]}, headers=customer
    )
    assert again.status_code == 502
    assert read_order(client, customer, order["id"])["payment_status"] == "pending"


def test_switching_between_payment_methods(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    line = start(client, customer, order["id"], "line_pay")
    assert line["checkout_url"] == "https://line.example/pay"
    card = start(client, customer, order["id"], "credit_card")
    send_result(client, result_body(trade_no_of(card)))

    paid = read_order(client, customer, order["id"])
    assert (paid["payment_status"], paid["payment_method"]) == ("paid", "credit_card")
    assert payment_row(client, line["payment"]["id"]).status == "failed"

    # Mock was never offered
    mock = client.post(
        "/api/payments",
        json={"order_id": order["id"], "method": "mock"},
        headers=customer,
    )
    assert mock.status_code == 400


# ---------- Giving money back ----------


def test_money_for_a_cancelled_order_is_returned(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    created = start(client, customer, order["id"])
    client.post(f"/api/orders/{order['id']}/cancel", headers=customer)

    # ECPay cannot refund yet: not answered with 1|OK, so ECPay sends it again later
    ecpay.down = True
    body = result_body(trade_no_of(created))
    assert send_result(client, body, "notify").status_code == 502
    ecpay.down = False

    assert send_result(client, body, "notify").text == "1|OK"
    row = payment_row(client, created["payment"]["id"])
    assert row.status == "failed"
    assert row.refunded_at is not None

    # Hearing it once more does not refund twice
    assert send_result(client, body).headers["location"] == f"/#pay-{order['id']}"
    assert ecpay.refund_actions() == ["N"]


def test_money_from_a_replaced_payment_page_is_returned(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    old = start(client, customer, order["id"])
    new = start(client, customer, order["id"])
    send_result(client, result_body(trade_no_of(new)))
    send_result(client, result_body(trade_no_of(old)))  # the old tab was still open

    assert ecpay.refund_actions() == ["N"]
    assert ecpay.calls[-1][1]["MerchantTradeNo"] == trade_no_of(old)
    assert read_order(client, customer, order["id"])["payment_status"] == "paid"


@pytest.mark.parametrize(
    ("answers", "tried"),
    [
        ({"N": "1"}, ["N"]),  # authorized only: released
        ({"N": "0", "E": "0", "R": "1"}, ["N", "E", "R"]),  # already collected
        # Refunded before, but we never heard back
        (dict.fromkeys("NER", NO_AUTHORIZATION), ["N", "E", "R"]),
    ],
)
def test_cancelling_a_paid_order_refunds_it(
    client: TestClient,
    ecpay: FakeEcpay,
    customer: dict[str, str],
    order: dict,
    answers: dict[str, str],
    tried: list[str],
) -> None:
    created = start(client, customer, order["id"])
    send_result(client, result_body(trade_no_of(created)))
    ecpay.actions |= answers

    cancelled = client.post(f"/api/orders/{order['id']}/cancel", headers=customer)

    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["payment_status"] == "refunded"
    assert ecpay.refund_actions() == tried
    fields = ecpay.calls[-1][1]
    assert (fields["TradeNo"], fields["TotalAmount"]) == (ECPAY_NO, "160")


def test_waiting_to_be_collected_is_taken_back_first() -> None:
    answers = iter(["RtnCode=0", "RtnCode=1", "RtnCode=1"])
    sent: list[str] = []

    def send(url: str, fields: dict[str, str]) -> str:
        sent.append(fields["Action"])
        return next(answers)

    provider = EcpayProvider(MERCHANT, KEY, IV, "https://e.test", "http://a.test", send)
    provider.refund("a" * 20, ECPAY_NO, 160)
    assert sent == ["N", "E", "N"]


def test_refused_refund_keeps_the_order(
    client: TestClient, ecpay: FakeEcpay, customer: dict[str, str], order: dict
) -> None:
    created = start(client, customer, order["id"])
    send_result(client, result_body(trade_no_of(created)))
    ecpay.actions["N"] = "0"

    cancelled = client.post(f"/api/orders/{order['id']}/cancel", headers=customer)
    assert cancelled.status_code == 502
    still = read_order(client, customer, order["id"])
    assert (still["status"], still["payment_status"]) == ("confirming", "paid")


def test_ecpay_pages_are_gone_when_it_is_off(client: TestClient) -> None:
    assert client.get("/api/payments/ecpay/checkout/abc").status_code == 404
    assert send_result(client, result_body("abc")).status_code == 404
