# 付款的核心邏輯（業務規則）都在這裡。
# router.py 負責「接收請求、回傳結果」，真正決定能不能付、怎麼改狀態的是這個檔案。
#
# 出錯時丟出 core/errors.py 的錯誤（NotFoundError、ConflictError…），
# main.py 裡的處理器會自動把它們轉成對應的 HTTP 狀態碼和 {"detail": "..."}。

import logging
import secrets  # 產生安全的隨機字串（比 random 模組安全，適合用在編號、token）
from datetime import UTC, datetime, timedelta

from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.models import User
from app.core.errors import (
    BadGatewayError,
    BadRequestError,
    ConflictError,
    NotFoundError,
)
from app.orders.states import OrderStatus
from app.payments import order_gateway, repo
from app.payments.config import PaymentSettings
from app.payments.ecpay import EcpayProvider, EcpayResult
from app.payments.models import Payment
from app.payments.provider import (
    LinePayProvider,
    MockProvider,
    PaymentProviderError,
)
from app.payments.registry import PaymentProviders
from app.payments.schemas import CallbackPayload, StripePayResult
from app.payments.states import (
    ECPAY_METHODS,
    STRIPE_METHODS,
    PaymentMethod,
    PaymentStatus,
    can_transition,
)
from app.payments.stripe import TOO_SMALL, CardDeclinedError, Intent, StripeProvider

logger = logging.getLogger(__name__)

# ---------- 小工具 ----------


def _now() -> datetime:
    # 一律使用帶時區的 UTC 時間，避免「台灣時間」和「伺服器時間」混在一起
    return datetime.now(UTC)


def _overdue(payment: Payment) -> bool:
    return payment.status == PaymentStatus.PENDING and _now() >= payment.expires_at


def _expire_if_overdue(payment: Payment) -> bool:
    # 如果是待付款、而且已經超過期限，就改成 EXPIRED。有改的話回傳 True。
    # Stripe 的不在這裡改：要先問 Stripe 扣款了沒，再把那邊的也作廢（_close_stripe）
    if payment.method not in STRIPE_METHODS and _overdue(payment):
        payment.status = PaymentStatus.EXPIRED
        return True
    return False


def _checkout_url(
    session: Session, providers: PaymentProviders, payment: Payment
) -> str:
    """付款頁網址：建立過就沿用；第一次就向金流商建立交易，把網址和交易編號存起來。"""
    if payment.checkout_url:
        return payment.checkout_url
    try:
        checkout = providers.for_method(payment.method).create_checkout(
            payment.trade_no, payment.amount
        )
    except PaymentProviderError as exc:
        # 金流商建立交易失敗：這筆作廢（之後可以重試，會建立新的一筆）。
        # 原因（例如 LINE Pay 的錯誤代碼）寫進伺服器的 log，顧客只看到「暫時無法付款」
        logger.warning("Payment provider refused order %s: %s", payment.order_id, exc)
        payment.status = PaymentStatus.FAILED
        session.commit()
        if exc.code == TOO_SMALL:
            raise BadRequestError(
                "This amount is too small to pay by card. Please pay another way."
            ) from exc
        raise BadGatewayError(
            "The payment provider is not available right now"
        ) from exc
    payment.checkout_url = checkout.url
    payment.provider_ref = checkout.provider_ref
    session.commit()
    return checkout.url


def _finish(session: Session, payment: Payment, success: bool) -> Payment:
    """金流商說「成功／失敗」之後，決定這筆付款的最終狀態並存檔（假付款通知和 LINE Pay 共用）。"""
    # 如果訂單在付款途中被取消了（不再是「確認中」），就算金流商說成功，
    # 也不能標成已付款，否則會出現「已取消卻已付款」的訂單。
    # （LINE Pay 不會走到這裡：confirm_linepay 看到訂單取消了就不向 LINE Pay 確認扣款。
    #   綠界也不會：_settle_ecpay 看到訂單取消了就退款。
    #   已經付好款的訂單之後才被取消，錢由 refunds.py 退回）
    order = order_gateway.get_order_for_callback(session, payment.order_id)
    order_open = order is not None and order.status == OrderStatus.CONFIRMING
    new_status = PaymentStatus.PAID if success and order_open else PaymentStatus.FAILED

    # 用狀態機確認這個轉換是合法的
    if not can_transition(payment.status, new_status):
        session.rollback()
        raise ConflictError("This payment can no longer be changed")

    payment.status = new_status
    if new_status == PaymentStatus.PAID:
        payment.paid_at = _now()
    session.commit()
    return payment


