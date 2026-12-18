"""Order business service delegating persistence, weather risk scoring, and notifications."""
from __future__ import annotations

import logging
from decimal import Decimal
from typing import Any

from repositories.interfaces import ForecastRepositoryInterface, OrderRepositoryInterface
from repository import SlotFull
from risk_engine import location_cell, slot_hour_key
from services.interfaces import NotificationServiceInterface, RiskServiceInterface
from validation import InputError, iso_date, make_order, parse_csv

LOG = logging.getLogger(__name__)


def json_safe(value: Any) -> Any:
    """Convert Decimal values from shared domain validation into JSON-native numbers."""
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {k: json_safe(v) for k, v in value.items()}
    if isinstance(value, list):
        return [json_safe(v) for v in value]
    return value


class OrderService:
    """Coordinates validation, atomic repository operations, risk scoring, and notifications."""

    def __init__(
        self,
        orders: OrderRepositoryInterface,
        notifications: NotificationServiceInterface,
        forecasts: ForecastRepositoryInterface | None = None,
        risk: RiskServiceInterface | None = None,
    ) -> None:
        self.orders = orders
        self.notifications = notifications
        self.forecasts = forecasts
        self.risk = risk

    def _apply_initial_risk(self, order: dict[str, Any]) -> dict[str, Any]:
        if self.forecasts is None or self.risk is None:
            return order
        cell = location_cell(order["lat"], order["lng"])
        hour = slot_hour_key(order["date"], order["slotStart"])
        forecast = self.forecasts.get_effective(cell, hour)
        if forecast is None:
            return order
        scored, execution = self.risk.score_one(order, forecast)
        order["risk"] = scored["risk"]
        order["riskScore"] = scored["riskScore"]
        order["riskReason"] = scored["riskReason"]
        order["visibilityM"] = scored.get("visibilityM")
        order["forecastSource"] = scored.get("forecastSource")
        order["forecastFetchedAt"] = scored.get("forecastFetchedAt")
        order["riskExecutionMode"] = execution.get("executedOn", "local")
        return order

    def create_order(self, payload: dict[str, Any], actor_id: str) -> dict[str, Any]:
        order = self._apply_initial_risk(json_safe(make_order(payload)))
        created = self.orders.create(order, actor_id)
        self.notifications.notify("order_created", {"orderId": created["orderId"]})
        return json_safe(created)

    def import_csv(self, csv_text: Any, sample: Any, actor_id: str) -> tuple[bool, dict[str, Any]]:
        orders, errors = parse_csv(csv_text, sample)
        if errors:
            return False, {"error": "CSV validation failed; no orders created", "rows": errors}

        created: list[str] = []
        for line, order in orders:
            try:
                prepared = self._apply_initial_risk(json_safe(order))
                saved = self.orders.create(prepared, actor_id)
                created.append(saved["orderId"])
                self.notifications.notify("order_created", {"orderId": saved["orderId"]})
            except SlotFull as exc:
                errors.append({"row": line, "error": str(exc)})
            except Exception:
                LOG.exception("csv_row_write_failed row=%s", line)
                errors.append({"row": line, "error": "Write result uncertain; inspect orders before retrying"})
        return True, {"created": len(created), "orderIds": created, "errors": errors}

    def list_orders(self, raw_date: str | None) -> dict[str, Any]:
        day = iso_date(raw_date)
        items = self.orders.list_by_date(day)
        items.sort(key=lambda item: (item["slotStart"], item["orderId"]))
        return {
            "items": json_safe(items),
            "counts": {
                "total": len(items),
                "delivered": sum(item["status"] == "delivered" for item in items),
                "highRisk": sum(item.get("risk") == "high" for item in items),
                "mediumRisk": sum(item.get("risk") == "medium" for item in items),
                "lowRisk": sum(item.get("risk") == "low" for item in items),
                "unknownRisk": sum(item.get("risk", "unknown") == "unknown" for item in items),
                "rescheduled": sum(bool(item.get("rescheduledAt")) for item in items),
            },
            "riskProvider": self.risk.describe() if self.risk else None,
        }

    def get_order(self, order_id: str) -> dict[str, Any] | None:
        if not order_id or not order_id.strip():
            raise InputError("Missing order id")
        item = self.orders.get(order_id)
        return json_safe(item) if item else None
