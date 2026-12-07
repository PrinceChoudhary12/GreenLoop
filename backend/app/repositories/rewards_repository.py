"""Read-only reward aggregates derived from existing activity records."""

from typing import Dict, List

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from backend.app.models.activity import ActivityLog
from backend.app.models.enums import ActivityAction, UserRole
from backend.app.models.user import User


class RewardsRepository:
    """Build community reward rankings without storing derived point balances."""

    def __init__(self, db: Session):
        self.db = db

    def get_citizen_leaderboard(self, skip: int = 0, limit: int = 10) -> Dict[str, object]:
        """Return active citizens ranked by distinct reward-earning activity."""
        owner_id = case(
            (
                (ActivityLog.action == ActivityAction.REPORT_CREATED)
                & (ActivityLog.entity_type == "report"),
                ActivityLog.actor_id,
            ),
            (
                (ActivityLog.action == ActivityAction.PICKUP_REQUESTED)
                & (ActivityLog.entity_type == "pickup"),
                ActivityLog.actor_id,
            ),
            (
                (ActivityLog.action == ActivityAction.PICKUP_COMPLETED)
                & (ActivityLog.entity_type == "pickup"),
                ActivityLog.target_user_id,
            ),
            else_=None,
        )

        earned_events = (
            select(
                owner_id.label("user_id"),
                ActivityLog.action.label("action"),
                ActivityLog.entity_type.label("entity_type"),
                ActivityLog.entity_id.label("entity_id"),
            )
            .where(owner_id.is_not(None))
            .group_by(owner_id, ActivityLog.action, ActivityLog.entity_type, ActivityLog.entity_id)
            .subquery()
        )

        report_event = earned_events.c.action == ActivityAction.REPORT_CREATED
        pickup_event = earned_events.c.action == ActivityAction.PICKUP_REQUESTED
        completed_event = earned_events.c.action == ActivityAction.PICKUP_COMPLETED
        points = func.sum(
            case(
                (report_event, 10),
                (pickup_event, 5),
                (completed_event, 30),
                else_=0,
            )
        ).label("points")

        leaderboard = (
            select(
                User.id.label("user_id"),
                User.name.label("name"),
                points,
                func.sum(case((report_event, 1), else_=0)).label("reports"),
                func.sum(case((pickup_event, 1), else_=0)).label("pickups"),
                func.sum(case((completed_event, 1), else_=0)).label("completed_pickups"),
            )
            .join(earned_events, earned_events.c.user_id == User.id)
            .where(User.role == UserRole.CITIZEN, User.is_active.is_(True))
            .group_by(User.id, User.name)
            .subquery()
        )

        total = self.db.scalar(select(func.count()).select_from(leaderboard)) or 0
        rows = self.db.execute(
            select(leaderboard)
            .order_by(
                leaderboard.c.points.desc(),
                leaderboard.c.reports.desc(),
                leaderboard.c.name.asc(),
                leaderboard.c.user_id.asc(),
            )
            .offset(skip)
            .limit(limit)
        ).mappings()

        entries: List[Dict[str, object]] = []
        for rank, row in enumerate(rows, start=skip + 1):
            entries.append(
                {
                    "rank": rank,
                    "user_id": row["user_id"],
                    "name": row["name"],
                    "points": row["points"] or 0,
                    "reports": row["reports"] or 0,
                    "pickups": row["pickups"] or 0,
                    "completed_pickups": row["completed_pickups"] or 0,
                }
            )

        return {"entries": entries, "total": total}
