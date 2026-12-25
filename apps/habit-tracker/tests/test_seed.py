from __future__ import annotations

from pathlib import Path

from conftest import database_url
from sqlalchemy import func, select

from app.cli import seed_examples
from app.config import Settings
from app.models import Habit, HabitOccurrence


def test_example_seed_is_repeatable_disabled_and_non_scheduling(engine, session_factory, tmp_path):
    settings = Settings(
        environment="test",
        api_token="test-token-that-is-longer-than-thirty-two-characters",
        owner_id="owner",
        database_url=database_url(tmp_path),
    )
    seed_file = Path(__file__).parents[1] / "config/templates/habits.yaml"
    assert seed_examples(settings, seed_file) == 5
    assert seed_examples(settings, seed_file) == 0
    with session_factory() as session:
        habits = session.scalars(select(Habit).order_by(Habit.name)).all()
        occurrence_count = session.scalar(select(func.count()).select_from(HabitOccurrence))
    assert len(habits) == 5
    assert all(not habit.active for habit in habits)
    assert occurrence_count == 0
