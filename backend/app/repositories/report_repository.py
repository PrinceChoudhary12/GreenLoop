from typing import Dict, List, Optional, Sequence
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, selectinload

from backend.app.models.enums import ReportPriority, ReportStatus, WasteCategory
from backend.app.models.report import WasteReport
from backend.app.repositories.base import BaseRepository


class ReportRepository(BaseRepository[WasteReport]):
    """Data access repository for WasteReport entities."""

    def __init__(self, db: Session):
        super().__init__(WasteReport, db)

    def lock_for_workflow(self, report_id: int) -> Optional[WasteReport]:
        """Serialize report and pickup workflow changes on the parent report."""
        if self.db.get_bind().dialect.name == "sqlite":
            # SQLite serializes writers at the database level.
            self.db.execute(
                update(WasteReport)
                .where(WasteReport.id == report_id)
                .values(updated_at=WasteReport.updated_at)
                .execution_options(synchronize_session=False)
            )
        return self.db.scalar(
            select(WasteReport)
            .where(WasteReport.id == report_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )

    def get_by_user_id(self, user_id: int, skip: int = 0, limit: int = 100) -> List[WasteReport]:
        """Fetch all reports submitted by a specific citizen, newest first."""
        stmt = (
            select(WasteReport)
            .where(WasteReport.user_id == user_id)
            .order_by(WasteReport.created_at.desc(), WasteReport.id.desc())
            .offset(skip)
            .limit(limit)
        )
        return list(self.db.scalars(stmt).all())

    def get_by_id_and_user(self, report_id: int, user_id: int) -> Optional[WasteReport]:
        """Fetch a report by ID while strictly enforcing citizen ownership."""
        stmt = select(WasteReport).where(
            WasteReport.id == report_id,
            WasteReport.user_id == user_id,
        )
        return self.db.scalars(stmt).first()

    def get_available_reports(self, skip: int = 0, limit: int = 100) -> List[WasteReport]:
        """Fetch unassigned submitted reports for collectors, ordered by priority and date."""
        stmt = (
            select(WasteReport)
            .where(
                WasteReport.collector_id.is_(None),
                WasteReport.status.in_(["SUBMITTED", "UNDER_REVIEW"]),
            )
            .order_by(WasteReport.created_at.desc(), WasteReport.id.desc())
            .offset(skip)
            .limit(limit)
        )
        return list(self.db.scalars(stmt).all())

    def get_by_collector_id(self, collector_id: int, skip: int = 0, limit: int = 100) -> List[WasteReport]:
        """Fetch all reports claimed by or assigned to a specific collector."""
        stmt = (
            select(WasteReport)
            .where(WasteReport.collector_id == collector_id)
            .order_by(WasteReport.updated_at.desc(), WasteReport.id.desc())
            .offset(skip)
            .limit(limit)
        )
        return list(self.db.scalars(stmt).all())

    def get_all_reports(
        self,
        status: Optional[ReportStatus] = None,
        category: Optional[WasteCategory] = None,
        priority: Optional[ReportPriority] = None,
        collector_id: Optional[int] = None,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[WasteReport]:
        """Fetch all reports across all users with optional filtering."""
        stmt = (
            select(WasteReport)
            .options(
                selectinload(WasteReport.user),
                selectinload(WasteReport.collector),
            )
            .order_by(WasteReport.created_at.desc(), WasteReport.id.desc())
        )
        if status is not None:
            stmt = stmt.where(WasteReport.status == status)
        if category is not None:
            stmt = stmt.where(WasteReport.category == category)
        if priority is not None:
            stmt = stmt.where(WasteReport.priority == priority)
        if collector_id is not None:
            stmt = stmt.where(WasteReport.collector_id == collector_id)
        if search:
            term = f"%{search.strip()}%"
            stmt = stmt.where((WasteReport.description.ilike(term)) | (WasteReport.location.ilike(term)))
        stmt = stmt.offset(skip).limit(limit)
        return list(self.db.scalars(stmt).all())

    def get_admin_user_report_counts(
        self,
        user_ids: Sequence[int],
    ) -> tuple[Dict[int, int], Dict[int, int]]:
        """Return submitted and assigned report counts for a page of users."""
        if not user_ids:
            return {}, {}

        submitted_rows = self.db.execute(
            select(WasteReport.user_id, func.count(WasteReport.id))
            .where(WasteReport.user_id.in_(user_ids))
            .group_by(WasteReport.user_id)
        )
        assigned_rows = self.db.execute(
            select(WasteReport.collector_id, func.count(WasteReport.id))
            .where(WasteReport.collector_id.in_(user_ids))
            .group_by(WasteReport.collector_id)
        )
        submitted_counts = {user_id: int(count) for user_id, count in submitted_rows}
        assigned_counts = {user_id: int(count) for user_id, count in assigned_rows}
        return submitted_counts, assigned_counts

    def get_active_assignment_counts(self, collector_ids: Sequence[int]) -> Dict[int, int]:
        """Count open report assignments for each collector in the given page."""
        if not collector_ids:
            return {}

        rows = self.db.execute(
            select(WasteReport.collector_id, func.count(WasteReport.id))
            .where(
                WasteReport.collector_id.in_(collector_ids),
                WasteReport.status.in_([ReportStatus.UNDER_REVIEW, ReportStatus.ACCEPTED]),
            )
            .group_by(WasteReport.collector_id)
        )
        return {collector_id: int(count) for collector_id, count in rows}

    def count_reports(
        self,
        status: Optional[ReportStatus] = None,
    ) -> int:
        """Count total reports matching optional status."""
        stmt = select(func.count(WasteReport.id))
        if status is not None:
            stmt = stmt.where(WasteReport.status == status)
        return self.db.scalar(stmt) or 0
