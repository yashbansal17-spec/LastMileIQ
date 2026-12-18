"""Backend runtime configuration with local-first defaults (no AWS credentials required)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
DEFAULT_SQLITE_PATH = (BACKEND_DIR / "lastmileiq.db").as_posix()
DEV_FALLBACK_SECRET = "local-dev-only-secret-change-in-production"


def _as_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _as_list(value: str | None, default: list[str]) -> list[str]:
    if not value:
        return list(default)
    items = [item.strip() for item in value.split(",") if item.strip()]
    return items or list(default)


@dataclass(frozen=True)
class Settings:
    """Application settings loaded from environment variables."""

    app_mode: str = "local"
    database_url: str = f"sqlite:///{DEFAULT_SQLITE_PATH}"
    default_slot_capacity: int = 8

    auth_mode: str = "local"
    auth_secret: str = DEV_FALLBACK_SECRET
    auth_token_ttl_seconds: int = 43200
    seed_demo_users: bool = True
    demo_owner_password: str = "OwnerDemo!2026"
    demo_agent_password: str = "AgentDemo!2026"

    storage_backend: str = "sqlite"
    weather_provider: str = "open_meteo"
    open_meteo_url: str = "https://api.open-meteo.com/v1/forecast"
    weather_timeout_seconds: float = 8.0
    forecast_ttl_seconds: int = 3600
    enable_weather_scheduler: bool = True
    weather_refresh_minutes: int = 60

    risk_provider: str = "local"
    risk_lambda_function_name: str = ""
    risk_lambda_timeout_seconds: float = 5.0
    risk_lambda_allow_fallback: bool = True

    reschedule_token_ttl_seconds: int = 86400
    slot_schedule: tuple[str, ...] = ("09:00", "12:00", "15:00", "18:00")

    notification_backend: str = "local_fallback"
    route_backend: str = "local_haversine"

    enable_aws_sqs_sns: bool = False
    enable_aws_cloudwatch: bool = False
    aws_region: str = "ap-south-1"

    allowed_origins: list[str] = field(
        default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"]
    )

    @property
    def enable_aws_lambda_risk(self) -> bool:
        return self.risk_provider in {"aws", "aws_lambda"}

    @classmethod
    def from_env(cls) -> "Settings":
        app_mode = os.getenv("APP_MODE", "local").strip().lower() or "local"
        auth_mode = os.getenv("AUTH_MODE", "local").strip().lower() or "local"
        auth_secret = os.getenv("AUTH_SECRET", "").strip()
        if not auth_secret:
            if app_mode != "local":
                raise RuntimeError("AUTH_SECRET must be set when APP_MODE is not 'local'")
            auth_secret = DEV_FALLBACK_SECRET

        capacity = int(os.getenv("DEFAULT_SLOT_CAPACITY", "8"))
        if capacity < 1:
            raise ValueError("DEFAULT_SLOT_CAPACITY must be at least 1")

        ttl = int(os.getenv("AUTH_TOKEN_TTL_SECONDS", "43200"))
        if ttl < 60:
            raise ValueError("AUTH_TOKEN_TTL_SECONDS must be at least 60")

        risk_provider = os.getenv("RISK_PROVIDER", "").strip().lower()
        if not risk_provider:
            risk_provider = "aws" if _as_bool(os.getenv("ENABLE_AWS_LAMBDA_RISK"), False) else "local"

        return cls(
            app_mode=app_mode,
            database_url=os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_SQLITE_PATH}"),
            default_slot_capacity=capacity,
            auth_mode=auth_mode,
            auth_secret=auth_secret,
            auth_token_ttl_seconds=ttl,
            seed_demo_users=_as_bool(os.getenv("SEED_DEMO_USERS"), default=(app_mode == "local")),
            demo_owner_password=os.getenv("DEMO_OWNER_PASSWORD", "OwnerDemo!2026"),
            demo_agent_password=os.getenv("DEMO_AGENT_PASSWORD", "AgentDemo!2026"),
            storage_backend=os.getenv("STORAGE_BACKEND", "sqlite").strip().lower() or "sqlite",
            weather_provider=os.getenv("WEATHER_PROVIDER", "open_meteo").strip().lower() or "open_meteo",
            open_meteo_url=os.getenv("OPEN_METEO_URL", "https://api.open-meteo.com/v1/forecast").strip(),
            weather_timeout_seconds=float(os.getenv("WEATHER_TIMEOUT_SECONDS", "8.0")),
            forecast_ttl_seconds=int(os.getenv("FORECAST_TTL_SECONDS", "3600")),
            enable_weather_scheduler=_as_bool(os.getenv("ENABLE_WEATHER_SCHEDULER"), default=True),
            weather_refresh_minutes=max(1, int(os.getenv("WEATHER_REFRESH_MINUTES", "60"))),
            risk_provider=risk_provider,
            risk_lambda_function_name=os.getenv("RISK_LAMBDA_FUNCTION_NAME", "").strip(),
            risk_lambda_timeout_seconds=float(os.getenv("RISK_LAMBDA_TIMEOUT_SECONDS", "5.0")),
            risk_lambda_allow_fallback=_as_bool(os.getenv("RISK_LAMBDA_ALLOW_FALLBACK"), default=True),
            reschedule_token_ttl_seconds=max(60, int(os.getenv("RESCHEDULE_TOKEN_TTL_SECONDS", "86400"))),
            slot_schedule=tuple(
                _as_list(os.getenv("SLOT_SCHEDULE"), ["09:00", "12:00", "15:00", "18:00"])
            ),
            notification_backend=os.getenv("NOTIFICATION_BACKEND", "local_fallback").strip().lower() or "local_fallback",
            route_backend=os.getenv("ROUTE_BACKEND", "local_haversine").strip().lower() or "local_haversine",
            enable_aws_sqs_sns=_as_bool(os.getenv("ENABLE_AWS_SQS_SNS"), default=False),
            enable_aws_cloudwatch=_as_bool(os.getenv("ENABLE_AWS_CLOUDWATCH"), default=False),
            aws_region=os.getenv("AWS_REGION", "ap-south-1").strip() or "ap-south-1",
            allowed_origins=_as_list(
                os.getenv("ALLOWED_ORIGINS"),
                ["http://localhost:5173", "http://127.0.0.1:5173"],
            ),
        )