def _settle_ecpay(
    session: Session, provider: EcpayProvider, payment: Payment, result: EcpayResult
) -> Payment:
    """把綠界說的結果記到付款上。payment 要先鎖住；result 的檢查碼要先驗過。"""
    if result.amount != payment.amount:
        session.rollback()
        raise BadRequestError("Amount does not match")

    if not result.paid:
        if payment.status == PaymentStatus.PENDING:
            payment.status = PaymentStatus.FAILED
        session.commit()
        return payment
    return _settle_charged(session, provider, payment, result.ecpay_no)


def _settle_charged(
    session: Session,
    provider: EcpayProvider | StripeProvider,
    payment: Payment,
    provider_ref: str,
) -> Payment:
    """金流商已經扣款了：記成付款成功。payment 要先鎖住。

    和 LINE Pay 不同，這時錢已經扣了，所以這筆如果不能算數
    （訂單取消了、已經過期、顧客改用別的方式付了），一定要把錢退回去。
    """
    # 同一個結果會收到兩次（瀏覽器和綠界的伺服器各一次）：已經處理過就什麼都不做
    if payment.status in (PaymentStatus.PAID, PaymentStatus.REFUNDED) or (
        payment.refunded_at is not None
    ):
        session.commit()
        return payment

    payment.provider_ref = provider_ref
    if payment.status == PaymentStatus.PENDING:
        # 這裡刻意不看付款期限：錢已經收了，訂單也還在等，就算付款成功
        order = order_gateway.get_order_for_callback(session, payment.order_id)
        if order is not None and order.status == OrderStatus.CONFIRMING:
            return _finish(session, payment, success=True)
        payment.status = PaymentStatus.FAILED

    try:
        payment.refund_ref = provider.refund(
            payment.trade_no, payment.provider_ref, payment.amount
        )
    except PaymentProviderError as exc:
        # 綠界的伺服器沒收到「1|OK」會再通知一次，到時候再試著退款
        logger.error("Late payment %s was not refunded: %s", payment.id, exc)
        session.commit()
        raise BadGatewayError("The payment could not be refunded") from exc
    payment.refunded_at = _now()
    session.commit()
    logger.warning("Payment %s came too late and was refunded", payment.id)
    return payment


def _close_stripe(
    session: Session,
    provider: StripeProvider,
    payment: Payment,
    intent: Intent,
    status: PaymentStatus,
) -> None:
    """一筆待付款的 Stripe 付款不能再付了：兩邊都作廢。payment 要先鎖住。

    intent 要是剛問到的，而且還沒扣款。作廢失敗會丟 PaymentProviderError（什麼都不改）。
    """
    if not intent.cancelled:
        provider.cancel(intent.id)
    payment.status = status
    session.commit()


def _replace_stripe(
    session: Session, provider: StripeProvider, payment: Payment, reuse: bool
) -> bool:
    """_replace_pending 的 Stripe 版：先問 Stripe 扣款了沒，再決定沿用或作廢。"""
    try:
        if payment.provider_ref is None:  # 還沒在 Stripe 開好就出錯了
            payment.status = PaymentStatus.FAILED
            session.commit()
            return True
        intent = provider.find(payment.provider_ref)
        if intent.paid:
            _settle_charged(session, provider, payment, intent.id)
        elif reuse and not intent.cancelled and not _overdue(payment):
            session.commit()  # 沒有改東西，只是放開鎖
            return False
        else:
            _close_stripe(session, provider, payment, intent, PaymentStatus.FAILED)
    except PaymentProviderError as exc:
        logger.warning("Could not ask Stripe about %s: %s", payment.id, exc)
        session.rollback()
        raise BadGatewayError(
            "The payment provider is not available right now"
        ) from exc
    if payment.status == PaymentStatus.PAID:
        raise ConflictError("This order is already paid")
    return True


