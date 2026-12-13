from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        hide_input_in_errors=True,
    )

    app_name: str = "MissionFlow AI API"
    environment: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api/v1"
    database_url: str = "sqlite:///./data/missionflow-v4.db"
    jwt_secret: str = "development-only-secret-change-before-deploy"
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 480
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173"]
    enable_demo_seed: bool = False
    bootstrap_admin_email: str | None = None
    bootstrap_admin_password: str | None = None
    bootstrap_admin_name: str = "MissionFlow Administrator"

    ai_provider: Literal["mock", "gemini", "openai"] = "gemini"
    ai_timeout_seconds: float = Field(default=18.0, gt=0, le=30)
    ai_max_retries: int = Field(default=1, ge=0, le=1)
    ai_max_proposals: int = Field(default=3, ge=1, le=3)
    ai_requests_per_minute: int = 15
    ai_input_tokens_per_minute: int = 250_000
    ai_requests_per_day: int = 500
    ai_workflow_seconds: float = Field(default=90, gt=0, le=100)
    ai_max_prompt_bytes: int = 65_536
    ai_max_output_tokens: int = 4096
    solver_max_seconds: float = Field(default=1.5, gt=0, le=5)
    solver_seed: int = 23
    ai_impact_weights: tuple[int, int, int, int] = (40, 30, 20, 10)
    proposal_expiry_hours: int = Field(default=24, gt=0, le=168)
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"
    openai_api_key: str | None = None
    openai_model: str = "gpt-5-mini"

    log_level: str = "INFO"
    log_raw_incident_text: bool = False

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @field_validator("ai_impact_weights")
    @classmethod
    def validate_impact_weights(cls, value: tuple[int, int, int, int]):
        if any(weight < 0 for weight in value) or sum(value) != 100:
            raise ValueError("AI impact weights must be nonnegative and total 100")
        return value

    @model_validator(mode="after")
    def validate_production_safety(self) -> Settings:
        if self.environment == "production":
            if self.jwt_secret.startswith("development-") or len(self.jwt_secret) < 32:
                raise ValueError(
                    "Production JWT_SECRET must be at least 32 characters and non-default"
                )
            if self.enable_demo_seed:
                raise ValueError("ENABLE_DEMO_SEED must be false in production")
        if self.environment != "test" and (self.ai_provider == "mock" or self.enable_demo_seed):
            raise ValueError("Mock AI and demo seed require ENVIRONMENT=test")
        if self.environment == "production":
            if not self.database_url.startswith(
                ("postgresql+psycopg://", "postgresql://", "postgres://")
            ):
                raise ValueError("Production requires PostgreSQL")
            if any(
                parsed.scheme != "https"
                or not parsed.hostname
                or parsed.path
                or parsed.query
                or parsed.fragment
                or parsed.username
                or "*" in parsed.netloc
                for parsed in map(urlsplit, self.cors_origins)
            ):
                raise ValueError("Production CORS requires exact HTTPS origins")
        if self.ai_provider == "openai" and not self.openai_api_key:
            raise ValueError("OPENAI_API_KEY is required when AI_PROVIDER=openai")
        if bool(self.bootstrap_admin_email) != bool(self.bootstrap_admin_password):
            raise ValueError(
                "BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be supplied together"
            )
        if self.bootstrap_admin_password and len(self.bootstrap_admin_password) < 12:
            raise ValueError("BOOTSTRAP_ADMIN_PASSWORD must contain at least 12 characters")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
