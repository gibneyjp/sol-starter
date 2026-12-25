"""Rest days: one tap to take a habit day off (Finch's pause, Streaks' rest days).

Marking a day skips every habit still open that day, recorded as an ordinary skip with the reason
"rest day", so streaks hold (a skip neither extends nor breaks one). The day is then left out of
grades. Unmarking reopens exactly the habits the rest day skipped: pending today, missed before.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Habit, HabitOccurrence, RestDay
from app.services.actions import DomainError, append_event
from app.services.travel_days import TRAVEL_SKIP, travel_days_between

REST_REASON = "rest day"
REST_SKIP = {"resulting_status": "skipped", "reason": REST_REASON, "rest_day": True}
OPEN_STATUSES = ("pending", "in_progress", "missed")


def rest_days_between(session: Session, user_id: str, start: date, end: date) -> set[date]:
    return set(
        session.scalars(
            select(RestDay.local_date).where(
                RestDay.user_id == user_id, RestDay.local_date >= start, RestDay.local_date <= end
            )
        )
    )


def _day_occurrences(session: Session, user_id: str, day: date):
    return session.execute(
        select(HabitOccurrence, Habit)
        .join(Habit, Habit.id == HabitOccurrence.habit_id)
        .where(Habit.user_id == user_id, HabitOccurrence.local_date == day)
    ).all()


def set_rest_day(
    session: Session,
    *,
    user_id: str,
    day: date,
    current_day: date,
    reason: str | None,
    now: datetime,
    source: str = "dashboard",
) -> dict:
    if day > current_day + timedelta(days=1):
        raise DomainError(422, "a rest day can be today, tomorrow, or a past day")
    # Same limit as fixing a past day in the app: older grades are settled.
    if day < current_day - timedelta(days=14):
        raise DomainError(422, "a rest day can go back at most two weeks")
    row = session.scalars(
        select(RestDay).where(RestDay.user_id == user_id, RestDay.local_date == day)
    ).first()
    if row is None:
        # A second device marking the same day at the same moment hits the unique constraint;
        # that's the same outcome, so carry on.
        try:
            with session.begin_nested():
                session.add(RestDay(user_id=user_id, local_date=day, reason=(reason or None)))
        except IntegrityError:
            pass
    skipped = 0
    for occurrence, habit in _day_occurrences(session, user_id, day):
        if occurrence.status not in OPEN_STATUSES:
            continue
        occurrence.status = "skipped"
        append_event(
            session,
            habit=habit,
            occurrence=occurrence,
            event_type="skipped",
            source=source,
            source_event_id=None,
            event_timestamp=now,
            metadata=REST_SKIP,
        )
        skipped += 1
    session.commit()
    return {"day": day, "rest": True, "reason": reason or None, "skipped": skipped}


def clear_rest_day(
    session: Session, *, user_id: str, day: date, current_day: date, now: datetime
) -> dict:
    row = session.scalars(
        select(RestDay).where(RestDay.user_id == user_id, RestDay.local_date == day)
    ).first()
    if row is not None:
        session.delete(row)
    travel = travel_days_between(session, user_id, day, day)
    reopened = 0
    for occurrence, habit in _day_occurrences(session, user_id, day):
        if occurrence.status != "skipped" or not skipped_by(occurrence, "rest_day"):
            continue
        if day in travel and str(habit.id) not in travel[day]:
            # Travel mode leaves this habit out too, so it stays skipped, now for that reason.
            append_event(
                session,
                habit=habit,
                occurrence=occurrence,
                event_type="skipped",
                source="dashboard",
                source_event_id=None,
                event_timestamp=now,
                metadata=TRAVEL_SKIP,
            )
            continue
        new_status = "pending" if day >= current_day else "missed"
        occurrence.status = new_status
        append_event(
            session,
            habit=habit,
            occurrence=occurrence,
            event_type="corrected",
            source="dashboard",
            source_event_id=None,
            event_timestamp=now,
            metadata={
                "resulting_status": new_status,
                "prior_status": "skipped",
                "reason": "rest day removed",
            },
        )
        reopened += 1
    session.commit()
    return {"day": day, "rest": False, "reopened": reopened}


def skipped_by(occurrence: HabitOccurrence, mark: str) -> bool:
    """True when the occurrence's latest recorded event is a skip carrying ``mark`` ("rest_day"
    or "travel"), not one by hand.

    Ordered by when events were written, since a hand skip can carry an earlier occurred_at."""
    events = sorted(occurrence.events or [], key=lambda e: (e.created_at, e.event_timestamp))
    if not events:
        return False
    last = events[-1]
    return last.event_type == "skipped" and bool((last.event_metadata or {}).get(mark))
