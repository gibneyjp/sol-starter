from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models import Habit, HabitEvent, HabitOccurrence, HabitSchedule, RestDay
from app.services.habit_day import due_instant as habit_day_due_instant
from app.services.travel_days import TRAVEL_SKIP, travel_days_between


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def scheduled_instant(local_day: date, wall_time: time, timezone: str) -> datetime:
    zone = ZoneInfo(timezone)
    candidate = datetime.combine(local_day, wall_time, tzinfo=zone)
    # A nonexistent DST wall time is moved forward by the transition gap. An
    # ambiguous wall time deterministically uses fold=0 (the first occurrence).
    round_trip = candidate.astimezone(UTC).astimezone(zone)
    if (round_trip.date(), round_trip.timetz().replace(tzinfo=None)) != (
        local_day,
        wall_time.replace(tzinfo=None),
    ):
        candidate = round_trip
    return candidate.astimezone(UTC)


def due_instant(local_day: date, timezone: str, rollover_time: time = time(4, 0)) -> datetime:
    """Return the configured local habit-day boundary in UTC."""
    return habit_day_due_instant(local_day, timezone=timezone, rollover_time=rollover_time)


def schedule_applies(schedule: HabitSchedule, local_day: date) -> bool:
    if local_day < schedule.effective_from:
        return False
    if schedule.effective_until is not None and local_day > schedule.effective_until:
        return False
    if schedule.schedule_type == "daily":
        return True
    if schedule.schedule_type == "weekly":
        return local_day.weekday() in schedule.schedule_configuration.get("days_of_week", [])
    return False


def generate_occurrences(
    session: Session,
    *,
    start_date: date,
    end_date: date,
    user_id: str,
    rollover_time: time = time(4, 0),
) -> int:
    if end_date < start_date:
        return 0
    habits = session.scalars(
        select(Habit)
        .where(Habit.user_id == user_id, Habit.active.is_(True))
        .options(selectinload(Habit.schedules), selectinload(Habit.identity))
    ).all()
    # Days the user took off: an occurrence created for one later (a new habit, a resumed one)
    # starts skipped, like the ones the rest day skipped when it was set.
    rest = set(
        session.scalars(
            select(RestDay.local_date).where(
                RestDay.user_id == user_id,
                RestDay.local_date >= start_date,
                RestDay.local_date <= end_date,
            )
        )
    )
    # Travel days work the same way for the habits not kept while away.
    travel = travel_days_between(session, user_id, start_date, end_date)
    created = 0
    for habit in habits:
        local_day = start_date
        while local_day <= end_date:
            schedules = [s for s in habit.schedules if schedule_applies(s, local_day)]
            if schedules:
                schedule = max(schedules, key=lambda item: item.effective_from)
                scheduled_at = scheduled_instant(local_day, habit.preferred_time, schedule.timezone)
                existing = session.scalar(
                    select(HabitOccurrence.id).where(
                        HabitOccurrence.habit_id == habit.id,
                        HabitOccurrence.scheduled_at == scheduled_at,
                    )
                )
                existing_for_day = session.scalar(
                    select(HabitOccurrence.id).where(
                        HabitOccurrence.habit_id == habit.id,
                        HabitOccurrence.local_date == local_day,
                        HabitOccurrence.status != "canceled",
                    )
                )
                if existing is None and existing_for_day is None:
                    skip = None
                    if local_day in rest:
                        skip = {
                            "resulting_status": "skipped",
                            "reason": "rest day",
                            "rest_day": True,
                        }
                    elif local_day in travel and str(habit.id) not in travel[local_day]:
                        skip = TRAVEL_SKIP
                    occurrence = HabitOccurrence(
                        habit_id=habit.id,
                        schedule_id=schedule.id,
                        scheduled_at=scheduled_at,
                        due_at=due_instant(local_day, schedule.timezone, rollover_time),
                        local_date=local_day,
                        status="skipped" if skip is not None else "pending",
                    )
                    try:
                        with session.begin_nested():
                            session.add(occurrence)
                            session.flush()
                    except IntegrityError:
                        # A habit edit and a scheduler tick at once: the other one created it.
                        local_day += timedelta(days=1)
                        continue
                    session.add(
                        HabitEvent(
                            habit=habit,
                            occurrence=occurrence,
                            event_type="scheduled",
                            event_timestamp=scheduled_at,
                            source="scheduler",
                            source_event_id=f"schedule:{schedule.id}:{local_day.isoformat()}",
                            event_metadata={
                                "habit_name": habit.name,
                                "category": habit.category,
                                "schedule_id": str(schedule.id),
                            },
                            identity_id_snapshot=habit.identity_id,
                            identity_name_snapshot=habit.identity.name if habit.identity else None,
                        )
                    )
                    if skip is not None:
                        session.add(
                            HabitEvent(
                                habit=habit,
                                occurrence=occurrence,
                                event_type="skipped",
                                event_timestamp=scheduled_at,
                                source="system",
                                source_event_id=None,
                                event_metadata={
                                    "habit_name": habit.name,
                                    "category": habit.category,
                                    **skip,
                                },
                                identity_id_snapshot=habit.identity_id,
                                identity_name_snapshot=habit.identity.name
                                if habit.identity
                                else None,
                            )
                        )
                    created += 1
            local_day += timedelta(days=1)
    return created


