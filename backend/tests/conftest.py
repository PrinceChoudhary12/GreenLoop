"""Pytest configuration and fixtures for GreenLoop test suite."""

import io
import os
import sys
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

# Ensure root directory is on python path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.core.config import settings
from backend.app.main import app

# In-memory SQLite database for fast, isolated testing
TEST_DATABASE_URL = "sqlite:///:memory:"

test_engine = create_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(autouse=True)
def isolate_upload_storage(monkeypatch, tmp_path):
    """Keep tests out of real upload directories for each test."""
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path))


@pytest.fixture
def valid_png_bytes() -> bytes:
    """Provide a fully encoded PNG for upload tests."""
    output = io.BytesIO()
    Image.new("RGB", (2, 2), color=(32, 96, 64)).save(output, format="PNG")
    return output.getvalue()


@pytest.fixture(scope="session", autouse=True)
def setup_test_db():
    """Create in-memory tables once for the test session."""
    Base.metadata.create_all(bind=test_engine)
    yield
    Base.metadata.drop_all(bind=test_engine)


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    """Provide a fresh transactional session for test cases."""
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def client(db_session: Session, monkeypatch) -> Generator[TestClient, None, None]:
    """Provide a FastAPI TestClient with database session override."""
    # Rate-limit tests opt in with a separate file-backed SQLite store.
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", False)
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app, client=("192.0.2.10", 50000)) as test_client:
        yield test_client
    app.dependency_overrides.clear()
