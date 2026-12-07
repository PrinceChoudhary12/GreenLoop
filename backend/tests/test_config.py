"""Tests for application configuration and production hardening."""

import secrets

import pytest
from pydantic import ValidationError
from backend.app.core.config import Settings


LEGACY_DEV_SECRET = "greenloop-dev-secret-key-change-in-production-min-32-chars-long"
SYNTHETIC_PROD_DB = "postgresql+psycopg2://qa:synthetic@127.0.0.1:5432/isolated"
SYNTHETIC_PROD_CORS = "https://qa.invalid"


def test_default_settings():
    """Verify default settings instantiation and values in development."""
    settings = Settings()
    assert settings.APP_NAME == "GreenLoop"
    assert settings.APP_VERSION == "1.0.0"
    assert settings.API_V1_STR == "/api/v1"
    assert isinstance(settings.BACKEND_CORS_ORIGINS, list)
    assert len(settings.BACKEND_CORS_ORIGINS) > 0


@pytest.mark.parametrize("setting_name", ["MAX_IMAGE_SIZE_BYTES", "MAX_IMAGE_PIXELS"])
@pytest.mark.parametrize("invalid_value", [0, -1])
def test_image_limits_must_be_positive(setting_name: str, invalid_value: int):
    with pytest.raises(ValidationError):
        Settings(**{setting_name: invalid_value})


def test_cors_origins_parsing_comma_separated():
    """Verify CORS origins parsed from comma-separated string."""
    settings = Settings(BACKEND_CORS_ORIGINS="http://localhost:3000,http://example.com")
    assert "http://localhost:3000" in settings.BACKEND_CORS_ORIGINS
    assert "http://example.com" in settings.BACKEND_CORS_ORIGINS


# ==============================================================================
# PRODUCTION CONFIGURATION HARDENING TESTS
# ==============================================================================

VALID_PROD_SECRET = secrets.token_urlsafe(48)
VALID_PROD_DB = "postgresql+psycopg2://user:RealProductionPass2026!@db:5432/greenloop"
VALID_PROD_CORS = "https://greencycle.eco,https://app.greencycle.eco"


@pytest.mark.parametrize("networks", ["*", "0.0.0.0/0", "::/0", "192.0.2.3/24", "192.0.2.1,", "fe80::1%eth0"])
def test_forwarded_proxy_mode_rejects_unsafe_networks(networks):
    with pytest.raises(ValidationError, match="TRUSTED_PROXY_NETWORKS"):
        Settings(_env_file=None, PROXY_MODE="forwarded", TRUSTED_PROXY_NETWORKS=networks)


def test_production_forwarded_mode_requires_an_explicit_allowlist():
    with pytest.raises(ValidationError, match="TRUSTED_PROXY_NETWORKS"):
        Settings(
            _env_file=None, APP_ENV="production", DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET, DATABASE_URL=SYNTHETIC_PROD_DB,
            BACKEND_CORS_ORIGINS=SYNTHETIC_PROD_CORS,
            PROXY_MODE="forwarded", TRUSTED_PROXY_NETWORKS="",
        )


def test_explicit_proxy_allowlist_accepts_hosts_and_networks():
    config = Settings(
        _env_file=None, PROXY_MODE="forwarded",
        TRUSTED_PROXY_NETWORKS="192.0.2.10, 2001:db8:abcd::/64",
    )
    assert [str(network) for network in config.trusted_proxy_cidrs] == ["192.0.2.10/32", "2001:db8:abcd::/64"]
    with pytest.raises(ValidationError, match="forwarded proxy mode"):
        Settings(_env_file=None, PROXY_MODE="direct", TRUSTED_PROXY_NETWORKS="192.0.2.10")


@pytest.mark.parametrize("limit", [0, -1, 100_001])
def test_rate_limit_settings_reject_invalid_quotas(limit):
    with pytest.raises(ValidationError, match="RATE_LIMIT_AUTH_PER_MINUTE"):
        Settings(_env_file=None, RATE_LIMIT_AUTH_PER_MINUTE=limit)


def test_production_cannot_disable_rate_limits():
    with pytest.raises(ValidationError, match="RATE_LIMIT_ENABLED"):
        Settings(
            _env_file=None, APP_ENV="production", DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET, DATABASE_URL=SYNTHETIC_PROD_DB,
            BACKEND_CORS_ORIGINS=SYNTHETIC_PROD_CORS, RATE_LIMIT_ENABLED=False,
        )


def test_production_accepts_valid_hardened_config():
    """Verify production startup succeeds when all production secrets and origins are valid."""
    settings = Settings(
        _env_file=None,
        APP_ENV="production",
        DEBUG=False,
        SECRET_KEY=VALID_PROD_SECRET,
        DATABASE_URL=VALID_PROD_DB,
        BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
    )
    assert settings.APP_ENV == "production"
    assert settings.DEBUG is False
    assert settings.SECRET_KEY.get_secret_value() == VALID_PROD_SECRET
    assert "https://greencycle.eco" in settings.BACKEND_CORS_ORIGINS


