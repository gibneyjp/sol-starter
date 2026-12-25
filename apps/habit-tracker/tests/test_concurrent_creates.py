"""Two writers creating the same row at once (PostgreSQL only; SQLite serialises writers).

The first writer's insert is flushed but not committed; the second, in a thread, inserts the
same unique row, waits on the first's index entry, and gets a unique violation once the first
commits. Each create must hand back the winner's row instead of failing with a 500.
Run with ``SOL_HABITS_TEST_DATABASE_URL`` (tests/conftest.py).
"""

from __future__ import annotations

import threading
import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime, time
from typing import Any

import pytest
from sqlalchemy import func, select

from app.models import HabitOccurrence, Routine, RoutineRun, RoutineStep
from app.services import deep_work
from app.services.routines import get_or_create_run, load_routine
from app.services.scheduler import generate_occurrences
from tests.test_scheduler import add_habit

DAY = date(2026, 12, 7)
NOW = datetime(2026, 12, 7, 15, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def postgres_only(engine):
    if engine.dialect.name != "postgresql":
        pytest.skip("concurrent unique inserts only block on PostgreSQL")


def race(session_factory, create: Callable[[Any], Any]) -> tuple[Any, dict]:
    """Run ``create`` in a first session (flushed, uncommitted), then in a second session in a
    thread, then commit the first. Returns the first result and what the second saw."""
    first = session_factory()
    winner = create(first)
    first.flush()
    seen: dict = {}
    done = threading.Event()

    def second() -> None:
        try:
            with session_factory() as session:
                seen["result"] = create(session)
                session.commit()
        except Exception as exc:  # noqa: BLE001 - reported to the test below
            seen["error"] = exc
        done.set()

    thread = threading.Thread(target=second)
    thread.start()
    assert not done.wait(0.5)  # waiting on the first writer's unique index entry
    first.commit()
    thread.join(timeout=10)
    assert done.is_set()
    first.close()
    assert "error" not in seen, repr(seen.get("error"))
    return winner, seen


def test_two_deep_work_starts_at_once_hand_back_the_same_session(session_factory):
    def start(session):
        row, created = deep_work.start(
            session, "owner", intention=None, source="knob", now=NOW, today=DAY
        )
        return row.id, created

    (first_id, first_created), seen = race(session_factory, start)
    assert first_created is True
    assert seen["result"] == (first_id, False)


def test_two_first_actions_at_once_share_one_routine_run(session_factory):
    with session_factory() as session:
        routine = Routine(user_id="owner", name="Wake up", timezone="America/New_York")
        session.add(routine)
        session.flush()
        session.add(RoutineStep(routine_id=routine.id, position=0, name="Get out of bed"))
        session.commit()
        routine_id = routine.id

    def run_id(session) -> uuid.UUID:
        return get_or_create_run(session, load_routine(session, routine_id, "owner"), DAY).id

    first_id, seen = race(session_factory, run_id)
    assert seen["result"] == first_id
    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(RoutineRun)) == 1


def test_a_habit_edit_during_a_scheduler_tick_creates_each_occurrence_once(session_factory):
    with session_factory() as session:
        add_habit(session, preferred_time=time(8, 0))
        session.commit()

    def generate(session) -> int:
        return generate_occurrences(
            session, start_date=DAY, end_date=date(2026, 12, 9), user_id="owner"
        )

    created, seen = race(session_factory, generate)
    assert (created, seen["result"]) == (3, 0)
    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(HabitOccurrence)) == 3