def _replace_pending(
    session: Session,
    providers: PaymentProviders,
    payment: Payment,
    method: PaymentMethod,
) -> bool:
    """顧客又按了一次「付款」，但這張訂單已經有一筆待付款。

    回傳 True：舊的作廢了，可以建立新的。False：沿用舊的那一筆。
    """
    # 鎖住並重新讀取：別的請求可能剛好改了它
    session.refresh(payment, with_for_update=True)
    if (
        payment.status == PaymentStatus.PENDING
        and payment.method in STRIPE_METHODS
        and providers.stripe is not None
    ):
        return _replace_stripe(
            session, providers.stripe, payment, reuse=payment.method == method
        )
    if payment.status == PaymentStatus.PENDING and payment.method in ECPAY_METHODS:
        # 顧客可能已經在綠界付好了，只是我們沒收到結果（例如付完就關掉瀏覽器）。
        # 先問清楚，免得讓他付第二次。沒付的話一律換一筆新的：
        # 綠界的交易編號只能用一次，再打開同一筆會出錯
        if providers.ecpay is not None:
            try:
                result = providers.ecpay.find_payment(payment.trade_no)
            except PaymentProviderError as exc:
                logger.warning("Could not ask ECPay about %s: %s", payment.id, exc)
                session.rollback()
                raise BadGatewayError(
                    "The payment provider is not available right now"
                ) from exc
            if result is not None:
                _settle_ecpay(session, providers.ecpay, payment, result)
        if payment.status == PaymentStatus.PENDING:
            payment.status = PaymentStatus.FAILED
    elif not _expire_if_overdue(payment) and payment.status == PaymentStatus.PENDING:
        if payment.method == method:
            session.commit()  # 沒有改東西，只是放開鎖
            return False
        # 改選別的付款方式：舊的作廢。它的付款頁就算還開著也不會扣款
        # （LINE Pay 要我們確認才扣款，而作廢的付款不會去確認）
        payment.status = PaymentStatus.FAILED
    session.commit()
    if payment.status == PaymentStatus.PAID:
        raise ConflictError("This order is already paid")
    return True


# ---------- 對外提供的功能 ----------


def create_payment(
    session: Session,
    user: User,
    providers: PaymentProviders,
    settings: PaymentSettings,
    order_id: int,
    method: PaymentMethod | None = None,
) -> tuple[Payment, str]:
    """為一張訂單建立付款，回傳（付款紀錄, 付款頁網址）。"""

    if method is None:
        method = settings.methods[0]
    elif method not in settings.methods:
        raise BadRequestError("This payment method is not available")

    # 1. 向訂單模組查這張訂單。不存在、或不是這個人能看的訂單，這裡就會直接丟出 404
    order = order_gateway.get_order_for_user(session, user, order_id)

    # 2. 只有下單的本人可以付款。店員雖然看得到所有訂單，但不能替客人付款。
    #    一樣回 404，不透露「這張訂單存在」
    if order.user_id != user.id:
        raise NotFoundError("Order not found")

    # 3. 只有「確認中」的訂單可以付款；已取消、已在製作的都不行
    if order.status != OrderStatus.CONFIRMING or order.total <= 0:
        raise ConflictError("This order is not awaiting payment")

    # 4. 看看這張訂單是不是已經有付款紀錄
    existing = repo.get_active_for_order(session, order_id)
    if existing is not None:
        if existing.status == PaymentStatus.PAID:
            raise ConflictError("This order is already paid")
        # 還有一筆同樣方式的待付款、還沒過期：直接回傳同一筆，不重複建立。
        # 這樣使用者連按兩次「去付款」，也只會有一筆付款（冪等性）
        if not _replace_pending(session, providers, existing, method):
            return existing, _checkout_url(session, providers, existing)

    # 5. 建立新的付款紀錄
    payment = Payment(
        order_id=order_id,
        amount=order.total,  # 金額來自後端計算，不是前端傳的
        status=PaymentStatus.PENDING,
        method=method,
        trade_no=secrets.token_hex(10),  # 20 個字元（綠界的上限）的隨機編號，猜不到
        expires_at=_now() + timedelta(minutes=settings.expire_minutes),
    )
    try:
        repo.add(session, payment)
        session.commit()  # 正式寫入資料庫
    except IntegrityError:
        # 撞到資料庫的唯一索引：代表「幾乎同一時間」另一個請求已經幫這張訂單建立了付款。
        # 這種情況第 4 步擋不住（兩個請求同時查，都查到「沒有」），靠的是資料庫這道最後防線。
        session.rollback()  # 取消這次失敗的寫入
        existing = repo.get_active_for_order(session, order_id)
        if existing is None or existing.status == PaymentStatus.PAID:
            raise ConflictError("This order is already paid") from None
        return existing, _checkout_url(session, providers, existing)

    # 6. 請金流商建立交易，拿到付款頁網址（和金流商的交易編號，一起存起來）
    return payment, _checkout_url(session, providers, payment)


