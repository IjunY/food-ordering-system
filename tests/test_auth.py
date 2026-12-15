from fastapi import Request
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient
from pydantic import SecretStr
from signup import sign_up
from sqlalchemy import select

from app.auth.dependencies import get_signed_in_user
from app.auth.models import User
from app.auth.security import create_access_token
from app.auth.states import UserRole
from app.core.config import Settings

ALICE = {
    "student_id": "990000001",
    "email": "alice@example.com",
    "phone_number": "0912345678",
    "password": "correct-horse-battery",
}


def register(client: TestClient, **overrides: str) -> dict:
    response = sign_up(client, {**ALICE, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


def login(client: TestClient, student_id: str, password: str) -> str:
    response = client.post(
        "/api/auth/login", json={"student_id": student_id, "password": password}
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


# ---------- register ----------
def test_register_creates_a_customer(client: TestClient) -> None:
    user = register(client)

    assert user["student_id"] == ALICE["student_id"]
    assert user["email"] == ALICE["email"]
    assert user["phone_number"] == ALICE["phone_number"]
    assert user["role"] == "customer"
    assert "password" not in user
    assert "password_hash" not in user


def test_password_is_stored_hashed(client: TestClient) -> None:
    register(client)

    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        user = session.scalar(
            select(User).where(User.student_id == ALICE["student_id"])
        )
    assert user is not None
    assert user.password_hash != ALICE["password"]
    assert user.password_hash.startswith("$argon2")


def test_register_rejects_duplicate_student_id(client: TestClient) -> None:
    register(client)

    response = sign_up(client, {**ALICE, "email": "someone-else@example.com"})
    assert response.status_code == 409
    assert "student ID" in response.json()["detail"]


def test_register_rejects_duplicate_email_ignoring_case(client: TestClient) -> None:
    register(client)

    response = sign_up(
        client,
        {**ALICE, "student_id": "990000002", "email": "Alice@Example.com"},
    )
    assert response.status_code == 409
    assert "email" in response.json()["detail"]


def test_register_validates_input(client: TestClient) -> None:
    bad_inputs = [
        {"password": "short"},
        {"email": "not-an-email"},
        {"phone_number": "abc"},
        {"student_id": "has spaces"},
    ]
    for bad in bad_inputs:
        # Fields are checked before the code is, so any 6 digits will do here
        response = client.post(
            "/api/auth/register", json={**ALICE, "email_code": "000000", **bad}
        )
        assert response.status_code == 422, bad


# ---------- login ----------
def test_login_returns_token_and_user(client: TestClient) -> None:
    register(client)

    response = client.post(
        "/api/auth/login",
        json={"student_id": ALICE["student_id"], "password": ALICE["password"]},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["access_token"]
    assert body["user"]["student_id"] == ALICE["student_id"]


def test_login_rejects_wrong_password_and_unknown_user(client: TestClient) -> None:
    register(client)

    wrong_password = client.post(
        "/api/auth/login",
        json={"student_id": ALICE["student_id"], "password": "wrong-password"},
    )
    unknown_user = client.post(
        "/api/auth/login",
        json={"student_id": "000000000", "password": ALICE["password"]},
    )
    assert wrong_password.status_code == 401
    assert unknown_user.status_code == 401
    # Same answer for both, so it does not reveal which student IDs are registered
    assert wrong_password.json() == unknown_user.json()


# ---------- me ----------
def test_me_returns_the_signed_in_user(client: TestClient) -> None:
    register(client)
    token = login(client, ALICE["student_id"], ALICE["password"])

    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json()["student_id"] == ALICE["student_id"]


def test_me_requires_a_valid_token(client: TestClient) -> None:
    assert client.get("/api/auth/me").status_code == 401

    garbage = client.get("/api/auth/me", headers={"Authorization": "Bearer garbage"})
    assert garbage.status_code == 401


def test_me_rejects_expired_token(client: TestClient, settings: Settings) -> None:
    user = register(client)
    expired = create_access_token(
        user["id"],
        settings.model_copy(update={"access_token_expire_minutes": -1}),
        token_version=0,
    )

    response = client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {expired}"}
    )
    assert response.status_code == 401


def test_token_signed_with_another_secret_is_rejected(
    client: TestClient, settings: Settings
) -> None:
    user = register(client)
    forged = create_access_token(
        user["id"],
        settings.model_copy(
            update={"jwt_secret": SecretStr("a-different-secret-0123456789-abcdefghij")}
        ),
        token_version=0,
    )

    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"})
    assert response.status_code == 401


# ---------- the database connection during a request ----------
def test_signed_in_user_lookup_gives_its_connection_back(
    client: TestClient, settings: Settings
) -> None:
    # FastAPI runs each dependency on its own thread from a shared pool (40), and the
    # request waits for a free thread again before the endpoint runs. When this lookup
    # kept its connection (15 in the pool) through that wait, a lunch rush left every
    # thread waiting for a connection and every connection waiting for a thread: the
    # app froze until restarted (found by the lunch-rush load test).
    user = register(client)
    token = create_access_token(user["id"], settings, token_version=0)
    request = Request({"type": "http", "app": client.app})

    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        signed_in = get_signed_in_user(
            request,
            session,
            HTTPAuthorizationCredentials(scheme="Bearer", credentials=token),
        )
        assert not session.in_transaction()

        # The next dependencies read these without a new query, so they do not take a
        # connection again while they too wait for a thread
        assert signed_in.role is UserRole.CUSTOMER
        assert not signed_in.must_change_password
        assert not signed_in.must_choose_username
        assert not session.in_transaction()
