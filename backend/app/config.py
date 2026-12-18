from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import parse_qs, urlsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

AuthAttemptLimit = Annotated[int, Field(ge=1, le=1000)]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        # Render Docker services can mount runtime secrets without putting them
        # in process arguments or build layers. Explicit environment values win.
        env_file=(".env", "/etc/secrets/missionflow.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        hide_input_in_errors=True,
    )

    app_name: str = "MissionFlow AI API"
    environment: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api/v1"
    api_max_body_bytes: int = Field(default=1_048_576, ge=1024, le=8_388_608)
    database_url: str = "sqlite:///./data/missionflow-v4.db"
    jwt_secret: str = "development-only-secret-change-before-deploy"
    jwt_algorithm: Literal["HS256", "HS384", "HS512"] = "HS256"
    access_token_minutes: int = Field(default=480, ge=1, le=1440)
    auth_attempt_window_seconds: int = Field(default=60, ge=1, le=600)
    auth_login_limits: tuple[AuthAttemptLimit, AuthAttemptLimit, AuthAttemptLimit] = (8, 45, 240)
    auth_registration_limits: tuple[AuthAttemptLimit, AuthAttemptLimit, AuthAttemptLimit] = (
        3, 30, 120,
    )
    auth_max_concurrent_hashes: int = Field(default=4, ge=1, le=16)
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173"]
    enable_demo_seed: bool = False
    bootstrap_admin_email: str | None = None
    bootstrap_admin_password: str | None = None
    bootstrap_admin_name: str = "MissionFlow Administrator"

    ai_provider: Literal["mock", "gemini", "openai"] = "gemini"
    # Public AI needs an explicit opt-in as well as the persisted PostgreSQL switch.
    ai_enabled: bool | None = None
    ai_timeout_seconds: float = Field(default=18.0, gt=0, le=30)
    ai_max_retries: int = Field(default=1, ge=0, le=1)
    ai_max_concurrent_workflows: int = Field(default=5, ge=1, le=16)
    ai_max_proposals: int = Field(default=3, ge=1, le=3)
    ai_requests_per_minute: int = Field(default=15, ge=1, le=600)
    ai_input_tokens_per_minute: int = Field(default=250_000, ge=1, le=10_000_000)
    ai_requests_per_day: int = Field(default=500, ge=1, le=100_000)
    ai_requests_per_manager_per_day: int = Field(default=24, ge=1, le=100_000)
    ai_workflow_seconds: float = Field(default=90, gt=0, le=100)
    ai_max_prompt_bytes: int = Field(default=65_536, ge=1, le=1_048_576)
    ai_max_output_tokens: int = Field(default=4096, ge=1, le=32_768)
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

    @property
    def ai_dispatch_enabled(self) -> bool:
        return self.ai_enabled if self.ai_enabled is not None else self.environment != "production"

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
            if self.log_raw_incident_text or self.log_level.upper() == "DEBUG":
                raise ValueError(
                    "Production requires safe logging without raw incident text or DEBUG"
                )
        if self.environment != "test" and (self.ai_provider == "mock" or self.enable_demo_seed):
            raise ValueError("Mock AI and demo seed require ENVIRONMENT=test")
        if self.environment == "production":
            if not self.database_url.startswith(
                ("postgresql+psycopg://", "postgresql://", "postgres://")
            ):
                raise ValueError("Production requires PostgreSQL")
            sslmode = parse_qs(urlsplit(self.database_url).query).get("sslmode", ["require"])
            if sslmode not in (["require"], ["verify-ca"], ["verify-full"]):
                raise ValueError("Production requires a TLS PostgreSQL connection")
            if self.ai_provider != "gemini":
                raise ValueError("Production requires the configured Gemini provider")
            for origin in self.cors_origins:
                try:
                    parsed = urlsplit(origin)
                    port = parsed.port
                except ValueError:
                    raise ValueError("Production CORS requires exact HTTPS origins") from None
                if (
                    parsed.scheme != "https"
                    or not parsed.hostname
                    or any(character.isspace() for character in origin)
                    or any(character in origin for character in ("*", "\\", "?", "#"))
                    or parsed.path
                    or parsed.username is not None
                    or parsed.netloc.endswith(":")
                    or port == 0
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
