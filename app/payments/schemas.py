# API 的輸入與輸出格式（Pydantic）。
# FastAPI 會用這些 class 自動檢查收到的資料，也會用它們產生 /docs 文件。

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.payments.states import PaymentMethod, PaymentStatus


class PaymentCreate(BaseModel):
    # 前端要開始付款時，只需要告訴我們「哪一張訂單」。
    # 注意這裡刻意「沒有 amount 欄位」：金額一律由後端從資料庫算，前端就算塞了價格也用不到。
    order_id: int = Field(gt=0)  # gt=0：編號一定是正整數，否則自動回 422
    # 付款方式（GET /payments/config 列出的其中一種）；不填就用第一種
    method: PaymentMethod | None = None


class PaymentRead(BaseModel):
    # from_attributes=True：允許直接把資料庫的 Payment 物件轉成這個格式
    model_config = ConfigDict(from_attributes=True)

    id: int
    order_id: int
    amount: int
    status: PaymentStatus
    method: PaymentMethod
    expires_at: datetime
    paid_at: datetime | None
    refunded_at: datetime | None


class PaymentConfig(BaseModel):
    # 顧客可以選的線上付款方式，照顯示順序
    methods: list[PaymentMethod]


class PaymentCreated(BaseModel):
    # 建立付款後回傳給前端的內容：付款資料，加上要把使用者導去的付款頁網址
    payment: PaymentRead
    checkout_url: str


class StripeCheckout(BaseModel):
    # 站內付款頁（前端 #card-…）要的資料
    payment: PaymentRead
    publishable_key: str


class StripePay(BaseModel):
    # Stripe.js 給的一次性代號，代表顧客在 Apple Pay 選的卡（不是卡號）。做完 3D 驗證再來時不用帶
    confirmation_token: str | None = Field(default=None, pattern=r"^ctoken_\w{1,100}$")


class StripePayResult(BaseModel):
    # paid：付好了；declined：卡被拒絕，可以換一張；action：要顧客做 3D 驗證；
    # card：還沒有卡（例如 3D 驗證沒過）；closed：這筆不能再付了（過期、訂單取消）
    result: Literal["paid", "declined", "action", "card", "closed"]
    client_secret: str | None = None  # 只有 action 才有


class CallbackPayload(BaseModel):
    # 金流商通知我們的內容。真實金流商的欄位名稱會不一樣，接的時候照它的文件改就好
    trade_no: str = Field(min_length=1, max_length=64)  # 是哪一筆交易
    amount: int  # 金流商實際收到多少錢
    success: bool  # 成功還是失敗
