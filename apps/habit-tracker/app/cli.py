from __future__ import annotations

import argparse
from datetime import UTC, date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import yaml
from sqlalchemy import select

from app.config import Settings
from app.db import build_engine, build_session_factory
from app.models import Habit, HabitEvent, HabitSchedule
from app.services.scheduler import run_scheduler_tick


def seed_examples(settings: Settings, path: Path) -> int:
    payload = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict) or not isinstance(payload.get("habits"), list):
        raise TypeError("seed file must contain a habits list")
    factory = build_session_factory(build_engine(settings))
    session = factory()
    created = 0
    try:
        for item in payload["habits"]:
            if not isinstance(item, dict) or not item.get("name"):
                raise ValueError("each seed habit must be an object with a name")
            existing = session.scalar(
                select(Habit.id).where(
                    Habit.user_id == settings.owner_id, Habit.name == item["name"]
                )
            )
            if existing is not None:
                continue
            timezone = item.get("timezone", settings.timezone)
            schedule = item.get("schedule", {"schedule_type": "daily"})
            habit = Habit(
                user_id=settings.owner_id,
                name=item["name"],
                description=item.get("description"),
                category=item["category"],
                habit_type=item.get("habit_type", "boolean"),
                target_value=item.get("target_value"),
                target_unit=item.get("target_unit"),
                minimum_value=item.get("minimum_value"),
                minimum_unit=item.get("minimum_unit"),
                timezone=timezone,
                preferred_time=datetime.strptime(item["preferred_time"], "%H:%M").time(),
                allow_minimum_consistency=item.get("allow_minimum_consistency", True),
                active=False,
            )
            session.add(habit)
            session.flush()
            session.add(
                HabitSchedule(
                    habit=habit,
                    schedule_type=schedule.get("schedule_type", "daily"),
                    schedule_configuration={"days_of_week": schedule.get("days_of_week", [])},
                    timezone=timezone,
                    effective_from=date.fromisoformat(
                        schedule.get(
                            "effective_from",
                            datetime.now(ZoneInfo(timezone)).date().isoformat(),
                        )
                    ),
                )
            )
            session.add(
                HabitEvent(
                    habit=habit,
                    event_type="habit_created",
                    event_timestamp=datetime.now(UTC),
                    source="system",
                    event_metadata={
                        "habit_name": habit.name,
                        "category": habit.category,
                        "seed_template": True,
                    },
                )
            )
            created += 1
        session.commit()
        return created
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def scheduler_once(settings: Settings) -> tuple[int, int]:
    factory = build_session_factory(build_engine(settings))
    session = factory()
    try:
        result = run_scheduler_tick(
            session,
            now=datetime.now(UTC),
            user_id=settings.owner_id,
            horizon_days=settings.scheduler_horizon_days,
            rollover_time=settings.habit_day_rollover_time,
        )
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def main() -> None:
    parser = argparse.ArgumentParser(prog="sol-habits")
    subparsers = parser.add_subparsers(dest="command", required=True)
    seed = subparsers.add_parser("seed-examples")
    seed.add_argument("--file", default="config/templates/habits.yaml", type=Path)
    subparsers.add_parser("scheduler-once")
    args = parser.parse_args()
    settings = Settings()
    settings.validate_runtime()
    if args.command == "seed-examples":
        count = seed_examples(settings, args.file)
        print(f"Created {count} disabled example habits.")
    else:
        generated, missed = scheduler_once(settings)
        print(f"Generated {generated} occurrences and marked {missed} missed.")


if __name__ == "__main__":
    main()
