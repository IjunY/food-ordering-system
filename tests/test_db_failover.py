"""What the app does so that losing the primary database costs as little as possible.

The failover itself (db/, docker-compose.yml) needs the real containers: see "The database
and its standbys" in README.md for how to try it.
"""

from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.db import DB_CONNECTIONS, get_database_url, wait_for_standby
from app.main import create_app

WAIT = "SET LOCAL synchronous_commit = on"
PASSWORD = "correct-horse-battery"  # what auth_headers gives every account


@pytest.fixture
def statements(client: TestClient) -> Iterator[list[str]]:
    """Every SQL statement the app sends."""
    connection = client.app.state.session_factory.kw["bind"]  # type: ignore[attr-defined]
    seen: list[str] = []

    def note(_conn: object, _cursor: object, statement: str, *_: object) -> None:
        seen.append(statement)

    event.listen(connection, "before_cursor_execute", note)
    yield seen
    event.remove(connection, "before_cursor_execute", note)


def test_waiting_lasts_for_the_session_but_not_the_connection(
    settings: Settings,
) -> None:
    # One connection, with the setting the real databases have (db/patroni.yml)
    engine = create_engine(
        get_database_url(settings),
        pool_size=1,
        max_overflow=0,
        connect_args={"options": "-c synchronous_commit=local"},
    )

    def setting(session: Session) -> str:
        return str(session.scalar(text("SHOW synchronous_commit")))

    try:
        with Session(engine) as session:
            assert setting(session) == "local"
            wait_for_standby(session)  # in the middle of a transaction
            assert setting(session) == "on"
            session.commit()
            assert setting(session) == "on"  # and in the next ones
        with Session(engine) as session:
            assert setting(session) == "local"  # the next request's session
    finally:
        engine.dispose()


def test_a_new_password_waits_for_a_standby(
    client: TestClient,
    auth_headers: Callable[..., dict[str, str]],
    statements: list[str],
) -> None:
    headers = auth_headers()
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    assert WAIT not in statements  # ordinary requests do not wait
    response = client.post(
        "/api/auth/change-password",
        json={"current_password": PASSWORD, "new_password": "another-horse-battery"},
        headers=headers,
    )
    assert response.status_code == 200
    changed = next(i for i, s in enumerate(statements) if s.startswith("UPDATE users"))
    assert WAIT in statements[:changed]


def test_payments_wait_for_a_standby(
    client: TestClient,
    auth_headers: Callable[..., dict[str, str]],
    statements: list[str],
) -> None:
    response = client.get("/api/payments/999999999", headers=auth_headers())
    assert response.status_code == 404
    assert WAIT in statements


def test_no_database_is_a_503(settings: Settings, tmp_path: Path) -> None:
    app = create_app(
        settings.model_copy(
            update={"database_url": SecretStr("postgresql://u:p@localhost:1/none")}
        )
    )
    response = TestClient(app).get("/api/vendors")
    assert response.status_code == 503
    assert response.json() == {"detail": "The server is busy. Please try again."}


def test_several_databases_can_be_listed(settings: Settings) -> None:
    # As in docker-compose.yml: the driver tries each until one accepts changes
    url = get_database_url(
        settings.model_copy(
            update={
                "database_url": SecretStr(
                    "postgresql://u:p@/meal?host=db:5432&host=db2:5432&host=db3:5432"
                    "&target_session_attrs=read-write"
                )
            }
        )
    )
    _, options = create_engine(url).dialect.create_connect_args(url)
    assert options["host"] == "db,db2,db3"
    assert options["port"] == "5432,5432,5432"
    assert options["target_session_attrs"] == "read-write"


def test_the_copies_fit_in_the_database(settings: Settings) -> None:
    root = Path(__file__).resolve().parents[1]
    assert "replicas: ${APP_COPIES:-6}" in (root / "docker-compose.yml").read_text()
    assert "max_connections: 100" in (root / "db" / "patroni.yml").read_text()
    assert 6 * DB_CONNECTIONS <= 90  # the rest: Patroni, migrations, people looking
