"""Routine checklists and the user's wake schedule.

Routine run and step state are derived from append-only ``routine_events``. A run is
created on the first action of a habit day and snapshots the routine's steps at that
moment, so later step edits never rewrite past days.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models import Routine, RoutineEvent, RoutineRun, RoutineStep, WakeOverride, WakeScheduleDay
from app.schemas import RoutineRunRead, RoutineStepState, WakeDayPlan
from app.services.actions import DomainError
from app.services.scheduler import as_utc, scheduled_instant
from app.services.travel_days import is_travel_day, travel_days_between


def load_routine(session: Session, routine_id: uuid.UUID, user_id: str) -> Routine:
    routine = session.scalar(
        select(Routine)
        .where(Routine.id == routine_id, Routine.user_id == user_id)
        .options(selectinload(Routine.steps))
    )
    if routine is None:
        raise DomainError(404, "routine not found")
    return routine


def active_steps(routine: Routine) -> list[RoutineStep]:
    return sorted((step for step in routine.steps if not step.archived), key=lambda s: s.position)


def routine_applies(routine: Routine, day: date) -> bool:
    """Whether the routine's weekdays include ``day``. Travel days are the caller's to leave out;
    ``routine_due`` does both for one day."""
    return not routine.days_of_week or day.weekday() in routine.days_of_week


def routine_due(session: Session, routine: Routine, day: date) -> bool:
    """Whether the routine is scheduled that day; in travel mode no routine is."""
    return routine_applies(routine, day) and not is_travel_day(session, routine.user_id, day)


def replace_steps(session: Session, routine: Routine, steps: list[Any]) -> None:
    """Apply a complete ordered step list: keep known ids, add new steps, archive the rest."""
    existing = {step.id: step for step in routine.steps if not step.archived}
    unknown = [item.id for item in steps if item.id is not None and item.id not in existing]
    if unknown:
        raise DomainError(422, "step ids must belong to this routine's current steps")
    kept: set[uuid.UUID] = set()
    for position, item in enumerate(steps):
        if item.id is not None:
            step = existing[item.id]
            step.position = position
            step.name = item.name
            step.minimum_name = item.minimum_name
            if "habit_id" in item.model_fields_set:
                step.habit_id = item.habit_id
            kept.add(step.id)
        else:
            session.add(
                RoutineStep(
                    routine=routine,
                    position=position,
                    name=item.name,
                    minimum_name=item.minimum_name,
                    habit_id=item.habit_id,
                    archived=False,
                )
            )
    for step_id, step in existing.items():
        if step_id not in kept:
            step.archived = True
    session.flush()
    session.expire(routine, ["steps"])


def load_run(session: Session, routine: Routine, day: date, *, lock: bool = False):
    query = select(RoutineRun).where(
        RoutineRun.routine_id == routine.id, RoutineRun.local_date == day
    )
    if lock:
        query = query.with_for_update()
    return session.scalar(query.options(selectinload(RoutineRun.events)))


def get_or_create_run(session: Session, routine: Routine, day: date) -> RoutineRun:
    run = load_run(session, routine, day, lock=True)
    if run is not None:
        return run
    run = RoutineRun(
        routine_id=routine.id,
        local_date=day,
        steps_snapshot=[
            {"step_id": str(step.id), "name": step.name, "minimum_name": step.minimum_name}
            for step in active_steps(routine)
        ],
    )
    try:
        with session.begin_nested():
            session.add(run)
            session.flush()
    except IntegrityError:
        # Two first actions of the day at once (uq_routine_run_day): use the run that won.
        run = load_run(session, routine, day, lock=True)
        if run is None:
            raise
        return run
    session.refresh(run, ["events"])
    return run


def _ordered_events(run: RoutineRun) -> list[RoutineEvent]:
    """Events in the order they arrived: a backdated mark sent after an undo still wins. The
    claimed time (``event_timestamp``) is only what is shown and graded."""
    return sorted(run.events, key=lambda e: (as_utc(e.created_at), as_utc(e.event_timestamp)))


def step_states(run: RoutineRun) -> dict[str, RoutineEvent | None]:
    """Return the latest done event per snapshot step, or None when not done."""
    states: dict[str, RoutineEvent | None] = {item["step_id"]: None for item in run.steps_snapshot}
    for event in _ordered_events(run):
        key = str(event.step_id) if event.step_id else None
        if key not in states:
            continue
        if event.event_type == "step_done":
            states[key] = event
        elif event.event_type in ("step_undone", "step_skipped"):
            states[key] = None
    return states


def skipped_steps(run: RoutineRun) -> dict[str, RoutineEvent]:
    """Return the skip event per snapshot step whose latest mark is a skip."""
    snapshot_ids = {item["step_id"] for item in run.steps_snapshot}
    skipped: dict[str, RoutineEvent] = {}
    for event in _ordered_events(run):
        key = str(event.step_id) if event.step_id else None
        if key not in snapshot_ids:
            continue
        if event.event_type == "step_skipped":
            skipped[key] = event
        elif event.event_type in ("step_done", "step_undone"):
            skipped.pop(key, None)
    return skipped


def run_view(
    routine: Routine,
    day: date,
    run: RoutineRun | None,
    *,
    current_day: date,
) -> RoutineRunRead:
    if run is not None:
        snapshot = run.steps_snapshot
        states = step_states(run)
        skips = skipped_steps(run)
    else:
        snapshot = [
            {"step_id": str(step.id), "name": step.name, "minimum_name": step.minimum_name}
            for step in active_steps(routine)
        ]
        states = {item["step_id"]: None for item in snapshot}
        skips = {}
    steps = []
    for item in snapshot:
        event = states[item["step_id"]]
        skip = skips.get(item["step_id"])
        steps.append(
            RoutineStepState(
                step_id=uuid.UUID(item["step_id"]),
                name=item["name"],
                minimum_name=item["minimum_name"],
                done=event is not None,
                completion=event.completion if event is not None else None,
                done_at=as_utc(event.event_timestamp) if event is not None else None,
                source=event.source if event is not None else None,
                skipped=skip is not None,
                skipped_at=as_utc(skip.event_timestamp) if skip is not None else None,
            )
        )
    done = sum(step.done for step in steps)
    skipped = sum(step.skipped for step in steps)
    total = len(steps)
    past = day < current_day
    started = run is not None and run.started_at is not None
    if total and done == total:
        status = "completed"
    elif total and done + skipped == total:
        # Every step is resolved but some were skipped: finished, not complete.
        status = "partial"
    elif done:
        status = "partial" if past else "in_progress"
    elif started and not past:
        status = "in_progress"
    else:
        status = "missed" if past else "pending"
    return RoutineRunRead(
        routine_id=routine.id,
        name=routine.name,
        day=day,
        run_id=run.id if run is not None else None,
        status=status,
        started_at=as_utc(run.started_at) if run is not None and run.started_at else None,
        started_by=run.started_by if run is not None else None,
        completed_steps=done,
        skipped_steps=skipped,
        total_steps=total,
        steps=steps,
    )


def existing_idempotent_run(
    session: Session,
    *,
    source: str,
    idempotency_key: str | None,
    action: str,
    routine: Routine,
) -> RoutineRun | None:
    if not idempotency_key:
        return None
    event = session.scalar(
        select(RoutineEvent)
        .where(RoutineEvent.source == source, RoutineEvent.source_event_id == idempotency_key)
        .options(selectinload(RoutineEvent.run).selectinload(RoutineRun.events))
    )
    if event is None:
        return None
    if event.event_metadata.get("action") != action or event.run.routine_id != routine.id:
        raise DomainError(409, "idempotency key was already used for a different action")
    return event.run


def append_routine_event(
    session: Session,
    run: RoutineRun,
    *,
    event_type: str,
    source: str,
    when: datetime,
    action: str,
    step_id: uuid.UUID | None = None,
    completion: str | None = None,
    source_event_id: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    event = RoutineEvent(
        run=run,
        step_id=step_id,
        event_type=event_type,
        completion=completion,
        event_timestamp=when,
        source=source,
        source_event_id=source_event_id,
        event_metadata={"action": action, **(metadata or {})},
    )
    session.add(event)
    session.flush()


def start_run(
    session: Session,
    run: RoutineRun,
    *,
    started_by: str,
    source: str,
    when: datetime,
    key: str | None,
) -> None:
    if run.started_at is not None:
        return
    run.started_at = when
    run.started_by = started_by
    append_routine_event(
        session,
        run,
        event_type="run_started",
        source=source,
        when=when,
        action="start",
        source_event_id=key,
        metadata={"started_by": started_by},
    )


def snapshot_step(run: RoutineRun, step_id: uuid.UUID) -> dict[str, Any]:
    for item in run.steps_snapshot:
        if item["step_id"] == str(step_id):
            return item
    raise DomainError(404, "step is not part of this routine day")


def mark_step(
    session: Session,
    run: RoutineRun,
    step_id: uuid.UUID,
    *,
    completion: str,
    source: str,
    when: datetime,
    key: str | None,
    action: str = "step_done",
) -> bool:
    item = snapshot_step(run, step_id)
    if completion == "minimum" and not item["minimum_name"]:
        raise DomainError(422, f"step '{item['name']}' has no minimum version")
    current = step_states(run)[str(step_id)]
    if current is not None and current.completion == completion:
        return False
    append_routine_event(
        session,
        run,
        event_type="step_done",
        source=source,
        when=when,
        action=action,
        step_id=step_id,
        completion=completion,
        source_event_id=key,
    )
    return True


def unmark_step(
    session: Session,
    run: RoutineRun,
    step_id: uuid.UUID,
    *,
    source: str,
    when: datetime,
    key: str | None,
) -> str | None:
    """Clear a done or skipped step. Returns what was cleared: "done", "skipped", or None."""
    snapshot_step(run, step_id)
    if step_states(run)[str(step_id)] is not None:
        cleared = "done"
    elif str(step_id) in skipped_steps(run):
        cleared = "skipped"
    else:
        return None
    append_routine_event(
        session,
        run,
        event_type="step_undone",
        source=source,
        when=when,
        action="step_undone",
        step_id=step_id,
        source_event_id=key,
    )
    return cleared


def skip_step(
    session: Session,
    run: RoutineRun,
    step_id: uuid.UUID,
    *,
    source: str,
    when: datetime,
    key: str | None,
) -> bool:
    """Skip one step for this routine day. A done step must be undone first.

    Skips never propagate to a linked habit. Returns False when the step was already skipped."""
    snapshot_step(run, step_id)
    if step_states(run)[str(step_id)] is not None:
        raise DomainError(409, "step is already done; undo it before skipping")
    if str(step_id) in skipped_steps(run):
        return False
    append_routine_event(
        session,
        run,
        event_type="step_skipped",
        source=source,
        when=when,
        action="step_skipped",
        step_id=step_id,
        source_event_id=key,
    )
    return True


def complete_run(
    session: Session,
    run: RoutineRun,
    *,
    completion: str,
    except_step_ids: list[uuid.UUID],
    source: str,
    when: datetime,
    key: str | None,
) -> list[uuid.UUID]:
    """Mark every step not already done, except the listed ones. Done steps are left as-is.

    Returns the ids of the steps it marked."""
    snapshot_ids = {item["step_id"] for item in run.steps_snapshot}
    excluded = {str(step_id) for step_id in except_step_ids}
    if not excluded <= snapshot_ids:
        raise DomainError(422, "except_step_ids must be steps of this routine day")
    states = step_states(run)
    skips = skipped_steps(run)
    targets = [
        item
        for item in run.steps_snapshot
        if item["step_id"] not in excluded
        and states[item["step_id"]] is None
        and item["step_id"] not in skips
    ]
    if completion == "minimum":
        missing = [item["name"] for item in targets if not item["minimum_name"]]
        if missing:
            raise DomainError(422, f"steps without a minimum version: {', '.join(missing)}")
    marked: list[str] = []
    for item in targets:
        step_id = uuid.UUID(item["step_id"])
        mark_step(
            session,
            run,
            step_id,
            completion=completion,
            source=source,
            when=when,
            key=f"{key}:{step_id}" if key else None,
            action="complete",
        )
        marked.append(item["step_id"])
    append_routine_event(
        session,
        run,
        event_type="bulk_completed",
        source=source,
        when=when,
        action="complete",
        source_event_id=key,
        metadata={"marked_step_ids": marked, "except_step_ids": sorted(excluded)},
    )
    return [uuid.UUID(step_id) for step_id in marked]


def wake_plan(
    session: Session,
    *,
    user_id: str,
    timezone: str,
    start: date,
    days: int,
) -> list[WakeDayPlan]:
    """Resolve the wake time for each calendar morning: an override wins over the weekday.

    A travel day has no alarm whatever is stored; the schedule and overrides stay as they are."""
    defaults = {
        row.weekday: row.wake_time
        for row in session.scalars(
            select(WakeScheduleDay).where(WakeScheduleDay.user_id == user_id)
        )
    }
    end = start + timedelta(days=days - 1)
    overrides = {
        row.wake_date: row
        for row in session.scalars(
            select(WakeOverride).where(
                WakeOverride.user_id == user_id,
                WakeOverride.wake_date >= start,
                WakeOverride.wake_date <= end,
            )
        )
    }
    travel = travel_days_between(session, user_id, start, end)
    plan = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        override = overrides.get(day)
        wake_time: time | None
        if day in travel:
            wake_time, source, note = None, "schedule", None
        elif override is not None:
            wake_time, source, note = override.wake_time, "override", override.note
        else:
            wake_time, source, note = defaults.get(day.weekday()), "schedule", None
        plan.append(
            WakeDayPlan(
                wake_date=day,
                wake_time=wake_time,
                wake_at=scheduled_instant(day, wake_time, timezone) if wake_time else None,
                source=source,
                note=note,
            )
        )
    return plan


def export_routines(session: Session, user_id: str) -> dict[str, list[dict[str, Any]]]:
    """Portable routine and wake data for the user's JSON export."""
    routines = session.scalars(
        select(Routine)
        .where(Routine.user_id == user_id)
        .options(
            selectinload(Routine.steps), selectinload(Routine.runs).selectinload(RoutineRun.events)
        )
        .order_by(Routine.created_at)
    ).unique()
    exported_routines = []
    for routine in routines:
        exported_routines.append(
            {
                "id": routine.id,
                "name": routine.name,
                "description": routine.description,
                "days_of_week": routine.days_of_week,
                "timezone": routine.timezone,
                "active": routine.active,
                "created_at": routine.created_at,
                "steps": [
                    {
                        "id": step.id,
                        "position": step.position,
                        "name": step.name,
                        "minimum_name": step.minimum_name,
                        "habit_id": step.habit_id,
                        "archived": step.archived,
                    }
                    for step in sorted(routine.steps, key=lambda s: s.position)
                ],
                "runs": [
                    {
                        "id": run.id,
                        "local_date": run.local_date,
                        "steps_snapshot": run.steps_snapshot,
                        "started_at": run.started_at,
                        "started_by": run.started_by,
                        "events": [
                            {
                                "id": event.id,
                                "step_id": event.step_id,
                                "event_type": event.event_type,
                                "completion": event.completion,
                                "event_timestamp": event.event_timestamp,
                                "source": event.source,
                                "event_metadata": event.event_metadata,
                            }
                            for event in _ordered_events(run)
                        ],
                    }
                    for run in sorted(routine.runs, key=lambda r: r.local_date)
                ],
            }
        )
    wake_schedule = [
        {"weekday": row.weekday, "wake_time": row.wake_time}
        for row in session.scalars(
            select(WakeScheduleDay)
            .where(WakeScheduleDay.user_id == user_id)
            .order_by(WakeScheduleDay.weekday)
        )
    ]
    wake_overrides = [
        {"wake_date": row.wake_date, "wake_time": row.wake_time, "note": row.note}
        for row in session.scalars(
            select(WakeOverride)
            .where(WakeOverride.user_id == user_id)
            .order_by(WakeOverride.wake_date)
        )
    ]
    return {
        "routines": exported_routines,
        "wake_schedule": wake_schedule,
        "wake_overrides": wake_overrides,
    }
