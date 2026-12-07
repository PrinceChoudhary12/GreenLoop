"""Tests for user registration, authentication, and JWT authorization."""

import datetime
import uuid

import jwt
import pytest
from fastapi import status
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from backend.app.core.config import settings
from backend.app.core.security import (
    create_access_token,
    decode_access_token,
    get_password_hash,
    verify_password,
)
from backend.app.db.base import Base
from backend.app.models.enums import UserRole
from backend.app.models.user import User
from backend.app.repositories.user_repository import UserRepository
from backend.app.schemas.user import UserLogin, UserProfileUpdate
from backend.app.services import auth_service
from backend.app.services.auth_service import AuthService


def test_register_citizen_success(client: TestClient, db_session):
    """Verify citizen registration creates account with hashed password and returns token."""
    payload = {
        "name": "Sarah Jenkins",
        "email": "sarah.jenkins@example.com",
        "password": "SecurePassword123!",
        "password_confirm": "SecurePassword123!",
    }
    response = client.post("/api/v1/auth/register", json=payload)
    assert response.status_code == status.HTTP_201_CREATED

    data = response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["user"]["name"] == "Sarah Jenkins"
    assert data["user"]["email"] == "sarah.jenkins@example.com"
    assert data["user"]["role"] == "CITIZEN"
    assert data["user"]["is_active"] is True

    # Check DB directly to confirm password hash
    user = db_session.query(User).filter(User.email == "sarah.jenkins@example.com").first()
    assert user is not None
    assert user.password_hash != "SecurePassword123!"
    assert verify_password("SecurePassword123!", user.password_hash)
    citizen_access = client.get(
        "/api/v1/reports",
        headers={"Authorization": f"Bearer {data['access_token']}"},
    )
    assert citizen_access.status_code == status.HTTP_200_OK


def test_collector_registration_stays_inactive_until_admin_approval(
    client: TestClient,
    db_session,
):
    payload = {
        "name": "Pending Collector",
        "email": f"pending-collector-{uuid.uuid4().hex}@example.com",
        "password": "SecurePassword123!",
        "password_confirm": "SecurePassword123!",
    }

    response = client.post("/api/v1/auth/register/collector", json=payload)

    assert response.status_code == status.HTTP_201_CREATED
    assert response.json() == {
        "message": "Collector registration submitted. Your account is pending administrator approval."
    }
    assert "access_token" not in response.json()

    collector = db_session.query(User).filter(User.email == payload["email"]).one()
    assert collector.role == UserRole.COLLECTOR
    assert collector.is_active is False

    pending_token = create_access_token(
        subject=collector.id,
        role=UserRole.COLLECTOR.value,
    )
    denied = client.get(
        "/api/v1/collectors/reports/available",
        headers={"Authorization": f"Bearer {pending_token}"},
    )
    assert denied.status_code == status.HTTP_403_FORBIDDEN
    assert denied.json()["error"]["code"] == "ACCOUNT_INACTIVE"

    login_response = client.post(
        "/api/v1/auth/login",
        json={"email": payload["email"], "password": payload["password"]},
    )
    assert login_response.status_code == status.HTTP_403_FORBIDDEN
    assert login_response.json()["error"]["code"] == "ACCOUNT_INACTIVE"


