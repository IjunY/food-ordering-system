# 目前有哪些金流商可以用，以及「這種付款方式歸哪一家管」。
#
# 付款和退款都從這裡找金流商：訂單是用 LINE Pay 付的，就一定要向 LINE Pay 退款。

from dataclasses import dataclass

from app.payments.ecpay import EcpayProvider
from app.payments.provider import (
    LinePayProvider,
    MockProvider,
    PaymentProvider,
    PaymentProviderError,
)
from app.payments.states import STRIPE_METHODS, PaymentMethod
from app.payments.stripe import StripeProvider


@dataclass(frozen=True)
class PaymentProviders:
    mock: MockProvider
    # .env 沒有填它的金鑰就是 None
    linepay: LinePayProvider | None
    ecpay: EcpayProvider | None
    stripe: StripeProvider | None = None

    def for_method(self, method: PaymentMethod) -> PaymentProvider:
        """這種付款方式的金流商。刻意不看它現在有沒有開放給顧客選：
        關掉一種付款方式之後，以前用它付的訂單還是要能退款。"""
        provider: PaymentProvider | None
        if method is PaymentMethod.MOCK:
            provider = self.mock
        elif method is PaymentMethod.LINE_PAY:
            provider = self.linepay
        elif method in STRIPE_METHODS:
            provider = self.stripe
        else:
            provider = self.ecpay
        if provider is None:
            raise PaymentProviderError(f"{method} has no keys in .env")
        return provider
