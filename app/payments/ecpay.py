# 綠界 ECPay（全方位金流 AIO）：信用卡和 Apple Pay。先接測試環境，不會真的扣款。
#
# 流程和 LINE Pay 不同：顧客在綠界的頁面按下付款，錢就扣了，不用我們再確認。
#   1. 我們的中繼頁（/api/payments/ecpay/checkout/…）用表單把瀏覽器 POST 到綠界
#      （綠界規定要從瀏覽器用 POST 進去，不能只給一個網址）
#   2. 付完後綠界用兩條路告訴我們結果，內容一樣，都附檢查碼：
#      - OrderResultURL：讓顧客的瀏覽器 POST 回來（localhost 也收得到）
#      - ReturnURL：綠界的伺服器直接通知我們（網站要有公開網址才收得到）
# 沒收到結果時，也可以主動問綠界（find_payment）。
# 文件：https://developers.ecpay.com.tw/?p=2862

import hashlib
import hmac
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from app.payments.provider import Checkout, PaymentProviderError
from app.payments.states import PaymentMethod

CHECKOUT_PATH = "/api/payments/ecpay/checkout"

# 綠界的 ChoosePayment 參數
_CHOOSE_PAYMENT = {
    PaymentMethod.CREDIT_CARD: "Credit",
    PaymentMethod.APPLE_PAY: "ApplePay",
}

_TAIWAN = timezone(timedelta(hours=8))

# 送出請求的函式：(網址, 表單欄位) -> 回傳的文字。測試時換成假的，不用真的連網路
FormSender = Callable[[str, dict[str, str]], str]


@dataclass(frozen=True)
class EcpayResult:
    """綠界說的付款結果（檢查碼已經驗過）。"""

    trade_no: str  # 我們的交易編號
    ecpay_no: str  # 綠界的交易編號，退款要用
    amount: int
    paid: bool
    # 綠界後台的「模擬付款」按鈕：只是測試通知收不收得到，沒有人真的付錢
    simulated: bool = False


def check_mac_value(params: Mapping[str, str], hash_key: str, hash_iv: str) -> str:
    """綠界的檢查碼（CheckMacValue）。規則：https://developers.ecpay.com.tw/?p=2902"""
    # 1. 參數照名稱排序（不分大小寫）串起來，前後加上 HashKey 和 HashIV
    names = sorted((n for n in params if n != "CheckMacValue"), key=str.lower)
    text = "&".join(
        [
            f"HashKey={hash_key}",
            *(f"{n}={params[n]}" for n in names),
            f"HashIV={hash_iv}",
        ]
    )
    # 2. 用 .NET 的規則做 URL encode、轉小寫（和 Python 的差別：不轉 !*()，但要轉 ~）
    encoded = urllib.parse.quote_plus(text, safe="-_.!*()").replace("~", "%7e").lower()
    # 3. SHA-256，再轉大寫
    return hashlib.sha256(encoded.encode()).hexdigest().upper()