def test_citizen_cannot_approve_collector_but_admin_can(
    client: TestClient,
    db_session,
):
    citizen_payload = {
        "name": "Approval Citizen",
        "email": f"approval-citizen-{uuid.uuid4().hex}@example.com",
        "password": "SecurePassword123!",
        "password_confirm": "SecurePassword123!",
    }
    citizen_response = client.post("/api/v1/auth/register", json=citizen_payload)
    citizen_token = citizen_response.json()["access_token"]

    collector_payload = {
        "name": "Approved Collector",
        "email": f"approved-collector-{uuid.uuid4().hex}@example.com",
        "password": "SecurePassword123!",
        "password_confirm": "SecurePassword123!",
    }
    client.post("/api/v1/auth/register/collector", json=collector_payload)
    collector = db_session.query(User).filter(User.email == collector_payload["email"]).one()
    status_url = f"/api/v1/admin/users/{collector.id}/status"

    citizen_cannot_approve = client.patch(
        status_url,
        headers={"Authorization": f"Bearer {citizen_token}"},
        json={"is_active": True},
    )
    assert citizen_cannot_approve.status_code == status.HTTP_403_FORBIDDEN
    db_session.refresh(collector)
    assert collector.is_active is False

    admin = User(
        name="Approval Administrator",
        email=f"approval-admin-{uuid.uuid4().hex}@example.com",
        password_hash=get_password_hash("SecurePassword123!"),
        role=UserRole.ADMIN,
        is_active=True,
    )
    db_session.add(admin)
    db_session.commit()
    db_session.refresh(admin)
    admin_token = create_access_token(subject=admin.id, role=UserRole.ADMIN.value)

    approved = client.patch(
        status_url,
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": True},
    )
    assert approved.status_code == status.HTTP_200_OK
    assert approved.json()["is_active"] is True

    collector_login = client.post(
        "/api/v1/auth/login",
        json={"email": collector_payload["email"], "password": collector_payload["password"]},
    )
    assert collector_login.status_code == status.HTTP_200_OK
    assert collector_login.json()["user"]["role"] == UserRole.COLLECTOR.value
    collector_access = client.get(
        "/api/v1/collectors/reports/available",
        headers={"Authorization": f"Bearer {collector_login.json()['access_token']}"},
    )
    assert collector_access.status_code == status.HTTP_200_OK


def test_register_duplicate_email_rejection(client: TestClient):
    """Verify duplicate registration with same email returns 409 Conflict."""
    payload = {
        "name": "John Doe",
        "email": "duplicate@example.com",
        "password": "Password12345",
        "password_confirm": "Password12345",
    }
    res1 = client.post("/api/v1/auth/register", json=payload)
    assert res1.status_code == status.HTTP_201_CREATED

    # Attempt second registration with same email (even with different case)
    payload2 = {
        "name": "Another Name",
        "email": "DUPLICATE@example.com",
        "password": "Password12345",
        "password_confirm": "Password12345",
    }
    res2 = client.post("/api/v1/auth/register", json=payload2)
    assert res2.status_code == status.HTTP_409_CONFLICT
    data = res2.json()
    assert "error" in data
    assert data["error"]["code"] == "EMAIL_ALREADY_EXISTS"


def test_register_password_mismatch(client: TestClient):
    """Verify validation error when password confirmation does not match."""
    payload = {
        "name": "Mismatch Test",
        "email": "mismatch@example.com",
        "password": "Password123",
        "password_confirm": "DifferentPassword123",
    }
    response = client.post("/api/v1/auth/register", json=payload)
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_registration_rejects_mass_assignment_and_unsupported_bcrypt_password_length(
    client: TestClient,
):
    role_override = client.post(
        "/api/v1/auth/register",
        json={
            "name": "New Member",
            "email": f"register-role-{uuid.uuid4().hex}@example.com",
            "password": "SecurePassword123!",
            "password_confirm": "SecurePassword123!",
            "role": "ADMIN",
            "is_active": False,
        },
    )
    assert role_override.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    oversized_password = "x" * 73
    response = client.post(
        "/api/v1/auth/register",
        json={
            "name": "New Member",
            "email": f"register-validation-{uuid.uuid4().hex}@example.com",
            "password": oversized_password,
            "password_confirm": oversized_password,
        },
    )
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_login_success(client: TestClient):
    """Verify successful login returns valid JWT access token."""
    # Register first
    client.post(
        "/api/v1/auth/register",
        json={
            "name": "Login User",
            "email": "loginuser@example.com",
            "password": "LoginPassword123!",
            "password_confirm": "LoginPassword123!",
        },
    )

    # Login
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "loginuser@example.com", "password": "LoginPassword123!"},
    )
    assert response.status_code == status.HTTP_200_OK
    data = response.json()
    assert "access_token" in data
    assert data["user"]["email"] == "loginuser@example.com"


