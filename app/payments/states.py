# 付款的「狀態機」：定義付款有哪些狀態，以及狀態之間可以怎麼轉換。
# 這個檔案是純 Python，不碰資料庫，所以最容易寫測試。

# StrEnum 是「值為字串的列舉」：PaymentStatus.PAID 既是列舉成員，也等於字串 "paid"
from enum import StrEnum


class PaymentStatus(StrEnum):
    PENDING = "pending"
    PAID = "paid"
    FAILED = "failed"
    EXPIRED = "expired"
    REFUNDED = "refunded"


class PaymentMethod(StrEnum):
    """顧客選的線上付款方式。能選的每一種都只屬於一家金流商（見 config.py 的 METHODS_BY_PROVIDER）。"""

    MOCK = "mock"  # 假付款頁
    LINE_PAY = "line_pay"  # LINE Pay
    # 以前走綠界的兩種。已經不能選，也不能退款，留著是因為舊訂單還要顯示
    CREDIT_CARD = "credit_card"
    APPLE_PAY = "apple_pay"
    # Stripe 的信用卡（自己填卡號）。已經不能選，但以前付的還要能顯示和退款
    STRIPE = "stripe"
    # Stripe 的 Apple Pay，不跳轉。資料庫存的是左邊的名稱，那個欄位最多 11 個字元，所以用縮寫
    STRIPE_AP = "stripe_apple"


# 走 Stripe 的付款方式，包括以前的信用卡：退款、作廢都還要找 Stripe
STRIPE_METHODS = (PaymentMethod.STRIPE, PaymentMethod.STRIPE_AP)


# 允許的轉換表：key 是「目前狀態」，value 是「可以變成哪些狀態」
# 例如 PENDING 可以變成 PAID、FAILED、EXPIRED
_ALLOWED: dict[PaymentStatus, set[PaymentStatus]] = {
    PaymentStatus.PENDING: {
        PaymentStatus.PAID,
        PaymentStatus.FAILED,
        PaymentStatus.EXPIRED,
    },
    # 已付款只能再變成「已退款」（訂單被取消時）
    PaymentStatus.PAID: {PaymentStatus.REFUNDED},
    # 下面三個是「終點」：一旦到了就不能再變。
    # 想重新付款的話，是建立一筆「新的」付款，而不是把舊的改回 PENDING。
    PaymentStatus.FAILED: set(),
    PaymentStatus.EXPIRED: set(),
    PaymentStatus.REFUNDED: set(),
}


def can_transition(old: PaymentStatus, new: PaymentStatus) -> bool:
    # 查表：new 在 old 允許的集合裡，才回傳 True
    return new in _ALLOWED[old]