def _post_form(url: str, fields: dict[str, str]) -> str:
    request = urllib.request.Request(
        url, data=urllib.parse.urlencode(fields).encode(), method="POST"
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            text: str = response.read().decode()
            return text
    except (urllib.error.URLError, TimeoutError, UnicodeDecodeError) as exc:
        raise PaymentProviderError(f"Could not reach ECPay: {exc}") from exc


def _parse_answer(text: str) -> dict[str, str]:
    # 綠界 API 回的是 a=1&b=2，但值沒有做 URL encode，所以不能用 parse_qsl（會把 + 和 % 改掉）
    return dict(pair.partition("=")[::2] for pair in text.strip().split("&"))


def _to_int(text: str | None) -> int:
    try:
        return int(text or "")
    except ValueError:
        return -1  # 不可能等於任何一筆付款的金額


class EcpayProvider:
    def __init__(
        self,
        merchant_id: str,
        hash_key: str,
        hash_iv: str,
        api_url: str,
        app_url: str,
        send: FormSender = _post_form,
    ) -> None:
        self._merchant_id = merchant_id
        self._hash_key = hash_key
        self._hash_iv = hash_iv
        self._api_url = api_url.rstrip("/")
        self._app_url = app_url.rstrip("/")
        self._send = send

    def _signed(self, fields: dict[str, str]) -> dict[str, str]:
        mac = check_mac_value(fields, self._hash_key, self._hash_iv)
        return {**fields, "CheckMacValue": mac}

    def _is_genuine(self, params: Mapping[str, str]) -> bool:
        expected = check_mac_value(params, self._hash_key, self._hash_iv)
        received = params.get("CheckMacValue", "")
        return params.get("MerchantID") == self._merchant_id and hmac.compare_digest(
            expected.encode(), received.encode()
        )

    # ---------- 付款 ----------

    def create_checkout(self, trade_no: str, amount: int) -> Checkout:
        # 這時還不用聯絡綠界：顧客打開中繼頁、表單送出去，綠界才會建立交易
        return Checkout(url=f"{CHECKOUT_PATH}/{trade_no}")

    def checkout_form(
        self,
        trade_no: str,
        amount: int,
        method: PaymentMethod,
        order_id: int,
        english: bool = False,
    ) -> tuple[str, dict[str, str]]:
        """中繼頁要送出的表單：（綠界的網址, 欄位）。"""
        payments = f"{self._app_url}/api/payments/ecpay"
        fields = {
            "MerchantID": self._merchant_id,
            "MerchantTradeNo": trade_no,  # 最多 20 個英數字，而且不能重複使用
            "MerchantTradeDate": datetime.now(_TAIWAN).strftime("%Y/%m/%d %H:%M:%S"),
            "PaymentType": "aio",
            "TotalAmount": str(amount),
            "TradeDesc": "NTHU food order",
            "ItemName": "NTHU food order" if english else "NTHU 點餐訂單",
            "ReturnURL": f"{payments}/notify",
            "OrderResultURL": f"{payments}/result",
            # 付款沒成功時，綠界頁面上「返回商店」按鈕的網址
            "ClientBackURL": f"{self._app_url}/#pay-{order_id}",
            "ChoosePayment": _CHOOSE_PAYMENT[method],
            "EncryptType": "1",
        }
        if english:
            fields["Language"] = "ENG"
        return f"{self._api_url}/Cashier/AioCheckOut/V5", self._signed(fields)

    def read_result(self, body: bytes) -> EcpayResult | None:
        """讀綠界送來的付款結果。檢查碼不對（不是綠界送的，或被改過）回傳 None。"""
        params = dict(
            urllib.parse.parse_qsl(
                body.decode(errors="replace"), keep_blank_values=True
            )
        )
        if not self._is_genuine(params):
            return None
        return EcpayResult(
            trade_no=params.get("MerchantTradeNo", ""),
            ecpay_no=params.get("TradeNo", ""),
            amount=_to_int(params.get("TradeAmt")),
            paid=params.get("RtnCode") == "1",
            simulated=params.get("SimulatePaid") == "1",
        )

    def find_payment(self, trade_no: str) -> EcpayResult | None:
        """主動問綠界這筆付了沒。付了才回傳結果；沒付、或綠界沒有這筆就回傳 None。"""
        answer = _parse_answer(
            self._send(
                f"{self._api_url}/Cashier/QueryTradeInfo/V5",
                self._signed(
                    {
                        "MerchantID": self._merchant_id,
                        "MerchantTradeNo": trade_no,
                        "TimeStamp": str(int(time.time())),
                    }
                ),
            )
        )
        if answer.get("TradeStatus") != "1":
            return None
        if not self._is_genuine(answer) or answer.get("MerchantTradeNo") != trade_no:
            raise PaymentProviderError("ECPay's answer has a wrong CheckMacValue")
        return EcpayResult(
            trade_no=trade_no,
            ecpay_no=answer.get("TradeNo", ""),
            amount=_to_int(answer.get("TradeAmt")),
            paid=True,
        )

    # ---------- 退款 ----------

    def _credit_action(
        self, action: str, trade_no: str, ecpay_no: str, amount: int
    ) -> str | None:
        """對一筆信用卡交易做一個動作。成功回傳 None，失敗回傳綠界的錯誤訊息。"""
        answer = _parse_answer(
            self._send(
                f"{self._api_url}/CreditDetail/DoAction",
                self._signed(
                    {
                        "MerchantID": self._merchant_id,
                        "MerchantTradeNo": trade_no,
                        "TradeNo": ecpay_no,
                        "Action": action,
                        "TotalAmount": str(amount),
                    }
                ),
            )
        )
        if answer.get("RtnCode") == "1":
            return None
        return f"{answer.get('RtnCode')} {answer.get('RtnMsg')}"

    def refund(
        self, trade_no: str, provider_ref: str | None, amount: int
    ) -> str | None:
        """全額退款。該用哪個動作要看交易走到哪一步，綠界會拒絕不合的，所以依序試：
        已授權 → N 放棄；要關帳（等著請款）→ E 取消關帳，再 N；已關帳（已請款）→ R 退刷。"""
        if provider_ref is None:
            raise PaymentProviderError("This payment has no ECPay trade number")

        def do(action: str) -> str | None:
            return self._credit_action(action, trade_no, provider_ref, amount)

        errors = [do("N")]
        if errors[0] is None:
            return None
        cancel_error = do("E")
        if cancel_error is None:
            if (error := do("N")) is None:
                return None
            raise PaymentProviderError(f"ECPay did not release the payment: {error}")
        refund_error = do("R")
        if refund_error is None:
            return None
        errors += [cancel_error, refund_error]
        # 三個動作都說 error_nopay（沒有這筆授權）：已經退過了。上次退款成功、
        # 但我們的資料庫沒存到時會這樣（在測試環境實際試過）
        if all("error_nopay" in (error or "") for error in errors):
            return None
        raise PaymentProviderError(
            f"ECPay refused the refund: {'; '.join(map(str, errors))}"
        )
