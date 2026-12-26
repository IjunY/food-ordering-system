from functools import lru_cache
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class AssistantSettings(BaseSettings):
    """The ordering assistant's settings (ASSISTANT_... in .env)."""

    model_config = SettingsConfigDict(
        env_file=".env", env_prefix="ASSISTANT_", extra="ignore"
    )

    # off: no assistant, the AI tab says that it is not connected yet.
    # claude_api: answers come from the Claude API, paid for with api_key. Works
    #   everywhere, so this is the one for Docker and for a server.
    # claude_cli: answers come from the `claude` command on this computer, with its own
    #   sign-in. Only for trying the assistant locally by the person signed in there.
    provider: Literal["off", "claude_api", "claude_cli"] = "off"
    api_key: SecretStr = SecretStr("")
    model: str = "claude-sonnet-5-6"
    # How many messages one account may send per hour, since each one costs money
    hourly_limit: int = 60
    # How long one answer may take before the customer gets an error instead
    timeout_seconds: float = 45.0


@lru_cache
def get_assistant_settings() -> AssistantSettings:
    return AssistantSettings()
