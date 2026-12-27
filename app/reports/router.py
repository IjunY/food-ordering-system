from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Query

from app.auth.dependencies import DbSession, StaffUser
from app.reports import service
from app.reports.schemas import ReportRange, ReportRead

router = APIRouter(tags=["reports"])


@router.get("/vendors/me/report", response_model=ReportRead)
def get_my_report(
    session: DbSession,
    staff: StaffUser,
    range_: Annotated[ReportRange, Query(alias="range")] = ReportRange.TODAY,
) -> ReportRead:
    """The staff's own vendor: orders, revenue, waiting time and best sellers."""
    return service.own_report(session, staff, range_, datetime.now(UTC))
