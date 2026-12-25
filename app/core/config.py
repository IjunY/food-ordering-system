from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: Literal["dev", "test", "loadtest", "prod"] = "dev"
    database_url: SecretStr  # Comes from explicit settings in test environment or .env during real deployment

    # Where the menu is cached (app/core/cache.py) and wrong passwords are counted
    # (app/auth/limits.py). Without it the app works, but reads the menu from the
    # database every time and does not limit wrong passwords.
    redis_url: SecretStr | None = None

    # Signs the login tokens (HS256). No default on purpose: a guessable secret lets anyone forge a login.
    jwt_secret: SecretStr = Field(min_length=32)
    # How long a login lasts. A student's is renewed whenever they use the app, so only
    # someone away for this long has to sign in again (app/auth/dependencies.py). Staff and
    # admins sign in every day: stalls may share a tablet, and these accounts can do more.
    student_login_minutes: int = Field(default=60 * 24 * 7, gt=0)
    staff_login_minutes: int = Field(default=60 * 24, gt=0)

    # Where uploaded photos are saved (served at /uploads/...). Relative paths are
    # relative to the folder the app is started from; in Docker this is a volume.
    upload_dir: Path = Path("uploads")

    # The address people open the app at. Links in emails (password reset) point
    # here; it is not taken from the request, so a forged Host header cannot send
    # a reset link to someone else's site. For a demo over the local network, set
    # it to that address, e.g. http://192.168.1.23:8000
    app_url: str = "http://localhost:8000"
    # How long a password reset link works
    password_reset_minutes: int = Field(default=30, gt=0)


@lru_cache
def get_settings() -> Settings:
    return Settings()  # pyright: ignore[reportCallIssue]
