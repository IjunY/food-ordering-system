"""Work that has to happen without anyone asking for it: the "worker" container.

    python -m app.worker

One is enough. A second one does no harm: each skips the orders the other is working on.
"""

import logging
import signal
import threading

from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.db import get_engine, wait_for_standby
from app.orders.unpaid import cancel_unpaid
from app.payments.config import get_payment_settings
from app.payments.ecpay import EcpayProvider
from app.payments.stripe import StripeProvider

logger = logging.getLogger("app.worker")

EVERY_SECONDS = 60.0


def ecpay_provider() -> EcpayProvider | None:
    settings = get_payment_settings()
    if not settings.ecpay_merchant_id:
        return None
    return EcpayProvider(
        merchant_id=settings.ecpay_merchant_id,
        hash_key=settings.ecpay_hash_key.get_secret_value(),
        hash_iv=settings.ecpay_hash_iv.get_secret_value(),
        api_url=settings.ecpay_api_url,
        app_url=get_settings().app_url,
    )


def stripe_provider() -> StripeProvider | None:
    key = get_payment_settings().stripe_secret_key.get_secret_value()
    return StripeProvider(key) if key else None


def run_once(session_factory: sessionmaker[Session]) -> None:
    with session_factory() as session:
        # It may find out that an order was paid, or give money back
        wait_for_standby(session)
        cancelled = cancel_unpaid(session, ecpay_provider(), stripe=stripe_provider())
    if cancelled:
        logger.info("Cancelled %s unpaid order(s)", cancelled)


def run(
    session_factory: sessionmaker[Session],
    stop: threading.Event,
    every_seconds: float = EVERY_SECONDS,
) -> None:
    while not stop.is_set():
        try:
            run_once(session_factory)
        except Exception:
            # e.g. the database is restarting: say so and try again next time
            logger.exception("Could not finish; trying again in %s s", every_seconds)
        stop.wait(every_seconds)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    stop = threading.Event()
    # What `docker compose stop` sends. Without this it would wait 10 seconds and then
    # kill the worker.
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    logger.info("Worker started")
    run(sessionmaker(bind=get_engine(get_settings())), stop)


if __name__ == "__main__":
    main()