def test_production_accepts_secret_from_environment(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DEBUG", "False")
    monkeypatch.setenv("SECRET_KEY", VALID_PROD_SECRET)
    monkeypatch.setenv("DATABASE_URL", SYNTHETIC_PROD_DB)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", SYNTHETIC_PROD_CORS)

    settings = Settings(_env_file=None)

    assert "SECRET_KEY" in settings.model_fields_set
    assert settings.SECRET_KEY.get_secret_value() == VALID_PROD_SECRET


def test_production_rejects_debug_true():
    """Verify production startup fails if DEBUG is True."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=True,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL=VALID_PROD_DB,
            BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
        )
    assert "DEBUG must be set to False in production" in str(exc_info.value)


@pytest.mark.parametrize(
    "placeholder_secret",
    [
        "greenloop-dev-secret-key-change-in-production-min-32-chars-long",
        "greenloop-production-secret-key-replace-with-secure-32-chars-token",
        "replace_with_strong_secret_key_minimum_32_characters_long",
        "some-placeholder-secret-key-that-is-long-enough-32",
        "change-in-production-secret-key-for-greenloop-32",
    ],
)
def test_production_rejects_placeholder_secret_key(placeholder_secret: str):
    """Verify production startup fails when SECRET_KEY matches known placeholders."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=placeholder_secret,
            DATABASE_URL=VALID_PROD_DB,
            BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
        )
    assert "Cannot use development defaults or known placeholder tokens" in str(exc_info.value)
    assert placeholder_secret not in str(exc_info.value)


def test_production_rejects_short_secret_key():
    """Verify production startup fails when SECRET_KEY is shorter than 32 characters."""
    short_secret = "short-secret-12345"
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=short_secret,
            DATABASE_URL=VALID_PROD_DB,
            BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
        )
    assert "SECRET_KEY must be at least 32 characters long" in str(exc_info.value)
    assert short_secret not in str(exc_info.value)


def test_production_rejects_missing_secret(monkeypatch):
    monkeypatch.delenv("SECRET_KEY", raising=False)
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            DATABASE_URL=SYNTHETIC_PROD_DB,
            BACKEND_CORS_ORIGINS=SYNTHETIC_PROD_CORS,
        )
    assert "SECRET_KEY must be explicitly configured" in str(exc_info.value)


def test_production_rejects_low_entropy_secret():
    weak_secret = "x" * 64
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=weak_secret,
            DATABASE_URL=SYNTHETIC_PROD_DB,
            BACKEND_CORS_ORIGINS=SYNTHETIC_PROD_CORS,
        )
    assert "sufficiently unpredictable" in str(exc_info.value)
    assert weak_secret not in str(exc_info.value)


@pytest.mark.parametrize(
    ("secret", "message"),
    [
        pytest.param("", "at least 32 characters", id="empty"),
        pytest.param(" " * 40, "at least 32 characters", id="whitespace-only"),
        pytest.param(VALID_PROD_SECRET + "\n", "printable, non-whitespace", id="trailing-newline"),
        pytest.param(VALID_PROD_SECRET + "\x00", "printable, non-whitespace", id="embedded-control"),
        pytest.param(
            "greenloop-production-secret-REPLACE.WITH-secure-32-chars",
            "known placeholder tokens",
            id="mixed-case-and-separators",
        ),
    ],
)
def test_production_alias_rejects_invalid_signing_secrets(secret, message):
    with pytest.raises(ValidationError, match=message) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV=" PrOd ",
            DEBUG=False,
            SECRET_KEY=secret,
            DATABASE_URL=SYNTHETIC_PROD_DB,
            BACKEND_CORS_ORIGINS=SYNTHETIC_PROD_CORS,
        )

    assert all(error.get("input") is None for error in exc_info.value.errors())


def test_settings_validation_errors_redact_configured_signing_secret():
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=True,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL=SYNTHETIC_PROD_DB,
            BACKEND_CORS_ORIGINS=SYNTHETIC_PROD_CORS,
        )

    assert VALID_PROD_SECRET not in exc_info.value.json()


def test_development_uses_ephemeral_secret_instead_of_legacy_default():
    settings = Settings(
        _env_file=None,
        APP_ENV="development",
        DEBUG=True,
        SECRET_KEY=LEGACY_DEV_SECRET,
    )
    assert settings.SECRET_KEY.get_secret_value() != LEGACY_DEV_SECRET
    assert len(settings.SECRET_KEY.get_secret_value()) >= 32


def test_test_environment_uses_ephemeral_secret_when_unconfigured(monkeypatch):
    monkeypatch.delenv("SECRET_KEY", raising=False)
    settings = Settings(_env_file=None, APP_ENV="test", DEBUG=False)
    assert "SECRET_KEY" not in settings.model_fields_set
    assert len(settings.SECRET_KEY.get_secret_value()) >= 32


