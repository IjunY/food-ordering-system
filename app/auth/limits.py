"""Limits on wrong passwords, so they cannot be guessed by trying many.

Counted per network address, because a limit on the account alone would let anyone lock
someone else out from anywhere. One address can be many people, though: the whole campus
Wi-Fi, or everyone at all when Docker Desktop hides the real addresses. So an address
gets a high limit, and each account has a low one within its address.
"""

from collections.abc import AsyncIterator

from fastapi import Depends, Request

from app.auth.schemas import UserLogin
from app.core.counter import Counter
from app.core.errors import TooManyRequestsError, UnauthorizedError

LIMIT_SECONDS = 5 * 60
# Tries at one account from one address
ACCOUNT_TRIES = 10
# Wrong passwords from one address, all accounts together: stops trying one common
# password on every student ID, without being in the way of a lunch rush
ADDRESS_TRIES = 300
# Emails (sign-up codes, reset links) asked for from one address. Without it one person
# could make us write to thousands of strangers, until Gmail stops sending ours (about 500
# a day). High enough for a whole class signing up on the campus Wi-Fi.
EMAILS = 100
EMAILS_SECONDS = 60 * 60


def _address(request: Request) -> str:
    # Behind nginx this is the visitor's address, not nginx's (FORWARDED_ALLOW_IPS)
    return request.client.host if request.client else "unknown"


async def _limit_emails(request: Request) -> None:
    counter: Counter = request.app.state.counter
    asked, wait = await counter.add(f"emails:{_address(request)}", 1, EMAILS_SECONDS)
    if asked > EMAILS:
        raise TooManyRequestsError(
            "Too many emails were asked for from this network. Try again later.",
            retry_after=max(wait, 1),
        )


async def _limit_login(data: UserLogin, request: Request) -> AsyncIterator[None]:
    counter: Counter = request.app.state.counter
    address = _address(request)
    account_key = f"login-account:{address}:{data.student_id.strip().lower()}"
    address_key = f"login-address:{address}"

    # Counted before the password is checked, so many tries sent at once cannot all
    # get in before the first one is counted
    tries, account_wait = await counter.add(account_key, 1, LIMIT_SECONDS)
    wrong, address_wait = await counter.add(address_key, 0, LIMIT_SECONDS)
    if tries > ACCOUNT_TRIES:
        raise _too_many(account_wait)
    if wrong >= ADDRESS_TRIES:
        raise _too_many(address_wait)

    try:
        yield
    except UnauthorizedError:
        await counter.add(address_key, 1, LIMIT_SECONDS)
        raise
    except Exception:
        # The password was never checked, e.g. a 503 because the server is busy
        await counter.add(account_key, -1, LIMIT_SECONDS)
        raise
    await counter.reset(account_key)


def _too_many(wait: int) -> TooManyRequestsError:
    return TooManyRequestsError(
        "Too many wrong passwords. Wait a few minutes and try again, or reset your password.",
        retry_after=max(wait, 1),
    )


# scope="function": counted before the answer is sent
LimitsLogin = Depends(_limit_login, scope="function")
LimitsEmails = Depends(_limit_emails)
