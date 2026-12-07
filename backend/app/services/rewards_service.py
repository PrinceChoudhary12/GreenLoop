"""Read-only rewards calculations backed by immutable activity records."""

from sqlalchemy.orm import Session

from backend.app.repositories.rewards_repository import RewardsRepository
from backend.app.schemas.rewards import RewardsLeaderboardResponse


class RewardsService:
    """Reward-related business logic."""

    @staticmethod
    def get_leaderboard(
        db: Session,
        skip: int = 0,
        limit: int = 10,
    ) -> RewardsLeaderboardResponse:
        """Return the requested page of active citizen rankings."""
        data = RewardsRepository(db).get_citizen_leaderboard(skip=skip, limit=limit)
        return RewardsLeaderboardResponse.model_validate(data)
