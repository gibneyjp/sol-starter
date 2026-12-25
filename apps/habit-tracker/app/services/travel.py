"""Travel mode: one switch for a stretch away from home.

While it is on, only a chosen short list of habits stays. The others are skipped day by day with
the reason "travel", the way a rest day skips them, so streaks hold. Routines do not apply, there
is no wake alarm, and a day is graded on the kept habits alone. The stored wake schedule and
overrides are never changed. Turning it off, or keeping a habit after all, reopens exactly the
occurrences travel skipped: pending from today on, missed before.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import Habit, HabitOccurrence, TravelPeriod
from app.services.actions import DomainError, append_event
from app.services.rest_days import OPEN_STATUSES, REST_SKIP, rest_days_between, skipped_by
from app.services.scheduler import schedule_applies
from app.services.travel_days import TRAVEL_SKIP, travel_days_between

MAX_PAST_DAYS = 30
PERIODS_SHOWN = 10


def _periods(session: Session, user_id: str) -> list[TravelPeriod]:
    """Every period, most recent first."""
    return list(
        session.scalars(
            select(TravelPeriod)
            .where(TravelPeriod.user_id == user_id)
            .order_by(TravelPeriod.start_day.desc(), TravelPeriod.created_at.desc())
        )
    )


def _open_period(session: Session, user_id: str) -> TravelPeriod | None:
    return next((p for p in _periods(session, user_id) if p.end_day is None), None)


def read_travel(session: Session, *, user_id: str, current_day: date) -> dict:
    # A habit deleted since is left out, so the list can always be sent back as it is.
    owned = {
        str(item) for item in session.scalars(select(Habit.id).where(Habit.user_id == user_id))
    }
    periods = [
        {
            "start_day": period.start_day,
            "end_day": period.end_day,
            "habit_ids": [item for item in period.habit_ids if item in owned],
        }
        for period in _periods(session, user_id)
    ]
    current = next((p for p in periods if p["end_day"] is None), None)
    return {
        "active": current is not None and current["start_day"] <= current_day,
        "start_day": current["start_day"] if current else None,
        "end_day": None,
        "habit_ids": current["habit_ids"] if current else [],
        "periods": periods[:PERIODS_SHOWN],
    }


def set_travel(
    session: Session,
    *,
    user_id: str,
    habit_ids: list[uuid.UUID],
    start_day: date | None,
    current_day: date,
    now: datetime,
) -> dict:
    """Turn travel mode on, or change the open period's kept habits and start."""
    wanted = list(dict.fromkeys(habit_ids))
    owned = set(
        session.scalars(select(Habit.id).where(Habit.id.in_(wanted), Habit.user_id == user_id))
    )
    if owned != set(wanted):
        raise DomainError(422, "habit_ids must be your own existing habits")
    period = _open_period(session, user_id)
    # Sending back the start of a trip already longer than the limit is not a change.
    if start_day is not None and (period is None or start_day != period.start_day):
        if start_day > current_day:
            raise DomainError(422, "travel mode cannot start in the future")
        if start_day < current_day - timedelta(days=MAX_PAST_DAYS):
            raise DomainError(422, f"travel mode can start at most {MAX_PAST_DAYS} days back")
    kept = [str(item) for item in wanted]
    if period is None:
        period = TravelPeriod(user_id=user_id, start_day=start_day or current_day, habit_ids=kept)
        session.add(period)
        changed_from = period.start_day
    else:
        changed_from = min(period.start_day, start_day or period.start_day)
        period.start_day = start_day or period.start_day
        period.habit_ids = kept
    session.flush()
    _apply(session, user_id=user_id, start=changed_from, current_day=current_day, now=now)
    return read_travel(session, user_id=user_id, current_day=current_day)


def clear_travel(session: Session, *, user_id: str, current_day: date, now: datetime) -> dict:
    """Turn travel mode off: yesterday was its last day, today is a normal day again."""
    period = _open_period(session, user_id)
    if period is not None:
        start = period.start_day
        last = current_day - timedelta(days=1)
        if last < start:
            session.delete(period)
        else:
            period.end_day = last
        session.flush()
        _apply(session, user_id=user_id, start=start, current_day=current_day, now=now)
    return read_travel(session, user_id=user_id, current_day=current_day)


def _apply(
    session: Session, *, user_id: str, start: date, current_day: date, now: datetime
) -> None:
    """Bring every occurrence from ``start`` on in line with the travel periods. Safe to repeat."""
    rows = session.execute(
        select(HabitOccurrence, Habit)
        .join(Habit, Habit.id == HabitOccurrence.habit_id)
        .where(Habit.user_id == user_id, HabitOccurrence.local_date >= start)
        .options(
            selectinload(HabitOccurrence.events),
            selectinload(Habit.schedules),
            selectinload(Habit.identity),
        )
    ).all()
    if not rows:
        return
    end = max(occurrence.local_date for occurrence, _ in rows)
    travel = travel_days_between(session, user_id, start, end)
    rest = rest_days_between(session, user_id, start, end)
    for occurrence, habit in rows:
        day = occurrence.local_date
        left_out = day in travel and str(habit.id) not in travel[day]
        if left_out and occurrence.status in OPEN_STATUSES:
            event_type, metadata = "skipped", TRAVEL_SKIP
        elif not left_out and occurrence.status == "skipped" and skipped_by(occurrence, "travel"):
            event_type, metadata = _reopened(habit, day, rest=day in rest, current_day=current_day)
        else:
            continue
        occurrence.status = metadata["resulting_status"]
        append_event(
            session,
            habit=habit,
            occurrence=occurrence,
            event_type=event_type,
            source="dashboard",
            source_event_id=None,
            event_timestamp=now,
            metadata=metadata,
        )
    session.flush()


def _reopened(habit: Habit, day: date, *, rest: bool, current_day: date) -> tuple[str, dict]:
    """The event for an occurrence travel no longer leaves out."""
    if rest:
        return "skipped", REST_SKIP
    if not habit.active or not any(schedule_applies(s, day) for s in habit.schedules):
        # Archived or rescheduled during the trip, which cancels only open occurrences.
        status = "canceled"
    else:
        status = "pending" if day >= current_day else "missed"
    return "corrected", {
        "resulting_status": status,
        "prior_status": "skipped",
        "reason": "travel removed",
    }