def test_settings_repr_does_not_expose_secret():
    secret = secrets.token_urlsafe(48)
    settings = Settings(_env_file=None, SECRET_KEY=secret)
    assert secret not in repr(settings)


def test_jwt_signing_and_verification_use_configured_secret(monkeypatch):
    from backend.app.core import security

    configured_secret = secrets.token_urlsafe(48)
    settings = Settings(
        _env_file=None,
        APP_ENV="production",
        DEBUG=False,
        SECRET_KEY=configured_secret,
        DATABASE_URL=SYNTHETIC_PROD_DB,
        BACKEND_CORS_ORIGINS=SYNTHETIC_PROD_CORS,
    )
    monkeypatch.setattr(security, "settings", settings)

    token = security.create_access_token("synthetic-user")

    assert security.decode_access_token(token)["sub"] == "synthetic-user"
    assert settings.SECRET_KEY.get_secret_value() == configured_secret
    monkeypatch.setattr(
        security,
        "settings",
        Settings(
            _env_file=None,
            APP_ENV="test",
            SECRET_KEY=secrets.token_urlsafe(48),
        ),
    )
    assert security.decode_access_token(token) is None


def test_production_rejects_sqlite_database():
    """Verify production startup fails when DATABASE_URL uses SQLite."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL="sqlite:///./production.db",
            BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
        )
    assert "DATABASE_URL cannot use SQLite in production" in str(exc_info.value)


@pytest.mark.parametrize(
    "placeholder_db_url",
    [
        "postgresql+psycopg2://user:greenloop_secure_password_replace_in_prod@db:5432/greenloop",
        "postgresql+psycopg2://user:replace_with_strong_database_password_min_24_chars@db:5432/greenloop",
        "postgresql+psycopg2://postgres:password@db:5432/greenloop",
        "postgresql+psycopg2://user:root@db:5432/greenloop",
    ],
)
def test_production_rejects_placeholder_database_password(placeholder_db_url: str):
    """Verify production startup fails when DATABASE_URL contains default/placeholder passwords."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL=placeholder_db_url,
            BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
        )
    assert "contains insecure placeholder password" in str(exc_info.value)


def test_production_rejects_default_dev_cors_origins():
    """Verify production startup fails when BACKEND_CORS_ORIGINS is left as development defaults."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL=VALID_PROD_DB,
            # Leaving BACKEND_CORS_ORIGINS to default dev list
        )
    assert "BACKEND_CORS_ORIGINS cannot silently fall back to development localhost defaults" in str(exc_info.value)


def test_production_rejects_empty_database_url():
    """Verify production startup fails when DATABASE_URL is empty."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL="",
            BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
        )
    assert "DATABASE_URL must be explicitly configured in production" in str(exc_info.value)


def test_production_rejects_whitespace_database_url():
    """Verify production startup fails when DATABASE_URL is whitespace-only."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL="   \t\n  ",
            BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
        )
    assert "DATABASE_URL must be explicitly configured in production" in str(exc_info.value)


@pytest.mark.parametrize(
    "wildcard_cors",
    [
        "*",
        "https://app.greencycle.eco,*",
        "*,https://example.com",
    ],
)
def test_production_rejects_wildcard_cors_origins(wildcard_cors: str):
    """Verify production startup fails when BACKEND_CORS_ORIGINS contains wildcard '*'."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            _env_file=None,
            APP_ENV="production",
            DEBUG=False,
            SECRET_KEY=VALID_PROD_SECRET,
            DATABASE_URL=VALID_PROD_DB,
            BACKEND_CORS_ORIGINS=wildcard_cors,
        )
    assert "BACKEND_CORS_ORIGINS cannot contain wildcard '*'" in str(exc_info.value)


def test_production_accepts_external_postgresql_database_url():
    """Verify production startup accepts a valid external PostgreSQL connection string."""
    external_url = "postgresql+psycopg2://rds_admin:StrongProdDbPass2026!@aws-rds-cluster.internal:5432/greencycle_prod"
    settings = Settings(
        APP_ENV="production",
        DEBUG=False,
        SECRET_KEY=VALID_PROD_SECRET,
        DATABASE_URL=external_url,
        BACKEND_CORS_ORIGINS=VALID_PROD_CORS,
    )
    assert settings.DATABASE_URL == external_url


def test_development_allows_development_defaults():
    """Verify development environment preserves local developer workflow without errors."""
    dev_settings = Settings(
        _env_file=None,
        APP_ENV="development",
        DEBUG=True,
        SECRET_KEY=LEGACY_DEV_SECRET,
    )
    assert dev_settings.APP_ENV == "development"
    assert dev_settings.DEBUG is True
    assert "sqlite" in dev_settings.DATABASE_URL
    assert dev_settings.SECRET_KEY.get_secret_value() != LEGACY_DEV_SECRET


