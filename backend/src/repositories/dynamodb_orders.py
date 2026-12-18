"""Optional AWS DynamoDB repository adapter wrapping SAM Repository and transactions."""
from __future__ import annotations

import hmac
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Callable
from uuid import uuid4

from repositories.interfaces import (
    ConcurrencyConflict,
    ExpiredRescheduleToken,
    InvalidRescheduleState,
    InvalidRescheduleToken,
    OrderNotFound,
    OrderRepositoryInterface,
)
from repository import Repository, SlotFull


class DynamoDBOrderRepository(OrderRepositoryInterface):
    """Optional AWS DynamoDB adapter (enabled only when STORAGE_BACKEND=dynamodb)."""

    mode_label = "dynamodb"
    is_aws = True

    def __init__(self) -> None:
        self._repo = Repository()

    def create(self, order: dict[str, Any], actor: str) -> dict[str, Any]:
        return self._repo.create(order, actor)

    def get(self, order_id: str) -> dict[str, Any] | None:
        return self._repo.get(order_id)

    def get_reschedule_record(self, order_id: str) -> dict[str, Any] | None:
        return self._repo.get(order_id)

    def set_reschedule_token(
        self,
        order_id: str,
        token_hash: str,
        token_expiry: str,
        actor: str,
    ) -> dict[str, Any] | None:
        now = datetime.now(timezone.utc).isoformat()
        table = self._repo.db.Table(self._repo.orders)
        resp = table.update_item(
            Key={"orderId": order_id},
            UpdateExpression="SET rescheduleTokenHash = :h, tokenExpiry = :e, updatedAt = :u",
            ConditionExpression="attribute_exists(orderId)",
            ExpressionAttributeValues={":h": token_hash, ":e": token_expiry, ":u": now},
            ReturnValues="ALL_NEW",
        )
        return resp.get("Attributes")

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
        from botocore.exceptions import ClientError

        existing = self.get(order_id)
        if not existing:
            raise OrderNotFound("Order not found")
        if existing.get("status") != "pending":
            raise InvalidRescheduleState("Only pending orders can be updated")
        stored_hash = existing.get("rescheduleTokenHash")
        if not stored_hash or not hmac.compare_digest(stored_hash, token_hash_provided):
            raise InvalidRescheduleToken("Invalid or already used reschedule token")
        expiry = existing.get("tokenExpiry")
        if not expiry or datetime.fromisoformat(expiry) < datetime.fromisoformat(now_iso):
            raise ExpiredRescheduleToken("Reschedule link has expired")

        old_date = existing["date"]
        old_slot = existing["slotStart"]
        expected_version = int(existing["version"])

        candidate = dict(existing)
        if action == "reschedule":
            candidate["date"] = new_date
            candidate["slotStart"] = new_slot_start
            candidate["rescheduledAt"] = now_iso
            candidate["customerConfirmed"] = True
        elif action == "confirm":
            candidate["customerConfirmed"] = True
        if new_address is not None:
            candidate["address"] = new_address
            candidate["lat"] = Decimal(str(round(float(new_lat), 6)))
            candidate["lng"] = Decimal(str(round(float(new_lng), 6)))
            candidate["incompleteAddress"] = False

        risk_data, execution = risk_evaluator(candidate)
        tx_items: list[dict[str, Any]] = [
            {
                "Update": {
                    "TableName": self._repo.orders,
                    "Key": self._repo.item({"orderId": order_id}),
                    "UpdateExpression": (
                        "SET #d = :d, slotStart = :s, address = :a, lat = :lat, lng = :lng, "
                        "incompleteAddress = :ia, customerConfirmed = :cc, rescheduledAt = :ra, "
                        "risk = :r, riskScore = :rs, riskReason = :rr, "
                        "version = :nv, updatedAt = :u "
                        "REMOVE rescheduleTokenHash, tokenExpiry"
                    ),
                    "ConditionExpression": "version = :ev AND rescheduleTokenHash = :th",
                    "ExpressionAttributeNames": {"#d": "date"},
                    "ExpressionAttributeValues": self._repo.item(
                        {
                            ":d": candidate["date"],
                            ":s": candidate["slotStart"],
                            ":a": candidate["address"],
                            ":lat": Decimal(str(round(float(candidate["lat"]), 6))),
                            ":lng": Decimal(str(round(float(candidate["lng"]), 6))),
                            ":ia": bool(candidate.get("incompleteAddress", False)),
                            ":cc": bool(candidate.get("customerConfirmed", False)),
                            ":ra": candidate.get("rescheduledAt"),
                            ":r": risk_data["risk"],
                            ":rs": risk_data["riskScore"],
                            ":rr": risk_data["riskReason"],
                            ":nv": expected_version + 1,
                            ":u": now_iso,
                            ":ev": expected_version,
                            ":th": stored_hash,
                        }
                    ),
                }
            },
            {
                "Put": {
                    "TableName": self._repo.events,
                    "Item": self._repo.item(
                        {
                            "orderId": order_id,
                            "eventId": str(uuid4()),
                            "type": "rescheduled" if action == "reschedule" else action,
                            "actor": f"customer:{order_id}",
                            "deviceTime": None,
                            "serverTime": now_iso,
                        }
                    ),
                    "ConditionExpression": "attribute_not_exists(eventId)",
                }
            },
        ]

        if action == "reschedule":
            tx_items.append(
                {
                    "Update": {
                        "TableName": self._repo.slots,
                        "Key": self._repo.item({"date": new_date, "slotStart": new_slot_start}),
                        "UpdateExpression": "SET #cap = if_not_exists(#cap, :capacity) ADD #booked :one",
                        "ConditionExpression": "attribute_not_exists(#booked) OR #booked < #cap",
                        "ExpressionAttributeNames": {"#cap": "capacity", "#booked": "booked"},
                        "ExpressionAttributeValues": self._repo.item({":capacity": self._repo.capacity, ":one": 1}),
                    }
                }
            )
            tx_items.append(
                {
                    "Update": {
                        "TableName": self._repo.slots,
                        "Key": self._repo.item({"date": old_date, "slotStart": old_slot}),
                        "UpdateExpression": "ADD #booked :neg_one",
                        "ConditionExpression": "#booked >= :one",
                        "ExpressionAttributeNames": {"#booked": "booked"},
                        "ExpressionAttributeValues": self._repo.item({":neg_one": -1, ":one": 1}),
                    }
                }
            )

        try:
            self._repo.client.transact_write_items(TransactItems=tx_items)
        except ClientError as exc:
            reasons = exc.response.get("CancellationReasons", [])
            if len(reasons) > 2 and reasons[2].get("Code") == "ConditionalCheckFailed":
                raise SlotFull("Selected slot is full") from exc
            if len(reasons) > 0 and reasons[0].get("Code") == "ConditionalCheckFailed":
                raise ConcurrencyConflict("Order was updated concurrently") from exc
            raise

        return self.get(order_id) or candidate, execution

    def list_by_date(self, day: str) -> list[dict[str, Any]]:
        return self._repo.list_by_date(day)

    def list_pending(self, day: str | None = None) -> list[dict[str, Any]]:
        return self._repo.list_by_date(day) if day else []

    def assign_agent(self, order_id: str, agent_id: str, actor: str) -> dict[str, Any] | None:
        return None

    def list_by_agent(self, agent_id: str, day: str | None = None) -> list[dict[str, Any]]:
        # The deployed table has a date index, but no agent index. Read the
        # requested day's rows and filter by their assigned agent ID.
        if day:
            orders = self._repo.list_by_date(day)
        else:
            from boto3.dynamodb.conditions import Attr

            table = self._repo.db.Table(self._repo.orders)
            query = {"FilterExpression": Attr("agentId").eq(agent_id)}
            orders = []
            while True:
                page = table.scan(**query)
                orders.extend(page.get("Items", []))
                if not page.get("LastEvaluatedKey"):
                    break
                query["ExclusiveStartKey"] = page["LastEvaluatedKey"]
            return orders
        return [order for order in orders if order.get("agentId") == agent_id]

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
        return (
            {
                "eventId": event_id,
                "orderId": order_id,
                "outcome": "rejected",
                "error": "Agent sync is not yet enabled on DynamoDB repository",
            },
            None,
        )

    def update_risk(
        self,
        order_id: str,
        risk_data: dict[str, Any],
        execution_mode: str,
    ) -> dict[str, Any] | None:
        return None

    def list_events(self, order_id: str) -> list[dict[str, Any]]:
        return []

    def get_slot(self, day: str, slot_start: str) -> dict[str, Any] | None:
        res = self._repo.db.Table(self._repo.slots).get_item(Key={"date": day, "slotStart": slot_start})
        return res.get("Item")

    def list_slots_for_dates(self, dates: list[str]) -> dict[tuple[str, str], dict[str, Any]]:
        return {}
