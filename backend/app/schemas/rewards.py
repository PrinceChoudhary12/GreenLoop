"""Response schemas for activity-derived rewards."""

from typing import List

from pydantic import BaseModel


class RewardsLeaderboardEntry(BaseModel):
    """A public citizen leaderboard row without account credentials."""

    rank: int
    user_id: int
    name: str
    points: int
    reports: int
    pickups: int
    completed_pickups: int


class RewardsLeaderboardResponse(BaseModel):
    """Paginated citizen rewards leaderboard."""

    entries: List[RewardsLeaderboardEntry]
    total: int
