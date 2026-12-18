"""Abstract repository interfaces decoupling domain logic from SQLite vs AWS DynamoDB."""
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Callable


class OrderNotFound(Exception):
    """Raised when a target order does not exist."""


class InvalidRescheduleToken(Exception):
    """Raised when a reschedule token is missing, invalid, or already consumed."""


class ExpiredRescheduleToken(Exception):
    """Raised when a reschedule token has passed its expiry timestamp."""


class InvalidRescheduleState(Exception):
    """Raised when an order cannot be rescheduled in its current state."""


class ConcurrencyConflict(Exception):
    """Raised when an optimistic version check fails due to a concurrent update."""


class OrderRepositoryInterface(ABC):
    """Persistence contract for orders, slots, and order audit events."""

    mode_label: str
    is_aws: bool

    @abstractmethod
    def create(self, order: dict[str, Any], actor: str) -> dict[str, Any]:
        """Atomically create an order, book slot capacity, and record an audit event."""

    @abstractmethod
    def get(self, order_id: str) -> dict[str, Any] | None:
        """Fetch a single order by ID, or None if not found."""

    @abstractmethod
    def get_reschedule_record(self, order_id: str) -> dict[str, Any] | None:
        """Fetch order fields plus token hash/expiry for backend-only token validation."""

    @abstractmethod
    def set_reschedule_token(
        self,
        order_id: str,
        token_hash: str,
        token_expiry: str,
        actor: str,
    ) -> dict[str, Any] | None:
        """Persist a hashed reschedule token and expiration timestamp on an order."""

    @abstractmethod
    def apply_reschedule_transaction(
        self,
        *,
        order_id: str,
        token_hash_provided: str,
        now_iso: str,
        action: str,
        new_date: str | None,
        new_slot_start: str | None,
        new_address: str | None,
        new_lat: float | None,
        new_lng: float | None,
        risk_evaluator: Callable[[dict[str, Any]], tuple[dict[str, Any], dict[str, Any]]],
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        """Atomically validate token, update slot capacity/order, recalculate risk, and log event."""

    @abstractmethod
    def list_by_date(self, day: str) -> list[dict[str, Any]]:
        """List all orders scheduled for YYYY-MM-DD."""

    @abstractmethod
    def list_pending(self, day: str | None = None) -> list[dict[str, Any]]:
        """List pending orders (optionally filtered by YYYY-MM-DD)."""

    @abstractmethod
    def assign_agent(self, order_id: str, agent_id: str, actor: str) -> dict[str, Any] | None:
        """Assign an order to a delivery agent, increment version, and log an audit event."""

    @abstractmethod
    def list_by_agent(self, agent_id: str, day: str | None = None) -> list[dict[str, Any]]:
        """List deliveries assigned to a specific agent (optionally filtered by YYYY-MM-DD)."""

    @abstractmethod
    def apply_agent_sync_event(
        self,
        *,
        agent_id: str,
        event_id: str,
        order_id: str,
        expected_version: int,
        action: str,
        reason: str | None,
        device_time: str,
        now_iso: str,
        risk_evaluator: Callable[[dict[str, Any]], tuple[dict[str, Any], dict[str, Any]]],
        token_issuer: Callable[[], tuple[str, str, str]],
    ) -> tuple[dict[str, Any], dict[str, Any] | None]:
        """Atomically deduplicate, verify assignment/version/transition, update order, and record audit event."""

    @abstractmethod
    def update_risk(self, order_id: str, risk_data: dict[str, Any], execution_mode: str) -> dict[str, Any] | None:
        """Persist recalculated risk score, classification, reasons, and forecast metadata."""

    @abstractmethod
    def list_events(self, order_id: str) -> list[dict[str, Any]]:
        """Return audit events recorded for an order."""

    @abstractmethod
    def get_slot(self, day: str, slot_start: str) -> dict[str, Any] | None:
        """Return slot capacity and booked count for (date, slot_start), or None."""

    @abstractmethod
    def list_slots_for_dates(self, dates: list[str]) -> dict[tuple[str, str], dict[str, Any]]:
        """Return slot capacity map keyed by (date, slotStart) for the requested dates."""


class UserRepositoryInterface(ABC):
    """Persistence contract for local user accounts."""

    @abstractmethod
    def get_by_id(self, user_id: str) -> Any | None:
        """Fetch user record by primary ID."""

    @abstractmethod
    def get_by_username(self, username: str) -> Any | None:
        """Fetch user record by unique username."""

    @abstractmethod
    def list_by_role(self, role: str) -> list[Any]:
        """List active users with the given role."""

    @abstractmethod
    def ensure_user(
        self,
        username: str,
        password_hash: str,
        role: str,
        display_name: str,
    ) -> Any:
        """Create user if missing and return the persisted user record."""


class ForecastRepositoryInterface(ABC):
    """Persistence contract for weather visibility forecasts and simulation overrides."""

    @abstractmethod
    def upsert_live_batch(
        self,
        location_cell: str,
        hourly_visibility: dict[str, float],
        fetched_at: str,
        ttl: int,
    ) -> int:
        """Upsert live hourly visibility rows while preserving any simulation overrides."""

    @abstractmethod
    def set_simulation(
        self,
        location_cell: str,
        hour: str,
        visibility_m: float,
        simulated_at: str,
    ) -> dict[str, Any] | None:
        """Set a simulation visibility override without overwriting live forecast data."""

    @abstractmethod
    def clear_simulation(self, location_cell: str, hour: str) -> dict[str, Any] | None:
        """Clear simulation override, restoring the last live forecast if present."""

    @abstractmethod
    def get_effective(self, location_cell: str, hour: str) -> dict[str, Any] | None:
        """Resolve effective forecast for (location_cell, hour) or None if unavailable."""

    @abstractmethod
    def list_forecasts(
        self,
        date_prefix: str | None = None,
        location_cell: str | None = None,
    ) -> list[dict[str, Any]]:
        """List effective forecasts optionally filtered by date prefix or location cell."""