def handle_callback(
    session: Session, provider: MockProvider, body: bytes, signature: str
) -> Payment:
    """處理假金流商的付款結果通知。這是判斷「有沒有付款成功」的唯一依據。
    （LINE Pay 見 confirm_linepay，綠界見 handle_ecpay_result）"""

    # 1. 驗證簽章：確定這則通知真的是金流商發的，內容也沒被改過
    if not provider.verify_callback(body, signature):
        raise BadRequestError("Invalid signature")

    # 2. 把 JSON 轉成 CallbackPayload，格式不對就拒絕
    try:
        data = CallbackPayload.model_validate_json(body)
    except ValidationError:
        raise BadRequestError("Invalid callback payload") from None

    # 3. 找到這筆付款，並且鎖住它（避免同一則通知同時被處理兩次）
    payment = repo.get_by_trade_no(session, data.trade_no, for_update=True)
    if payment is None or payment.method != PaymentMethod.MOCK:
        raise NotFoundError("Payment not found")

    # 4. 冪等性：已經處理過的（不是 PENDING）就什麼都不做，直接回傳。
    #    金流商常常會重送同一則通知，重送時回「成功」，它就不會再一直送。
    if payment.status != PaymentStatus.PENDING:
        session.commit()  # 沒有改任何東西，commit 只是結束交易、釋放鎖
        return payment

    # 5. 已經過期就作廢，不接受這次付款結果。
    #    真實金流商的付款頁也會設期限，所以正常情況下很少發生
    if _expire_if_overdue(payment):
        session.commit()
        return payment

    # 6. 金額要跟我們記錄的一模一樣，否則可能是被竄改過
    if data.amount != payment.amount:
        session.rollback()  # 釋放鎖，什麼都不改
        raise BadRequestError("Amount does not match")

    # 7. 決定新狀態、檢查轉換、存檔（見 _finish）
    return _finish(session, payment, data.success)


def confirm_linepay(
    session: Session, provider: LinePayProvider, trade_no: str, transaction_id: str
) -> Payment:
    """使用者在 LINE Pay 付款頁同意付款，被導回我們的網站之後：向 LINE Pay 確認扣款。

    導回來的網址誰都能打，所以不相信網址裡的任何東西：交易編號要和我們建立交易時
    LINE Pay 給的一樣，扣款成功與否也是我們的伺服器去問 LINE Pay。
    """
    payment = repo.get_by_trade_no(session, trade_no, for_update=True)
    if payment is None or payment.method != PaymentMethod.LINE_PAY:
        raise NotFoundError("Payment not found")
    # 已經處理過（例如重新整理了這一頁）：什麼都不做
    if payment.status != PaymentStatus.PENDING:
        session.commit()
        return payment
    if _expire_if_overdue(payment):
        session.commit()
        return payment
    if payment.provider_ref is None or payment.provider_ref != transaction_id:
        session.rollback()
        raise BadRequestError(
            "This LINE Pay transaction does not belong to this payment"
        )

    # 訂單已經被取消：不要向 LINE Pay 確認（沒確認就不會扣款），直接作廢
    order = order_gateway.get_order_for_callback(session, payment.order_id)
    if order is None or order.status != OrderStatus.CONFIRMING:
        return _finish(session, payment, success=False)
    return _finish(session, payment, provider.confirm(transaction_id, payment.amount))


