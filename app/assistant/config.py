from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class AssistantSettings(BaseSettings):
    """The ordering assistant's settings (ASSISTANT_... in .env)."""

    model_config = SettingsConfigDict(
        env_file=".env", env_prefix="ASSISTANT_", extra="ignore"
    )

    # off: no assistant, the AI tab says that it is not connected yet.
    # claude_cli: answers come from the `claude` command on this computer, with its own
    #   sign-in. Only for trying the assistant locally by the person signed in there; a
    #   server for other people needs a provider that uses an API key (see llm.py).
    provider: Literal["off", "claude_cli"] = "off"
    model: str = "sonnet"
    # How long one answer may take before the customer gets an error instead
    timeout_seconds: float = 45.0


@lru_cache
def get_assistant_settings() -> AssistantSettings:
    return AssistantSettings()
