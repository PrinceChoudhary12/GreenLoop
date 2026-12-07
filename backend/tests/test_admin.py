"""Tests for Admin Management endpoints and workflows (Milestone 04)."""

import uuid
import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from backend.app.core.exceptions import AppException
from backend.app.core.security import create_access_token, get_password_hash
from backend.app.models.enums import PickupStatus, ReportPriority, ReportStatus, UserRole, WasteCategory
from backend.app.models.pickup import Pickup
from backend.app.models.report import WasteReport
from backend.app.models.user import User
from backend.app.services.admin_service import AdminService


def _create_admin(db: Session, email_prefix: str = "admin") -> tuple[User, str]:
    """Helper to create an admin user and JWT token."""
    unique_email = f"{email_prefix}_{uuid.uuid4().hex[:6]}@greenloop.local"
    user = User(
        name="Chief Administrator",
        email=unique_email,
        password_hash=get_password_hash("AdminPass123!"),
        role=UserRole.ADMIN,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(subject=str(user.id), role=UserRole.ADMIN.value)
    return user, token


def _create_citizen(db: Session, email_prefix: str = "citizen") -> tuple[User, str]:
    """Helper to create a citizen user and JWT token."""
    unique_email = f"{email_prefix}_{uuid.uuid4().hex[:6]}@greenloop.local"
    user = User(
        name="Citizen User",
        email=unique_email,
        password_hash=get_password_hash("Password123!"),
        role=UserRole.CITIZEN,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(subject=str(user.id), role=UserRole.CITIZEN.value)
    return user, token


def _create_collector(db: Session, email_prefix: str = "collector") -> tuple[User, str]:
    """Helper to create a collector user and JWT token."""
    unique_email = f"{email_prefix}_{uuid.uuid4().hex[:6]}@greenloop.local"
    user = User(
        name="Collector User",
        email=unique_email,
        password_hash=get_password_hash("Password123!"),
        role=UserRole.COLLECTOR,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(subject=str(user.id), role=UserRole.COLLECTOR.value)
    return user, token


def test_admin_metrics_access(client: TestClient, db_session: Session):
    """Admin can fetch aggregated system metrics."""
    admin_user, admin_token = _create_admin(db_session, "metrics_admin")
    citizen_user, _ = _create_citizen(db_session, "metrics_citizen")
    collector_user, _ = _create_collector(db_session, "metrics_collector")
    pickup_count_before = db_session.query(Pickup).count()
    active_pickup_count_before = db_session.query(Pickup).filter(
        Pickup.status.in_([
            PickupStatus.REQUESTED,
            PickupStatus.SCHEDULED,
            PickupStatus.ASSIGNED,
            PickupStatus.ACCEPTED,
            PickupStatus.IN_PROGRESS,
        ])
    ).count()

    # Create sample report
    r1 = WasteReport(
        user_id=citizen_user.id,
        category=WasteCategory.PLASTIC,
        description="Bottles in park",
        location="Park Sector 4",
        status=ReportStatus.SUBMITTED,
        priority=ReportPriority.HIGH,
    )
    db_session.add(r1)
    db_session.commit()
    r2 = WasteReport(
        user_id=citizen_user.id,
        category=WasteCategory.PAPER,
        description="Cardboard collection",
        location="Market Road",
        status=ReportStatus.RESOLVED,
        priority=ReportPriority.LOW,
    )
    db_session.add(r2)
    db_session.commit()
    db_session.add_all([
        Pickup(report_id=r1.id, user_id=citizen_user.id, collector_id=collector_user.id, status=PickupStatus.REQUESTED),
        Pickup(report_id=r2.id, user_id=citizen_user.id, status=PickupStatus.COMPLETED),
    ])
    db_session.commit()

    response = client.get(
        "/api/v1/admin/metrics",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert response.status_code == status.HTTP_200_OK
    data = response.json()
    assert data["total_users"] >= 3
    assert data["total_citizens"] >= 1
    assert data["total_collectors"] >= 1
    assert data["total_reports"] >= 1
    assert data["submitted_reports"] >= 1
    assert data["total_pickups"] == pickup_count_before + 2
    assert data["active_pickups"] == active_pickup_count_before + 1


def test_admin_list_users_with_filters(client: TestClient, db_session: Session):
    """Admin can list and filter users by role and search query."""
    admin_user, admin_token = _create_admin(db_session, "filter_admin")
    citizen_user, _ = _create_citizen(db_session, "filter_alice")
    collector_user, _ = _create_collector(db_session, "filter_bob")
    report = WasteReport(
        user_id=citizen_user.id,
        collector_id=collector_user.id,
        category=WasteCategory.PLASTIC,
        description="Plastic bottles",
        location="Park",
        status=ReportStatus.UNDER_REVIEW,
        priority=ReportPriority.MEDIUM,
    )
    db_session.add(report)
    db_session.commit()

    # 1. Filter by CITIZEN
    res_citizen = client.get(
        "/api/v1/admin/users?role=CITIZEN",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert res_citizen.status_code == status.HTTP_200_OK
    citizens = res_citizen.json()
    assert all(u["role"] == "CITIZEN" for u in citizens)
    assert any(u["email"] == citizen_user.email for u in citizens)
    citizen_summary = next(u for u in citizens if u["id"] == citizen_user.id)
    assert citizen_summary["reports_count"] == 1

    res_collector = client.get(
        f"/api/v1/admin/users?role=COLLECTOR&search={collector_user.email}",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert res_collector.status_code == status.HTTP_200_OK
    assert res_collector.json()[0]["assigned_reports_count"] == 1

    # 2. Search query
    res_search = client.get(
        f"/api/v1/admin/users?search={collector_user.email}",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert res_search.status_code == status.HTTP_200_OK
    found = res_search.json()
    assert len(found) == 1
    assert found[0]["email"] == collector_user.email


def test_admin_toggle_user_status_and_deactivation_enforcement(client: TestClient, db_session: Session):
    """Admin can deactivate a user, and deactivated users are denied access."""
    admin_user, admin_token = _create_admin(db_session, "status_admin")
    citizen_user, citizen_token = _create_citizen(db_session, "status_citizen")

    # 1. Deactivate citizen
    patch_res = client.patch(
        f"/api/v1/admin/users/{citizen_user.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": False},
    )
    assert patch_res.status_code == status.HTTP_200_OK
    assert patch_res.json()["is_active"] is False

    # 2. Deactivated citizen attempts to access /reports -> 403 ACCOUNT_INACTIVE
    citizen_res = client.get(
        "/api/v1/reports",
        headers={"Authorization": f"Bearer {citizen_token}"},
    )
    assert citizen_res.status_code == status.HTTP_403_FORBIDDEN
    assert citizen_res.json()["error"]["code"] == "ACCOUNT_INACTIVE"
    profile_res = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {citizen_token}"},
    )
    assert profile_res.status_code == status.HTTP_403_FORBIDDEN
    assert profile_res.json()["error"]["code"] == "ACCOUNT_INACTIVE"

    wrong_password_login = client.post(
        "/api/v1/auth/login",
        json={"email": citizen_user.email, "password": "WrongPassword123!"},
    )
    assert wrong_password_login.status_code == status.HTTP_401_UNAUTHORIZED
    assert wrong_password_login.json()["error"]["code"] == "INVALID_CREDENTIALS"
    valid_password_login = client.post(
        "/api/v1/auth/login",
        json={"email": citizen_user.email, "password": "Password123!"},
    )
    assert valid_password_login.status_code == status.HTTP_403_FORBIDDEN
    assert valid_password_login.json()["error"]["code"] == "ACCOUNT_INACTIVE"

    # 3. Reactivate citizen
    reactivate_res = client.patch(
        f"/api/v1/admin/users/{citizen_user.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": True},
    )
    assert reactivate_res.status_code == status.HTTP_200_OK
    assert reactivate_res.json()["is_active"] is True

    # 4. Citizen access restored
    restored_res = client.get(
        "/api/v1/reports",
        headers={"Authorization": f"Bearer {citizen_token}"},
    )
    assert restored_res.status_code == status.HTTP_200_OK


def test_admin_cannot_deactivate_self(client: TestClient, db_session: Session):
    """Admin is blocked from self-deactivation."""
    admin_user, admin_token = _create_admin(db_session, "self_deact_admin")

    response = client.patch(
        f"/api/v1/admin/users/{admin_user.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": False},
    )
    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert response.json()["error"]["code"] == "ADMIN_SELF_DEACTIVATION_FORBIDDEN"


def test_admin_can_deactivate_another_admin_without_disabling_last_admin(
    client: TestClient,
    db_session: Session,
):
    _, admin_token = _create_admin(db_session, "admin_deactivation_actor")
    target_admin, _ = _create_admin(db_session, "admin_deactivation_target")

    response = client.patch(
        f"/api/v1/admin/users/{target_admin.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": False},
    )
    assert response.status_code == status.HTTP_200_OK
    assert response.json()["is_active"] is False


def test_admin_service_protects_last_active_admin(db_session: Session):
    target_admin, _ = _create_admin(db_session, "last_active_admin")
    other_active_admins = db_session.query(User).filter(
        User.role == UserRole.ADMIN,
        User.is_active.is_(True),
        User.id != target_admin.id,
    )
    for other_admin in other_active_admins:
        other_admin.is_active = False
    db_session.commit()

    with pytest.raises(AppException) as exc_info:
        AdminService.toggle_user_active_status(
            db=db_session,
            target_user_id=target_admin.id,
            current_admin_id=target_admin.id + 1000,
            is_active=False,
        )

    assert exc_info.value.error_code == "LAST_ACTIVE_ADMIN"
    db_session.refresh(target_admin)
    assert target_admin.is_active is True


def test_admin_cannot_deactivate_citizen_with_active_pickup(client: TestClient, db_session: Session):
    _, admin_token = _create_admin(db_session, "active_citizen_pickup_admin")
    citizen_user, _ = _create_citizen(db_session, "active_citizen_pickup")
    report = WasteReport(
        user_id=citizen_user.id,
        category=WasteCategory.PAPER,
        description="Pickup still pending",
        location="East Garden",
        status=ReportStatus.SUBMITTED,
        priority=ReportPriority.MEDIUM,
    )
    db_session.add(report)
    db_session.commit()
    pickup = Pickup(
        report_id=report.id,
        user_id=citizen_user.id,
        status=PickupStatus.REQUESTED,
    )
    db_session.add(pickup)
    db_session.commit()

    response = client.patch(
        f"/api/v1/admin/users/{citizen_user.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": False},
    )
    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["error"]["code"] == "DEACTIVATION_BLOCKED_ACTIVE_PICKUPS"
    db_session.refresh(citizen_user)
    db_session.refresh(pickup)
    assert citizen_user.is_active is True
    assert pickup.status == PickupStatus.REQUESTED


def test_admin_cannot_deactivate_collector_with_active_work(client: TestClient, db_session: Session):
    _, admin_token = _create_admin(db_session, "active_collector_work_admin")
    citizen_user, _ = _create_citizen(db_session, "active_collector_work_citizen")
    collector_user, _ = _create_collector(db_session, "active_collector_work")
    report = WasteReport(
        user_id=citizen_user.id,
        collector_id=collector_user.id,
        category=WasteCategory.PLASTIC,
        description="Assigned collection",
        location="West Park",
        status=ReportStatus.ACCEPTED,
        priority=ReportPriority.HIGH,
    )
    db_session.add(report)
    db_session.commit()
    pickup = Pickup(
        report_id=report.id,
        user_id=citizen_user.id,
        collector_id=collector_user.id,
        status=PickupStatus.ASSIGNED,
    )
    db_session.add(pickup)
    db_session.commit()

    response = client.patch(
        f"/api/v1/admin/users/{collector_user.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": False},
    )
    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["error"]["code"] == "DEACTIVATION_BLOCKED_ACTIVE_ASSIGNMENTS"
    db_session.refresh(collector_user)
    assert collector_user.is_active is True


