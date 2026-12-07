"""Tests for application health check endpoints."""

from fastapi import status
from fastapi.testclient import TestClient


def test_root_health_check(client: TestClient):
    """Test root GET /health endpoint."""
    response = client.get("/health")
    assert response.status_code == status.HTTP_200_OK

    data = response.json()
    assert data["status"] == "healthy"
    assert data["app_name"] == "GreenLoop"
    assert data["version"] == "1.0.0"
    assert "environment" in data
    assert "components" in data
    assert "database" in data["components"]
    assert data["components"]["database"]["status"] == "healthy"


def test_api_v1_health_check(client: TestClient):
    """Test versioned GET /api/v1/health endpoint."""
    response = client.get("/api/v1/health")
    assert response.status_code == status.HTTP_200_OK

    data = response.json()
    assert data["status"] == "healthy"
    assert data["app_name"] == "GreenLoop"
    assert "components" in data
    assert data["components"]["database"]["status"] == "healthy"


def test_readiness_maps_degraded_dependency_to_503(client, monkeypatch):
    from backend.app.services.health import HealthService

    original = HealthService.check_health
    def degraded(db):
        return original(db).model_copy(update={"status": "degraded"})

    monkeypatch.setattr(HealthService, "check_health", degraded)
    assert client.get("/health").status_code == 200
    response = client.get("/ready")
    assert response.status_code == 503
    assert response.json()["status"] == "degraded"
