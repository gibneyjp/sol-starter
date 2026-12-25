"""Keep a habit and its linked routine step in step with each other.

A routine step may name one habit it stands for (``RoutineStep.habit_id``), for example the
**Stretch** step of a wake-up routine and the **Morning stretch** habit. Checking off either one
checks off the other on the same habit day, and undoing either one undoes the other. Callers run
these helpers after the primary change; the helpers use the plain services, so they never recurse.

Only completion and its reversal propagate. Skips, snoozes, and corrections to other states stay
on the side where they were made.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import Habit, HabitOccurrence, Routine, RoutineRun, RoutineStep
from app.services.actions import complete_occurrence, correct_occurrence
from app.services.routines import (
    get_or_create_run,
    load_run,
    mark_step,
    routine_due,
    step_states,
    unmark_step,
)

DONE_STATUSES = {"completed", "minimum_completed"}
CLOSED_STATUSES = {"completed", "minimum_completed", "skipped", "canceled"}


def _link_key(key: str | None, suffix: str) -> str | None:
    return f"link:{suffix}:{key}" if key else None


def sync_steps_from_habit(
    session: Session,
    occurrence: HabitOccurrence,
    *,
    source: str,
    when: datetime,
    key: str | None,
) -> None:
    """Mirror a habit occurrence's done/not-done state onto its linked routine steps."""
    done = occurrence.status in DONE_STATUSES
    steps = session.scalars(
        select(RoutineStep)
        .join(Routine)
        .where(
            RoutineStep.habit_id == occurrence.habit_id,
            RoutineStep.archived.is_(False),
            Routine.active.is_(True),
        )
        .options(selectinload(RoutineStep.routine))
    ).all()
    for step in steps:
        routine = step.routine
        day = occurrence.local_date
        if not routine_due(session, routine, day):
            continue
        run = (
            get_or_create_run(session, routine, day)
            if done
            else load_run(session, routine, day, lock=True)
        )
        if run is None or str(step.id) not in step_states(run):
            continue
        if done:
            minimum = occurrence.status == "minimum_completed" and step.minimum_name
            mark_step(
                session,
                run,
                step.id,
                completion="minimum" if minimum else "full",
                source=source,
                when=when,
                key=_link_key(key, f"step:{step.id}"),
            )
        else:
            unmark_step(
                session,
                run,
                step.id,
                source=source,
                when=when,
                key=_link_key(key, f"step:{step.id}"),
            )


def sync_habit_from_step(
    session: Session,
    run: RoutineRun,
    step_id: uuid.UUID,
    *,
    done: bool,
    completion: str,
    source: str,
    when: datetime,
    key: str | None,
    user_id: str,
    rollover_time,
) -> None:
    """Mirror a routine step's done/undone change onto its linked habit's occurrence that day."""
    step = session.get(RoutineStep, step_id)
    if step is None or step.habit_id is None:
        return
    habit = session.get(Habit, step.habit_id)
    if habit is None or habit.user_id != user_id or not habit.active:
        return
    occurrence = _occurrence_on(session, habit.id, run.local_date)
    if occurrence is None:
        return
    if done:
        if occurrence.status in CLOSED_STATUSES:
            return
        use_minimum = completion == "minimum" and habit.minimum_value is not None
        complete_occurrence(
            session,
            habit_id=habit.id,
            user_id=user_id,
            occurrence_id=occurrence.id,
            completion="minimum" if use_minimum else "full",
            source=source,
            idempotency_key=_link_key(key, f"habit:{habit.id}"),
            value=None,
            unit=None,
            occurred_at=when,
            rollover_time=rollover_time,
        )
    elif occurrence.status in DONE_STATUSES:
        correct_occurrence(
            session,
            occurrence_id=occurrence.id,
            user_id=user_id,
            new_status="pending",
            reason="linked routine step was undone",
            source=source,
            idempotency_key=_link_key(key, f"habit:{habit.id}"),
            occurred_at=when,
        )


def _occurrence_on(session: Session, habit_id: uuid.UUID, day: date) -> HabitOccurrence | None:
    return session.scalar(
        select(HabitOccurrence)
        .where(HabitOccurrence.habit_id == habit_id, HabitOccurrence.local_date == day)
        .order_by(HabitOccurrence.scheduled_at.desc())
        .with_for_update()
    )
