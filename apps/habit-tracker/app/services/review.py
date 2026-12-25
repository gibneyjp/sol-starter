"""The weekly review: a gentle look back at routines, wake times, and habits.

Weeks run Monday through Sunday in habit days. The day still in progress never counts against the
user: routine step tallies use closed days only, and habit consistency follows the existing
analytics rules (open opportunities are not yet eligible).
"""

from __future__ import annotations

import math
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import Habit, RestDay, Routine, RoutineRun, WakeOverride, WakeScheduleDay
from app.schemas import (
    ReviewHabitRead,
    ReviewRoutineRead,
    ReviewStepRead,
    ReviewWakeDay,
    ReviewWakeRead,
    WeeklyReviewRead,
)
from app.services.analytics import calculate_adherence
from app.services.routines import routine_applies, run_view, step_states
from app.services.scheduler import as_utc
from app.services.travel_days import travel_days_between

# Getting up within this many minutes of the planned time is "on time" for the grade (full
# credit) and for the Week page's list.
WAKE_GRACE_MINUTES = 10
# A hand-entered Get out of bed counts as a wake time only this soon after the alarm.
WAKE_MANUAL_WINDOW_MINUTES = 120
# Sources that record the moment itself rather than a later log entry.
WAKE_LIVE_SOURCES = {"button", "home_assistant", "automation"}


def wake_measured(source: str | None, minutes_after: int | None) -> bool:
    """Whether a Get out of bed check-off says when the user actually got up.

    The one rule shared by the grade and the weekly review: a live source always counts; a
    hand entry counts only within ``WAKE_MANUAL_WINDOW_MINUTES`` of the planned time, because a
    check-off made while logging the day that evening says nothing about the morning.
    """
    if minutes_after is None:
        return False
    return source in WAKE_LIVE_SOURCES or minutes_after <= WAKE_MANUAL_WINDOW_MINUTES


