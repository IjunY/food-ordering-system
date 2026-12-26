from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Request, status

from app.auth import service
from app.auth.dependencies import DbSession, SafeSession, SignedInUser
from app.auth.emails import password_reset_email, signup_code_email
from app.auth.limits import LimitsEmails, LimitsLogin
from app.auth.models import User
from app.auth.schemas import (
    EmailCodeRequest,
    PasswordChange,
    PasswordResetConfirm,
    PasswordResetRequest,
    TokenResponse,
    UserLogin,
    UserRead,
    UserSignUp,
)
from app.auth.security import create_access_token, run_password_check
from app.core.db import run_with_db
from app.mail.sender import Mailer, get_mailer, send_quietly

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post(
    "/register/send-code",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[LimitsEmails],
)
def send_signup_code(
    data: EmailCodeRequest,
    session: DbSession,
    background: BackgroundTasks,
    mailer: Annotated[Mailer, Depends(get_mailer)],
) -> None:
    """Step 1 of signing up: emails a 6-digit code to this address.

    409 if the address already has an account; 429 if a code went out less than a
    minute ago, or after too many emails from one address (then with Retry-After). The email goes out after the response.
    """
    code = service.send_signup_code(session, data.email)
    minutes = int(service.CODE_VALID_FOR.total_seconds() // 60)
    background.add_task(
        send_quietly, mailer, signup_code_email(data.email.lower(), code, minutes)
    )


@router.post("/register", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def register(data: UserSignUp, session: DbSession) -> User:
    """Step 2: creates the account, with the code from the email (email_code)."""
    return service.sign_up(session, data)


@router.post("/login", response_model=TokenResponse, dependencies=[LimitsLogin])
async def login(data: UserLogin, request: Request) -> TokenResponse:
    """429 after too many wrong passwords, with the seconds to wait in Retry-After."""
    found = await run_with_db(
        request, lambda session: service.find_account(session, data.student_id)
    )
    # The database is free for others again. If the password changes right now, the
    # token below is already out of date (token_version), so it does not work.
    user = await run_password_check(
        request, lambda: service.check_login(found, data.password)
    )
    return _token_response(user, request)


# SignedInUser, not CurrentUser: both stay usable while a password change is due
@router.get("/me", response_model=UserRead)
def me(user: SignedInUser) -> User:
    return user


@router.post("/change-password", response_model=TokenResponse)
def change_password(
    data: PasswordChange, request: Request, session: SafeSession, user: SignedInUser
) -> TokenResponse:
    """Every token issued before this stops working; use the one returned here.

    An account created by an admin (must_choose_username) also sends
    new_student_id here, the first time, to pick its own login ID.
    """
    user = service.change_password(
        session, user, data.current_password, data.new_password, data.new_student_id
    )
    return _token_response(user, request)


@router.post(
    "/forgot-password",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[LimitsEmails],
)
def forgot_password(
    data: PasswordResetRequest,
    request: Request,
    session: DbSession,
    background: BackgroundTasks,
    mailer: Annotated[Mailer, Depends(get_mailer)],
) -> None:
    """Emails a reset link to the account with this login ID or email.

    The answer is the same whether or not the account exists, and the email goes
    out after the response, so neither the reply nor its timing gives that away.
    """
    settings = request.app.state.app_settings
    minutes = settings.password_reset_minutes
    found = service.request_password_reset(
        session, data.account, timedelta(minutes=minutes)
    )
    if found is not None:
        user, token = found
        link = f"{settings.app_url.rstrip('/')}/#reset-{token}"
        background.add_task(
            send_quietly, mailer, password_reset_email(user, link, minutes)
        )


@router.post("/reset-password", response_model=TokenResponse)
def reset_password(
    data: PasswordResetConfirm, request: Request, session: SafeSession
) -> TokenResponse:
    """Sets the new password from an emailed link and signs the user in."""
    user = service.reset_password(session, data.token, data.new_password)
    return _token_response(user, request)


def _token_response(user: User, request: Request) -> TokenResponse:
    token = create_access_token(
        user.id,
        request.app.state.app_settings,
        token_version=user.token_version,
        role=user.role,
    )
    return TokenResponse(access_token=token, user=UserRead.model_validate(user))
