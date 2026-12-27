from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from signup import sign_up
from sqlalchemy import select

from app.auth import security
from app.auth.models import User
from app.auth.security import create_access_token, decode_access_token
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
        settings.model_copy(update={"student_login_minutes": -1}),
        token_version=0,
        role=UserRole.CUSTOMER,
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
        role=UserRole.CUSTOMER,
    )

    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"})
    assert response.status_code == 401


# ---------- staying signed in ----------
@pytest.mark.parametrize(
    ("role", "days"), [(UserRole.CUSTOMER, 7), (UserRole.STAFF, 1), (UserRole.ADMIN, 1)]
)
def test_how_long_a_login_lasts(settings: Settings, role: UserRole, days: int) -> None:
    token = create_access_token(1, settings, token_version=0, role=role)
    claims = decode_access_token(token, settings)
    assert claims is not None
    left = claims.expires_at - datetime.now(UTC)
    assert abs(left - timedelta(days=days)) < timedelta(seconds=10)


def _token_with(
    settings: Settings, user_id: int, role: UserRole, left: timedelta
) -> str:
    """A token that has this much time left."""
    minutes = int(left.total_seconds() // 60)
    return create_access_token(
        user_id,
        settings.model_copy(
            update={"student_login_minutes": minutes, "staff_login_minutes": minutes}
        ),
        token_version=0,
        role=role,
    )


def test_using_the_app_renews_a_students_login(
    client: TestClient, settings: Settings
) -> None:
    user = register(client)

    def renewed(left: timedelta) -> str | None:
        token = _token_with(settings, user["id"], UserRole.CUSTOMER, left)
        response = client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert response.status_code == 200
        return response.headers.get(security.RENEWED_TOKEN_HEADER)

    assert renewed(timedelta(days=6, hours=1)) is None  # less than a day old
    new = renewed(timedelta(hours=2))
    assert new is not None
    claims = decode_access_token(new, settings)
    assert claims is not None
    assert claims.expires_at - datetime.now(UTC) > timedelta(days=6, hours=23)
    # and the new one works
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {new}"})
    assert response.status_code == 200


def test_staff_logins_are_not_renewed(
    client: TestClient, settings: Settings, auth_headers: object
) -> None:
    auth_headers("staff0001", UserRole.STAFF)  # type: ignore[operator]
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        user = session.scalars(select(User).where(User.student_id == "staff0001")).one()
    token = _token_with(settings, user.id, UserRole.STAFF, timedelta(minutes=5))
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert security.RENEWED_TOKEN_HEADER not in response.headers


def test_a_refused_token_is_not_renewed(client: TestClient, settings: Settings) -> None:
    user = register(client)
    token = _token_with(settings, user["id"], UserRole.CUSTOMER, timedelta(hours=2))
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        session.get(User, user["id"]).token_version += 1  # e.g. the password changed
        session.commit()
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert security.RENEWED_TOKEN_HEADER not in response.headers


# ---------- capital letters in the login ID ----------
def test_capital_letters_in_the_login_id_do_not_matter(client: TestClient) -> None:
    register(client, student_id="x112062301")
    assert login(client, "X112062301", ALICE["password"])
    again = sign_up(
        client, {**ALICE, "student_id": "X112062301", "email": "bob@example.com"}
    )
    assert again.status_code == 409
    assert "student ID" in again.json()["detail"]


def test_older_accounts_that_differ_in_capitals_both_work(client: TestClient) -> None:
    register(client, student_id="x112062301")
    register(client, student_id="b112062302", email="bob@example.com")
    with client.app.state.session_factory() as session:  # type: ignore[attr-defined]
        bob = session.scalar(select(User).where(User.student_id == "b112062302"))
        bob.student_id = "X112062301"
        session.commit()
    for student_id, email in (
        ("x112062301", "alice@example.com"),
        ("X112062301", "bob@example.com"),
    ):
        headers = {
            "Authorization": f"Bearer {login(client, student_id, ALICE['password'])}"
        }
        assert client.get("/api/auth/me", headers=headers).json()["email"] == email
