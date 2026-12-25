from __future__ import annotations

import uuid
from datetime import UTC, date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Habit, HabitOccurrence
from app.schemas import AnalyticsRead


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def calculate_adherence(
    session: Session,
    *,
    user_id: str,
    start_date: date,
    end_date: date,
    now: datetime,
    habit_id: uuid.UUID | None = None,
) -> AnalyticsRead:
    query = (
        select(HabitOccurrence, Habit.allow_minimum_consistency)
        .join(Habit)
        .where(
            Habit.user_id == user_id,
            HabitOccurrence.local_date >= start_date,
            HabitOccurrence.local_date <= end_date,
        )
    )
    if habit_id is not None:
        query = query.where(Habit.id == habit_id)
    rows = session.execute(query).all()
    eligible_rows: list[tuple[HabitOccurrence, bool]] = []
    skipped = 0
    for occurrence, allow_minimum in rows:
        if occurrence.status == "skipped":
            skipped += 1
            continue
        if occurrence.status == "canceled":
            continue
        if occurrence.status in {"pending", "in_progress"} and as_utc(occurrence.due_at) > as_utc(
            now
        ):
            continue
        eligible_rows.append((occurrence, allow_minimum))
    completed = sum(item.status == "completed" for item, _ in eligible_rows)
    minimum = sum(item.status == "minimum_completed" for item, _ in eligible_rows)
    missed = sum(item.status in {"missed", "pending", "in_progress"} for item, _ in eligible_rows)
    consistency_successes = sum(
        item.status == "completed" or (item.status == "minimum_completed" and allow_minimum)
        for item, allow_minimum in eligible_rows
    )
    eligible = len(eligible_rows)
    return AnalyticsRead(
        start_date=start_date,
        end_date=end_date,
        scheduled=len(rows),
        completed=completed,
        minimum_completed=minimum,
        missed=missed,
        skipped=skipped,
        eligible=eligible,
        completion_rate=round((completed + minimum) / eligible, 4) if eligible else 0.0,
        consistency_rate=round(consistency_successes / eligible, 4) if eligible else 0.0,
    )
