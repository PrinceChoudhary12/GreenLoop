"""GreenLoop FastAPI application entrypoint."""

import os
from contextlib import asynccontextmanager
from pathlib import Path

from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from typing import AsyncGenerator
from fastapi import FastAPI, Depends, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.app.api.v1.router import api_v1_router
from backend.app.core.config import settings
from backend.app.core.exceptions import register_exception_handlers
from backend.app.core.logging import get_logger, setup_logging
from backend.app.core.rate_limit import RateLimitMiddleware
from backend.app.core.security_headers import SecurityHeadersMiddleware
from backend.app.db.base import Base
from backend.app.db.session import engine, get_db
from backend.app.schemas.health import HealthResponse
from backend.app.services.health import HealthService

# Initialize application logging
setup_logging()
logger = get_logger("greenloop.app")


def prepare_local_schema() -> None:
    # Initialize base database tables if not present
    Base.metadata.create_all(bind=engine)

    # Ensure schema evolution for existing local SQLite database
    try:
        with engine.connect() as conn:
            cursor = conn.connection.cursor()
            cursor.execute("PRAGMA table_info(waste_reports)")
            columns = [row[1] for row in cursor.fetchall()]
            if columns and "collector_id" not in columns:
                conn.execute(text("ALTER TABLE waste_reports ADD COLUMN collector_id INTEGER REFERENCES users(id)"))
                conn.commit()
                logger.info("Migrated SQLite schema: added 'collector_id' column to waste_reports.")

            # Create partial unique index to ensure at most one active pickup per waste report
            conn.execute(text("""
                CREATE UNIQUE INDEX IF NOT EXISTS uq_active_pickup_per_report
                ON pickups (report_id)
                WHERE status IN ('REQUESTED', 'SCHEDULED', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS')
            """))
            conn.commit()
            logger.info("Ensured partial unique index uq_active_pickup_per_report on pickups.")
    except Exception as exc:
        logger.warning("Local schema preparation notice (%s).", type(exc).__name__)



def verify_migration_head() -> None:
    migrations = ScriptDirectory(str(Path(__file__).resolve().parents[1] / "alembic"))
    expected = migrations.get_heads()
    with engine.connect() as connection:
        current = MigrationContext.configure(connection).get_current_heads()
    if len(expected) != 1 or set(current) != set(expected):
        raise RuntimeError("Database schema is not at the packaged Alembic head.")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Check the production revision without issuing schema writes."""
    os.makedirs(os.path.abspath(settings.UPLOAD_DIR), exist_ok=True)
    if settings.APP_ENV.strip().casefold() in ("production", "prod", "staging"):
        verify_migration_head()
    else:
        prepare_local_schema()
    yield
    logger.info("Shutting down %s.", settings.APP_NAME)


def create_application() -> FastAPI:
    """Factory function to configure and instantiate the FastAPI app."""
    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description="Socially useful waste-management and recycling platform API.",
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
        lifespan=lifespan,
    )

    # Rate Limiting Middleware
    app.add_middleware(RateLimitMiddleware)

    # Check request sizes before charging quotas and add headers to limit responses.
    app.add_middleware(SecurityHeadersMiddleware)

    # CORS Middleware
    if settings.BACKEND_CORS_ORIGINS:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.BACKEND_CORS_ORIGINS,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    # Exception Handling
    register_exception_handlers(app)

    # Root health endpoint (for load balancers and container monitors)
    @app.get(
        "/health",
        response_model=HealthResponse,
        status_code=status.HTTP_200_OK,
        tags=["Health"],
        summary="Root Health Check",
    )
    def root_health(db: Session = Depends(get_db)) -> HealthResponse:
        return HealthService.check_health(db)

    @app.get("/ready", response_model=HealthResponse, tags=["Health"])
    def readiness(response: Response, db: Session = Depends(get_db)) -> HealthResponse:
        health = HealthService.check_health(db)
        if health.status != "healthy":
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return health

    # API v1 Router
    app.include_router(api_v1_router, prefix=settings.API_V1_STR)

    return app


app = create_application()
