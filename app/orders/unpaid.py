"""Cancels the orders whose customer left without paying. app/worker.py does it every
minute.

Not in service.py, because app/payments imports that one and this file needs payments.
"""

import logging
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.orders import repo
from app.orders.states import OrderStatus
from app.payments import repo as payments_repo
from app.payments import service as payments_service
from app.payments.ecpay import EcpayProvider
from app.payments.provider import PaymentProviderError
from app.payments.stripe import StripeProvider

logger = logging.getLogger(__name__)

# How long an order waits to be paid, counted from the last try. Longer than the app
# sends the same Idempotency-Key for (10 minutes, cart.orderKey in store.js), and than a
# payment page stays open (PAYMENT_EXPIRE_MINUTES, 15).
UNPAID_FOR = timedelta(minutes=20)


def cancel_unpaid(
    session: Session,
    ecpay: EcpayProvider | None = None,
    now: datetime | None = None,
    batch: int = 100,
    stripe: StripeProvider | None = None,
) -> int:
    """Cancels the unpaid orders and says how many. They never reach the vendor's board,
    but do count as orders waiting there."""
    now = now or datetime.now(UTC)
    cutoff = now - UNPAID_FOR
    cancelled = last_id = 0
    while ids := repo.unpaid_ids(session, cutoff, now, after=last_id, limit=batch):
        last_id = ids[-1]
        unsure = _ask_ecpay(session, ecpay, ids) if ecpay else set()
        if stripe:
            unsure |= _ask_stripe(session, stripe, ids)
        sure = [order_id for order_id in ids if order_id not in unsure]
        orders = repo.lock_unpaid(session, cutoff, now, sure)
        for order in orders:
            order.status = OrderStatus.CANCELLED  # nothing was paid: no refund
        session.commit()
        cancelled += len(orders)
    return cancelled


def _ask_ecpay(
    session: Session, ecpay: EcpayProvider, order_ids: Sequence[int]
) -> set[int]:
    """ECPay takes the money before we hear about it. Someone who paid and then closed the
    browser may have an order that only looks unpaid, so ask ECPay before cancelling it.

    Returns the orders it could not find out about. They stay until the next round.
    """
    unanswered = payments_repo.unanswered_ecpay(session, order_ids)
    session.commit()  # nothing stays open in the database while ECPay answers
    unsure = set()
    for order_id, trade_no in unanswered:
        try:
            payments_service.ask_ecpay(session, ecpay, trade_no)
        except (PaymentProviderError, AppError) as exc:
            session.rollback()
            logger.warning("Order %s stays, ECPay did not say: %s", order_id, exc)
            unsure.add(order_id)
    return unsure


def _ask_stripe(
    session: Session, stripe: StripeProvider, order_ids: Sequence[int]
) -> set[int]:
    """The same for Stripe. We charge the card ourselves, so this only finds money when
    Stripe's answer to that got lost. Payments nobody finished are closed there too."""
    unanswered = payments_repo.unanswered_stripe(session, order_ids)
    session.commit()
    unsure = set()
    for order_id, trade_no in unanswered:
        try:
            payments_service.ask_stripe(session, stripe, trade_no)
        except (PaymentProviderError, AppError) as exc:
            session.rollback()
            logger.warning("Order %s stays, Stripe did not say: %s", order_id, exc)
            unsure.add(order_id)
    return unsure
