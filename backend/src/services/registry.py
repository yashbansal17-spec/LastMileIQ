"""Service registry wiring repositories and services from Settings."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from config import Settings
from db import create_engine_and_session, init_db
from repositories import (
    DynamoDBOrderRepository,
    ForecastRepositoryInterface,
    OrderRepositoryInterface,
    SQLiteForecastRepository,
    SQLiteOrderRepository,
    SQLiteUserRepository,
)
from services.agent_service import AgentSyncService
from services.auth_service import CognitoAuthPlaceholder, LocalAuthService
from services.fallback_services import LocalNotificationFallbackService, LocalRouteFallbackService
from services.interfaces import (
    AuthServiceInterface,
    NotificationServiceInterface,
    RiskServiceInterface,
    RouteServiceInterface,
)
from services.order_service import OrderService
from services.reschedule_service import RescheduleService
from services.risk_service import AwsLambdaRiskService, LocalRiskService
from services.weather_service import WeatherService

LOG = logging.getLogger(__name__)


@dataclass
class ServiceRegistry:
    """Resolved repositories and services for the active runtime configuration."""

    settings: Settings
    orders_repo: OrderRepositoryInterface
    forecasts_repo: ForecastRepositoryInterface
    auth: AuthServiceInterface
    orders: OrderService
    risk: RiskServiceInterface
    weather: WeatherService
    reschedule: RescheduleService
    agent: AgentSyncService
    notifications: NotificationServiceInterface
    routes: RouteServiceInterface

    def status_summary(self) -> dict[str, Any]:
        return {
            "mode": self.settings.app_mode,
            "adapters": {
                "storage": {"backend": self.orders_repo.mode_label, "isAws": self.orders_repo.is_aws},
                "auth": {"backend": self.auth.mode_label, "isAws": self.auth.is_aws},
                "risk": {"backend": self.risk.mode_label, "isAws": self.risk.is_aws},
                "notifications": {"backend": self.notifications.mode_label, "isAws": self.notifications.is_aws},
                "routes": {"backend": self.routes.mode_label, "isAws": self.routes.is_aws},
            },
            "awsEnabled": {
                "dynamodb": self.orders_repo.is_aws,
                "cognito": self.auth.is_aws,
                "lambdaRisk": self.risk.is_aws,
                "sqsSns": self.settings.enable_aws_sqs_sns and self.notifications.is_aws,
                "cloudwatch": self.settings.enable_aws_cloudwatch,
            },
        }


def build_registry(settings: Settings) -> ServiceRegistry:
    """Initialize SQLite schema and wire local-first or explicitly enabled AWS adapters."""
    engine, session_factory = create_engine_and_session(settings.database_url)
    init_db(engine)

    if settings.storage_backend == "dynamodb":
        orders_repo: OrderRepositoryInterface = DynamoDBOrderRepository()
    elif settings.storage_backend == "sqlite":
        orders_repo = SQLiteOrderRepository(session_factory, default_capacity=settings.default_slot_capacity)
    else:
        raise ValueError(f"Unsupported STORAGE_BACKEND: {settings.storage_backend}")

    forecasts_repo: ForecastRepositoryInterface = SQLiteForecastRepository(session_factory)
    user_repo = SQLiteUserRepository(session_factory)

    if settings.auth_mode == "cognito":
        auth_service: AuthServiceInterface = CognitoAuthPlaceholder()
    elif settings.auth_mode == "local":
        local_auth = LocalAuthService(
            users=user_repo,
            secret=settings.auth_secret,
            token_ttl_seconds=settings.auth_token_ttl_seconds,
        )
        if settings.seed_demo_users:
            local_auth.ensure_user("owner-demo", settings.demo_owner_password, "owner", "Demo Owner")
            local_auth.ensure_user("agent-demo", settings.demo_agent_password, "agent", "Demo Agent")
            LOG.info("Seeded local demo users: owner-demo (owner), agent-demo (agent)")
        auth_service = local_auth
    else:
        raise ValueError(f"Unsupported AUTH_MODE: {settings.auth_mode}")

    if settings.risk_provider in {"aws", "aws_lambda"}:
        risk_service: RiskServiceInterface = AwsLambdaRiskService(
            function_name=settings.risk_lambda_function_name,
            region_name=settings.aws_region,
            timeout_seconds=settings.risk_lambda_timeout_seconds,
            allow_fallback=settings.risk_lambda_allow_fallback,
        )
    elif settings.risk_provider == "local":
        risk_service = LocalRiskService()
    else:
        raise ValueError(f"Unsupported RISK_PROVIDER: {settings.risk_provider}")

    notification_service = LocalNotificationFallbackService()
    route_service = LocalRouteFallbackService()
    order_service = OrderService(
        orders=orders_repo,
        notifications=notification_service,
        forecasts=forecasts_repo,
        risk=risk_service,
    )
    weather_service = WeatherService(
        forecasts=forecasts_repo,
        orders=orders_repo,
        risk=risk_service,
        open_meteo_url=settings.open_meteo_url,
        timeout_seconds=settings.weather_timeout_seconds,
        forecast_ttl_seconds=settings.forecast_ttl_seconds,
    )
    reschedule_service = RescheduleService(
        orders=orders_repo,
        forecasts=forecasts_repo,
        risk=risk_service,
        notifications=notification_service,
        default_capacity=settings.default_slot_capacity,
        slot_schedule=settings.slot_schedule,
        token_ttl_seconds=settings.reschedule_token_ttl_seconds,
    )
    agent_service = AgentSyncService(
        orders=orders_repo,
        users=user_repo,
        forecasts=forecasts_repo,
        risk=risk_service,
        notifications=notification_service,
        reschedule_token_ttl_seconds=settings.reschedule_token_ttl_seconds,
    )

    return ServiceRegistry(
        settings=settings,
        orders_repo=orders_repo,
        forecasts_repo=forecasts_repo,
        auth=auth_service,
        orders=order_service,
        risk=risk_service,
        weather=weather_service,
        reschedule=reschedule_service,
        agent=agent_service,
        notifications=notification_service,
        routes=route_service,
    )
