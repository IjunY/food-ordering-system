# 付款模組自己的設定。
# 放在 payments 裡而不是 core/config.py，是為了不去改別人負責的檔案。

# lru_cache：函式第一次被呼叫時算出結果，之後直接回傳同一個結果（只讀一次 .env）
from functools import lru_cache
from typing import Self

# Field 用來替欄位加上限制；SecretStr 會把值藏起來，印出來只會看到 '**********'
from pydantic import Field, SecretStr, model_validator

# BaseSettings 會自動從環境變數和 .env 檔讀值
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.payments.states import ECPAY_METHODS, STRIPE_METHODS, PaymentMethod

# 每家金流商提供哪些付款方式（付款頁照這個順序顯示）
METHODS_BY_PROVIDER: dict[str, tuple[PaymentMethod, ...]] = {
    "mock": (PaymentMethod.MOCK,),
    "linepay": (PaymentMethod.LINE_PAY,),
    "ecpay": ECPAY_METHODS,
    "stripe": STRIPE_METHODS,
}


class PaymentSettings(BaseSettings):
    # env_prefix="PAYMENT_"：欄位 webhook_secret 會去讀環境變數 PAYMENT_WEBHOOK_SECRET
    # extra="ignore"：.env 裡其他不相關的變數（例如 DATABASE_URL）直接忽略
    model_config = SettingsConfigDict(
        env_file=".env", env_prefix="PAYMENT_", extra="ignore"
    )

    # 和金流商共用的密鑰，用來驗證通知是不是偽造的。
    # 刻意不給預設值：沒有設定的話程式會直接報錯，避免用一把大家都知道的密鑰上線。
    # min_length=32：太短的密鑰容易被猜到（跟 core/config.py 的 jwt_secret 同樣標準）
    webhook_secret: SecretStr = Field(min_length=32)

    # 付款期限（分鐘）。gt=0 表示一定要大於 0
    expire_minutes: int = Field(default=15, gt=0)

    # 用哪個金流商：mock（自己網站上的假付款頁）、linepay（LINE Pay）、
    # ecpay（綠界：信用卡和 Apple Pay）、stripe（信用卡和 Apple Pay，不跳轉）。真的金流商可以同時開，用逗號隔開：linepay,ecpay
    provider: str = "mock"

    # LINE Pay 的商店資料（provider=linepay 時一定要有）。
    # 到 https://pay.line.me/tw/developers/techsupport/sandbox/creation 申請 sandbox，會寄來 Channel ID 和 Channel Secret
    linepay_channel_id: str = ""
    linepay_channel_secret: SecretStr = SecretStr("")
    # 預設是 sandbox（測試環境，不會真的扣款）；正式上線才改成 https://api-pay.line.me
    linepay_api_url: str = "https://sandbox-api-pay.line.me"

    # 綠界的特店資料（provider 有 ecpay 時一定要有）。測試環境的在 .env.example，是綠界公開給大家用的
    ecpay_merchant_id: str = ""
    ecpay_hash_key: SecretStr = SecretStr("")
    ecpay_hash_iv: SecretStr = SecretStr("")
    # 預設是測試環境（不會真的扣款）；正式上線才改成 https://payment.ecpay.com.tw
    ecpay_api_url: str = "https://payment-stage.ecpay.com.tw"

    # Stripe 的測試金鑰（provider 有 stripe 時一定要有）。publishable 會給瀏覽器，secret 絕對不行
    stripe_publishable_key: str = ""
    stripe_secret_key: SecretStr = SecretStr("")

    @property
    def providers(self) -> list[str]:
        return [name.strip() for name in self.provider.split(",") if name.strip()]

    @property
    def methods(self) -> list[PaymentMethod]:
        """顧客現在可以選的線上付款方式。"""
        return [m for name in self.providers for m in METHODS_BY_PROVIDER[name]]

    @model_validator(mode="after")
    def known_providers(self) -> Self:
        names = self.providers
        if not names or len(set(names)) != len(names):
            raise ValueError("PAYMENT_PROVIDER needs each provider once")
        if unknown := set(names) - set(METHODS_BY_PROVIDER):
            raise ValueError(f"Unknown PAYMENT_PROVIDER: {', '.join(sorted(unknown))}")
        # 假付款頁誰都能按「付款成功」，不能和真的金流商一起開
        if "mock" in names and len(names) > 1:
            raise ValueError("PAYMENT_PROVIDER=mock cannot be combined with others")
        return self

    @model_validator(mode="after")
    def ecpay_needs_keys(self) -> Self:
        if "ecpay" in self.providers and not (
            self.ecpay_merchant_id
            and self.ecpay_hash_key.get_secret_value()
            and self.ecpay_hash_iv.get_secret_value()
        ):
            raise ValueError(
                "PAYMENT_PROVIDER=ecpay needs PAYMENT_ECPAY_MERCHANT_ID, "
                "PAYMENT_ECPAY_HASH_KEY and PAYMENT_ECPAY_HASH_IV in .env"
            )
        return self

    @model_validator(mode="after")
    def stripe_needs_test_keys(self) -> Self:
        public, secret = (
            self.stripe_publishable_key,
            self.stripe_secret_key.get_secret_value(),
        )
        if "stripe" in self.providers and not (public and secret):
            raise ValueError(
                "PAYMENT_PROVIDER=stripe needs PAYMENT_STRIPE_PUBLISHABLE_KEY and "
                "PAYMENT_STRIPE_SECRET_KEY in .env"
            )
        # 這個專案只做示範：放了正式金鑰就不啟動，免得真的扣到別人的錢。
        # 也擋住兩把填反（secret 會被送到瀏覽器）。訊息裡不能出現金鑰
        if (public and not public.startswith("pk_test_")) or (
            secret and not secret.startswith("sk_test_")
        ):
            raise ValueError(
                "Only Stripe test keys are allowed: PAYMENT_STRIPE_PUBLISHABLE_KEY "
                "starts with pk_test_ and PAYMENT_STRIPE_SECRET_KEY with sk_test_"
            )
        return self

    @model_validator(mode="after")
    def linepay_needs_keys(self) -> Self:
        if "linepay" in self.providers and not (
            self.linepay_channel_id and self.linepay_channel_secret.get_secret_value()
        ):
            raise ValueError(
                "PAYMENT_PROVIDER=linepay needs PAYMENT_LINEPAY_CHANNEL_ID and "
                "PAYMENT_LINEPAY_CHANNEL_SECRET in .env"
            )
        return self


@lru_cache
def get_payment_settings() -> PaymentSettings:
    # pydantic 會在建立物件時自動讀環境變數，所以這裡不用傳參數
    return PaymentSettings()  # pyright: ignore[reportCallIssue]
