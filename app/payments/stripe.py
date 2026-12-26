# Stripe（信用卡和 Apple Pay）：在我們自己的網站上付款，不跳轉。只接測試環境，不會真的扣款。
#
#   1. 建立付款時，先在 Stripe 開一筆 PaymentIntent（簡稱 intent，這時還沒有卡）
#   2. 顧客在我們的頁面（前端 #card-…）填卡號。卡號欄位是 Stripe 的 iframe，卡號直接交給
#      Stripe，我們只拿到一次性的代號（confirmation token），所以伺服器碰不到卡號
#   3. 我們的伺服器用代號向銀行「授權」（把錢保留起來，還沒扣），
#      銀行要求 3D 驗證時，請顧客在頁面上驗證完再繼續
#   4. 確認訂單還在等付款，才「請款」（capture，真的扣款）
# 扣款一定是我們的伺服器做的（和 LINE Pay 一樣），所以取消或過期的訂單不會被扣款。
# 文件：https://docs.stripe.com/payments/finalize-payments-on-the-server
#       https://docs.stripe.com/payments/place-a-hold-on-a-payment-method

import json
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from app.payments.provider import Checkout, PaymentProviderError

# 固定 API 版本：Stripe 出新版時，回應的格式才不會突然改變。
# 前端的 Stripe.js 要用同一版（frontend/js/pages/card.js）
API_VERSION = "2026-12-16.endive"

TOO_SMALL = "amount_too_small"  # 金額換算後不到 0.5 美元（大約 NT$17）
_ALREADY_REFUNDED = "charge_already_refunded"

# 送出請求的函式：(方法, 路徑, 標頭, 表單欄位) -> 回傳的 JSON（出錯時裡面有 "error"）。
# 測試時換成假的，不用真的連網路
StripeSender = Callable[[str, str, dict[str, str], dict[str, str]], dict[str, Any]]


class CardDeclinedError(Exception):
    """銀行不接受這張卡（餘額不足、卡號被拒…）。可以換一張卡再試。"""


@dataclass(frozen=True)
class Intent:
    """Stripe 那邊的一筆付款。"""

    id: str
    status: str
    amount: int  # 元
    client_secret: str = field(repr=False)  # 給顧客的瀏覽器做 3D 驗證用，不要印進 log

    @property
    def needs_card(self) -> bool:
        return self.status in ("requires_payment_method", "requires_confirmation")

    @property
    def needs_customer(self) -> bool:  # 等顧客做 3D 驗證
        return self.status == "requires_action"

    @property
    def authorized(self) -> bool:  # 錢保留好了，等我們請款
        return self.status == "requires_capture"

    @property
    def paid(self) -> bool:
        return self.status == "succeeded"

    @property
    def cancelled(self) -> bool:
        return self.status == "canceled"


def _send(
    method: str, path: str, headers: dict[str, str], fields: dict[str, str]
) -> dict[str, Any]:
    request = urllib.request.Request(
        f"https://api.stripe.com/v1/{path}",
        data=urllib.parse.urlencode(fields).encode() if method == "POST" else None,
        headers=headers,
        method=method,
    )
    try:
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                answer: dict[str, Any] = json.loads(response.read())
        except urllib.error.HTTPError as exc:
            # 4xx、5xx 的內容也是 JSON，寫著原因
            answer = json.loads(exc.read())
        return answer
    except (OSError, ValueError) as exc:  # 連不上、逾時，或回的不是 JSON
        raise PaymentProviderError(f"Could not reach Stripe: {exc}") from exc


class StripeProvider:
    def __init__(self, secret_key: str, send: StripeSender = _send) -> None:
        self._secret_key = secret_key
        self._send = send

    def _call(
        self,
        method: str,
        path: str,
        fields: dict[str, str] | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        headers = {
            "Authorization": f"Bearer {self._secret_key}",
            "Stripe-Version": API_VERSION,
        }
        if idempotency_key:
            # 同一個 key 送兩次，Stripe 只做一次
            headers["Idempotency-Key"] = idempotency_key
        answer = self._send(method, path, headers, fields or {})
        if error := answer.get("error"):
            if error.get("type") == "card_error":
                raise CardDeclinedError(error.get("decline_code") or error.get("code"))
            raise PaymentProviderError(
                f"Stripe error {error.get('code')}: {error.get('message')}",
                code=error.get("code"),
            )
        return answer

    def _intent(
        self, method: str, path: str, fields: dict[str, str] | None = None
    ) -> Intent:
        answer = self._call(method, f"payment_intents/{path}", fields)
        return Intent(
            id=answer["id"],
            status=answer["status"],
            amount=answer["amount"] // 100,
            client_secret=answer["client_secret"],
        )

    # ---------- 付款 ----------

    def create_checkout(self, trade_no: str, amount: int) -> Checkout:
        answer = self._call(
            "POST",
            "payment_intents",
            {
                # Stripe 的台幣以「分」為單位，所以要乘 100
                "amount": str(amount * 100),
                "currency": "twd",
                "capture_method": "manual",  # 授權後等我們請款
                # Apple Pay 也算 card
                "allowed_payment_method_types[]": "card",
                "description": "NTHU food order",
                "metadata[trade_no]": trade_no,
            },
            idempotency_key=trade_no,
        )
        return Checkout(url=f"/#card-{trade_no}", provider_ref=answer["id"])

    def find(self, intent_id: str) -> Intent:
        return self._intent("GET", intent_id)

    def authorize(self, intent_id: str, token: str) -> Intent:
        """用顧客剛填的卡（或 Apple Pay）授權。卡被拒絕時丟 CardDeclinedError。"""
        return self._intent(
            "POST", f"{intent_id}/confirm", {"confirmation_token": token}
        )

    def capture(self, intent_id: str) -> Intent:
        """請款：真的扣款。"""
        try:
            return self._intent("POST", f"{intent_id}/capture")
        except PaymentProviderError:
            # 可能已經扣款成功，只是回應在路上不見了：問一次，免得錢扣了卻當成沒付
            intent = self.find(intent_id)
            if intent.paid:
                return intent
            raise

    def cancel(self, intent_id: str) -> None:
        """作廢一筆還沒扣款的付款，之後就不能再付；已經授權的，保留的錢會放掉。"""
        self._intent("POST", f"{intent_id}/cancel")

    # ---------- 退款 ----------

    def refund(
        self, trade_no: str, provider_ref: str | None, amount: int
    ) -> str | None:
        if provider_ref is None:
            raise PaymentProviderError("This payment has no Stripe payment intent")
        try:
            answer = self._call(
                "POST",
                "refunds",
                {"payment_intent": provider_ref, "amount": str(amount * 100)},
            )
        except PaymentProviderError as exc:
            # 上次退款成功、但我們的資料庫沒存到
            if exc.code == _ALREADY_REFUNDED:
                return None
            raise
        if answer.get("status") in ("failed", "canceled"):
            raise PaymentProviderError(f"Stripe refund {answer.get('status')}")
        return str(answer["id"])
