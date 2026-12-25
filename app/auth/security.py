import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Request
from starlette.concurrency import run_in_threadpool

from app.auth.states import UserRole
from app.core.config import Settings
from app.core.db import wait_for_turn

_ALGORITHM = "HS256"
_hasher = PasswordHasher()

# A student's login is renewed at most once a day, not on every request
RENEW_AFTER = timedelta(days=1)
# Where the new token is: the frontend swaps it in (frontend/js/real/api.js)
RENEWED_TOKEN_HEADER = "X-Renewed-Token"

# Sign-ins each copy of the app checks the password of at the same time. A check is slow
# on purpose: 64 MB of memory and up to 4 CPU cores for some 20 ms. Measured with 600
# sign-ins at once on 3 copies: 4 at a time took as long as 2, and orders placed
# meanwhile waited longer.
PASSWORD_CHECKS = 2

# Verified against when the account does not exist, so a wrong student ID
# takes as long as a wrong password and cannot be told apart by timing.
DUMMY_PASSWORD_HASH = _hasher.hash("not-a-real-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


async def run_password_check[T](request: Request, check: Callable[[], T]) -> T:
    """Runs check() when it is its turn: at most PASSWORD_CHECKS at the same time."""
    slots: asyncio.Semaphore = request.app.state.password_slots
    await wait_for_turn(slots)
    try:
        return await run_in_threadpool(check)
    finally:
        slots.release()


def login_lifetime(role: UserRole, settings: Settings) -> timedelta:
    if role is UserRole.CUSTOMER:
        return timedelta(minutes=settings.student_login_minutes)
    return timedelta(minutes=settings.staff_login_minutes)


@dataclass(frozen=True)
class Claims:
    """What a valid login token says."""

    user_id: int
    token_version: int
    expires_at: datetime


def create_access_token(
    user_id: int, settings: Settings, *, token_version: int, role: UserRole
) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        # must match users.token_version when the token is used
        "ver": token_version,
        "iat": now,
        "exp": now + login_lifetime(role, settings),
    }
    return jwt.encode(
        payload, settings.jwt_secret.get_secret_value(), algorithm=_ALGORITHM
    )


def is_due_for_renewal(claims: Claims, role: UserRole, settings: Settings) -> bool:
    """True when a student's token is over a day old."""
    if role is not UserRole.CUSTOMER:
        return False
    age = login_lifetime(role, settings) - (claims.expires_at - datetime.now(UTC))
    return age > RENEW_AFTER


def decode_access_token(token: str, settings: Settings) -> Claims | None:
    """What a valid token says, or None if it is bad, expired, or from before token
    versions existed."""
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret.get_secret_value(),
            algorithms=[_ALGORITHM],
            options={"require": ["sub", "exp", "ver"]},
        )
        return Claims(
            user_id=int(payload["sub"]),
            token_version=int(payload["ver"]),
            expires_at=datetime.fromtimestamp(payload["exp"], UTC),
        )
    except (jwt.InvalidTokenError, ValueError, TypeError):
        return None
