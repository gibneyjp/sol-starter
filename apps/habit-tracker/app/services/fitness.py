"""Check habits off from what the user records in SparkyFitness.

A habit opts in with ``auto_source``:

- ``sparky_strength`` (Gym): any lifting on the day, either a logged exercise with sets or reps,
  or an Apple Watch strength workout synced through the SparkyFitness iPhone app.
- ``sparky_cardio`` (Exercise): a cardio entry of at least ``target_value`` minutes (10 when the
  habit has no target), for example a watch run, walk, ride, or elliptical session.
- ``sparky_calories`` (Nutrition): logged food reaches ``target_value`` kcal (1,200 by default).
- ``sparky_supplements`` (Supplements): a supplement dose marked taken in SparkyFitness.

The habit day and the SparkyFitness diary date are the same date. Open days from the last
``LOOKBACK_DAYS`` are checked, so a workout that syncs late, or a missed day logged afterwards,
still counts. Each habit day is checked off at most once from here: if the user unchecks it, it
stays unchecked. Manual check-offs work as before, and nothing here ever unchecks a habit.

A finished Sol gym workout (services/gym.py) is a second signal for ``sparky_strength`` habits on
the workout's Sol day (``check_off_from_workout``). Both signals use the same external id
(``idempotency_key``) and each looks for it under either source before acting, so whichever comes
first checks the day off, the other does nothing, and a user's uncheck stays. Deleting a
workout never unchecks anything.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models import GymWorkout, Habit, HabitEvent, HabitOccurrence
from app.services.actions import DomainError, complete_occurrence
from app.services.habit_day import operational_date
from app.services.meals import day_nutrition
from app.services.sparky import SparkyClient, SparkyError

log = logging.getLogger(__name__)

SOURCE = "sparkyfitness"
GYM_SOURCE = "sol_gym"
# Sources that check a habit day off automatically and share one external id per habit and day.
AUTO_SOURCES = (SOURCE, GYM_SOURCE)
STRENGTH = "sparky_strength"
LOOKBACK_DAYS = 2
OPEN_STATUSES = {"pending", "in_progress", "missed"}
DEFAULT_CARDIO_MINUTES = 10.0
DEFAULT_CALORIES = 1200.0

# Library categories that mean lifting. SparkyFitness's own exercise library files exercises under
# "strength"; people also make categories such as "Legs" or "Arms" for custom workouts.
STRENGTH_CATEGORIES = {
    "strength",
    "weights",
    "weight training",
    "weightlifting",
    "olympic weightlifting",
    "powerlifting",
    "strongman",
    "legs",
    "arms",
    "chest",
    "back",
    "shoulders",
    "core",
    "abs",
    "glutes",
    "upper body",
    "lower body",
    "full body",
}
STRENGTH_WORDS = ("strength", "weight", "lifting", "resistance")
CARDIO_CATEGORIES = {
    "cardio",
    "cardiovascular",
    "running",
    "cycling",
    "swimming",
    "walking",
    "hiit",
}
CARDIO_MODALITIES = {"duration", "duration_distance"}


def _number(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def flatten_entries(groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """SparkyFitness groups a workout's exercises under one preset entry; single entries stand
    alone. Return one flat list of exercise entries."""
    entries: list[dict[str, Any]] = []
    for group in groups:
        exercises = group.get("exercises")
        if isinstance(exercises, list):
            entries.extend(item for item in exercises if isinstance(item, dict))
        else:
            entries.append(group)
    return entries


def _labels(entry: dict[str, Any]) -> tuple[str, str, str]:
    snapshot = entry.get("exercise_snapshot") or {}
    category = str(snapshot.get("category") or entry.get("category") or "").strip().lower()
    modality = str(snapshot.get("modality") or entry.get("modality") or "").strip().lower()
    name = str(entry.get("name") or entry.get("exercise_name") or snapshot.get("name") or "")
    return category, modality, name


def is_strength(entry: dict[str, Any]) -> bool:
    category, modality, name = _labels(entry)
    if modality == "weight_reps" or category in STRENGTH_CATEGORIES:
        return True
    if any(word in category for word in STRENGTH_WORDS):
        return True
    sets = entry.get("sets") or []
    if any(_number(s.get("reps")) > 0 or _number(s.get("weight")) > 0 for s in sets):
        return True
    return any(word in name.lower() for word in STRENGTH_WORDS)


def cardio_minutes(entry: dict[str, Any]) -> float:
    """Minutes of cardio in one entry, or 0 when it is not cardio."""
    if is_strength(entry):
        return 0.0
    category, modality, _ = _labels(entry)
    if category not in CARDIO_CATEGORIES and modality not in CARDIO_MODALITIES:
        return 0.0
    minutes = _number(entry.get("duration_minutes")) or _number(entry.get("watch_duration_minutes"))
    if not minutes and entry.get("moving_time_seconds"):
        minutes = _number(entry.get("moving_time_seconds")) / 60
    return minutes


def _describe_strength(entries: list[dict[str, Any]]) -> str:
    lifts = [e for e in entries if is_strength(e)]
    sets = sum(len(e.get("sets") or []) for e in lifts)
    noun = "exercise" if len(lifts) == 1 else "exercises"
    return f"{len(lifts)} {noun}" + (f", {sets} sets" if sets else "") + " in SparkyFitness"


class DaySignals:
    """SparkyFitness reads for one diary date, made only when a habit needs them."""

    def __init__(self, sparky: SparkyClient, day: date) -> None:
        self.sparky = sparky
        self.day = day.isoformat()
        self._exercise: list[dict[str, Any]] | None = None
        self._calories: float | None = None
        self._supplements: list[str] | None = None

    def exercise(self) -> list[dict[str, Any]]:
        if self._exercise is None:
            self._exercise = flatten_entries(self.sparky.exercise_groups_on(self.day))
        return self._exercise

    def calories(self) -> float | None:
        if self._calories is None:
            nutrition = day_nutrition(self.sparky, self.day)
            if not nutrition["available"]:
                raise SparkyError(nutrition["reason"] or "SparkyFitness is unavailable")
            self._calories = _number((nutrition["totals"] or {}).get("calories"))
        return self._calories

    def supplements_taken(self, supplement_ids: set[str] | None) -> list[str]:
        if self._supplements is None:
            taken = []
            for entry in self.sparky.medication_entries_on(self.day):
                if str(entry.get("status") or "").lower() != "taken":
                    continue
                if supplement_ids and str(entry.get("medication_id")) not in supplement_ids:
                    continue
                taken.append(str(entry.get("med_name_snapshot") or "supplement"))
            self._supplements = taken
        return self._supplements


def evaluate(habit: Habit, signals: DaySignals, supplement_ids: set[str] | None) -> str | None:
    """Why the habit is done for the day, or None when SparkyFitness does not show it yet."""
    source = habit.auto_source
    if source == "sparky_strength":
        entries = signals.exercise()
        return _describe_strength(entries) if any(is_strength(e) for e in entries) else None
    if source == "sparky_cardio":
        needed = _number(habit.target_value) or DEFAULT_CARDIO_MINUTES
        minutes = sum(cardio_minutes(e) for e in signals.exercise())
        return f"{round(minutes)} min of cardio in SparkyFitness" if minutes >= needed else None
    if source == "sparky_calories":
        needed = _number(habit.target_value) or DEFAULT_CALORIES
        calories = signals.calories() or 0.0
        return f"{round(calories)} kcal logged in SparkyFitness" if calories >= needed else None
    if source == "sparky_supplements":
        taken = signals.supplements_taken(supplement_ids)
        return f"{', '.join(taken[:3])} taken in SparkyFitness" if taken else None
    return None


def idempotency_key(habit: Habit, day: date) -> str:
    """The external id of an automatic check-off, shared by SparkyFitness and Sol workouts."""
    return f"sparky:{habit.id}:{day.isoformat()}"


def already_checked_off(session: Session, key: str) -> bool:
    """True when either automatic source used this key (even if the user unchecked since)."""
    return (
        session.scalar(
            select(HabitEvent.id).where(
                HabitEvent.source.in_(AUTO_SOURCES), HabitEvent.source_event_id == key
            )
        )
        is not None
    )


def _complete_once(
    session: Session,
    occurrence: HabitOccurrence,
    *,
    user_id: str,
    source: str,
    key: str,
    now: datetime,
    rollover_time: time,
) -> bool:
    """Check one open occurrence off; False when it lost a race or can't be checked off.

    A savepoint keeps a concurrent check (the background sync against ``POST /fitness/sync``, or
    a workout finish) from failing the whole transaction on the unique external id: the other one
    already did it.
    """
    try:
        with session.begin_nested():
            # The other source may be checking the same day off right now: hold the occurrence
            # (Postgres FOR UPDATE; the second waits here) and look again once it is ours.
            current = session.scalar(
                select(HabitOccurrence)
                .where(HabitOccurrence.id == occurrence.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if (
                current is None
                or current.status not in OPEN_STATUSES
                or already_checked_off(session, key)
            ):
                return False
            done = complete_occurrence(
                session,
                habit_id=occurrence.habit_id,
                user_id=user_id,
                occurrence_id=occurrence.id,
                completion="full",
                source=source,
                idempotency_key=key,
                value=None,
                unit=None,
                occurred_at=now,
                rollover_time=rollover_time,
            )
            session.flush()
    except IntegrityError:
        log.info("check-off %s was already recorded by a concurrent check", key)
        return False
    except DomainError as exc:
        log.info("could not check off %s: %s", key, exc)
        return False
    return done.status == "completed"


def check_off_from_workout(
    session: Session, workout: GymWorkout, *, now: datetime
) -> list[dict[str, Any]]:
    """Check the user's strength habit(s) off for a finished Sol workout's Sol day.

    Only a workout with at least one set counts. Days already checked off automatically (from
    either source, even if unchecked since) and days that are not open (done, skipped, rest
    days) are left alone.
    """
    if workout.finished_at is None or not workout.sets:
        return []
    occurrences = session.scalars(
        select(HabitOccurrence)
        .join(Habit)
        .where(
            Habit.user_id == workout.user_id,
            Habit.active.is_(True),
            Habit.auto_source == STRENGTH,
            HabitOccurrence.local_date == workout.habit_day,
            HabitOccurrence.status.in_(OPEN_STATUSES),
        )
        .options(selectinload(HabitOccurrence.habit))
    ).all()
    completed = []
    for occurrence in occurrences:
        key = idempotency_key(occurrence.habit, occurrence.local_date)
        if already_checked_off(session, key):
            continue
        if _complete_once(
            session,
            occurrence,
            user_id=workout.user_id,
            source=GYM_SOURCE,
            key=key,
            now=now,
            # Unused: the occurrence is named, so no habit day has to be resolved.
            rollover_time=time(4, 0),
        ):
            completed.append(
                {
                    "habit_id": occurrence.habit_id,
                    "habit_name": occurrence.habit.name,
                    "local_date": occurrence.local_date,
                    "detail": f"{workout.name} in Sol, {len(workout.sets)} sets",
                }
            )
    return completed


def _supplement_ids(sparky: SparkyClient) -> set[str] | None:
    """Ids of medications marked as supplements; None means count any dose taken."""
    try:
        rows = sparky.medications()
    except (SparkyError, OSError, ValueError):
        return None
    ids = {str(row.get("id")) for row in rows if row.get("is_supplement") and row.get("id")}
    return ids or None


def sync(
    session: Session,
    sparky: SparkyClient | None,
    *,
    user_id: str,
    now: datetime,
    timezone: str,
    rollover_time: time,
) -> dict[str, Any]:
    today = operational_date(now, timezone=timezone, rollover_time=rollover_time)
    days = [today - timedelta(days=offset) for offset in range(LOOKBACK_DAYS, -1, -1)]
    result: dict[str, Any] = {
        "available": sparky is not None,
        "reason": None if sparky is not None else "SparkyFitness is not connected",
        "checked_days": days,
        "completed": [],
    }
    if sparky is None:
        return result
    occurrences = session.scalars(
        select(HabitOccurrence)
        .join(Habit)
        .where(
            Habit.user_id == user_id,
            Habit.active.is_(True),
            Habit.auto_source.is_not(None),
            HabitOccurrence.local_date.in_(days),
            HabitOccurrence.status.in_(OPEN_STATUSES),
        )
        .options(selectinload(HabitOccurrence.habit))
        .order_by(HabitOccurrence.local_date)
    ).all()
    if not occurrences:
        return result
    signals: dict[date, DaySignals] = {}
    supplement_ids: set[str] | None = None
    if any(o.habit.auto_source == "sparky_supplements" for o in occurrences):
        supplement_ids = _supplement_ids(sparky)
    errors: list[str] = []
    for occurrence in occurrences:
        habit = occurrence.habit
        key = idempotency_key(habit, occurrence.local_date)
        if already_checked_off(session, key):
            # Checked off automatically once (from here or a Sol workout); the user may have
            # unchecked it since.
            continue
        day_signals = signals.setdefault(
            occurrence.local_date, DaySignals(sparky, occurrence.local_date)
        )
        try:
            detail = evaluate(habit, day_signals, supplement_ids)
        except (SparkyError, OSError, ValueError) as exc:
            errors.append(str(exc))
            continue
        if detail is None:
            continue
        if not _complete_once(
            session,
            occurrence,
            user_id=user_id,
            source=SOURCE,
            key=key,
            now=now,
            rollover_time=rollover_time,
        ):
            continue
        result["completed"].append(
            {
                "habit_id": habit.id,
                "habit_name": habit.name,
                "local_date": occurrence.local_date,
                "detail": detail,
            }
        )
    if errors:
        result["reason"] = errors[0][:300]
        result["available"] = bool(result["completed"]) or len(errors) < len(occurrences)
    return result
