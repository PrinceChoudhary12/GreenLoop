"""Rewards and community leaderboard endpoints."""

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from backend.app.core.deps import get_current_user
from backend.app.core.exceptions import AppException
from backend.app.db.session import get_db
from backend.app.models.enums import UserRole
from backend.app.models.user import User
from backend.app.schemas.rewards import RewardsLeaderboardResponse
from backend.app.services.rewards_service import RewardsService

router = APIRouter(prefix="/rewards", tags=["Eco Rewards"])


@router.get(
    "/leaderboard",
    response_model=RewardsLeaderboardResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Citizen Rewards Leaderboard",
    description="Rank active citizen accounts by points derived from recorded activity.",
)
def get_rewards_leaderboard(
    skip: int = Query(default=0, ge=0, description="Pagination offset"),
    limit: int = Query(default=10, ge=1, le=50, description="Page size (max 50)"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RewardsLeaderboardResponse:
    """Return a paginated, authenticated view of citizen reward rankings."""
    if current_user.role != UserRole.CITIZEN:
        raise AppException(
            message="Operation permitted for Citizens only.",
            status_code=status.HTTP_403_FORBIDDEN,
            error_code="FORBIDDEN_ROLE",
        )
    return RewardsService.get_leaderboard(db=db, skip=skip, limit=limit)
