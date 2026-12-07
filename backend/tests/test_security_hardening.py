"""Automated verification for production security hardening.

Tests security headers, request payload protection, magic byte signature checks,
and rate limiting protection.
"""

import io
from concurrent.futures import ThreadPoolExecutor
from ipaddress import ip_network

import pytest
from fastapi import UploadFile, status
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import sessionmaker

from backend.app.core import rate_limit
from backend.app.core.client_identity import resolve_client_ip
from backend.app.core.config import settings
from backend.app.core.exceptions import AppException
from backend.app.models.rate_limit import rate_limit_counters
from backend.app.repositories import rate_limit_repository as store
from backend.app.services.storage_service import StorageService


@pytest.fixture
def counter_store(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'counters.db'}")
    rate_limit_counters.create(engine)
    clock = [6000]
    monkeypatch.setattr(store, "SessionLocal", sessionmaker(bind=engine))
    monkeypatch.setattr(store, "database_epoch", lambda db, dialect: clock[0])
    yield engine, clock
    engine.dispose()


@pytest.fixture
def rate_limit_client(client, counter_store, monkeypatch):
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    return client


def test_security_headers_present_on_responses(client: TestClient):
    """Verify security headers (CSP, nosniff, DENY, etc.) are attached to API responses."""
    response = client.get("/health")
    assert response.status_code == status.HTTP_200_OK

    headers = response.headers
    assert headers.get("X-Content-Type-Options") == "nosniff"
    assert headers.get("X-Frame-Options") == "DENY"
    assert headers.get("X-XSS-Protection") == "1; mode=block"
    assert "default-src 'self'" in headers.get("Content-Security-Policy", "")
    assert headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"


def test_rate_limiting_enforcement(rate_limit_client: TestClient):
    """Verify rate limiter blocks excessive requests with 429 status and Retry-After header."""
    for hit in range(settings.RATE_LIMIT_AUTH_PER_MINUTE):
        res = rate_limit_client.post(
            "/api/v1/auth/login",
            json={"email": "nobody@example.com", "password": "wrongpassword123"},
        )
        assert res.status_code == 401
        assert int(res.headers["X-RateLimit-Remaining"]) == settings.RATE_LIMIT_AUTH_PER_MINUTE - hit - 1
    res = rate_limit_client.post("/api/v1/auth/login", json={})
    assert res.status_code == 429
    assert res.headers["Retry-After"] == "60"
    assert res.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"
    assert res.headers["X-Content-Type-Options"] == "nosniff"


@pytest.mark.parametrize(
    ("peer", "headers", "expected"),
    [
        ("192.0.2.10", [], "192.0.2.10"),
        ("192.0.2.10", ["198.51.100.42"], "192.0.2.10"),
        ("10.10.0.9", ["198.51.100.42"], "10.10.0.9"),
        ("10.10.0.2", ["198.51.100.42"], "198.51.100.42"),
        ("10.10.0.2", ["198.51.100.50, 198.51.100.42", "10.10.0.3"], "198.51.100.42"),
        ("10.10.0.2", ["198.51.100.42, malformed, 10.10.0.3"], "10.10.0.2"),
        ("10.10.0.2", ["10.10.0.3"], "10.10.0.2"),
        ("10.10.0.2", [], "10.10.0.2"),
        ("10.10.0.2", ["198.51.100.42,"], "10.10.0.2"),
        ("2001:db8:1::2", ["2001:db8:2::A"], "2001:db8:2::a"),
        ("::ffff:10.10.0.2", ["::ffff:198.51.100.42"], "198.51.100.42"),
        ("fe80::1%eth0", ["198.51.100.42"], "unknown"),
        ("10.10.0.2", [",".join(["10.10.0.3"] * 17)], "10.10.0.2"),
    ],
)
def test_client_identity_trust_boundary(peer, headers, expected):
    trusted = (ip_network("10.10.0.2"), ip_network("10.10.0.3"), ip_network("2001:db8:1::/64"))
    assert resolve_client_ip(peer, headers, trusted) == expected


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/v1/auth/login"),
        ("POST", "/api/v1/auth/register"),
        ("POST", "/api/v1/auth/register/collector"),
        ("PUT", "/api/v1/auth/me/password"),
    ],
)
def test_auth_routes_share_quota_independent_of_untrusted_headers(
    rate_limit_client, monkeypatch, method, path,
):
    monkeypatch.setattr(settings, "RATE_LIMIT_AUTH_PER_MINUTE", 1)
    first = rate_limit_client.request(method, path, json={}, headers={"X-Forwarded-For": "198.51.100.1"})
    assert first.status_code in (401, 422)
    assert first.headers["X-RateLimit-Remaining"] == "0"
    response = rate_limit_client.post(
        "/api/v1/auth/login", json={}, headers={"X-Forwarded-For": "198.51.100.2"},
    )
    assert response.status_code == 429
    ordinary = rate_limit_client.post("/api/v1/reports", data={})
    assert ordinary.status_code in (401, 422)
    assert int(ordinary.headers["X-RateLimit-Limit"]) == settings.RATE_LIMIT_API_PER_MINUTE