def handle_ecpay_result(
    session: Session, provider: EcpayProvider, body: bytes
) -> Payment:
    """綠界送來付款結果（從顧客的瀏覽器，或綠界的伺服器）。檢查碼對了才相信。"""
    result = provider.read_result(body)
    if result is None:
        raise BadRequestError("Invalid CheckMacValue")
    payment = repo.get_by_trade_no(session, result.trade_no, for_update=True)
    if payment is None or payment.method not in ECPAY_METHODS:
        raise NotFoundError("Payment not found")
    if result.simulated:
        session.commit()  # 綠界後台的「模擬付款」：沒有人付錢，什麼都不改
        return payment
    return _settle_ecpay(session, provider, payment, result)


def ask_ecpay(session: Session, provider: EcpayProvider, trade_no: str) -> None:
    """主動問綠界一筆沒聽到結果的付款。付了就照平常的方式處理（算付款成功，或退款）。

    給 app/orders/unpaid.py 用：取消沒付款的訂單之前先問，免得取消了其實付過錢的訂單。
    問不到會丟 PaymentProviderError。
    """
    result = provider.find_payment(trade_no)  # 先問再鎖，等綠界時不擋住別人
    if result is None:
        return
    payment = repo.get_by_trade_no(session, trade_no, for_update=True)
    if payment is not None:
        _settle_ecpay(session, provider, payment, result)


def open_ecpay_checkout(session: Session, trade_no: str) -> tuple[Payment, bool]:
    """顧客打開綠界的中繼頁：回傳（付款, 還能不能付）。"""
    payment = repo.get_by_trade_no(session, trade_no, for_update=True)
    if payment is None or payment.method not in ECPAY_METHODS:
        raise NotFoundError("Payment not found")
    _expire_if_overdue(payment)
    session.commit()
    return payment, payment.status == PaymentStatus.PENDING


def _stripe_payment(
    session: Session, user: User, trade_no: str, for_update: bool = False
) -> Payment:
    """這個人自己的一筆 Stripe 付款。別人的、別種的都當作不存在。"""
    payment = repo.get_by_trade_no(session, trade_no, for_update=for_update)
    if payment is None or payment.method not in STRIPE_METHODS:
        raise NotFoundError("Payment not found")
    try:
        order = order_gateway.get_order_for_user(session, user, payment.order_id)
    except NotFoundError:
        raise NotFoundError("Payment not found") from None
    if order.user_id != user.id:
        raise NotFoundError("Payment not found")
    return payment


def open_stripe_checkout(session: Session, user: User, trade_no: str) -> Payment:
    """顧客打開站內付款頁（#card-…）。"""
    return _stripe_payment(session, user, trade_no)


