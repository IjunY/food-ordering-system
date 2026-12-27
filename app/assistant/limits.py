"""How often one account may ask the assistant: every message costs money."""

from typing import Annotated

from fastapi import Depends, Request

from app.assistant.config import AssistantSettings, get_assistant_settings
from app.auth.dependencies import require_roles
from app.auth.models import User
from app.auth.states import UserRole
from app.core.counter import Counter
from app.core.errors import TooManyRequestsError

HOUR = 60 * 60


async def _limit_chat(
    request: Request,
    user: Annotated[User, Depends(require_roles(UserRole.CUSTOMER))],
    settings: Annotated[AssistantSettings, Depends(get_assistant_settings)],
) -> None:
    counter: Counter = request.app.state.counter
    asked, wait = await counter.add(f"assistant:{user.id}", 1, HOUR)
    if asked > settings.hourly_limit:
        raise TooManyRequestsError(
            "You have asked the assistant a lot. Wait a while and try again.",
            retry_after=max(wait, 1),
        )


LimitsChat = Depends(_limit_chat)