def test_admin_status_update_rejects_mass_assignment(client: TestClient, db_session: Session):
    _, admin_token = _create_admin(db_session, "status_mass_assignment_admin")
    citizen_user, _ = _create_citizen(db_session, "status_mass_assignment_citizen")

    response = client.patch(
        f"/api/v1/admin/users/{citizen_user.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"is_active": False, "role": "ADMIN"},
    )
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    db_session.refresh(citizen_user)
    assert citizen_user.role == UserRole.CITIZEN
    assert citizen_user.is_active is True


def test_admin_list_all_reports_and_assign(client: TestClient, db_session: Session):
    """Admin can view all reports and assign an open report to a collector."""
    admin_user, admin_token = _create_admin(db_session, "assign_admin")
    citizen_user, _ = _create_citizen(db_session, "assign_citizen")
    collector_user, _ = _create_collector(db_session, "assign_collector")

    # Create report
    report = WasteReport(
        user_id=citizen_user.id,
        category=WasteCategory.E_WASTE,
        description="Broken electronics at community center",
        location="Community Center North",
        status=ReportStatus.SUBMITTED,
        priority=ReportPriority.MEDIUM,
    )
    db_session.add(report)
    db_session.commit()
    db_session.refresh(report)

    # 1. Admin views all reports
    res_list = client.get(
        "/api/v1/admin/reports",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert res_list.status_code == status.HTTP_200_OK
    reports = res_list.json()
    assert any(r["id"] == report.id for r in reports)

    # 2. Admin assigns report to collector
    res_assign = client.post(
        f"/api/v1/admin/reports/{report.id}/assign",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"collector_id": collector_user.id},
    )
    assert res_assign.status_code == status.HTTP_200_OK
    data = res_assign.json()
    assert data["collector_id"] == collector_user.id
    assert data["collector_name"] == collector_user.name
    assert data["status"] == "UNDER_REVIEW"

    collectors = client.get(
        "/api/v1/admin/collectors",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert collectors.status_code == status.HTTP_200_OK
    collector_summary = next(item for item in collectors.json() if item["id"] == collector_user.id)
    assert collector_summary["active_tasks_count"] == 1


def test_admin_override_report_status(client: TestClient, db_session: Session):
    """Admin can override report status."""
    admin_user, admin_token = _create_admin(db_session, "override_admin")
    citizen_user, _ = _create_citizen(db_session, "override_citizen")

    report = WasteReport(
        user_id=citizen_user.id,
        category=WasteCategory.ORGANIC,
        description="Compost overflow",
        location="Green Garden 12",
        status=ReportStatus.UNDER_REVIEW,
        priority=ReportPriority.LOW,
    )
    db_session.add(report)
    db_session.commit()
    db_session.refresh(report)

    response = client.patch(
        f"/api/v1/admin/reports/{report.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"status": "RESOLVED"},
    )
    assert response.status_code == status.HTTP_200_OK
    assert response.json()["status"] == "RESOLVED"


def test_admin_cannot_close_report_with_active_pickup(client: TestClient, db_session: Session):
    """Keep administrative report overrides consistent with active pickups."""
    admin_user, admin_token = _create_admin(db_session, "active_pickup_admin")
    citizen_user, citizen_token = _create_citizen(db_session, "active_pickup_citizen")
    report = WasteReport(
        user_id=citizen_user.id,
        category=WasteCategory.ORGANIC,
        description="Compost overflow",
        location="Green Garden 12",
        status=ReportStatus.UNDER_REVIEW,
        priority=ReportPriority.LOW,
    )
    db_session.add(report)
    db_session.commit()
    db_session.refresh(report)

    pickup_response = client.post(
        "/api/v1/pickups",
        headers={"Authorization": f"Bearer {citizen_token}"},
        json={"report_id": report.id},
    )
    assert pickup_response.status_code == status.HTTP_201_CREATED

    response = client.patch(
        f"/api/v1/admin/reports/{report.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"status": "RESOLVED"},
    )
    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["error"]["code"] == "ACTIVE_PICKUP_EXISTS"


def test_non_admin_forbidden_on_admin_endpoints(client: TestClient, db_session: Session):
    """Citizens and collectors are rejected with 403 on admin routes."""
    _, citizen_token = _create_citizen(db_session, "forbidden_citizen")
    _, collector_token = _create_collector(db_session, "forbidden_collector")

    protected_paths = [
        "/api/v1/admin/metrics",
        "/api/v1/admin/users",
        "/api/v1/admin/collectors",
        "/api/v1/admin/reports",
        "/api/v1/admin/pickups",
        "/api/v1/analytics/overview",
        "/api/v1/analytics/categories",
        "/api/v1/analytics/trends",
        "/api/v1/analytics/collectors-performance",
        "/api/v1/activity/admin",
    ]
    for token in [citizen_token, collector_token]:
        for path in protected_paths:
            response = client.get(path, headers={"Authorization": f"Bearer {token}"})
            assert response.status_code == status.HTTP_403_FORBIDDEN, path
            assert response.json()["error"]["code"] == "FORBIDDEN_ROLE", path


def test_admin_cannot_reopen_terminal_report(client, db_session):
    _, admin_token = _create_admin(db_session, "terminal_admin")
    citizen, _ = _create_citizen(db_session, "terminal_citizen")
    report = WasteReport(
        user_id=citizen.id, category=WasteCategory.ORGANIC,
        description="Synthetic terminal report", location="Test collection site",
        status=ReportStatus.RESOLVED,
    )
    db_session.add(report)
    db_session.commit()
    response = client.patch(
        f"/api/v1/admin/reports/{report.id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"status": "UNDER_REVIEW"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "REPORT_ALREADY_CLOSED"
    assert report.status == ReportStatus.RESOLVED