def pay_stripe(
    session: Session,
    user: User,
    provider: StripeProvider,
    trade_no: str,
    token: str | None,
) -> StripePayResult:
    """顧客按下付款，或做完 3D 驗證：授權 → 確認訂單還能付 → 請款。

    走到哪一步一律問 Stripe，不相信瀏覽器說的，所以重送、重新整理都不會扣兩次。
    """
    payment = _stripe_payment(session, user, trade_no, for_update=True)
    if payment.status != PaymentStatus.PENDING or payment.provider_ref is None:
        session.commit()
        paid = payment.status == PaymentStatus.PAID
        return StripePayResult(result="paid" if paid else "closed")

    try:
        intent = provider.find(payment.provider_ref)
        if not intent.paid:
            # 鎖住訂單直到存檔，扣款的同時訂單才不會被取消
            order = order_gateway.get_order_for_callback(session, payment.order_id)
            order_open = order is not None and order.status == OrderStatus.CONFIRMING
            if not order_open or _overdue(payment) or intent.cancelled:
                status = PaymentStatus.EXPIRED if order_open else PaymentStatus.FAILED
                _close_stripe(session, provider, payment, intent, status)
                return StripePayResult(result="closed")
            if token and (intent.needs_card or intent.needs_customer):
                intent = provider.authorize(intent.id, token)
            if intent.authorized:
                if intent.amount != payment.amount:
                    raise PaymentProviderError("Stripe holds a different amount")
                intent = provider.capture(intent.id)
        if intent.paid:
            _settle_charged(session, provider, payment, intent.id)
            paid = payment.status == PaymentStatus.PAID
            return StripePayResult(result="paid" if paid else "closed")
    except CardDeclinedError as exc:
        # 付款維持待付款，可以換一張卡
        logger.info("Card declined for payment %s: %s", payment.id, exc)
        session.rollback()
        return StripePayResult(result="declined")
    except PaymentProviderError as exc:
        logger.warning("Stripe payment %s did not finish: %s", payment.id, exc)
        session.rollback()
        raise BadGatewayError(
            "The payment provider is not available right now"
        ) from exc
    session.commit()  # 沒有改東西，只是放開鎖
    if intent.needs_customer:
        return StripePayResult(result="action", client_secret=intent.client_secret)
    return StripePayResult(result="card")


def ask_stripe(session: Session, provider: StripeProvider, trade_no: str) -> None:
    """取消沒付款的訂單之前（app/orders/unpaid.py）：扣款了就記成付款成功，沒有就作廢。
    問不到會丟 PaymentProviderError。"""
    payment = repo.get_by_trade_no(session, trade_no, for_update=True)
    if payment is None or payment.status != PaymentStatus.PENDING:
        session.commit()
        return
    if payment.provider_ref is None:
        payment.status = PaymentStatus.EXPIRED
        session.commit()
        return
    intent = provider.find(payment.provider_ref)
    if intent.paid:
        _settle_charged(session, provider, payment, intent.id)
    else:
        _close_stripe(session, provider, payment, intent, PaymentStatus.EXPIRED)


def cancel_checkout(session: Session, trade_no: str) -> Payment:
    """使用者在付款頁按了取消：這筆付款作廢（可以重新付款，會建立新的一筆）。"""
    payment = repo.get_by_trade_no(session, trade_no, for_update=True)
    if payment is None:
        raise NotFoundError("Payment not found")
    if payment.status == PaymentStatus.PENDING:
        payment.status = PaymentStatus.FAILED
    session.commit()
    return payment


def get_payment(session: Session, user: User, payment_id: int) -> Payment:
    """查詢一筆付款。順便檢查有沒有過期（不另外跑排程，查的時候順便處理）。"""
    payment = repo.get(session, payment_id)
    if payment is None:
        raise NotFoundError("Payment not found")
    try:
        # 能看這張訂單的人（下單的本人或店員）才能看它的付款
        order_gateway.get_order_for_user(session, user, payment.order_id)
    except NotFoundError:
        # 換成一樣的訊息：別人的付款看起來跟「不存在」一模一樣
        raise NotFoundError("Payment not found") from None
    if _expire_if_overdue(payment):
        session.commit()
    return payment


def get_payment_for_order(session: Session, user: User, order_id: int) -> Payment:
    """查某張訂單最新的一筆付款，讓前端知道這張訂單付了沒。"""
    order_gateway.get_order_for_user(session, user, order_id)  # 沒權限看訂單就是 404
    payment = repo.get_latest_for_order(session, order_id)
    if payment is None:
        raise NotFoundError("This order has no payment yet")
    if _expire_if_overdue(payment):
        session.commit()
    return payment


def get_payment_by_trade_no(session: Session, trade_no: str) -> Payment:
    payment = repo.get_by_trade_no(session, trade_no)
    if payment is None:
        raise NotFoundError("Payment not found")
    return payment


def is_order_paid(session: Session, order_id: int) -> bool:
    """給其他模組用：這張訂單付款了沒？
    例如 orders 可以規定「付款完成，店家才能把訂單改成製作中」。"""
    return repo.has_paid_payment(session, order_id)