def test_login_invalid_credentials(client: TestClient):
    """Verify login failure on incorrect password or non-existent email."""
    # Non-existent email
    res1 = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "AnyPassword123"},
    )
    assert res1.status_code == status.HTTP_401_UNAUTHORIZED

    # Wrong password for existing user
    client.post(
        "/api/v1/auth/register",
        json={
            "name": "Wrong Pass User",
            "email": "wrongpass@example.com",
            "password": "CorrectPassword123",
            "password_confirm": "CorrectPassword123",
        },
    )
    res2 = client.post(
        "/api/v1/auth/login",
        json={"email": "wrongpass@example.com", "password": "WrongPassword!"},
    )
    assert res2.status_code == status.HTTP_401_UNAUTHORIZED


def test_get_current_user_me(client: TestClient):
    """Verify /api/v1/auth/me requires valid token and returns authenticated profile."""
    # Unauthenticated request -> 401
    unauth_res = client.get("/api/v1/auth/me")
    assert unauth_res.status_code == status.HTTP_401_UNAUTHORIZED

    # Register & get token
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "name": "Profile User",
            "email": "profile@example.com",
            "password": "MyPassword123!",
            "password_confirm": "MyPassword123!",
        },
    )
    token = reg_res.json()["access_token"]

    # Authenticated request -> 200
    headers = {"Authorization": f"Bearer {token}"}
    auth_res = client.get("/api/v1/auth/me", headers=headers)
    assert auth_res.status_code == status.HTTP_200_OK
    data = auth_res.json()
    assert data["name"] == "Profile User"
    assert data["email"] == "profile@example.com"
    assert data["role"] == "CITIZEN"


