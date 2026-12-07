#!/bin/sh
set -e

echo "==> Running pre-flight database migrations..."
python -m backend.scripts.run_migrations

echo "==> Starting GreenLoop FastAPI application with Uvicorn..."
exec python -m uvicorn backend.app.main:app --no-proxy-headers --host 0.0.0.0 --port "${PORT:-8000}" --workers "${WEB_CONCURRENCY:-2}"
