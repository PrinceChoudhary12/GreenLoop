"""User schemas and request/response models."""

import datetime
import re
import unicodedata
from pydantic import BaseModel, ConfigDict, Field, field_validator
from backend.app.models.enums import UserRole


def _clean_name(value: str) -> str:
    name = value.strip()
    if len(name) < 2:
        raise ValueError("Name must contain at least 2 non-whitespace characters")
    if len(name) > 100:
        raise ValueError("Name must be 100 characters or fewer")
    if any(unicodedata.category(character) in {"Cc", "Cs"} for character in name):
        raise ValueError("Name cannot contain control or surrogate characters")
    return name


def _validate_bcrypt_password(value: str) -> str:
    if "\x00" in value:
        raise ValueError("Password cannot contain a null character")
    if len(value.encode("utf-8")) > 72:
        raise ValueError("Password must be at most 72 UTF-8 bytes")
    return value


class UserRegister(BaseModel):
    """Citizen registration payload."""

    name: str = Field(..., min_length=2, max_length=100, description="Full name")
    email: str = Field(..., max_length=255, description="Valid email address")
    password: str = Field(..., min_length=8, max_length=128, description="Password (min 8 characters)")
    password_confirm: str = Field(..., min_length=8, max_length=128, description="Password confirmation")

    model_config = ConfigDict(extra="forbid")

    @field_validator("name")
    @classmethod
    def sanitize_name(cls, v: str) -> str:
        return _clean_name(v)

    @field_validator("password")
    @classmethod
    def validate_password_length(cls, v: str) -> str:
        return _validate_bcrypt_password(v)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        email = v.strip().lower()
        # Basic RFC-5322 compatible email validation
        email_regex = r"^[\w\.\+\-]+@([\w\-]+\.)+[a-zA-Z]{2,}$"
        if not re.match(email_regex, email):
            raise ValueError("Please provide a valid email address")
        return email

    @field_validator("password_confirm")
    @classmethod
    def passwords_match(cls, v: str, info) -> str:
        if "password" in info.data and v != info.data["password"]:
            raise ValueError("Passwords do not match")
        return v


class UserLogin(BaseModel):
    """User login credentials payload."""

    email: str = Field(..., description="Registered email address")
    password: str = Field(..., min_length=1, max_length=128, description="Password")

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class UserProfileUpdate(BaseModel):
    """Profile update payload."""

    name: str = Field(..., min_length=2, max_length=100, description="Full name")

    model_config = ConfigDict(extra="forbid")

    @field_validator("name")
    @classmethod
    def sanitize_name(cls, v: str) -> str:
        return _clean_name(v)


class UserPasswordChange(BaseModel):
    """Password change payload."""

    current_password: str = Field(..., min_length=1, max_length=128, description="Current password")
    new_password: str = Field(..., min_length=8, max_length=128, description="New password (min 8 characters)")
    new_password_confirm: str = Field(..., min_length=8, max_length=128, description="New password confirmation")

    model_config = ConfigDict(extra="forbid")

    @field_validator("new_password")
    @classmethod
    def validate_new_password_length(cls, v: str) -> str:
        return _validate_bcrypt_password(v)

    @field_validator("new_password_confirm")
    @classmethod
    def passwords_match(cls, v: str, info) -> str:
        if "new_password" in info.data and v != info.data["new_password"]:
            raise ValueError("New passwords do not match")
        return v


class MessageResponse(BaseModel):
    """Standard message response."""

    message: str


class UserResponse(BaseModel):
    """Public user profile response."""

    id: int
    name: str
    email: str
    role: UserRole
    is_active: bool
    created_at: datetime.datetime

    model_config = ConfigDict(from_attributes=True)


class TokenResponse(BaseModel):
    """Authentication token response with user profile."""

    access_token: str
    token_type: str = "bearer"
    user: UserResponse
