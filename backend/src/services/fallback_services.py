"""Explicitly labelled local fallback services for progressive AWS phases (Phases 5 & 6)."""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from services.interfaces import NotificationServiceInterface, RouteServiceInterface

LOG = logging.getLogger(__name__)


class LocalNotificationFallbackService(NotificationServiceInterface):
    """Explicit local fallback logger used when AWS SQS/SNS is disabled or unavailable."""

    mode_label = "local_fallback"
    is_aws = False

    def __init__(self) -> None:
        self.recorded_events: list[dict[str, Any]] = []

    def notify(self, event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        entry = {
            "eventType": event_type,
            "orderId": payload.get("orderId"),
            "deliveryChannel": "local_fallback_log",
            "isAws": False,
            "recordedAt": datetime.now(timezone.utc).isoformat(),
        }
        self.recorded_events.append(entry)
        LOG.info("local_notification_fallback event=%s order_id=%s", event_type, payload.get("orderId"))
        return entry


class LocalRouteFallbackService(RouteServiceInterface):
    """Explicit local Haversine route placeholder before Phase 6 route optimization."""

    mode_label = "local_haversine"
    is_aws = False

    def describe(self) -> dict[str, Any]:
        return {
            "adapter": self.mode_label,
            "isAws": self.is_aws,
            "phase": 2,
            "detail": "Route optimization with Haversine / Amazon Location Service will be enabled in Phase 6.",
        }
