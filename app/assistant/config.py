from functools import lru_cache
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class AssistantSettings(BaseSettings):
    """The ordering assistant's settings (ASSISTANT_... in .env)."""

    model_config = SettingsConfigDict(
        env_file=".env", env_prefix="ASSISTANT_", extra="ignore"
    )

    # auto: whatever api_key is for (Gemini or Claude); without a key there is no
    #   assistant, and the AI tab says that it is not connected yet.
    # gemini_api, claude_api: answers come from there, paid for with api_key. Works
    #   everywhere, also in Docker and on a server.
    # claude_cli: answers come from the `claude` command on this computer, with its own
    #   sign-in. Only for trying the assistant locally by the person signed in there.
    # off: no assistant, even with a key.
    provider: Literal["auto", "gemini_api", "claude_api", "claude_cli", "off"] = "auto"
    api_key: SecretStr = SecretStr("")
    model: str = ""  # empty: the usual one of the provider (llm.py)
    # How many messages one account may send per hour, since each one costs money
    hourly_limit: int = 60
    # How long one answer may take before the customer gets an error instead
    timeout_seconds: float = 45.0


@lru_cache
def get_assistant_settings() -> AssistantSettings:
    return AssistantSettings()
