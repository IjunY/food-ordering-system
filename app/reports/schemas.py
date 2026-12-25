from enum import StrEnum

from pydantic import BaseModel


class ReportRange(StrEnum):
    TODAY = "today"
    WEEK = "week"  # the last 7 days, today included
    MONTH = "month"  # the last 30 days, today included


class PeriodRead(BaseModel):
    order_count: int  # cancelled ones left out, also from the two below
    revenue: int
    # From ordering until ready, booked pickups left out. None: no order to tell from
    avg_wait_minutes: float | None
    cancelled_count: int


class SlotRead(BaseModel):
    slot: str  # when the half hour starts, "11:30"
    count: int


class TopItemRead(BaseModel):
    item_id: int
    item_name: dict[str, str]
    quantity: int
    revenue: int


class ReportRead(BaseModel):
    current: PeriodRead
    # The same stretch of time before that, up to the same time of day. For "today"
    # that is the same weekday last week.
    previous: PeriodRead
    orders_by_slot: list[SlotRead]
    top_items: list[TopItemRead]
