"""Weather forecast cache ORM model supporting live Open-Meteo and simulation overrides."""
from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import Float, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from db import Base


class Forecast(Base):
    """Hourly visibility forecast cache keyed by (location_cell, hour)."""

    __tablename__ = "forecasts"

    location_cell: Mapped[str] = mapped_column(String(32), primary_key=True)
    hour: Mapped[str] = mapped_column(String(32), primary_key=True)
    visibility_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(24), nullable=False, default="live")
    ttl: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fetched_at: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    simulated_visibility_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    simulated_at: Mapped[str | None] = mapped_column(String(64), nullable=True)

    def resolve_effective(self, now_epoch: int | None = None) -> dict[str, Any] | None:
        """Resolve effective forecast, preferring simulation override while preserving live data."""
        now = int(time.time()) if now_epoch is None else now_epoch
        if self.simulated_visibility_m is not None:
            return {
                "locationCell": self.location_cell,
                "hour": self.hour,
                "visibilityM": self.simulated_visibility_m,
                "liveVisibilityM": self.visibility_m,
                "source": "simulated",
                "isSimulated": True,
                "isStale": False,
                "fetchedAt": self.simulated_at or self.fetched_at,
                "liveFetchedAt": self.fetched_at or None,
                "ttl": self.ttl,
                "expiresAt": (
                    datetime.fromtimestamp(self.ttl, tz=timezone.utc).isoformat() if self.ttl else None
                ),
            }

        if self.visibility_m is None:
            return None

        is_stale = bool(self.ttl and now > self.ttl)
        return {
            "locationCell": self.location_cell,
            "hour": self.hour,
            "visibilityM": self.visibility_m,
            "liveVisibilityM": self.visibility_m,
            "source": "stale_cache" if is_stale else (self.source or "live"),
            "isSimulated": False,
            "isStale": is_stale,
            "fetchedAt": self.fetched_at,
            "liveFetchedAt": self.fetched_at,
            "ttl": self.ttl,
            "expiresAt": (
                datetime.fromtimestamp(self.ttl, tz=timezone.utc).isoformat() if self.ttl else None
            ),
        }
