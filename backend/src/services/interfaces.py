"""Service interfaces allowing progressive AWS integrations without rewriting routes."""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class AuthUser:
    """Authenticated user identity returned by an AuthServiceInterface."""

    id: str
    username: str
    display_name: str
    role: str
    auth_mode: str

    def to_dict(self) -> dict[str, str]:
        return {
            "id": self.id,
            "username": self.username,
            "displayName": self.display_name,
            "role": self.role,
            "authMode": self.auth_mode,
        }


class AuthenticationError(Exception):
    """Raised when credentials or bearer tokens are invalid, expired, or revoked."""


class AuthServiceInterface(ABC):
    """Authentication contract supporting local auth and future AWS Cognito."""

    mode_label: str
    is_aws: bool

    @abstractmethod
    def authenticate(self, username: str, password: str) -> tuple[str, AuthUser]:
        """Verify credentials and return (bearer_token, AuthUser)."""

    @abstractmethod
    def verify_token(self, token: str) -> AuthUser:
        """Validate bearer token and return AuthUser or raise AuthenticationError."""

    @abstractmethod
    def logout(self, token: str | None) -> None:
        """Invalidate a bearer token/session if provided."""


class RiskServiceInterface(ABC):
    """Weather risk scoring contract supporting local execution and AWS Lambda."""

    mode_label: str
    is_aws: bool

    @abstractmethod
    def score_one(
        self,
        order: dict[str, Any],
        forecast: dict[str, Any] | None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        """Score a single order and return (risk_result, execution_metadata)."""

    @abstractmethod
    def score_many(
        self,
        items: list[dict[str, Any]],
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Score a batch of {'order': ..., 'forecast': ...} items with execution metadata."""

    @abstractmethod
    def describe(self) -> dict[str, Any]:
        """Describe active risk engine configuration."""


class NotificationServiceInterface(ABC):
    """Notification contract (Phase 5 SQS/SNS or explicitly labelled local fallback)."""

    mode_label: str
    is_aws: bool

    @abstractmethod
    def notify(self, event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        """Emit or locally log a notification event without fabricating AWS delivery."""


class RouteServiceInterface(ABC):
    """Route optimization contract (Phase 6 Amazon Location or local Haversine fallback)."""

    mode_label: str
    is_aws: bool

    @abstractmethod
    def describe(self) -> dict[str, Any]:
        """Describe active route optimization implementation."""
