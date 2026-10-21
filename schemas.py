"""
Pydantic schemas — request/response validation, kept separate from the
SQLAlchemy models so the API shape can evolve independently of the DB schema.
"""
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field


# ---- Auth ----

class SignupRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    mfa_code: str | None = Field(default=None, description="Required only if MFA is enabled")


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RefreshRequest(BaseModel):
    refresh_token: str


class UserResponse(BaseModel):
    id: str
    email: EmailStr
    mfa_enabled: bool
    risk_tolerance: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


# ---- MFA ----

class MFAEnrollResponse(BaseModel):
    secret: str
    otpauth_url: str  # render this as a QR code client-side


class MFAVerifyRequest(BaseModel):
    code: str