@pytest.mark.parametrize("role", list(UserRole))
def test_profile_view_and_update_are_scoped_to_current_user(client: TestClient, db_session, role: UserRole):
    user = User(
        name="Profile Member",
        email=f"profile-{uuid.uuid4().hex}@example.com",
        password_hash=get_password_hash("SecurePassword123!"),
        role=role,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(subject=user.id, role=role.value)
    headers = {"Authorization": f"Bearer {token}"}

    profile = client.get("/api/v1/auth/me", headers=headers)
    assert profile.status_code == status.HTTP_200_OK
    assert profile.json()["id"] == user.id
    assert profile.json()["role"] == role.value
    assert "password_hash" not in profile.json()

    updated = client.put(
        "/api/v1/auth/me",
        headers=headers,
        json={"name": "  Updated Member  "},
    )
    assert updated.status_code == status.HTTP_200_OK
    assert updated.json()["name"] == "Updated Member"
    assert updated.json()["id"] == user.id


def test_profile_update_rejects_sensitive_mass_assignment(client: TestClient, db_session):
    user = User(
        name="Citizen Member",
        email=f"mass-assign-{uuid.uuid4().hex}@example.com",
        password_hash=get_password_hash("SecurePassword123!"),
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(subject=user.id, role=UserRole.CITIZEN.value)

    response = client.put(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "name": "Changed Name",
            "role": "ADMIN",
            "is_active": False,
            "email": "attacker@example.com",
            "password_hash": "attacker-controlled",
            "id": user.id + 1,
        },
    )
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    db_session.refresh(user)
    assert user.name == "Citizen Member"
    assert user.role == UserRole.CITIZEN
    assert user.is_active is True
    assert user.email != "attacker@example.com"


@pytest.mark.parametrize("name", [" a ", "Name\nInjected", " " * 10])
def test_profile_update_rejects_invalid_sanitized_names(client: TestClient, db_session, name: str):
    user = User(
        name="Valid Name",
        email=f"name-validation-{uuid.uuid4().hex}@example.com",
        password_hash=get_password_hash("SecurePassword123!"),
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    token = create_access_token(subject=user.id, role=UserRole.CITIZEN.value)

    response = client.put(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": name},
    )
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    db_session.refresh(user)
    assert user.name == "Valid Name"


def test_profile_schema_rejects_unicode_surrogates():
    with pytest.raises(ValidationError):
        UserProfileUpdate(name="Name\ud800")


def test_password_change_verifies_current_password_and_validates_bcrypt_limit(
    client: TestClient,
    db_session,
):
    user = User(
        name="Password Member",
        email=f"password-{uuid.uuid4().hex}@example.com",
        password_hash=get_password_hash("CurrentPassword123!"),
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    token = create_access_token(subject=user.id, role=UserRole.CITIZEN.value)
    headers = {"Authorization": f"Bearer {token}"}

    invalid_current = client.put(
        "/api/v1/auth/me/password",
        headers=headers,
        json={
            "current_password": "WrongPassword123!",
            "new_password": "NewPassword456!",
            "new_password_confirm": "NewPassword456!",
        },
    )
    assert invalid_current.status_code == status.HTTP_400_BAD_REQUEST
    assert invalid_current.json()["error"]["code"] == "INVALID_CURRENT_PASSWORD"

    mismatch = client.put(
        "/api/v1/auth/me/password",
        headers=headers,
        json={
            "current_password": "CurrentPassword123!",
            "new_password": "NewPassword456!",
            "new_password_confirm": "DifferentPassword789!",
        },
    )
    assert mismatch.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    too_long = "x" * 73
    invalid_length = client.put(
        "/api/v1/auth/me/password",
        headers=headers,
        json={
            "current_password": "CurrentPassword123!",
            "new_password": too_long,
            "new_password_confirm": too_long,
        },
    )
    assert invalid_length.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    assert client.get("/api/v1/auth/me", headers=headers).status_code == status.HTTP_200_OK

    changed = client.put(
        "/api/v1/auth/me/password",
        headers=headers,
        json={
            "current_password": "CurrentPassword123!",
            "new_password": "NewPassword456!",
            "new_password_confirm": "NewPassword456!",
        },
    )
    assert changed.status_code == status.HTTP_200_OK
    db_session.refresh(user)
    assert verify_password("NewPassword456!", user.password_hash)
    assert client.get("/api/v1/auth/me", headers=headers).status_code == status.HTTP_401_UNAUTHORIZED


def test_current_user_role_comes_from_database_and_expired_tokens_are_rejected(
    client: TestClient,
    db_session,
):
    user = User(
        name="Role Source",
        email=f"role-source-{uuid.uuid4().hex}@example.com",
        password_hash=get_password_hash("SecurePassword123!"),
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    forged_role_token = create_access_token(subject=user.id, role=UserRole.ADMIN.value)
    profile = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {forged_role_token}"},
    )
    assert profile.status_code == status.HTTP_200_OK
    assert profile.json()["role"] == UserRole.CITIZEN.value

    expired_token = create_access_token(
        subject=user.id,
        role=UserRole.CITIZEN.value,
        expires_delta=datetime.timedelta(seconds=-1),
    )
    expired = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {expired_token}"},
    )
    assert expired.status_code == status.HTTP_401_UNAUTHORIZED


@pytest.mark.parametrize(
    ("role", "protected_path"),
    [
        (UserRole.CITIZEN, "/api/v1/reports"),
        (UserRole.COLLECTOR, "/api/v1/collectors/me"),
        (UserRole.ADMIN, "/api/v1/admin/metrics"),
    ],
)
def test_password_change_revokes_previous_sessions_for_each_role(client, db_session, role, protected_path):
    previous_password = "SessionTestBefore123!"
    new_password = "SessionTestAfter456!"
    user = User(
        name="Revocation Test",
        email=f"revocation-{role.value.lower()}@example.test",
        password_hash=get_password_hash(previous_password),
        role=role,
        is_active=True,
    )
    other = User(
        name="Other Account",
        email=f"other-{role.value.lower()}@example.test",
        password_hash=user.password_hash,
        role=role,
        is_active=True,
    )
    db_session.add_all([user, other])
    db_session.commit()

    def login(password):
        return client.post("/api/v1/auth/login", json={"email": user.email, "password": password})

    before = login(previous_password)
    assert before.status_code == 200
    assert "auth_version" not in before.json()["user"]
    first = {"Authorization": "Bearer " + before.json()["access_token"]}
    second = {"Authorization": "Bearer " + create_access_token(user.id, expires_delta=datetime.timedelta(hours=2))}
    other_headers = {"Authorization": "Bearer " + create_access_token(other.id)}
    for headers in (first, second, other_headers):
        assert client.get(protected_path, headers=headers).status_code == 200

    changed = client.put(
        "/api/v1/auth/me/password",
        headers=first,
        json={
            "current_password": previous_password,
            "new_password": new_password,
            "new_password_confirm": new_password,
        },
    )
    assert changed.status_code == 200
    for headers in (first, second):
        response = client.get(protected_path, headers=headers)
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "UNAUTHORIZED"
    assert client.get(protected_path, headers=other_headers).status_code == 200
    assert login(previous_password).status_code == 401

    after = login(new_password)
    assert after.status_code == 200
    fresh = {"Authorization": "Bearer " + after.json()["access_token"]}
    assert client.get(protected_path, headers=fresh).status_code == 200
    user.is_active = False
    db_session.commit()
    inactive = client.get(protected_path, headers=fresh)
    assert inactive.status_code == 403
    assert inactive.json()["error"]["code"] == "ACCOUNT_INACTIVE"


@pytest.mark.parametrize("claim", [{}, {"auth_version": None}, {"auth_version": True}, {"auth_version": "0"}, {"auth_version": 0.0}, {"auth_version": -1}, {"auth_version": 1}])
def test_protected_route_rejects_legacy_malformed_and_wrong_generation_tokens(client, db_session, claim):
    user = User(
        name="Claim Test",
        email=f"claims-{uuid.uuid4().hex}@example.test",
        password_hash="unused-test-fixture",
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    now = datetime.datetime.now(datetime.timezone.utc)
    token = jwt.encode(
        {"sub": str(user.id), "iat": now, "exp": now + datetime.timedelta(minutes=5), **claim},
        settings.SECRET_KEY.get_secret_value(),
        algorithm=settings.ALGORITHM,
    )
    response = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_password_change_rolls_back_hash_and_version_on_commit_failure(client, db_session, monkeypatch):
    password = "OriginalRollback123!"
    user = User(
        name="Rollback Test",
        email="rollback-credentials@example.test",
        password_hash=get_password_hash(password),
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    headers = {"Authorization": "Bearer " + create_access_token(user.id)}

    def fail_commit():
        raise SQLAlchemyError("synthetic commit failure")

    with monkeypatch.context() as patch:
        patch.setattr(db_session, "commit", fail_commit)
        response = client.put(
            "/api/v1/auth/me/password",
            headers=headers,
            json={
                "current_password": password,
                "new_password": "ReplacementPassword456!",
                "new_password_confirm": "ReplacementPassword456!",
            },
        )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "DATABASE_ERROR"
    assert "synthetic commit failure" not in response.text
    assert user.auth_version == 0
    assert verify_password(password, user.password_hash)
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 200


def test_overlapping_login_and_password_changes_keep_the_verified_generation(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'auth-concurrency.db'}")
    Base.metadata.create_all(engine)
    old_password = "OriginalOverlap123!"
    new_password = "ReplacementOverlap456!"
    with Session(engine, expire_on_commit=False) as initial:
        user = User(name="Overlap Test", email="overlap@example.test", password_hash=get_password_hash(old_password))
        initial.add(user)
        initial.commit()
        user_id = user.id

    def rotate_during_verification(password, stored_hash):
        with Session(engine) as writer:
            assert UserRepository(writer).replace_password(user_id, 0, get_password_hash(new_password))
        return verify_password(password, stored_hash)

    with Session(engine) as reader, monkeypatch.context() as patch:
        patch.setattr(auth_service, "verify_password", rotate_during_verification)
        _, overlapping_token = AuthService.authenticate_user(reader, UserLogin(email=user.email, password=old_password))
    assert decode_access_token(overlapping_token)["auth_version"] == 0

    with Session(engine) as writer:
        assert not UserRepository(writer).replace_password(user_id, 0, get_password_hash("StaleWriter789!"))
        _, fresh_token = AuthService.authenticate_user(writer, UserLogin(email=user.email, password=new_password))
        assert decode_access_token(fresh_token)["auth_version"] == 1
    engine.dispose()
