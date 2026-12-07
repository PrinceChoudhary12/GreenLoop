"""Repository for aggregating platform-wide analytics and reporting metrics."""

import datetime
from collections import defaultdict
from typing import Any, Dict, List, Optional
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from backend.app.models.enums import PickupStatus, ReportStatus, UserRole, WasteCategory
from backend.app.models.pickup import Pickup
from backend.app.models.report import WasteReport
from backend.app.models.user import User
from backend.app.schemas.analytics import TimeRangeEnum, TrendIntervalEnum

CATEGORY_LABELS: Dict[WasteCategory, str] = {
    WasteCategory.GENERAL: "General Waste",
    WasteCategory.PLASTIC: "Plastic",
    WasteCategory.PAPER: "Paper",
    WasteCategory.GLASS: "Glass",
    WasteCategory.METAL: "Metal",
    WasteCategory.E_WASTE: "E-Waste",
    WasteCategory.ORGANIC: "Organic",
    WasteCategory.HAZARDOUS: "Hazardous",
    WasteCategory.OTHER: "Other",
}


def _ensure_utc(dt: Optional[datetime.datetime]) -> Optional[datetime.datetime]:
    """Helper to ensure a datetime is offset-aware UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=datetime.timezone.utc)
    return dt.astimezone(datetime.timezone.utc)


class AnalyticsRepository:
    """Data-access repository for platform analytics and operational reporting."""

    def __init__(self, db: Session):
        self.db = db

    @staticmethod
    def get_time_boundary(time_range: TimeRangeEnum) -> Optional[datetime.datetime]:
        """Convert a time range enum into an absolute UTC start boundary datetime."""
        now = datetime.datetime.now(datetime.timezone.utc)
        if time_range == TimeRangeEnum.LAST_7_DAYS:
            return now - datetime.timedelta(days=7)
        if time_range == TimeRangeEnum.LAST_30_DAYS:
            return now - datetime.timedelta(days=30)
        if time_range == TimeRangeEnum.LAST_90_DAYS:
            return now - datetime.timedelta(days=90)
        return None

    def get_overview_metrics(
        self,
        start_date: Optional[datetime.datetime] = None,
    ) -> Dict[str, Any]:
        """Calculate high-level KPI metrics across reports, pickups, and user activity."""
        reports_query = select(
            func.count(WasteReport.id),
            func.sum(case((WasteReport.status == ReportStatus.RESOLVED, 1), else_=0)),
        )
        if start_date:
            reports_query = reports_query.where(WasteReport.created_at >= start_date)
        report_counts = self.db.execute(reports_query).one()
        total_reports = int(report_counts[0] or 0)
        resolved_reports = int(report_counts[1] or 0)
        resolution_rate = (
            round((resolved_reports / total_reports) * 100.0, 2)
            if total_reports > 0
            else 0.0
        )

        # Resolution timestamps are not stored separately; updated_at remains the available proxy.
        turnaround_hours: List[float] = []
        resolved_query = select(WasteReport.created_at, WasteReport.updated_at).where(
            WasteReport.status == ReportStatus.RESOLVED
        )
        if start_date:
            resolved_query = resolved_query.where(WasteReport.created_at >= start_date)
        for created_at, updated_at in self.db.execute(resolved_query):
            c_dt = _ensure_utc(created_at)
            u_dt = _ensure_utc(updated_at)
            if c_dt and u_dt:
                hours = (u_dt - c_dt).total_seconds() / 3600.0
                if hours >= 0:
                    turnaround_hours.append(hours)

        avg_turnaround = (
            round(sum(turnaround_hours) / len(turnaround_hours), 2)
            if turnaround_hours
            else 0.0
        )

        pickups_query = select(
            func.count(Pickup.id),
            func.sum(case((Pickup.status == PickupStatus.COMPLETED, 1), else_=0)),
        )
        if start_date:
            pickups_query = pickups_query.where(Pickup.created_at >= start_date)
        pickup_counts = self.db.execute(pickups_query).one()
        total_pickups = int(pickup_counts[0] or 0)
        completed_pickups = int(pickup_counts[1] or 0)
        pickup_completion_rate = (
            round((completed_pickups / total_pickups) * 100.0, 2)
            if total_pickups > 0
            else 0.0
        )

        # 3. Active users counts (systemwide state)
        active_users_stmt = (
            select(User.role, func.count(User.id))
            .where(
                User.role.in_([UserRole.COLLECTOR, UserRole.CITIZEN]),
                User.is_active.is_(True),
            )
            .group_by(User.role)
        )
        active_users = dict(self.db.execute(active_users_stmt).all())
        active_collectors = active_users.get(UserRole.COLLECTOR, 0)
        active_citizens = active_users.get(UserRole.CITIZEN, 0)

        return {
            "total_reports": total_reports,
            "resolved_reports": resolved_reports,
            "resolution_rate": resolution_rate,
            "total_pickups": total_pickups,
            "completed_pickups": completed_pickups,
            "pickup_completion_rate": pickup_completion_rate,
            "avg_resolution_turnaround_hours": avg_turnaround,
            "active_collectors": active_collectors,
            "active_citizens": active_citizens,
        }

    def get_category_metrics(
        self,
        start_date: Optional[datetime.datetime] = None,
    ) -> Dict[str, Any]:
        """Aggregate report metrics grouped by controlled WasteCategory."""
        query = select(
            WasteReport.category,
            func.count(WasteReport.id),
            func.sum(case((WasteReport.status == ReportStatus.RESOLVED, 1), else_=0)),
        )
        if start_date:
            query = query.where(WasteReport.created_at >= start_date)
        query = query.group_by(WasteReport.category)
        category_rows = self.db.execute(query).all()
        category_counts = {category: int(count) for category, count, _ in category_rows}
        category_resolved = {
            category: int(resolved or 0)
            for category, _, resolved in category_rows
        }
        total_reports = sum(category_counts.values())

        items: List[Dict[str, Any]] = []
        for cat in WasteCategory:
            count = category_counts.get(cat, 0)
            resolved = category_resolved.get(cat, 0)
            pct = round((count / total_reports) * 100.0, 2) if total_reports > 0 else 0.0
            res_rate = round((resolved / count) * 100.0, 2) if count > 0 else 0.0

            items.append({
                "category": cat,
                "label": CATEGORY_LABELS.get(cat, cat.value.title()),
                "report_count": count,
                "percentage": pct,
                "resolved_count": resolved,
                "resolution_rate": res_rate,
            })

        # Sort items by report count descending
        items.sort(key=lambda x: x["report_count"], reverse=True)

        return {
            "total_reports": total_reports,
            "categories": items,
        }

    def get_trend_metrics(
        self,
        start_date: Optional[datetime.datetime] = None,
        interval: TrendIntervalEnum = TrendIntervalEnum.DAY,
        time_range: TimeRangeEnum = TimeRangeEnum.LAST_30_DAYS,
    ) -> List[Dict[str, Any]]:
        """Generate time-series buckets with submitted/resolved reports and requested/completed pickups."""
        now = datetime.datetime.now(datetime.timezone.utc)

        if start_date:
            effective_start = _ensure_utc(start_date)
        else:
            min_report_dt = _ensure_utc(self.db.scalar(select(func.min(WasteReport.created_at))))
            min_pickup_dt = _ensure_utc(self.db.scalar(select(func.min(Pickup.created_at))))
            candidates = [dt for dt in [min_report_dt, min_pickup_dt] if dt is not None]
            if candidates:
                effective_start = min(candidates)
            else:
                effective_start = now - datetime.timedelta(days=30)

        assert effective_start is not None

        # Align effective_start to boundary
        if interval == TrendIntervalEnum.DAY:
            effective_start = effective_start.replace(hour=0, minute=0, second=0, microsecond=0)
        elif interval == TrendIntervalEnum.WEEK:
            effective_start = (effective_start - datetime.timedelta(days=effective_start.weekday())).replace(
                hour=0, minute=0, second=0, microsecond=0
            )
        else:  # MONTH
            effective_start = effective_start.replace(day=1, hour=0, minute=0, second=0, microsecond=0)

        report_creation_query = select(WasteReport.created_at)
        if start_date:
            report_creation_query = report_creation_query.where(WasteReport.created_at >= start_date)
        report_resolution_query = select(WasteReport.updated_at).where(
            WasteReport.status == ReportStatus.RESOLVED
        )
        if start_date:
            report_resolution_query = report_resolution_query.where(WasteReport.updated_at >= start_date)

        pickup_creation_query = select(Pickup.created_at)
        if start_date:
            pickup_creation_query = pickup_creation_query.where(Pickup.created_at >= start_date)
        pickup_completion_at = func.coalesce(Pickup.completed_at, Pickup.updated_at)
        pickup_completion_query = select(pickup_completion_at).where(
            Pickup.status == PickupStatus.COMPLETED
        )
        if start_date:
            pickup_completion_query = pickup_completion_query.where(pickup_completion_at >= start_date)

        # Determine bucketing interval
        def bucket_key(dt: datetime.datetime) -> tuple:
            if interval == TrendIntervalEnum.DAY:
                return (dt.year, dt.month, dt.day)
            elif interval == TrendIntervalEnum.WEEK:
                iso_year, iso_week, _ = dt.isocalendar()
                return (iso_year, iso_week)
            else:  # MONTH
                return (dt.year, dt.month)

        def bucket_label(dt: datetime.datetime) -> str:
            if interval == TrendIntervalEnum.DAY:
                return dt.strftime("%b %d")
            elif interval == TrendIntervalEnum.WEEK:
                iso_year, iso_week, _ = dt.isocalendar()
                return f"Wk {iso_week}"
            else:
                return dt.strftime("%b %Y")

        # Generate timeline grid
        buckets: Dict[tuple, Dict[str, Any]] = {}
        curr = effective_start
        while curr <= now:
            key = bucket_key(curr)
            if key not in buckets:
                buckets[key] = {
                    "timestamp": curr,
                    "label": bucket_label(curr),
                    "submitted_reports": 0,
                    "resolved_reports": 0,
                    "requested_pickups": 0,
                    "completed_pickups": 0,
                }
            if interval == TrendIntervalEnum.DAY:
                curr += datetime.timedelta(days=1)
            elif interval == TrendIntervalEnum.WEEK:
                curr += datetime.timedelta(days=7)
            else:
                month = curr.month % 12 + 1
                year = curr.year + (curr.month // 12)
                curr = curr.replace(year=year, month=month, day=1)

        def add_events(query, metric: str) -> None:
            for event_time in self.db.scalars(query):
                event_dt = _ensure_utc(event_time)
                if event_dt:
                    key = bucket_key(event_dt)
                    if key in buckets:
                        buckets[key][metric] += 1

        add_events(report_creation_query, "submitted_reports")
        add_events(report_resolution_query, "resolved_reports")
        add_events(pickup_creation_query, "requested_pickups")
        add_events(pickup_completion_query, "completed_pickups")

        # Format sorted list
        sorted_buckets = sorted(buckets.values(), key=lambda b: b["timestamp"])
        return sorted_buckets

    def get_collector_performance(
        self,
        start_date: Optional[datetime.datetime] = None,
    ) -> List[Dict[str, Any]]:
        """Calculate operational performance metrics for each registered collector."""
        collectors_stmt = (
            select(User.id, User.name, User.email, User.is_active)
            .where(User.role == UserRole.COLLECTOR)
            .order_by(User.name, User.id)
        )
        collectors = list(self.db.execute(collectors_stmt).all())
        collector_ids = [collector.id for collector in collectors]
        if not collector_ids:
            return []

        report_query = select(
            WasteReport.collector_id,
            func.count(WasteReport.id),
            func.sum(case((WasteReport.status == ReportStatus.RESOLVED, 1), else_=0)),
        ).where(WasteReport.collector_id.in_(collector_ids))
        pickup_query = select(
            Pickup.collector_id,
            func.count(Pickup.id),
            func.sum(case((Pickup.status == PickupStatus.COMPLETED, 1), else_=0)),
        ).where(Pickup.collector_id.in_(collector_ids))
        report_duration_query = select(
            WasteReport.collector_id,
            WasteReport.created_at,
            WasteReport.updated_at,
        ).where(
            WasteReport.collector_id.in_(collector_ids),
            WasteReport.status == ReportStatus.RESOLVED,
        )
        pickup_duration_query = select(
            Pickup.collector_id,
            Pickup.created_at,
            func.coalesce(Pickup.completed_at, Pickup.updated_at),
        ).where(
            Pickup.collector_id.in_(collector_ids),
            Pickup.status == PickupStatus.COMPLETED,
        )
        if start_date:
            report_query = report_query.where(WasteReport.created_at >= start_date)
            pickup_query = pickup_query.where(Pickup.created_at >= start_date)
            report_duration_query = report_duration_query.where(WasteReport.created_at >= start_date)
            pickup_duration_query = pickup_duration_query.where(Pickup.created_at >= start_date)

        report_counts = {
            collector_id: (int(total), int(resolved or 0))
            for collector_id, total, resolved in self.db.execute(
                report_query.group_by(WasteReport.collector_id)
            )
        }
        pickup_counts = {
            collector_id: (int(total), int(completed or 0))
            for collector_id, total, completed in self.db.execute(
                pickup_query.group_by(Pickup.collector_id)
            )
        }
        completion_durations: Dict[int, List[float]] = defaultdict(list)
        for collector_id, created_at, completed_at in self.db.execute(report_duration_query):
            c_dt = _ensure_utc(created_at)
            done_dt = _ensure_utc(completed_at)
            if c_dt and done_dt:
                duration = (done_dt - c_dt).total_seconds() / 3600.0
                if duration >= 0:
                    completion_durations[collector_id].append(duration)
        for collector_id, created_at, completed_at in self.db.execute(pickup_duration_query):
            c_dt = _ensure_utc(created_at)
            done_dt = _ensure_utc(completed_at)
            if c_dt and done_dt:
                duration = (done_dt - c_dt).total_seconds() / 3600.0
                if duration >= 0:
                    completion_durations[collector_id].append(duration)

        result: List[Dict[str, Any]] = []
        for col_id, name, email, is_active in collectors:
            assigned_reports, resolved_reports = report_counts.get(col_id, (0, 0))
            assigned_pickups, completed_pickups = pickup_counts.get(col_id, (0, 0))
            total_tasks = assigned_reports + assigned_pickups
            total_completed = resolved_reports + completed_pickups
            res_rate = (
                round((total_completed / total_tasks) * 100.0, 2)
                if total_tasks > 0
                else 0.0
            )
            durations = completion_durations.get(col_id, [])
            avg_completion = round(sum(durations) / len(durations), 2) if durations else 0.0

            result.append({
                "collector_id": col_id,
                "name": name,
                "email": email,
                "is_active": is_active,
                "assigned_reports": assigned_reports,
                "resolved_reports": resolved_reports,
                "assigned_pickups": assigned_pickups,
                "completed_pickups": completed_pickups,
                "resolution_rate": res_rate,
                "avg_completion_time_hours": avg_completion,
            })

        result.sort(key=lambda c: (
            -(c["completed_pickups"] + c["resolved_reports"]),
            -c["resolution_rate"],
            c["name"].casefold(),
        ))
        return result
