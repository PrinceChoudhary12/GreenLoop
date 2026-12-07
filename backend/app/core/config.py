"""Application configuration using Pydantic Settings."""

import json
import re
import secrets
from functools import cached_property
from ipaddress import IPv4Network, IPv6Network, ip_network
from typing import Any, List, Literal, Optional, Union

from pydantic import (
    Field,
    ModelWrapValidatorHandler,
    SecretStr,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, SettingsConfigDict


def signing_secret_problem(value: str) -> Optional[str]:
    """Return a safe diagnostic for a signing key that cannot be used."""
    if len(value.strip()) < 32:
        return "SECRET_KEY must be at least 32 characters long."
    if not value.isprintable() or any(character.isspace() for character in value):
        return "SECRET_KEY must contain only printable, non-whitespace characters."

    # Normalize spelling for detection only. JWTs must use the original key.
    normalized = re.sub(r"[\W_]+", "-", value.casefold())
    placeholder_markers = ("greenloop-dev", "replace-with", "change-in-production", "placeholder")
    if len(set(value)) < 16 or any(marker in normalized for marker in placeholder_markers):
        return (
            "SECRET_KEY must be a sufficiently unpredictable string generated outside source control. "
            "Cannot use development defaults or known placeholder tokens."
        )
    return None


class Settings(BaseSettings):
    """GreenLoop environment settings."""

    # Application info
    APP_NAME: str = "GreenLoop"
    APP_VERSION: str = "1.0.0"
    APP_ENV: str = "development"
    DEBUG: bool = True
    API_V1_STR: str = "/api/v1"

    # Server settings
    HOST: str = "127.0.0.1"
    PORT: int = 8000

    # Logging
    LOG_LEVEL: str = "INFO"

    # Database
    DATABASE_URL: str = "sqlite:///./greenloop.db"

    # Authentication & Security
    SECRET_KEY: SecretStr = Field(
        default_factory=lambda: SecretStr(secrets.token_urlsafe(48)),
        repr=False,
    )
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24  # 24 hours

    # File Uploads
    UPLOAD_DIR: str = "uploads"
    MAX_IMAGE_SIZE_BYTES: int = Field(default=5 * 1024 * 1024, gt=0)
    MAX_IMAGE_PIXELS: int = Field(default=20_000_000, gt=0)
    ALLOWED_IMAGE_TYPES: List[str] = [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/jpg",
    ]

    # Cloud Object Storage (optional for production persistence: Cloudinary or Supabase)
    CLOUDINARY_URL: Optional[str] = None
    CLOUDINARY_CLOUD_NAME: Optional[str] = None
    CLOUDINARY_API_KEY: Optional[str] = None
    CLOUDINARY_API_SECRET: Optional[str] = None
    SUPABASE_URL: Optional[str] = None
    SUPABASE_KEY: Optional[str] = None
    SUPABASE_BUCKET: str = "uploads"

    # CORS origins
    # Type is Union[List[str], str] so pydantic-settings v2 does NOT attempt
    # JSON-decoding before our validator runs (it only auto-decodes List[str]).
    BACKEND_CORS_ORIGINS: Union[List[str], str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5175",
        "http://127.0.0.1:5175",
        "http://localhost:3000",
    ]

    @field_validator("BACKEND_CORS_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        """Parse CORS origins whether supplied as JSON string or list."""
        if isinstance(v, str) and not v.startswith("["):
            return [i.strip() for i in v.split(",") if i.strip()]
        elif isinstance(v, str) and v.startswith("["):
            return json.loads(v)
        return v

    # Security & Hardening
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_AUTH_PER_MINUTE: int = Field(default=30, ge=1, le=100_000)
    RATE_LIMIT_API_PER_MINUTE: int = Field(default=150, ge=1, le=100_000)
    PROXY_MODE: Literal["direct", "forwarded"] = "direct"
    TRUSTED_PROXY_NETWORKS: str = ""
    ENABLE_SECURITY_HEADERS: bool = True
    MAX_REQUEST_BODY_BYTES: int = 10 * 1024 * 1024  # 10 MB

    @cached_property
    def trusted_proxy_cidrs(self) -> tuple[IPv4Network | IPv6Network, ...]:
        """Parse explicit transport-peer addresses and networks."""
        if not self.TRUSTED_PROXY_NETWORKS.strip():
            return ()
        entries = self.TRUSTED_PROXY_NETWORKS.split(",")
        if len(entries) > 64:
            raise ValueError("TRUSTED_PROXY_NETWORKS may contain at most 64 entries.")
        try:
            networks = tuple(ip_network(entry.strip()) for entry in entries)
        except ValueError:
            raise ValueError("TRUSTED_PROXY_NETWORKS must contain valid IP addresses or CIDRs.") from None
        if any(
            network.prefixlen == 0
            or "%" in str(network)
            or (isinstance(network, IPv6Network) and network.network_address.ipv4_mapped is not None)
            for network in networks
        ):
            raise ValueError("TRUSTED_PROXY_NETWORKS excludes wildcard, scoped and IPv4-mapped networks.")
        return networks

    @model_validator(mode="after")
    def validate_production_hardening(self) -> "Settings":
        """Strict production environment configuration validation.

        Ensures production startup fails immediately and clearly when secrets
        are missing, weak, or left as development placeholder defaults.
        """
        is_production = self.APP_ENV.strip().casefold() in ("production", "prod")
        secret_problem = signing_secret_problem(self.SECRET_KEY.get_secret_value())
        if (self.PROXY_MODE == "forwarded") != bool(self.trusted_proxy_cidrs):
            raise ValueError("Use an explicit TRUSTED_PROXY_NETWORKS list only in forwarded proxy mode.")

        if is_production:
            if not self.RATE_LIMIT_ENABLED:
                raise ValueError("Production configuration error: RATE_LIMIT_ENABLED must be enabled.")
            if "SECRET_KEY" not in self.model_fields_set:
                raise ValueError(
                    "Production configuration error: SECRET_KEY must be explicitly configured."
                )

            # 1. DEBUG must be explicitly False
            if self.DEBUG:
                raise ValueError(
                    "Production configuration error: DEBUG must be set to False in production. "
                    "Running with DEBUG=True leaks sensitive debug internals and stack traces."
                )

            # 2. Strict SECRET_KEY validation
            if secret_problem:
                raise ValueError(f"Production configuration error: {secret_problem}")

            # 3. Database URL and credential validation
            db_url_str = (self.DATABASE_URL or "").strip()
            db_url_lower = db_url_str.lower()
            if not db_url_str:
                raise ValueError(
                    "Production configuration error: DATABASE_URL must be explicitly configured in production. "
                    "Cannot be empty or whitespace."
                )
            if "sqlite" in db_url_lower:
                raise ValueError(
                    "Production configuration error: DATABASE_URL cannot use SQLite in production. "
                    "A managed PostgreSQL connection (postgresql+psycopg2://) is required."
                )

            disallowed_db_placeholders = [
                "greenloop_secure_password_replace_in_prod",
                "replace_with_strong_database_password_min_24_chars",
                ":password@",
                ":postgres@",
                ":root@",
                ":123456@",
            ]
            for placeholder in disallowed_db_placeholders:
                if placeholder in db_url_lower:
                    raise ValueError(
                        f"Production configuration error: DATABASE_URL contains insecure placeholder password '{placeholder}'. "
                        "A unique production database password must be configured outside source control."
                    )

            # 4. CORS Origins validation
            dev_default_origins = {
                "http://localhost:5173",
                "http://127.0.0.1:5173",
                "http://localhost:5175",
                "http://127.0.0.1:5175",
                "http://localhost:3000",
            }
            current_origins = (
                set(self.BACKEND_CORS_ORIGINS)
                if isinstance(self.BACKEND_CORS_ORIGINS, list)
                else set()
            )
            if not current_origins or current_origins == dev_default_origins:
                raise ValueError(
                    "Production configuration error: BACKEND_CORS_ORIGINS cannot silently fall back to "
                    "development localhost defaults. Specify approved production client domains (e.g., https://yourdomain.com)."
                )
            if "*" in current_origins:
                raise ValueError(
                    "Production configuration error: BACKEND_CORS_ORIGINS cannot contain wildcard '*' when "
                    "allow_credentials=True. Specify explicit approved client origins."
                )
        elif secret_problem:
            self.SECRET_KEY = SecretStr(secrets.token_urlsafe(48))

        return self

    @model_validator(mode="wrap")
    @classmethod
    def redact_validation_inputs(
        cls, data: Any, handler: ModelWrapValidatorHandler["Settings"]
    ) -> "Settings":
        """Remove raw settings from formatted and structured validation errors."""
        try:
            return handler(data)
        except ValidationError as error:
            # A model-level error can include the entire input mapping.
            safe_errors = error.errors(include_input=False, include_url=False)
            title = error.title
        raise ValidationError.from_exception_data(title, safe_errors, hide_input=True)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
        hide_input_in_errors=True,
    )


settings = Settings()

