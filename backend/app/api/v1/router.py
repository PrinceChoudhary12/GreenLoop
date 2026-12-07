"""API v1 master router."""

from fastapi import APIRouter
from backend.app.api.v1.endpoints import (
    activity,
    admin,
    analytics,
    auth,
    collectors,
    health,
    location,
    messaging,
    notifications,
    pickups,
    recycling_centers,
    reports,
    rewards,
    search,
)

api_v1_router = APIRouter()
api_v1_router.include_router(health.router, tags=["Health"])
api_v1_router.include_router(auth.router)
api_v1_router.include_router(collectors.router)
api_v1_router.include_router(reports.router)
api_v1_router.include_router(admin.router)
api_v1_router.include_router(pickups.router)
api_v1_router.include_router(notifications.router)
api_v1_router.include_router(activity.router)
api_v1_router.include_router(analytics.router)
api_v1_router.include_router(messaging.router)
api_v1_router.include_router(location.router)
api_v1_router.include_router(search.router, prefix="/search", tags=["Search"])
api_v1_router.include_router(recycling_centers.router)
api_v1_router.include_router(rewards.router)
