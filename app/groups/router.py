from fastapi import APIRouter, status

from app.auth.dependencies import CurrentUser, DbSession
from app.groups import service
from app.groups.models import GroupOrder
from app.groups.schemas import (
    GroupCheckout,
    GroupCreate,
    GroupJoin,
    GroupLines,
    GroupRead,
    PaidBack,
)

router = APIRouter(prefix="/groups", tags=["groups"])


def _read(session: DbSession, user: CurrentUser, group: GroupOrder) -> GroupRead:
    return service.to_read(session, user, [group])[0]


@router.post("", response_model=GroupRead, status_code=status.HTTP_201_CREATED)
def create_group(data: GroupCreate, session: DbSession, user: CurrentUser) -> GroupRead:
    """Starts a group order at a vendor; share the returned code with the others."""
    return _read(session, user, service.create_group(session, user, data))


@router.get("", response_model=list[GroupRead])
def my_groups(session: DbSession, user: CurrentUser) -> list[GroupRead]:
    """Groups this account is in, newest first."""
    return service.to_read(session, user, service.list_mine(session, user))


@router.get("/{code}", response_model=GroupRead)
def get_group(code: str, session: DbSession, user: CurrentUser) -> GroupRead:
    """Anyone signed in with the code sees the vendor and the host; members see
    everyone's lines too."""
    return _read(session, user, service.get_group(session, code))


@router.post("/{code}/join", response_model=GroupRead)
def join_group(
    code: str, data: GroupJoin, session: DbSession, user: CurrentUser
) -> GroupRead:
    return _read(session, user, service.join_group(session, user, code, data.name))


@router.put("/{code}/items", response_model=GroupRead)
def set_my_items(
    code: str, data: GroupLines, session: DbSession, user: CurrentUser
) -> GroupRead:
    """Replaces what this member wants from the vendor."""
    return _read(session, user, service.set_lines(session, user, code, data))


@router.post("/{code}/leave", status_code=status.HTTP_204_NO_CONTENT)
def leave_group(code: str, session: DbSession, user: CurrentUser) -> None:
    service.leave_group(session, user, code)


@router.post("/{code}/cancel", response_model=GroupRead)
def cancel_group(code: str, session: DbSession, user: CurrentUser) -> GroupRead:
    return _read(session, user, service.cancel_group(session, user, code))


@router.post("/{code}/checkout", response_model=GroupRead)
def checkout(
    code: str, data: GroupCheckout, session: DbSession, user: CurrentUser
) -> GroupRead:
    """The host places one order with everyone's lines; it is then paid like any order
    (POST /api/payments/... or /api/orders/{id}/pay-at-pickup)."""
    return _read(session, user, service.checkout(session, user, code, data))


@router.put("/{code}/members/{user_id}/paid-back", response_model=GroupRead)
def set_paid_back(
    code: str, user_id: int, data: PaidBack, session: DbSession, user: CurrentUser
) -> GroupRead:
    """The host ticks (or unticks) that a member has paid their share back."""
    return _read(
        session,
        user,
        service.set_paid_back(session, user, code, user_id, data.paid_back),
    )
