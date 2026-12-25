from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from app.models import Habit, HabitEvent, HabitOccurrence, HabitSchedule
from app.services.habit_day import operational_date
from app.services.scheduler import (
    as_utc,
    due_instant,
    generate_occurrences,
    mark_missed_occurrences,
    realign_open_due_times,
    run_scheduler_tick,
    scheduled_instant,
)


def add_habit(session, *, preferred_time=time(8, 0), timezone="America/New_York"):
    habit = Habit(
        user_id="owner",
        name="Meditate",
        category="Mindfulness",
        habit_type="duration",
        target_value=10,
        target_unit="minutes",
        minimum_value=2,
        minimum_unit="minutes",
        timezone=timezone,
        preferred_time=preferred_time,
        active=True,
    )
    session.add(habit)
    session.flush()
    schedule = HabitSchedule(
        habit=habit,
        schedule_type="daily",
        schedule_configuration={"days_of_week": []},
        timezone=timezone,
        effective_from=date(2026, 1, 1),
    )
    session.add(schedule)
    session.flush()
    return habit


def test_scheduler_restart_is_idempotent(session_factory):
    with session_factory() as session:
        add_habit(session)
        first = generate_occurrences(
            session,
            start_date=date(2026, 10, 19),
            end_date=date(2026, 10, 25),
            user_id="owner",
        )
        session.commit()
    with session_factory() as session:
        second = generate_occurrences(
            session,
            start_date=date(2026, 10, 19),
            end_date=date(2026, 10, 25),
            user_id="owner",
        )
        session.commit()
        occurrences = session.scalar(select(func.count()).select_from(HabitOccurrence))
        scheduled_events = session.scalar(
            select(func.count()).select_from(HabitEvent).where(HabitEvent.event_type == "scheduled")
        )
    assert first == 7
    assert second == 0
    assert occurrences == scheduled_events == 7


def test_overdue_pending_occurrence_becomes_missed_once(session_factory):
    with session_factory() as session:
        add_habit(session)
        generate_occurrences(
            session,
            start_date=date(2026, 10, 18),
            end_date=date(2026, 10, 18),
            user_id="owner",
        )
        session.commit()
    now = datetime(2026, 10, 20, tzinfo=UTC)
    with session_factory() as session:
        assert mark_missed_occurrences(session, now=now, user_id="owner") == 1
        session.commit()
    with session_factory() as session:
        assert mark_missed_occurrences(session, now=now, user_id="owner") == 0
        session.commit()
        occurrence = session.scalar(select(HabitOccurrence))
        missed_events = session.scalar(
            select(func.count()).select_from(HabitEvent).where(HabitEvent.event_type == "missed")
        )
    assert occurrence.status == "missed"
    assert missed_events == 1


def test_dst_transition_keeps_the_intended_local_day():
    zone = ZoneInfo("America/New_York")
    before = scheduled_instant(date(2026, 3, 7), time(8, 0), "America/New_York")
    after = scheduled_instant(date(2026, 3, 9), time(8, 0), "America/New_York")
    assert before.astimezone(zone).hour == after.astimezone(zone).hour == 8
    assert before.utcoffset() == after.utcoffset() == timedelta(0)
    assert before.hour == 13
    assert after.hour == 12


def test_nonexistent_dst_wall_time_moves_forward_safely():
    zone = ZoneInfo("America/New_York")
    value = scheduled_instant(date(2026, 3, 8), time(2, 30), "America/New_York")
    local = value.astimezone(zone)
    assert local.date() == date(2026, 3, 8)
    assert (local.hour, local.minute) == (3, 30)


def test_habit_day_and_due_time_use_four_am_eastern_boundary():
    before_boundary = datetime(2026, 10, 20, 3, 59, tzinfo=ZoneInfo("America/New_York"))
    at_boundary = datetime(2026, 10, 20, 4, 0, tzinfo=ZoneInfo("America/New_York"))
    assert operational_date(
        before_boundary, timezone="America/New_York", rollover_time=time(4, 0)
    ) == date(2026, 10, 19)
    assert operational_date(
        at_boundary, timezone="America/New_York", rollover_time=time(4, 0)
    ) == date(2026, 10, 20)
    due = due_instant(date(2026, 10, 19), "America/New_York", time(4, 0))
    assert due.astimezone(ZoneInfo("America/New_York")) == datetime(
        2026, 10, 20, 4, 0, tzinfo=ZoneInfo("America/New_York")
    )


def test_midnight_deadline_from_before_the_rollover_is_moved_to_four_am(session_factory):
    eastern = ZoneInfo("America/New_York")
    with session_factory() as session:
        add_habit(session)
        generate_occurrences(
            session,
            start_date=date(2026, 10, 24),
            end_date=date(2026, 10, 24),
            user_id="owner",
        )
        # Occurrences generated before the 4:00 AM habit day closed at local midnight.
        occurrence = session.scalar(select(HabitOccurrence))
        occurrence.due_at = datetime(2026, 10, 25, tzinfo=eastern).astimezone(UTC)
        session.commit()
    half_past_midnight = datetime(2026, 10, 25, 0, 30, tzinfo=eastern).astimezone(UTC)
    with session_factory() as session:
        run_scheduler_tick(session, now=half_past_midnight, user_id="owner", horizon_days=1)
        session.commit()
        occurrence = session.scalar(
            select(HabitOccurrence).where(HabitOccurrence.local_date == date(2026, 10, 24))
        )
        assert occurrence.status == "pending"
        assert as_utc(occurrence.due_at) == due_instant(
            date(2026, 10, 24), "America/New_York", time(4, 0)
        )
    after_rollover = datetime(2026, 10, 25, 4, 1, tzinfo=eastern).astimezone(UTC)
    with session_factory() as session:
        run_scheduler_tick(session, now=after_rollover, user_id="owner", horizon_days=1)
        session.commit()
        occurrence = session.scalar(
            select(HabitOccurrence).where(HabitOccurrence.local_date == date(2026, 10, 24))
        )
        assert occurrence.status == "missed"


def test_realignment_keeps_a_snooze_that_runs_past_the_boundary(session_factory):
    with session_factory() as session:
        add_habit(session)
        generate_occurrences(
            session,
            start_date=date(2026, 10, 24),
            end_date=date(2026, 10, 24),
            user_id="owner",
        )
        occurrence = session.scalar(select(HabitOccurrence))
        snoozed = due_instant(date(2026, 10, 24), "America/New_York") + timedelta(minutes=30)
        occurrence.due_at = snoozed
        session.commit()
    with session_factory() as session:
        assert realign_open_due_times(session, user_id="owner") == 0
        occurrence = session.scalar(select(HabitOccurrence))
        assert as_utc(occurrence.due_at) == snoozed


def test_a_snooze_near_the_rollover_never_runs_past_the_habit_day(session_factory):
    """Snoozed at 03:50 for 60 minutes: the reminder is at 04:50, but the occurrence closes
    with its habit day at 04:00, so yesterday is final at the rollover."""
    from app.services.actions import snooze_occurrence

    with session_factory() as session:
        habit = add_habit(session)
        generate_occurrences(
            session, start_date=date(2026, 10, 24), end_date=date(2026, 10, 24), user_id="owner"
        )
        session.commit()
        close = due_instant(date(2026, 10, 24), "America/New_York")
        snoozed = snooze_occurrence(
            session,
            habit_id=habit.id,
            user_id="owner",
            occurrence_id=None,
            source="dashboard",
            idempotency_key=None,
            minutes=60,
            occurred_at=close - timedelta(minutes=10),
            rollover_time=time(4, 0),
        )
        assert as_utc(snoozed.due_at) == close
