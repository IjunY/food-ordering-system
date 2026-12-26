# 付款模組自己的設定。
# 放在 payments 裡而不是 core/config.py，是為了不去改別人負責的檔案。

# lru_cache：函式第一次被呼叫時算出結果，之後直接回傳同一個結果（只讀一次 .env）
from functools import lru_cache
from typing import Self

# Field 用來替欄位加上限制；SecretStr 會把值藏起來，印出來只會看到 '**********'
from pydantic import Field, SecretStr, model_validator

# BaseSettings 會自動從環境變數和 .env 檔讀值
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.payments.states import STRIPE_METHODS, PaymentMethod

# 每家金流商提供哪些付款方式（付款頁照這個順序顯示）
METHODS_BY_PROVIDER: dict[str, tuple[PaymentMethod, ...]] = {
    "mock": (PaymentMethod.MOCK,),
    "linepay": (PaymentMethod.LINE_PAY,),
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
    # stripe（信用卡和 Apple Pay，不跳轉）。真的金流商可以同時開，用逗號隔開：linepay,stripe
    provider: str = "mock"
    # 正式環境（APP_ENV=prod）也開放假付款頁，只給示範用：誰都可以按「付款成功」，不用付錢
    mock_in_prod: bool = False

    # LINE Pay 的商店資料（provider=linepay 時一定要有）。
    # 到 https://pay.line.me/tw/developers/techsupport/sandbox/creation 申請 sandbox，會寄來 Channel ID 和 Channel Secret
    linepay_channel_id: str = ""
    linepay_channel_secret: SecretStr = SecretStr("")
    # 預設是 sandbox（測試環境，不會真的扣款）；正式上線才改成 https://api-pay.line.me
    linepay_api_url: str = "https://sandbox-api-pay.line.me"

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

    def mock_allowed(self, app_env: str) -> bool:
        """假付款頁現在能不能用。正式環境預設不行，免得忘了設定金流，大家都不用付錢。"""
        return "mock" in self.providers and (app_env != "prod" or self.mock_in_prod)

    def check_for(self, app_env: str) -> None:
        """啟動時就檢查（app/main.py），不要等到第一個人付款才發現付不了。"""
        if "mock" in self.providers and not self.mock_allowed(app_env):
            raise ValueError(
                "APP_ENV=prod needs PAYMENT_PROVIDER=linepay,stripe (or one of them). "
                "To use the pretend payment page on a public site, for a demo, "
                "set PAYMENT_MOCK_IN_PROD=true"
            )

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