@pytest.mark.parametrize("path", ["/api/v1/auth/login", "/api/v1/reports"])
def test_store_failure_stops_protected_requests_without_disclosing_details(
    rate_limit_client, monkeypatch, path,
):
    def unavailable(*args):
        raise SQLAlchemyError("synthetic internal details")

    monkeypatch.setattr(rate_limit, "consume_request", unavailable)
    response = rate_limit_client.post(path, json={})
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "5"
    assert response.json()["error"]["code"] == "RATE_LIMIT_UNAVAILABLE"
    assert "synthetic internal details" not in response.text
    assert rate_limit_client.get("/health").status_code == 200


def test_counter_expires_and_remains_shared_across_connections(counter_store):
    engine, clock = counter_store
    clock[0] = 6059
    assert store.consume_request("192.0.2.1", "auth", 1) == (True, 0, 0)
    assert store.consume_request("192.0.2.2", "auth", 1) == (True, 0, 0)
    engine.dispose()
    assert store.consume_request("192.0.2.1", "auth", 1) == (False, 0, 1)
    clock[0] = 6060
    assert store.consume_request("192.0.2.1", "auth", 1) == (True, 0, 0)


def test_concurrent_requests_do_not_overspend_sqlite_quota(counter_store):
    with ThreadPoolExecutor(max_workers=8) as pool:
        decisions = list(pool.map(lambda _: store.consume_request("192.0.2.1", "auth", 4), range(24)))
    assert sum(decision[0] for decision in decisions) == 4
    assert sorted(decision[1] for decision in decisions if decision[0]) == [0, 1, 2, 3]


def test_counter_cleanup_removes_a_bounded_batch_and_retains_recent_windows(counter_store):
    engine, _ = counter_store
    with engine.begin() as db:
        db.execute(rate_limit_counters.insert(), [
            {"window_start": window, "category": "auth", "client_ip": f"192.0.2.{index}", "hits": 1}
            for window, count in [(5820, 70), (5940, 1)]
            for index in range(1, count + 1)
        ])
    for expected in (38, 6, 0):
        assert store.consume_request("192.0.2.1", "auth", 4)[0]
        with engine.connect() as db:
            counters = rate_limit_counters.c
            assert db.scalar(select(func.count()).select_from(rate_limit_counters).where(counters.window_start < 5940)) == expected
            assert db.scalar(select(counters.hits).where(counters.window_start == 5940)) == 1


@pytest.mark.asyncio
async def test_storage_rejects_disguised_file_signature():
    """Verify storage rejects non-image files masquerading as images via fake mime types."""
    # Text content disguised as image/jpeg
    fake_payload = io.BytesIO(b"<!DOCTYPE html><html><script>alert(1)</script></html>")
    upload = UploadFile(
        filename="exploit.jpg",
        file=fake_payload,
        headers={"content-type": "image/jpeg"},
    )

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.status_code == 400
    assert exc_info.value.error_code == "INVALID_FILE_SIGNATURE"


def test_request_payload_too_large_rejection(client: TestClient):
    """Verify requests with Content-Length exceeding maximum allowed bytes are rejected with 413."""
    headers = {"content-length": str(15 * 1024 * 1024)}  # 15 MB
    res = client.post("/api/v1/auth/login", json={}, headers=headers)
    assert res.status_code == status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    assert res.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"
