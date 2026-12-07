# syntax=docker/dockerfile:1
FROM python:3.11-alpine AS dependencies

COPY backend/requirements-runtime.txt /tmp/requirements-runtime.txt
RUN python -m venv --without-pip /opt/venv && \
    python -m pip --python /opt/venv install --no-cache-dir -r /tmp/requirements-runtime.txt

FROM python:3.11-alpine AS runtime

# Set runtime environment variables
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    PATH=/opt/venv/bin:$PATH \
    UPLOAD_DIR=/app/uploads

WORKDIR /app

RUN apk upgrade --no-cache && \
    /usr/local/bin/python -m pip uninstall -y pip setuptools wheel && \
    rm -rf /usr/local/lib/python3.11/ensurepip && \
    addgroup -g 10001 -S appgroup && \
    adduser -u 10001 -S -D -H -G appgroup appuser && \
    install -d -m 0750 -o 10001 -g 10001 /app/uploads

COPY --from=dependencies /opt/venv /opt/venv
COPY backend/app/ /app/backend/app/
COPY backend/alembic/ /app/backend/alembic/
COPY backend/alembic.ini /app/backend/alembic.ini
COPY alembic.ini /app/alembic.ini
COPY backend/scripts/check_health.py backend/scripts/create_admin.py backend/scripts/run_migrations.py /app/backend/scripts/
COPY --chmod=0555 backend/entrypoint.sh /app/backend/entrypoint.sh

# Switch to non-root execution
USER appuser

# Container healthcheck targeting root health probe
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD ["python", "-m", "backend.scripts.check_health"]

EXPOSE 8000

ENTRYPOINT ["/app/backend/entrypoint.sh"]
