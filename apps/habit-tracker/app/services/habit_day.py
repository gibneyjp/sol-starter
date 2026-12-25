"""Calendar rules for Sol's configurable habit day."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo


def operational_date(now: datetime, *, timezone: str, rollover_time: time) -> date:
    """Return the local habit day containing ``now``.

    A habit day ends at the configured local rollover time. For example, at
    01:30 local time with a 04:00 rollover, the operating date is the
    preceding calendar date. The comparison is local-wall-clock based so DST
    transitions retain the intended boundary.
    """
    local = now.astimezone(ZoneInfo(timezone))
    if local.timetz().replace(tzinfo=None) < rollover_time.replace(tzinfo=None):
        return local.date() - timedelta(days=1)
    return local.date()


def due_instant(local_day: date, *, timezone: str, rollover_time: time) -> datetime:
    """Return the UTC instant at which a local habit day closes."""
    zone = ZoneInfo(timezone)
    return datetime.combine(local_day + timedelta(days=1), rollover_time, tzinfo=zone).astimezone(
        UTC
    )
