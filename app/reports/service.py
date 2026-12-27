from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.auth.models import User
from app.core.errors import NotFoundError
from app.orders.pickup import TAIWAN
from app.reports import repo
from app.reports.repo import Period
from app.reports.schemas import (
    PeriodRead,
    ReportRange,
    ReportRead,
    SlotRead,
    TopItemRead,
)

_DAYS = {ReportRange.TODAY: 1, ReportRange.WEEK: 7, ReportRange.MONTH: 30}
TOP_ITEMS = 5
# Shown while there are no orders: 11:00 to 13:30
_LUNCH = (22, 27)


def periods(range_: ReportRange, now: datetime) -> tuple[Period, Period]:
    """The time a report covers, and the time it is compared with."""
    days = _DAYS[range_]
    start_of_today = now.astimezone(TAIWAN).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    start = start_of_today - timedelta(days=days - 1)
    # Today against yesterday would compare a Monday with a Sunday
    back = timedelta(days=max(days, 7))
    return Period(start, now), Period(start - back, now - back)


def _read_period(session: Session, vendor_id: int, period: Period) -> PeriodRead:
    numbers = repo.order_numbers(session, vendor_id, period)
    wait = numbers.avg_wait_seconds
    return PeriodRead(
        order_count=numbers.placed - numbers.cancelled,
        revenue=repo.revenue(session, vendor_id, period),
        avg_wait_minutes=None if wait is None else round(wait / 60, 1),
        cancelled_count=numbers.cancelled,
    )


def _slots(counts: dict[int, int]) -> list[SlotRead]:
    """Every half hour from the first with an order to the last, empty ones included."""
    first, last = (min(counts), max(counts)) if counts else _LUNCH
    return [
        SlotRead(slot=f"{k // 2:02}:{k % 2 * 30:02}", count=counts.get(k, 0))
        for k in range(first, last + 1)
    ]


def own_report(
    session: Session, staff: User, range_: ReportRange, now: datetime
) -> ReportRead:
    if staff.vendor_id is None:
        raise NotFoundError("This account has not registered a vendor yet")
    vendor_id = staff.vendor_id
    current, previous = periods(range_, now)
    return ReportRead(
        current=_read_period(session, vendor_id, current),
        previous=_read_period(session, vendor_id, previous),
        orders_by_slot=_slots(repo.orders_by_half_hour(session, vendor_id, current)),
        top_items=[
            TopItemRead(
                item_id=item.id,
                item_name=item.item_name,
                quantity=quantity,
                revenue=revenue,
            )
            for item, quantity, revenue in repo.top_items(
                session, vendor_id, current, TOP_ITEMS
            )
        ],
    )
