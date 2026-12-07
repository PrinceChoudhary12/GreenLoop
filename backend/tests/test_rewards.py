"""Tests for activity-derived rewards and citizen leaderboard access."""

import uuid
from typing import Optional

from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import or_
from sqlalchemy.orm import Session

from backend.app.core.security import create_access_token
from backend.app.models.activity import ActivityLog
from backend.app.models.enums import ActivityAction, UserRole
from backend.app.models.user import User


def _create_user(
    db: Session,
    role: UserRole,
    active: bool = True,
    name: Optional[str] = None,
) -> tuple[User, str]:
    user = User(
        name=name or f"{role.value.title()} {uuid.uuid4().hex[:6]}",
        email=f"{uuid.uuid4().hex}@greenloop.local",
        password_hash="test-hash",
        role=role,
        is_active=active,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user, create_access_token(user.id, role.value)


def _activity(
    db: Session,
    action: ActivityAction,
    entity_type: str,
    entity_id: int,
    actor_id: Optional[int],
    target_user_id: Optional[int] = None,
) -> None:
    db.add(
        ActivityLog(
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            actor_id=actor_id,
            target_user_id=target_user_id,
        )
    )
    db.commit()


def _cleanup_users(db: Session, users: list[User]) -> None:
    user_ids = [user.id for user in users]
    db.query(ActivityLog).filter(
        or_(
            ActivityLog.actor_id.in_(user_ids),
            ActivityLog.target_user_id.in_(user_ids),
        )
    ).delete(synchronize_session=False)
    db.query(User).filter(User.id.in_(user_ids)).delete(synchronize_session=False)
    db.commit()


def test_leaderboard_aggregates_distinct_earned_events_and_paginates(
    client: TestClient,
    db_session: Session,
) -> None:
    top, top_token = _create_user(db_session, UserRole.CITIZEN)
    second, _ = _create_user(db_session, UserRole.CITIZEN)
    inactive, _ = _create_user(db_session, UserRole.CITIZEN, active=False)
    collector, _ = _create_user(db_session, UserRole.COLLECTOR)

    _activity(db_session, ActivityAction.REPORT_CREATED, "report", 10, top.id)
    _activity(db_session, ActivityAction.REPORT_CREATED, "report", 10, top.id)
    _activity(
        db_session,
        ActivityAction.PICKUP_REQUESTED,
        "pickup",
        20,
        top.id,
        target_user_id=top.id,
    )
    _activity(
        db_session,
        ActivityAction.PICKUP_COMPLETED,
        "pickup",
        20,
        collector.id,
        target_user_id=top.id,
    )
    _activity(db_session, ActivityAction.REPORT_CREATED, "report", 11, second.id)
    _activity(db_session, ActivityAction.REPORT_CREATED, "report", 12, inactive.id)
    _activity(db_session, ActivityAction.REPORT_CREATED, "report", 13, collector.id)

    response = client.get(
        "/api/v1/rewards/leaderboard?limit=50",
        headers={"Authorization": f"Bearer {top_token}"},
    )

    assert response.status_code == status.HTTP_200_OK
    data = response.json()
    entries = {entry["user_id"]: entry for entry in data["entries"]}
    assert data["total"] >= 2
    assert entries[top.id]["name"] == top.name
    assert entries[top.id]["points"] == 45
    assert entries[top.id]["reports"] == 1
    assert entries[top.id]["pickups"] == 1
    assert entries[top.id]["completed_pickups"] == 1
    assert entries[second.id]["points"] == 10
    assert entries[top.id]["rank"] < entries[second.id]["rank"]
    assert all(entry["user_id"] not in (inactive.id, collector.id) for entry in data["entries"])

    top_rank = entries[top.id]["rank"]
    page = client.get(
        f"/api/v1/rewards/leaderboard?skip={top_rank - 1}&limit=1",
        headers={"Authorization": f"Bearer {top_token}"},
    )
    assert page.status_code == status.HTTP_200_OK
    assert page.json()["entries"][0]["rank"] == top_rank
    assert page.json()["entries"][0]["user_id"] == top.id
    _cleanup_users(db_session, [top, second, inactive, collector])


def test_leaderboard_rejects_anonymous_and_collector_access(
    client: TestClient,
    db_session: Session,
) -> None:
    collector, collector_token = _create_user(db_session, UserRole.COLLECTOR)
    admin, admin_token = _create_user(db_session, UserRole.ADMIN)

    assert client.get("/api/v1/rewards/leaderboard").status_code == status.HTTP_401_UNAUTHORIZED
    collector_response = client.get(
        "/api/v1/rewards/leaderboard",
        headers={"Authorization": f"Bearer {collector_token}"},
    )
    admin_response = client.get(
        "/api/v1/rewards/leaderboard",
        headers={"Authorization": f"Bearer {admin_token}"},
    )
    assert collector_response.status_code == status.HTTP_403_FORBIDDEN
    assert admin_response.status_code == status.HTTP_403_FORBIDDEN
    _cleanup_users(db_session, [collector, admin])


def test_leaderboard_breaks_point_ties_deterministically_and_excludes_no_activity_users(
    client: TestClient,
    db_session: Session,
) -> None:
    report_tie, token = _create_user(db_session, UserRole.CITIZEN, name="Zed Citizen")
    name_tie_z, _ = _create_user(db_session, UserRole.CITIZEN, name="Avery Citizen")
    name_tie_a, _ = _create_user(db_session, UserRole.CITIZEN, name="Amelia Citizen")
    no_activity, _ = _create_user(db_session, UserRole.CITIZEN, name="No Activity")

    _activity(db_session, ActivityAction.REPORT_CREATED, "report", 101, report_tie.id)
    _activity(db_session, ActivityAction.REPORT_CREATED, "report", 102, report_tie.id)
    for pickup_id in (201, 202):
        _activity(
            db_session,
            ActivityAction.REPORT_CREATED,
            "report",
            103,
            name_tie_z.id,
        )
        _activity(
            db_session,
            ActivityAction.PICKUP_REQUESTED,
            "pickup",
            pickup_id,
            name_tie_z.id,
        )
        _activity(
            db_session,
            ActivityAction.REPORT_CREATED,
            "report",
            104,
            name_tie_a.id,
        )
        _activity(
            db_session,
            ActivityAction.PICKUP_REQUESTED,
            "pickup",
            pickup_id + 10,
            name_tie_a.id,
        )

    response = client.get(
        "/api/v1/rewards/leaderboard?limit=50",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == status.HTTP_200_OK
    entries = response.json()["entries"]
    by_id = {entry["user_id"]: entry for entry in entries}
    assert by_id[report_tie.id]["points"] == by_id[name_tie_z.id]["points"]
    assert by_id[report_tie.id]["rank"] < by_id[name_tie_a.id]["rank"]
    assert by_id[name_tie_a.id]["rank"] < by_id[name_tie_z.id]["rank"]
    assert no_activity.id not in by_id
    _cleanup_users(db_session, [report_tie, name_tie_z, name_tie_a, no_activity])
