import os
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy.orm import sessionmaker

from app.auth.schemas import UserRegister
from app.auth.security import create_access_token
from app.auth.service import register_user
from app.auth.states import UserRole
from app.core.config import Settings
from app.main import create_app
from app.menu.models import Vendor
from app.menu.schemas import VendorCreate
from app.payments.config import PaymentSettings, get_payment_settings

# Same database the migrations ran on: CI sets DATABASE_URL, locally it is the
# docker-compose one. Run `uv run alembic upgrade head` first so the tables exist.
TEST_DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://meal:change-me@localhost:5433/meal"
)


# Initiating fake test settings
@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        database_url=SecretStr(TEST_DATABASE_URL),
        jwt_secret=SecretStr("test-only-secret-not-used-anywhere-else-0123456789"),
        app_env="test",
        redis_url=None,  # no menu cache, except in tests/test_menu_cache.py
        upload_dir=tmp_path / "uploads",  # uploaded test photos go to a temp folder
        _env_file=None,  # pyright: ignore[reportCallIssue]
    )


# Starting the fastapi test client
@pytest.fixture
def client(settings: Settings) -> Iterator[TestClient]:
    app = create_app(settings=settings)
    # Payments never read .env in tests (CI has none): the mock provider with a fixed
    # secret. Cancelling an order needs it, for refunds. Payment tests override it again.
    app.dependency_overrides[get_payment_settings] = lambda: PaymentSettings(
        webhook_secret=SecretStr("test-only-webhook-secret-0123456789abcdef"),
        provider="mock",
        _env_file=None,  # pyright: ignore[reportCallIssue]
    )
    engine = app.state.session_factory.kw["bind"]

    # Cleanup: everything a test writes happens inside one outer transaction that is
    # rolled back at the end, so tests never leave rows behind (even after a commit).
    with engine.connect() as connection:
        transaction = connection.begin()
        app.state.session_factory = sessionmaker(
            bind=connection,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        )
        with TestClient(app) as test_client:
            # Give the test_client to the test, comes back after the test
            yield test_client
        transaction.rollback()
    engine.dispose()


# Creates an account with the given role and returns the headers that sign it in.
# Registration only makes customers, so staff/admin accounts are created here directly.
@pytest.fixture
def auth_headers(
    client: TestClient, settings: Settings
) -> Callable[..., dict[str, str]]:
    def make(
        student_id: str = "990000001",
        role: UserRole = UserRole.CUSTOMER,
        vendor_id: int | None = None,  # for staff: the vendor the account manages
    ) -> dict[str, str]:
        with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
            user = register_user(
                session,
                UserRegister(
                    student_id=student_id,
                    email=f"{student_id}@example.com",
                    phone_number="0912345678",
                    password="correct-horse-battery",
                ),
                role=role,
            )
            if vendor_id is not None:
                user.vendor_id = vendor_id
                session.commit()
        token = create_access_token(
            user.id, settings, token_version=user.token_version, role=role
        )
        return {"Authorization": f"Bearer {token}"}

    return make


# Creates a vendor and returns its id. Inserted directly (like the seed script) so a
# test can set up vendors without first making a staff account for each one.
@pytest.fixture
def make_vendor(client: TestClient) -> Callable[..., int]:
    def make(name_en: str, name_zh: str | None = None, **fields: object) -> int:
        with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
            vendor = Vendor(
                **VendorCreate(
                    name_zh=name_zh or name_en, name_en=name_en, **fields
                ).model_dump()
            )
            session.add(vendor)
            session.commit()
            return vendor.id

    return make