def mean_clock(minutes: list[int]) -> time | None:
    """The average of clock times (minutes after midnight), correct across midnight.

    23:30 and 00:30 average to midnight, not noon: each time is a point on a 24-hour circle and
    the mean is the direction of their sum.
    """
    if not minutes:
        return None
    turn = 2 * math.pi / 1440
    x = sum(math.cos(m * turn) for m in minutes)
    y = sum(math.sin(m * turn) for m in minutes)
    mean = round(math.atan2(y, x) / turn) % 1440
    return time(mean // 60, mean % 60)


def week_bounds(day: date) -> tuple[date, date]:
    start = day - timedelta(days=day.weekday())
    return start, start + timedelta(days=6)


def _days(start: date, end: date) -> list[date]:
    return [start + timedelta(days=offset) for offset in range((end - start).days + 1)]


def _routine_review(
    session: Session, routine: Routine, days: list[date], current_day: date
) -> ReviewRoutineRead | None:
    zone = ZoneInfo(routine.timezone)
    created = as_utc(routine.created_at).astimezone(zone).date()
    runs = {
        run.local_date: run
        for run in session.scalars(
            select(RoutineRun)
            .where(RoutineRun.routine_id == routine.id, RoutineRun.local_date.in_(days))
            .options(selectinload(RoutineRun.events))
        )
    }
    counted = [
        day
        for day in days
        if day >= created and (day in runs or (routine.active and routine_applies(routine, day)))
    ]
    if not counted:
        return None
    completed = partial = not_recorded = 0
    today_open = False
    tallies: dict[str, dict] = {}
    order: list[str] = []
    for day in counted:
        run = runs.get(day)
        view = run_view(routine, day, run, current_day=current_day)
        if day == current_day:
            today_open = view.status != "completed"
            if view.status == "completed":
                completed += 1
            # Today's unfinished steps are still open, so they are not tallied yet.
            if view.status != "completed":
                continue
        elif view.status == "completed":
            completed += 1
        elif view.status == "partial":
            partial += 1
        else:
            not_recorded += 1
        for step in view.steps:
            key = str(step.step_id)
            if key not in tallies:
                tallies[key] = {
                    "step_id": step.step_id,
                    "name": step.name,
                    "done_days": 0,
                    "days": 0,
                }
                order.append(key)
            tallies[key]["name"] = step.name
            tallies[key]["days"] += 1
            tallies[key]["done_days"] += int(step.done)
    position = {key: index for index, key in enumerate(order)}
    steps = sorted(
        (ReviewStepRead(**value) for value in tallies.values()),
        key=lambda item: (
            item.done_days / item.days if item.days else 1,
            position[str(item.step_id)],
        ),
    )
    return ReviewRoutineRead(
        routine_id=routine.id,
        name=routine.name,
        days=len(counted),
        completed=completed,
        partial=partial,
        not_recorded=not_recorded,
        today_open=today_open,
        steps=steps,
    )


def _wake_review(
    session: Session,
    *,
    user_id: str,
    timezone: str,
    days: list[date],
    current_day: date | None = None,
) -> ReviewWakeRead:
    zone = ZoneInfo(timezone)
    weekly = {
        row.weekday: row.wake_time
        for row in session.scalars(
            select(WakeScheduleDay).where(WakeScheduleDay.user_id == user_id)
        )
    }
    overrides = {
        row.wake_date: row
        for row in session.scalars(
            select(WakeOverride).where(
                WakeOverride.user_id == user_id, WakeOverride.wake_date.in_(days)
            )
        )
    }
    alarm_runs: dict[date, RoutineRun] = {}
    for run in session.scalars(
        select(RoutineRun)
        .join(Routine)
        .where(
            Routine.user_id == user_id,
            RoutineRun.local_date.in_(days),
            RoutineRun.started_by == "alarm",
        )
        .options(selectinload(RoutineRun.events))
        .order_by(RoutineRun.started_at)
    ):
        alarm_runs.setdefault(run.local_date, run)

    result: list[ReviewWakeDay] = []
    got_up_minutes: list[int] = []
    drift: list[int] = []
    mornings = 0
    for day in days:
        override = overrides.get(day)
        planned = override.wake_time if override is not None else weekly.get(day.weekday())
        run = alarm_runs.get(day)
        got_up = None
        got_up_source = None
        if run is not None and run.steps_snapshot:
            first = step_states(run).get(run.steps_snapshot[0]["step_id"])
            got_up = as_utc(first.event_timestamp) if first is not None else None
            got_up_source = first.source if first is not None else None
        after = None
        if got_up is not None and planned is not None:
            planned_at = datetime.combine(day, planned, tzinfo=zone)
            after = round((got_up - planned_at).total_seconds() / 60)
        measured = wake_measured(got_up_source, after)
        # Only measured mornings feed the averages; a later log entry is not a wake time.
        if measured:
            local = got_up.astimezone(zone)
            got_up_minutes.append(local.hour * 60 + local.minute)
            drift.append(after)
        # A morning with an alarm planned counts towards "N of M measured", except today
        # while it is still open (not up yet, or only logged so far).
        if planned is not None and (measured or day != current_day):
            mornings += 1
        result.append(
            ReviewWakeDay(
                wake_date=day,
                planned_time=planned,
                planned_source="override" if override is not None else "schedule",
                alarm_started_at=as_utc(run.started_at) if run and run.started_at else None,
                got_up_at=got_up,
                got_up_source=got_up_source,
                minutes_after_planned=after,
                measured=measured,
            )
        )
    return ReviewWakeRead(
        days=result,
        average_got_up=mean_clock(got_up_minutes),
        average_minutes_after_planned=round(sum(drift) / len(drift)) if drift else None,
        measured_mornings=len(got_up_minutes),
        planned_mornings=mornings,
        on_time_grace_minutes=WAKE_GRACE_MINUTES,
    )


def build_weekly_review(
    session: Session,
    *,
    user_id: str,
    timezone: str,
    selected_day: date,
    current_day: date,
    now: datetime,
) -> WeeklyReviewRead:
    week_start, week_end = week_bounds(selected_day)
    days = _days(week_start, min(week_end, current_day))
    # Rest days and travel days are left out of routines and wake-ups, as they are out of grades.
    rest = set(
        session.scalars(
            select(RestDay.local_date).where(
                RestDay.user_id == user_id,
                RestDay.local_date >= week_start,
                RestDay.local_date <= week_end,
            )
        )
    )
    travel = travel_days_between(session, user_id, week_start, week_end)
    counted_days = [day for day in days if day not in rest and day not in travel]
    previous_start = week_start - timedelta(days=7)
    habits = session.scalars(
        select(Habit).where(Habit.user_id == user_id).order_by(Habit.name)
    ).all()
    per_habit = []
    for habit in habits:
        summary = calculate_adherence(
            session,
            user_id=user_id,
            start_date=week_start,
            end_date=week_end,
            now=now,
            habit_id=habit.id,
        )
        if summary.scheduled == 0:
            continue
        per_habit.append(
            ReviewHabitRead(
                habit_id=habit.id,
                name=habit.name,
                category=habit.category,
                scheduled=summary.scheduled,
                eligible=summary.eligible,
                completed=summary.completed,
                minimum_completed=summary.minimum_completed,
                skipped=summary.skipped,
                missed=summary.missed,
                consistency_rate=summary.consistency_rate,
            )
        )
    routines = [
        review
        for routine in session.scalars(
            select(Routine)
            .where(Routine.user_id == user_id)
            .options(selectinload(Routine.steps))
            .order_by(Routine.name)
        ).unique()
        if (review := _routine_review(session, routine, counted_days, current_day)) is not None
    ]
    return WeeklyReviewRead(
        week_start=week_start,
        week_end=week_end,
        current_day=current_day,
        is_current_week=week_start <= current_day <= week_end,
        habits_summary=calculate_adherence(
            session, user_id=user_id, start_date=week_start, end_date=week_end, now=now
        ),
        previous_summary=calculate_adherence(
            session,
            user_id=user_id,
            start_date=previous_start,
            end_date=previous_start + timedelta(days=6),
            now=now,
        ),
        habits=per_habit,
        routines=routines,
        wake=_wake_review(
            session,
            user_id=user_id,
            timezone=timezone,
            days=counted_days,
            current_day=current_day,
        ),
    )
