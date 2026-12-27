import json
import logging
from collections.abc import Iterator
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends
from fastapi.responses import StreamingResponse

from app.assistant import service
from app.assistant.config import AssistantSettings, get_assistant_settings
from app.assistant.limits import LimitsChat
from app.assistant.llm import ClaudeCli, LanguageModel, ModelError, get_model
from app.assistant.schemas import AssistantConfig, ChatRequest
from app.auth.dependencies import DbSession, require_roles
from app.auth.models import User
from app.auth.states import UserRole
from app.core.errors import NotFoundError
from app.payments.config import PaymentSettings, get_payment_settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/assistant", tags=["assistant"])

SettingsDep = Annotated[AssistantSettings, Depends(get_assistant_settings)]
PaymentsDep = Annotated[PaymentSettings, Depends(get_payment_settings)]
Customer = Annotated[User, Depends(require_roles(UserRole.CUSTOMER))]


def get_language_model(settings: SettingsDep) -> LanguageModel:
    try:
        model = get_model(settings)
    except ModelError as exc:
        logger.warning("No assistant: %s", exc)
        model = None
    if model is None:
        raise NotFoundError("The assistant is turned off")
    return model


ModelDep = Annotated[LanguageModel, Depends(get_language_model)]


@router.get("/config", response_model=AssistantConfig)
def assistant_config(
    settings: SettingsDep, session: DbSession, later: BackgroundTasks
) -> AssistantConfig:
    """The frontend asks this when the AI tab is opened: whether there is an assistant."""
    try:
        model = get_model(settings)
    except ModelError as exc:
        logger.warning("No assistant: %s", exc)
        model = None
    if isinstance(model, ClaudeCli):
        # Somebody is about to ask something
        later.add_task(model.warm_up, service.load_menu(session))
    return AssistantConfig(enabled=model is not None)


@router.post("/chat", dependencies=[LimitsChat])
def chat(
    data: ChatRequest,
    user: Customer,
    session: DbSession,
    model: ModelDep,
    payments: PaymentsDep,
) -> StreamingResponse:
    """Answers the last message: one JSON object per line (see service.answer)."""
    # Read now: the session is closed before the answer starts going out
    heard = (*data.guesses, *data.also)
    facts = service.load_facts(session, user, payments.methods, data.messages, heard)

    def lines() -> Iterator[str]:
        try:
            for event in service.answer(model, data, facts):
                yield json.dumps(event, ensure_ascii=False) + "\n"
        finally:  # also when the customer said something else and did not wait
            if isinstance(model, ClaudeCli):
                model.warm_up()

    return StreamingResponse(
        lines(),
        media_type="application/x-ndjson",
        # nginx would otherwise hold the answer back until it is complete
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )
