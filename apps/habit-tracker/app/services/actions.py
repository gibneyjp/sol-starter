from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.clock import system_now
from app.models import Habit, HabitEvent, HabitOccurrence, Reminder
from app.services.habit_day import due_instant, operational_date


class DomainError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


def aware_utc(value: datetime | None) -> datetime:
    value = value or system_now()
    if value.tzinfo is None:
        raise DomainError(422, "occurred_at must include a timezone offset")
    return value.astimezone(UTC)


# A check-off logged later ("I did it at 8 AM") names its own time. It may be up to this much
# ahead of the server's clock (the phone's clock can run a little fast), never more.
BACKDATE_CLOCK_SKEW = timedelta(minutes=1)


def check_backdate(
    when: datetime,
    *,
    now: datetime,
    habit: Habit,
    occurrence: HabitOccurrence,
    rollover_time: time,
) -> None:
    """Refuse a supplied time that is in the future or outside the occurrence's habit day.

    The habit day runs from ``rollover_time`` on its local date to the same time the next day, in
    the habit's timezone (``services/habit_day.py``).
    """
    check_in_habit_day(
        when,
        now=now,
        timezone=habit.timezone,
        local_date=occurrence.local_date,
        rollover_time=rollover_time,
    )


def check_in_habit_day(
    when: datetime, *, now: datetime, timezone: str, local_date: date, rollover_time: time
) -> None:
    """``check_backdate`` for any habit day (routine steps use it too)."""
    if when > aware_utc(now) + BACKDATE_CLOCK_SKEW:
        raise DomainError(422, "occurred_at is in the future")
    zone = ZoneInfo(timezone)
    start = datetime.combine(local_date, rollover_time, tzinfo=zone).astimezone(UTC)
    if when < start:
        raise DomainError(422, "occurred_at is before that habit day starts")
    end = due_instant(local_date, timezone=timezone, rollover_time=rollover_time)
    if when >= end:
        raise DomainError(422, "occurred_at is after that habit day ends")


def load_habit(session: Session, habit_id: uuid.UUID, user_id: str) -> Habit:
    habit = session.scalar(
        select(Habit)
        .where(Habit.id == habit_id, Habit.user_id == user_id)
        .options(selectinload(Habit.identity), selectinload(Habit.schedules))
    )
    if habit is None:
        raise DomainError(404, "habit not found")
    return habit


def load_occurrence(
    session: Session,
    *,
    habit: Habit,
    occurrence_id: uuid.UUID | None,
    when: datetime,
    rollover_time: time,
) -> HabitOccurrence:
    query = select(HabitOccurrence).where(HabitOccurrence.habit_id == habit.id)
    if occurrence_id is not None:
        query = query.where(HabitOccurrence.id == occurrence_id)
    else:
        # Without an explicit occurrence, resolve the user's habit day rather
        # than the calendar date so 01:30 acts on the day that is still open.
        local_day = operational_date(when, timezone=habit.timezone, rollover_time=rollover_time)
        query = query.where(HabitOccurrence.local_date == local_day)
    occurrence = session.scalar(
        query.order_by(HabitOccurrence.scheduled_at.desc()).with_for_update()
    )
    if occurrence is None:
        raise DomainError(404, "no matching scheduled occurrence")
    return occurrence


def existing_idempotent_event(
    session: Session,
    *,
    source: str,
    idempotency_key: str | None,
    requested_status: str,
    habit_id: uuid.UUID | None = None,
) -> HabitOccurrence | None:
    if not idempotency_key:
        return None
    event = session.scalar(
        select(HabitEvent)
        .where(HabitEvent.source == source, HabitEvent.source_event_id == idempotency_key)
        .options(selectinload(HabitEvent.occurrence))
    )
    if event is None:
        return None
    if event.event_metadata.get("resulting_status") != requested_status:
        raise DomainError(409, "idempotency key was already used for a different action")
    if habit_id is not None and event.habit_id != habit_id:
        raise DomainError(409, "idempotency key was already used for a different habit")
    if event.occurrence is None:
        raise DomainError(409, "idempotency key is associated with a non-occurrence event")
    return event.occurrence


def append_event(
    session: Session,
    *,
    habit: Habit,
    occurrence: HabitOccurrence,
    event_type: str,
    source: str,
    event_timestamp: datetime,
    source_event_id: str | None,
    value: Decimal | None = None,
    unit: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> HabitEvent:
    event_metadata = {
        "habit_name": habit.name,
        "category": habit.category,
        **(metadata or {}),
    }
    event = HabitEvent(
        habit=habit,
        occurrence=occurrence,
        event_type=event_type,
        event_timestamp=event_timestamp,
        source=source,
        source_event_id=source_event_id,
        value=value,
        unit=unit,
        event_metadata=event_metadata,
        identity_id_snapshot=habit.identity_id,
        identity_name_snapshot=habit.identity.name if habit.identity else None,
    )
    session.add(event)
    return event


def complete_occurrence(
    session: Session,
    *,
    habit_id: uuid.UUID,
    user_id: str,
    occurrence_id: uuid.UUID | None,
    completion: str,
    source: str,
    idempotency_key: str | None,
    value: Decimal | None,
    unit: str | None,
    occurred_at: datetime | None,
    rollover_time: time,
    now: datetime | None = None,
) -> HabitOccurrence:
    """``now`` is given only when the caller supplied ``occurred_at``: it is then checked
    (``check_backdate``)."""
    requested_status = "completed" if completion == "full" else "minimum_completed"
    duplicate = existing_idempotent_event(
        session,
        source=source,
        idempotency_key=idempotency_key,
        requested_status=requested_status,
        habit_id=habit_id,
    )
    if duplicate is not None:
        return duplicate
    habit = load_habit(session, habit_id, user_id)
    if not habit.active:
        raise DomainError(409, "habit is inactive")
    if completion == "minimum" and habit.minimum_value is None:
        raise DomainError(422, "habit does not define a minimum version")
    when = aware_utc(occurred_at)
    occurrence = load_occurrence(
        session,
        habit=habit,
        occurrence_id=occurrence_id,
        when=when,
        rollover_time=rollover_time,
    )
    if now is not None:
        check_backdate(
            when, now=now, habit=habit, occurrence=occurrence, rollover_time=rollover_time
        )
    if occurrence.status == requested_status:
        return occurrence
    if occurrence.status in {"completed", "minimum_completed", "skipped", "canceled"}:
        raise DomainError(409, f"occurrence is already {occurrence.status}")
    occurrence.status = requested_status
    event_value = value
    event_unit = unit
    if event_value is None:
        event_value = habit.target_value if completion == "full" else habit.minimum_value
    if event_unit is None:
        event_unit = habit.target_unit if completion == "full" else habit.minimum_unit
    append_event(
        session,
        habit=habit,
        occurrence=occurrence,
        event_type=requested_status,
        source=source,
        source_event_id=idempotency_key,
        value=event_value,
        unit=event_unit,
        event_timestamp=when,
        metadata={"resulting_status": requested_status},
    )
    return occurrence


def skip_occurrence(
    session: Session,
    *,
    habit_id: uuid.UUID,
    user_id: str,
    occurrence_id: uuid.UUID | None,
    source: str,
    idempotency_key: str | None,
    reason: str | None,
    occurred_at: datetime | None,
    rollover_time: time,
    now: datetime | None = None,
) -> HabitOccurrence:
    """``now`` as in ``complete_occurrence``."""
    duplicate = existing_idempotent_event(
        session,
        source=source,
        idempotency_key=idempotency_key,
        requested_status="skipped",
        habit_id=habit_id,
    )
    if duplicate is not None:
        return duplicate
    habit = load_habit(session, habit_id, user_id)
    when = aware_utc(occurred_at)
    occurrence = load_occurrence(
        session,
        habit=habit,
        occurrence_id=occurrence_id,
        when=when,
        rollover_time=rollover_time,
    )
    if now is not None:
        check_backdate(
            when, now=now, habit=habit, occurrence=occurrence, rollover_time=rollover_time
        )
    if occurrence.status == "skipped":
        return occurrence
    if occurrence.status in {"completed", "minimum_completed", "canceled"}:
        raise DomainError(409, f"occurrence is already {occurrence.status}")
    occurrence.status = "skipped"
    append_event(
        session,
        habit=habit,
        occurrence=occurrence,
        event_type="skipped",
        source=source,
        source_event_id=idempotency_key,
        event_timestamp=when,
        metadata={"resulting_status": "skipped", "reason": reason},
    )
    return occurrence


def snooze_occurrence(
    session: Session,
    *,
    habit_id: uuid.UUID,
    user_id: str,
    occurrence_id: uuid.UUID | None,
    source: str,
    idempotency_key: str | None,
    minutes: int,
    occurred_at: datetime | None,
    rollover_time: time,
) -> HabitOccurrence:
    habit = load_habit(session, habit_id, user_id)
    when = aware_utc(occurred_at)
    occurrence = load_occurrence(
        session,
        habit=habit,
        occurrence_id=occurrence_id,
        when=when,
        rollover_time=rollover_time,
    )
    if occurrence.status not in {"pending", "in_progress"}:
        raise DomainError(409, f"occurrence is already {occurrence.status}")
    duplicate = existing_idempotent_event(
        session,
        source=source,
        idempotency_key=idempotency_key,
        requested_status=occurrence.status,
        habit_id=habit_id,
    )
    if duplicate is not None:
        return duplicate
    reminder_at = when + timedelta(minutes=minutes)
    current_due = occurrence.due_at
    if current_due.tzinfo is None:
        current_due = current_due.replace(tzinfo=UTC)
    # A snooze never keeps the occurrence open past its habit day (it would show yesterday's
    # habit as still open after the rollover).
    day_close = due_instant(
        occurrence.local_date, timezone=habit.timezone, rollover_time=rollover_time
    )
    occurrence.due_at = max(current_due, min(reminder_at, day_close))
    session.add(
        Reminder(
            habit_id=habit.id,
            occurrence=occurrence,
            scheduled_at=reminder_at,
            delivery_method="dashboard",
            status="scheduled",
        )
    )
    append_event(
        session,
        habit=habit,
        occurrence=occurrence,
        event_type="snoozed",
        source=source,
        source_event_id=idempotency_key,
        event_timestamp=when,
        metadata={
            "resulting_status": occurrence.status,
            "minutes": minutes,
            "reminder_at": reminder_at.isoformat(),
        },
    )
    return occurrence


def correct_occurrence(
    session: Session,
    *,
    occurrence_id: uuid.UUID,
    user_id: str,
    new_status: str,
    reason: str,
    source: str,
    idempotency_key: str | None,
    occurred_at: datetime | None,
) -> HabitOccurrence:
    occurrence = session.scalar(
        select(HabitOccurrence)
        .join(Habit)
        .where(HabitOccurrence.id == occurrence_id, Habit.user_id == user_id)
        .options(selectinload(HabitOccurrence.habit).selectinload(Habit.identity))
        .with_for_update()
    )
    if occurrence is None:
        raise DomainError(404, "occurrence not found")
    duplicate = existing_idempotent_event(
        session,
        source=source,
        idempotency_key=idempotency_key,
        requested_status=new_status,
        habit_id=occurrence.habit_id,
    )
    if duplicate is not None:
        return duplicate
    prior_status = occurrence.status
    occurrence.status = new_status
    append_event(
        session,
        habit=occurrence.habit,
        occurrence=occurrence,
        event_type="corrected",
        source=source,
        source_event_id=idempotency_key,
        event_timestamp=aware_utc(occurred_at),
        metadata={
            "resulting_status": new_status,
            "prior_status": prior_status,
            "reason": reason,
        },
    )
    return occurrence
