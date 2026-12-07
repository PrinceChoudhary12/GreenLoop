"""Apply shared rate limits at the API boundary."""

from fastapi import Request
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

from backend.app.core.client_identity import resolve_client_ip
from backend.app.core.config import settings
from backend.app.core.logging import get_logger
from backend.app.repositories.rate_limit_repository import consume_request


logger = get_logger("greenloop.rate_limit")
AUTH_PATHS = {"/auth/login", "/auth/register", "/auth/register/collector", "/auth/me/password"}


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Apply the authentication or general API quota before route processing."""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path.rstrip("/")
        prefix = settings.API_V1_STR
        if not settings.RATE_LIMIT_ENABLED or not path.startswith(f"{prefix}/") or path == f"{prefix}/health":
            return await call_next(request)

        client_ip = resolve_client_ip(
            request.client.host if request.client else "",
            request.headers.getlist("x-forwarded-for"),
            settings.trusted_proxy_cidrs,
        )
        if path.removeprefix(prefix) in AUTH_PATHS:
            category, limit = "auth", settings.RATE_LIMIT_AUTH_PER_MINUTE
        else:
            category, limit = "api", settings.RATE_LIMIT_API_PER_MINUTE

        try:
            allowed, remaining, retry_after = await run_in_threadpool(
                consume_request, client_ip, category, limit
            )
        except SQLAlchemyError:
            logger.warning("Shared rate-limit storage unavailable.")
            return JSONResponse(
                status_code=503,
                content={
                    "error": {
                        "code": "RATE_LIMIT_UNAVAILABLE",
                        "message": "Request protection is temporarily unavailable. Please try again.",
                        "details": {},
                    }
                },
                headers={"Retry-After": "5"},
            )

        headers = {"X-RateLimit-Limit": str(limit), "X-RateLimit-Remaining": str(remaining)}
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={
                    "error": {
                        "code": "RATE_LIMIT_EXCEEDED",
                        "message": f"Too many requests. Please wait {retry_after} seconds before retrying.",
                        "details": {"retry_after_seconds": retry_after},
                    }
                },
                headers={**headers, "Retry-After": str(retry_after)},
            )

        response = await call_next(request)
        response.headers.update(headers)
        return response
