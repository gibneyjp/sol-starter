"""Which habit days are travel days, and which habits each one keeps.

Only the lookup lives here, so the scheduler, routines, grades and rest days can all ask it.
Turning travel mode on and off is ``services/travel.py``.
"""

from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import TravelPeriod

# Metadata of the event that leaves a habit out of a travel day.
TRAVEL_SKIP = {"resulting_status": "skipped", "reason": "travel", "travel": True}


def travel_days_between(
    session: Session, user_id: str, start: date, end: date
) -> dict[date, set[str]]:
    """Each travel day from ``start`` to ``end``, with the ids of the habits kept that day.

    Where two periods share a day (travel mode turned on again with an earlier start), the one
    turned on last decides."""
    periods = session.scalars(
        select(TravelPeriod)
        .where(
            TravelPeriod.user_id == user_id,
            TravelPeriod.start_day <= end,
            or_(TravelPeriod.end_day.is_(None), TravelPeriod.end_day >= start),
        )
        .order_by(TravelPeriod.created_at)
    )
    days: dict[date, set[str]] = {}
    for period in periods:
        kept = set(period.habit_ids)
        day = max(start, period.start_day)
        last = end if period.end_day is None else min(end, period.end_day)
        while day <= last:
            days[day] = kept
            day += timedelta(days=1)
    return days


def is_travel_day(session: Session, user_id: str, day: date) -> bool:
    return bool(travel_days_between(session, user_id, day, day))