def realign_open_due_times(
    session: Session, *, user_id: str, rollover_time: time = time(4, 0)
) -> int:
    """Move open occurrences that close before their habit-day boundary to that boundary.

    Occurrences generated before the 4:00 AM habit day kept a midnight deadline, so the
    missed check closed them at midnight while the user's day was still open. Deadlines
    only move later, which preserves any snooze that already extends past the boundary.
    """
    occurrences = session.scalars(
        select(HabitOccurrence)
        .join(Habit)
        .where(
            Habit.user_id == user_id,
            HabitOccurrence.status.in_(["pending", "in_progress"]),
        )
        .options(selectinload(HabitOccurrence.schedule))
    ).all()
    changed = 0
    for occurrence in occurrences:
        boundary = due_instant(occurrence.local_date, occurrence.schedule.timezone, rollover_time)
        if as_utc(occurrence.due_at) < boundary:
            occurrence.due_at = boundary
            changed += 1
    # Sessions do not autoflush, and the missed check filters on due_at in SQL.
    session.flush()
    return changed


def mark_missed_occurrences(session: Session, *, now: datetime, user_id: str) -> int:
    now = as_utc(now)
    occurrences = session.scalars(
        select(HabitOccurrence)
        .join(Habit)
        .where(
            Habit.user_id == user_id,
            HabitOccurrence.status.in_(["pending", "in_progress"]),
            HabitOccurrence.due_at < now,
        )
        .options(selectinload(HabitOccurrence.habit).selectinload(Habit.identity))
    ).all()
    changed = 0
    for occurrence in occurrences:
        external_id = f"missed:{occurrence.id}"
        already_recorded = session.scalar(
            select(HabitEvent.id).where(
                HabitEvent.source == "scheduler", HabitEvent.source_event_id == external_id
            )
        )
        if already_recorded is not None:
            continue
        occurrence.status = "missed"
        habit = occurrence.habit
        session.add(
            HabitEvent(
                habit=habit,
                occurrence=occurrence,
                event_type="missed",
                event_timestamp=now,
                source="scheduler",
                source_event_id=external_id,
                event_metadata={"habit_name": habit.name, "category": habit.category},
                identity_id_snapshot=habit.identity_id,
                identity_name_snapshot=habit.identity.name if habit.identity else None,
            )
        )
        changed += 1
    return changed


def run_scheduler_tick(
    session: Session,
    *,
    now: datetime,
    user_id: str,
    horizon_days: int,
    rollover_time: time = time(4, 0),
) -> tuple[int, int]:
    now = as_utc(now)
    bind = session.get_bind()
    if bind.dialect.name == "postgresql":
        acquired = session.scalar(text("SELECT pg_try_advisory_xact_lock(1397705800, 1094863188)"))
        if not acquired:
            return 0, 0
    # A short lookback creates opportunities missed while the worker was down.
    # Per-habit time zones are respected when individual occurrences are built.
    today = now.date()
    generated = generate_occurrences(
        session,
        start_date=today - timedelta(days=2),
        end_date=today + timedelta(days=horizon_days),
        user_id=user_id,
        rollover_time=rollover_time,
    )
    realign_open_due_times(session, user_id=user_id, rollover_time=rollover_time)
    missed = mark_missed_occurrences(session, now=now, user_id=user_id)
    return generated, missed
