"""Sol Gym: the rotation of day types, the exercise catalog, workouts, sets, and their reports.

The vocabulary (muscles and areas) is fixed and shared with the Sol app.
Totals are always derived from the sets, never stored, so editing or deleting a set can't leave a
stale number behind.

Muscle load counts sets: a set gives 1 to each primary muscle of its exercise and 0.5 to each
secondary one. Estimated one-rep max uses Epley, rounded like the app's ``gymE1rm``.

A drop set (``GymSet.drop_of_set_id``) belongs to its main
set. The two are one set wherever sets are counted, and the main lift's progress (last, best,
records, chart points) never comes from a drop: both go through ``main_sets``. Volume and
everything about time (the last set, the finish, the idle check, the habit check-off) see every
row.
"""

from __future__ import annotations

import json
import logging
import math
import uuid
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from functools import cache
from importlib import resources
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models import GymDayType, GymExercise, GymSet, GymWorkout
from app.services import fitness
from app.services.actions import DomainError

log = logging.getLogger(__name__)

MUSCLES: tuple[str, ...] = (
    "chest",
    "front_delts",
    "side_delts",
    "rear_delts",
    "biceps",
    "triceps",
    "forearms",
    "abs",
    "obliques",
    "traps",
    "lats",
    "upper_back",
    "lower_back",
    "glutes",
    "quads",
    "hamstrings",
    "adductors",
    "abductors",
    "calves",
)

AREAS: dict[str, list[str]] = {
    "chest": ["chest"],
    "shoulders": ["front_delts", "side_delts", "rear_delts"],
    "rear_delts": ["rear_delts"],
    "back": ["lats", "upper_back", "lower_back"],
    "traps": ["traps"],
    "biceps": ["biceps"],
    "triceps": ["triceps"],
    "forearms": ["forearms"],
    "core": ["abs", "obliques"],
    "quads": ["quads"],
    "hamstrings": ["hamstrings"],
    "glutes": ["glutes"],
    "calves": ["calves"],
    "adductors": ["adductors"],
    "abductors": ["abductors"],
}

EQUIPMENT: tuple[str, ...] = ("barbell", "dumbbell", "cable", "machine", "bodyweight", "other")

CUSTOM_WORKOUT_NAME = "Custom workout"

# Finishing a reopened workout ends it this long after its last set at the latest.
FINISH_MARGIN = timedelta(minutes=2)
LAST_SETS_MAX = 12
# What this API can do beyond the first Gym contract; ``GET /gym`` sends it as ``api_features``.
API_FEATURES: tuple[str, ...] = ("drop_sets", "set_log", "set_time")


@dataclass(frozen=True)
class Limits:
    """How long an unfinished workout may count and sit idle (settings ``gym_*``).

    * ``active_grace``: while in progress, time counts only up to the last set plus this.
    * ``max_duration``: no workout counts more than this.
    * ``auto_finish_after``: a workout in progress with no activity (last set, reopen, or start
      when it has no sets) for this long is finished at its last set, or removed when it has none.
    """

    active_grace: timedelta = timedelta(minutes=15)
    max_duration: timedelta = timedelta(hours=6)
    auto_finish_after: timedelta = timedelta(hours=4)


LIMITS = Limits()


def configure(settings: Any) -> None:
    """Apply the process's settings; called once by ``create_app`` and the worker."""
    global LIMITS
    LIMITS = Limits(
        active_grace=timedelta(minutes=settings.gym_active_grace_minutes),
        max_duration=timedelta(minutes=settings.gym_max_workout_minutes),
        auto_finish_after=timedelta(minutes=settings.gym_auto_finish_minutes),
    )


def _event(event: str, **values: Any) -> None:
    """One JSON line in the container log, like the access log and the worker's ticks."""
    print(json.dumps({"event": event, **values}, default=str), flush=True)


# A starter rotation, inserted once; every day, its order and its focus can be edited in the app.
SEED_DAY_TYPES: tuple[tuple[str, str, list[tuple[str, int]]], ...] = (
    ("push", "Push", [("chest", 2), ("shoulders", 2), ("triceps", 2)]),
    ("pull", "Pull", [("back", 3), ("biceps", 2), ("rear_delts", 1)]),
    ("legs", "Legs", [("quads", 2), ("hamstrings", 2), ("glutes", 1), ("calves", 1)]),
    ("shoulders", "Shoulders", [("shoulders", 4), ("traps", 1)]),
    ("chest_back", "Chest and back", [("chest", 3), ("back", 3)]),
    ("arms", "Arms", [("biceps", 3), ("triceps", 3), ("forearms", 1)]),
)


# --- Helpers -------------------------------------------------------------------------------


def aware(value: datetime | None) -> datetime | None:
    """SQLite hands back naive datetimes; every stored instant is UTC."""
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def e1rm(weight: float, reps: int) -> int:
    """Epley estimate, rounded half up like the app; one rep is the weight itself."""
    if not weight > 0 or not reps > 0:
        return 0
    value = weight if reps == 1 else weight * (1 + reps / 30)
    return math.floor(value + 0.5)


def sides(left: int | None, right: int | None) -> dict[str, int | None]:
    """A set's rep columns: one side at a time keeps both sides and the weaker one as ``reps``."""
    if left is None and right is None:
        return {"reps_left": None, "reps_right": None}
    if left is None or right is None:
        raise DomainError(422, "give the reps for both sides")
    return {"reps": min(left, right), "reps_left": left, "reps_right": right}


def set_reps_done(item: Any) -> int:
    """Reps actually lifted in a set: both sides added up when it was one side at a time."""
    if item.reps_left is not None and item.reps_right is not None:
        return item.reps_left + item.reps_right
    return item.reps


def main_sets(sets: Iterable[Any]) -> list[Any]:
    """The sets that count as sets: every one that is not a drop of another.

    A main set and its drops are one set, so every count of sets and every measure of the main
    lift's progress reads through this. Works on ``GymSet`` rows and on query rows alike."""
    return [item for item in sets if item.drop_of_set_id is None]


def with_drops(sets: Iterable[Any]) -> list[Any]:
    """Sets in the order they are shown: each main set, then its drops.

    Built by grouping, not by ``position``: an Undo re-adds a main set (and then its drops) at
    the end, and a set made a drop afterwards may sit anywhere. Main sets keep their ``position``
    order, and so do the drops of one main set."""
    ordered = sorted(sets, key=lambda item: item.position)
    drops: dict[uuid.UUID, list[Any]] = defaultdict(list)
    for item in ordered:
        if item.drop_of_set_id is not None:
            drops[item.drop_of_set_id].append(item)
    result: list[Any] = []
    for item in main_sets(ordered):
        result.append(item)
        result.extend(drops.pop(item.id, []))
    # The service never leaves a drop without its main set among the same sets; if one ever
    # is, it stays visible at the end rather than vanishing.
    result.extend(item for rest in drops.values() for item in rest)
    return result


def side_fields(left: int | None, right: int | None) -> dict[str, int | None]:
    """The per-side fields every set view carries: both null for an ordinary set."""
    if left is None or right is None:
        return {"reps_left": None, "reps_right": None}
    return {"reps_left": left, "reps_right": right}


def number(value: Decimal | float | int) -> float | int:
    """Whole pounds read as integers, fractional ones keep their decimals."""
    as_float = round(float(value), 2)
    return int(as_float) if as_float.is_integer() else as_float


def week_start(day: date) -> date:
    """Monday of the Sol-day week; Sol days already follow the 4 a.m. rollover."""
    return day - timedelta(days=day.weekday())


def area_muscles(areas: Iterable[str]) -> list[str]:
    wanted = {muscle for area in areas for muscle in AREAS.get(area, [])}
    return [muscle for muscle in MUSCLES if muscle in wanted]


def empty_load() -> dict[str, float]:
    return dict.fromkeys(MUSCLES, 0.0)


def _tidy_load(load: dict[str, float]) -> dict[str, float | int]:
    return {muscle: number(load[muscle]) for muscle in MUSCLES}


@cache
def catalog() -> tuple[dict[str, Any], ...]:
    """The seeded exercise catalog shipped in the package."""
    raw = resources.files("app").joinpath("gym_catalog.json").read_text(encoding="utf-8")
    return tuple(json.loads(raw))


class CatalogError(ValueError):
    """``gym_catalog.json`` is malformed; the API refuses to start rather than fail mid-workout."""


def validate_catalog(entries: Iterable[dict[str, Any]] | None = None) -> int:
    """Check every catalog entry; returns how many there are or raises ``CatalogError``."""
    entries = list(catalog() if entries is None else entries)
    problems: list[str] = []
    keys: set[str] = set()
    names: set[str] = set()
    for index, entry in enumerate(entries):
        where = f"entry {index}"
        if not isinstance(entry, dict):
            problems.append(f"{where} is not an object")
            continue
        key, name = entry.get("key"), entry.get("name")
        if not isinstance(key, str) or not 1 <= len(key) <= 80:
            problems.append(f"{where} has no valid key")
        elif key in keys:
            problems.append(f"{where} repeats key {key}")
        else:
            keys.add(key)
        where = f"{where} ({key})"
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or name != name.strip():
            problems.append(f"{where} has no valid name")
        elif name.lower() in names:
            problems.append(f"{where} repeats name {name}")
        else:
            names.add(name.lower())
        primary, secondary = entry.get("primary"), entry.get("secondary")
        if not isinstance(primary, list) or not primary or not set(primary) <= set(MUSCLES):
            problems.append(f"{where} has invalid primary muscles")
        if not isinstance(secondary, list) or not set(secondary) <= set(MUSCLES):
            problems.append(f"{where} has invalid secondary muscles")
        elif isinstance(primary, list) and set(primary) & set(secondary):
            problems.append(f"{where} lists a muscle as primary and secondary")
        if entry.get("equipment") not in EQUIPMENT:
            problems.append(f"{where} has invalid equipment")
    if not entries:
        problems.append("the catalog is empty")
    if problems:
        raise CatalogError("gym_catalog.json: " + "; ".join(problems[:10]))
    return len(entries)


# --- Seeding -------------------------------------------------------------------------------


def _insert_quietly(session: Session, rows: list[Any]) -> bool:
    """Insert seed rows; a concurrent first request that already inserted them wins."""
    try:
        with session.begin_nested():
            session.add_all(rows)
            session.flush()
    except IntegrityError:
        return False
    return True


def ensure_seeded(session: Session, user_id: str, *, now: datetime) -> int:
    """Seed the rotation once and keep the user's catalog exercises in line with the file.

    The API runs this once at startup (``app.factory``); requests run only the cheap
    ``ensure_day_types``. The catalog inserts missing keys and corrects rows that came from it
    (``sync_catalog``); the user's own exercises are never touched.
    """
    ensure_day_types(session, user_id, now=now)
    return sync_catalog(session, user_id, now=now)


def ensure_day_types(session: Session, user_id: str, *, now: datetime) -> None:
    """Seed the rotation while the user has no day type at all, archived ones included, so
    removing the seeded days never brings them back. One indexed read when already seeded."""
    has_day_type = session.scalar(
        select(GymDayType.id).where(GymDayType.user_id == user_id).limit(1)
    )
    if has_day_type is None:
        _insert_quietly(
            session,
            [
                GymDayType(
                    user_id=user_id,
                    name=name,
                    position=index,
                    in_rotation=True,
                    focus=[{"area": area, "exercises": count} for area, count in focus],
                    seed_key=key,
                    created_at=now,
                    updated_at=now,
                )
                for index, (key, name, focus) in enumerate(SEED_DAY_TYPES)
            ],
        )


CATALOG_FIELDS: tuple[tuple[str, str], ...] = (
    ("name", "name"),
    ("primary", "primary_muscles"),
    ("secondary", "secondary_muscles"),
    ("equipment", "equipment"),
)


def sync_catalog(session: Session, user_id: str, *, now: datetime) -> int:
    """Bring the user's catalog rows in line with ``gym_catalog.json``; returns rows written.

    One read per call (every exercise row of the user, a few columns) and no write when nothing
    differs. The API runs it once at startup.

    * A catalog key the user lacks (archived rows count as had, so an archived lift never comes
      back) is inserted, unless an active exercise already has that name (a custom lift;
      a second one would split its history).
    * A row that came from the catalog (``custom`` false, ``catalog_key`` set) whose name, muscles
      or equipment differ from the file is updated in place, archived or not; ``archived_at`` is
      never touched, so an archived catalog row stays archived. A rename that would collide with an
      active exercise (custom or catalog) is skipped and only the tags are corrected.
    * The user's custom exercises are never read for anything but their names, never written.

    Two concurrent requests both write the same values (updates in key order, so they never
    deadlock), and inserts lose quietly to the unique (user, catalog_key) constraint.
    """
    rows = session.execute(
        select(
            GymExercise.id,
            GymExercise.catalog_key,
            GymExercise.custom,
            GymExercise.archived_at,
            GymExercise.name,
            GymExercise.primary_muscles,
            GymExercise.secondary_muscles,
            GymExercise.equipment,
        ).where(GymExercise.user_id == user_id)
    ).all()
    # Every active name, so a rename can't give two active lifts the same name.
    active_names = {row.name.lower(): row.id for row in rows if row.archived_at is None}
    seeded = {row.catalog_key: row for row in rows if not row.custom and row.catalog_key}
    entries = {entry["key"]: entry for entry in catalog()}
    written = 0
    for key in sorted(entries.keys() & seeded.keys()):
        entry, row = entries[key], seeded[key]
        changes = {
            column: entry[field]
            for field, column in CATALOG_FIELDS
            if getattr(row, column) != entry[field]
        }
        if "name" in changes:
            holder = active_names.get(entry["name"].lower())
            if holder is not None and holder != row.id:
                del changes["name"]
            elif row.archived_at is None:
                active_names.pop(row.name.lower(), None)
                active_names[entry["name"].lower()] = row.id
        if changes:
            session.execute(
                update(GymExercise)
                .where(GymExercise.id == row.id)
                .values(**changes, updated_at=now)
            )
            written += 1
    have = {row.catalog_key for row in rows if row.catalog_key}
    missing = [
        entry
        for key, entry in entries.items()
        if key not in have and entry["name"].lower() not in active_names
    ]
    if missing and _insert_quietly(
        session,
        [
            GymExercise(
                user_id=user_id,
                catalog_key=entry["key"],
                name=entry["name"],
                primary_muscles=list(entry["primary"]),
                secondary_muscles=list(entry["secondary"]),
                equipment=entry["equipment"],
                custom=False,
                created_at=now,
                updated_at=now,
            )
            for entry in missing
        ],
    ):
        written += len(missing)
    return written


# --- Day types -----------------------------------------------------------------------------


def day_type_view(day_type: GymDayType) -> dict[str, Any]:
    focus = [dict(item) for item in day_type.focus or []]
    return {
        "id": day_type.id,
        "name": day_type.name,
        "position": day_type.position,
        "in_rotation": day_type.in_rotation,
        "focus": focus,
        "muscles": area_muscles(item["area"] for item in focus),
    }


def active_day_types(session: Session, user_id: str) -> list[GymDayType]:
    return list(
        session.scalars(
            select(GymDayType)
            .where(GymDayType.user_id == user_id, GymDayType.archived_at.is_(None))
            .order_by(GymDayType.position, GymDayType.created_at)
        )
    )


def save_day_types(
    session: Session, user_id: str, items: list[dict[str, Any]], *, now: datetime
) -> list[GymDayType]:
    """Replace the list in the order given: no id is new, a missing one is archived."""
    existing = {
        row.id: row
        for row in session.scalars(select(GymDayType).where(GymDayType.user_id == user_id))
    }
    given = [item["id"] for item in items if item.get("id") is not None]
    if len(given) != len(set(given)):
        raise DomainError(422, "a day type is listed twice")
    for day_type_id in given:
        if day_type_id not in existing:
            raise DomainError(404, "day type not found")
    for index, item in enumerate(items):
        focus = [{"area": f["area"], "exercises": f["exercises"]} for f in item["focus"]]
        if item.get("id") is not None:
            row = existing[item["id"]]
            row.name = item["name"]
            row.in_rotation = item["in_rotation"]
            row.focus = focus
            row.position = index
            row.archived_at = None
            row.updated_at = now
        else:
            session.add(
                GymDayType(
                    user_id=user_id,
                    name=item["name"],
                    position=index,
                    in_rotation=item["in_rotation"],
                    focus=focus,
                    created_at=now,
                    updated_at=now,
                )
            )
    kept = set(given)
    for row in existing.values():
        if row.id not in kept and row.archived_at is None:
            row.archived_at = now
            row.updated_at = now
    session.flush()
    return active_day_types(session, user_id)


def next_day_type_id(session: Session, user_id: str) -> uuid.UUID | None:
    """The rotation day after the last finished rotation workout; the first when there is none.

    Custom workouts and days outside the rotation (or since removed) are passed over, so they
    don't move the rotation. Picking a different day than suggested moves it on from that day.
    """
    rotation = [row for row in active_day_types(session, user_id) if row.in_rotation]
    if not rotation:
        return None
    index_of = {row.id: index for index, row in enumerate(rotation)}
    recent = session.scalars(
        select(GymWorkout.day_type_id)
        .where(
            GymWorkout.user_id == user_id,
            GymWorkout.finished_at.is_not(None),
            GymWorkout.day_type_id.in_(list(index_of)),
        )
        .order_by(GymWorkout.started_at.desc())
        .limit(1)
    ).first()
    if recent is None:
        return rotation[0].id
    return rotation[(index_of[recent] + 1) % len(rotation)].id


# --- Exercises -----------------------------------------------------------------------------


def exercise_view(exercise: GymExercise) -> dict[str, Any]:
    return {
        "id": exercise.id,
        "name": exercise.name,
        "primary": list(exercise.primary_muscles or []),
        "secondary": list(exercise.secondary_muscles or []),
        "equipment": exercise.equipment,
        "custom": exercise.custom,
        "archived": exercise.archived_at is not None,
    }


def _last_sets(session: Session, user_id: str) -> dict[uuid.UUID, dict[str, Any]]:
    """The most recently logged main set of each exercise the user has done.

    Drops are left out inside ``latest`` as well, so a lift whose newest row is a drop still
    has a ``last`` (its newest main set)."""
    latest = (
        select(GymSet.exercise_id, func.max(GymSet.created_at).label("at"))
        .join(GymWorkout, GymWorkout.id == GymSet.workout_id)
        .where(GymWorkout.user_id == user_id, GymSet.drop_of_set_id.is_(None))
        .group_by(GymSet.exercise_id)
        .subquery()
    )
    rows = session.execute(
        select(
            GymSet.exercise_id,
            GymSet.weight,
            GymSet.reps,
            GymSet.reps_left,
            GymSet.reps_right,
            GymWorkout.habit_day,
        )
        .join(GymWorkout, GymWorkout.id == GymSet.workout_id)
        .join(
            latest,
            (latest.c.exercise_id == GymSet.exercise_id) & (latest.c.at == GymSet.created_at),
        )
        .where(GymWorkout.user_id == user_id, GymSet.drop_of_set_id.is_(None))
    )
    return {
        exercise_id: {
            "weight": number(weight),
            "reps": reps,
            **side_fields(left, right),
            "date": habit_day,
        }
        for exercise_id, weight, reps, left, right, habit_day in rows
    }


def _history(
    session: Session, user_id: str
) -> tuple[dict[uuid.UUID, list[dict[str, Any]]], dict[uuid.UUID, dict[str, Any]]]:
    """Per exercise: the sets of the newest finished workout that has it (``last_sets``), and
    the best main set ever by estimated one-rep max (``best``).

    ``last_sets`` lists each main set followed by its drops (``drop`` true), at most
    ``LAST_SETS_MAX`` main sets. ``best`` never comes from a drop. One query over the user's
    sets. Ties for ``best`` go to the heavier, then the earlier set.
    """
    rows = session.execute(
        select(
            GymSet.id,
            GymSet.exercise_id,
            GymSet.workout_id,
            GymSet.position,
            GymSet.weight,
            GymSet.reps,
            GymSet.reps_left,
            GymSet.reps_right,
            GymSet.drop_of_set_id,
            GymWorkout.started_at,
            GymWorkout.finished_at,
            GymWorkout.habit_day,
        )
        .join(GymWorkout, GymWorkout.id == GymSet.workout_id)
        .where(GymWorkout.user_id == user_id)
        .order_by(GymWorkout.started_at, GymSet.position)
    ).all()
    newest: dict[uuid.UUID, tuple[datetime, uuid.UUID]] = {}
    best: dict[uuid.UUID, tuple[tuple[int, float, int], dict[str, Any]]] = {}
    for row in rows:
        if row.finished_at is not None:
            started = aware(row.started_at)
            current = newest.get(row.exercise_id)
            if current is None or started >= current[0]:
                newest[row.exercise_id] = (started, row.workout_id)
    for row in main_sets(rows):
        weight = float(row.weight)
        score = (e1rm(weight, row.reps), weight, row.reps)
        if row.exercise_id not in best or score > best[row.exercise_id][0]:
            best[row.exercise_id] = (
                score,
                {
                    "weight": number(weight),
                    "reps": row.reps,
                    **side_fields(row.reps_left, row.reps_right),
                    "e1rm": score[0],
                    "date": row.habit_day,
                },
            )
    chosen: dict[uuid.UUID, list[Any]] = defaultdict(list)
    for row in rows:
        workout = newest.get(row.exercise_id)
        if workout is not None and workout[1] == row.workout_id:
            chosen[row.exercise_id].append(row)
    last_sets: dict[uuid.UUID, list[dict[str, Any]]] = {}
    for exercise_id, group in chosen.items():
        kept = {row.id for row in main_sets(group)[:LAST_SETS_MAX]}
        last_sets[exercise_id] = [
            {
                "weight": number(row.weight),
                "reps": row.reps,
                **side_fields(row.reps_left, row.reps_right),
                "drop": row.drop_of_set_id is not None,
            }
            for row in with_drops(group)
            if (row.drop_of_set_id or row.id) in kept
        ]
    return last_sets, {key: value for key, (_, value) in best.items()}


def list_exercises(
    session: Session,
    user_id: str,
    *,
    q: str | None = None,
    area: str | None = None,
    include_archived: bool = False,
) -> list[dict[str, Any]]:
    """Exercises by name; ``area`` keeps those whose primary muscles are in that area.

    Archived lifts are left out unless ``include_archived``. Each item has ``last`` (the newest
    main set), ``last_sets`` (the sets of the newest finished workout that had it, each drop
    after its main set and marked ``drop``) and ``best`` (main sets only).
    """
    query = select(GymExercise).where(GymExercise.user_id == user_id).order_by(GymExercise.name)
    if not include_archived:
        query = query.where(GymExercise.archived_at.is_(None))
    rows = session.scalars(query)
    needle = (q or "").strip().lower()
    wanted = set(AREAS[area]) if area else None
    last = _last_sets(session, user_id)
    last_sets, best = _history(session, user_id)
    result = []
    for row in rows:
        if needle and needle not in row.name.lower():
            continue
        if wanted is not None and not wanted.intersection(row.primary_muscles or []):
            continue
        view = exercise_view(row)
        view["last"] = last.get(row.id)
        view["last_sets"] = last_sets.get(row.id, [])
        view["best"] = best.get(row.id)
        result.append(view)
    return result


def archive_exercise(
    session: Session, user_id: str, exercise_id: uuid.UUID, *, archived: bool, now: datetime
) -> GymExercise:
    """Hide a lift from the exercise list (or bring it back). Works for catalog and custom
    lifts; past workouts keep showing it, and the catalog seed never un-archives or re-adds it.
    Bringing one back whose name another active lift now uses is 409."""
    row = session.scalar(
        select(GymExercise).where(GymExercise.id == exercise_id, GymExercise.user_id == user_id)
    )
    if row is None:
        raise DomainError(404, "exercise not found")
    if archived and row.archived_at is None:
        row.archived_at = now
        row.updated_at = now
    elif not archived and row.archived_at is not None:
        clash = session.scalar(
            select(GymExercise.id).where(
                GymExercise.user_id == user_id,
                GymExercise.archived_at.is_(None),
                func.lower(GymExercise.name) == row.name.lower(),
                GymExercise.id != row.id,
            )
        )
        if clash is not None:
            raise DomainError(409, "an exercise with that name already exists")
        row.archived_at = None
        row.updated_at = now
    session.flush()
    return row


def save_exercise(
    session: Session, user_id: str, payload: dict[str, Any], *, now: datetime
) -> GymExercise:
    """Create a custom exercise, or edit one of the user's own when ``id`` is given."""
    exercise_id = payload.get("id")
    row: GymExercise | None = None
    if exercise_id is not None:
        row = session.scalar(
            select(GymExercise).where(GymExercise.id == exercise_id, GymExercise.user_id == user_id)
        )
        if row is None or row.archived_at is not None:
            raise DomainError(404, "exercise not found")
        if not row.custom:
            raise DomainError(422, "only your own exercises can be edited")
    name = payload["name"]
    clash = session.scalar(
        select(GymExercise.id).where(
            GymExercise.user_id == user_id,
            GymExercise.archived_at.is_(None),
            func.lower(GymExercise.name) == name.lower(),
            GymExercise.id != (row.id if row else uuid.uuid4()),
        )
    )
    if clash is not None:
        raise DomainError(409, "an exercise with that name already exists")
    if row is None:
        row = GymExercise(user_id=user_id, custom=True, created_at=now)
        session.add(row)
    row.name = name
    row.primary_muscles = list(payload["primary"])
    row.secondary_muscles = list(payload["secondary"])
    row.equipment = payload["equipment"]
    row.updated_at = now
    session.flush()
    return row


def load_exercise(
    session: Session, user_id: str, exercise_id: uuid.UUID, *, allow_archived: bool = False
) -> GymExercise:
    row = session.scalar(
        select(GymExercise).where(GymExercise.id == exercise_id, GymExercise.user_id == user_id)
    )
    if row is None or (row.archived_at is not None and not allow_archived):
        raise DomainError(404, "exercise not found")
    return row


# --- Workouts ------------------------------------------------------------------------------


class ActiveWorkoutExists(DomainError):
    """Starting (or reopening) a workout while another one is in progress."""

    def __init__(self, workout: GymWorkout) -> None:
        super().__init__(409, "a workout is already in progress")
        self.workout = workout


def load_workout(
    session: Session, user_id: str, workout_id: uuid.UUID, *, lock: bool = False
) -> GymWorkout:
    """One of the user's workouts with its sets. ``lock`` holds the row (Postgres ``FOR
    UPDATE``; SQLite ignores it, and writes there are serialised anyway) so two concurrent set
    adds can't both take the same ``position``."""
    query = (
        select(GymWorkout)
        .where(GymWorkout.id == workout_id, GymWorkout.user_id == user_id)
        .options(selectinload(GymWorkout.sets))
    )
    if lock:
        query = query.with_for_update(of=GymWorkout).execution_options(populate_existing=True)
    row = session.scalar(query)
    if row is None:
        raise DomainError(404, "workout not found")
    return row


def active_workout(session: Session, user_id: str) -> GymWorkout | None:
    return session.scalar(
        select(GymWorkout)
        .where(GymWorkout.user_id == user_id, GymWorkout.finished_at.is_(None))
        .options(selectinload(GymWorkout.sets))
        .limit(1)
    )


def _day_type(session: Session, user_id: str, day_type_id: uuid.UUID) -> GymDayType:
    row = session.scalar(
        select(GymDayType).where(GymDayType.id == day_type_id, GymDayType.user_id == user_id)
    )
    if row is None or row.archived_at is not None:
        raise DomainError(404, "day type not found")
    return row


def start_workout(
    session: Session,
    user_id: str,
    *,
    day_type_id: uuid.UUID | None,
    name: str | None,
    idempotency_key: str,
    now: datetime,
    habit_day: date,
) -> GymWorkout:
    """Start a workout; the same key returns the workout it started before."""
    replay = session.scalar(
        select(GymWorkout)
        .where(GymWorkout.user_id == user_id, GymWorkout.idempotency_key == idempotency_key)
        .options(selectinload(GymWorkout.sets))
    )
    if replay is not None:
        return replay
    current = active_workout(session, user_id)
    if current is not None:
        raise ActiveWorkoutExists(current)
    day_type = _day_type(session, user_id, day_type_id) if day_type_id is not None else None
    workout = GymWorkout(
        user_id=user_id,
        day_type_id=day_type.id if day_type else None,
        name=name or (day_type.name if day_type else CUSTOM_WORKOUT_NAME),
        habit_day=habit_day,
        started_at=now,
        idempotency_key=idempotency_key,
        created_at=now,
        updated_at=now,
    )
    try:
        with session.begin_nested():
            session.add(workout)
            session.flush()
    except IntegrityError:
        # A concurrent start won the race: same key, or another workout became active.
        replay = session.scalar(
            select(GymWorkout).where(
                GymWorkout.user_id == user_id, GymWorkout.idempotency_key == idempotency_key
            )
        )
        if replay is not None:
            return replay
        current = active_workout(session, user_id)
        if current is not None:
            raise ActiveWorkoutExists(current) from None
        raise
    return workout


def update_workout(
    session: Session,
    user_id: str,
    workout: GymWorkout,
    changes: dict[str, Any],
    *,
    now: datetime,
) -> GymWorkout:
    """Rename, note, change the day, finish, or reopen; ``changes`` holds only fields sent."""
    if changes.get("finish") and changes.get("reopen"):
        raise DomainError(422, "finish and reopen can't be sent together")
    if "day_type_id" in changes:
        old_default = (
            _default_name(session, user_id, workout.day_type_id)
            if workout.day_type_id is not None
            else CUSTOM_WORKOUT_NAME
        )
        new_id = changes["day_type_id"]
        day_type = _day_type(session, user_id, new_id) if new_id is not None else None
        workout.day_type_id = day_type.id if day_type else None
        # A name that was only the old day's default follows the new day.
        if "name" not in changes and workout.name == old_default:
            workout.name = day_type.name if day_type else CUSTOM_WORKOUT_NAME
    if changes.get("name"):
        workout.name = changes["name"]
    if "note" in changes:
        workout.note = changes["note"] or None
    if changes.get("finish") and workout.finished_at is None:
        workout.finished_at = finish_time(workout, now)
        workout.auto_finished = False
        workout.reopened_at = None
        workout.prior_finished_at = None
        workout.updated_at = now
        session.flush()
        _check_off_habit(session, workout, now=now)
    if changes.get("reopen") and workout.finished_at is not None:
        current = active_workout(session, user_id)
        if current is not None and current.id != workout.id:
            raise ActiveWorkoutExists(current)
        workout.prior_finished_at = workout.finished_at
        workout.reopened_at = now
        workout.finished_at = None
        workout.auto_finished = False
    workout.updated_at = now
    session.flush()
    return workout


def last_set_at(workout: GymWorkout) -> datetime | None:
    return max((aware(item.created_at) for item in workout.sets), default=None)


def finish_time(workout: GymWorkout, now: datetime) -> datetime:
    """When finishing now ends the workout.

    A first finish ends it now while the last activity (the last set, else the start) is within
    ``LIMITS.active_grace``. Finished later than that (the app's "Still going?" prompt, or the
    next morning), it ends at the last set plus ``FINISH_MARGIN`` (never after now), or at the
    start when it has no sets, so the idle hours are not counted. After a reopen it ends at the
    later of the earlier finish and the last set plus ``FINISH_MARGIN`` (never after now), so the
    time it sat closed between the finish and the reopen is not counted as training.
    """
    prior = aware(workout.prior_finished_at)
    last = last_set_at(workout)
    if prior is None:
        activity = last or aware(workout.started_at)
        if now - activity <= LIMITS.active_grace:
            return now
        return min(last + FINISH_MARGIN, now) if last is not None else aware(workout.started_at)
    end = max(prior, last + FINISH_MARGIN) if last is not None else prior
    return min(end, max(now, prior))


def finish_stale(session: Session, user_id: str, *, now: datetime) -> dict[str, Any] | None:
    """Finish the workout in progress when it has been idle past ``LIMITS.auto_finish_after``.

    Activity is the last set, else the start; a reopen counts too. A workout with sets is
    finished at its last set (or its earlier finish after a reopen, when later) and marked
    ``auto_finished``; its gym habit is checked off like a finish by hand. One with no sets at
    all is removed. Runs on the gym routes that don't act on one workout (app/gym_api.py
    ``finish_idle``) and on the scheduler worker's tick; both log the workout's id and name.
    Returns what was done, or None.
    """
    query = (
        select(GymWorkout)
        .where(GymWorkout.user_id == user_id, GymWorkout.finished_at.is_(None))
        .options(selectinload(GymWorkout.sets))
        .limit(1)
    )
    if session.get_bind().dialect.name == "postgresql":
        # A workout a request is writing right now is not idle; leave it to that request.
        query = query.with_for_update(skip_locked=True, of=GymWorkout)
    workout = session.scalar(query)
    if workout is None:
        return None
    last = last_set_at(workout)
    prior = aware(workout.prior_finished_at)
    reopened = aware(workout.reopened_at)
    activity = last or aware(workout.started_at)
    if reopened is not None:
        activity = max(activity, reopened)
    if now - activity < LIMITS.auto_finish_after:
        return None
    idle_minutes = int((now - activity).total_seconds() // 60)
    if last is None and prior is None:
        result = {
            "action": "removed",
            "workout_id": str(workout.id),
            "name": workout.name,
            "started_at": aware(workout.started_at).isoformat(),
            "idle_minutes": idle_minutes,
        }
        session.delete(workout)
        session.flush()
        _event("gym_workout_auto_removed", **result)
        return result
    workout.finished_at = max(moment for moment in (last, prior) if moment is not None)
    workout.auto_finished = True
    workout.reopened_at = None
    workout.prior_finished_at = None
    workout.updated_at = now
    session.flush()
    result = {
        "action": "finished",
        "workout_id": str(workout.id),
        "name": workout.name,
        "started_at": aware(workout.started_at).isoformat(),
        "finished_at": workout.finished_at.isoformat(),
        "set_count": len(main_sets(workout.sets)),
        "idle_minutes": idle_minutes,
    }
    _event("gym_workout_auto_finished", **result)
    _check_off_habit(session, workout, now=now)
    return result


def _check_off_habit(session: Session, workout: GymWorkout, *, now: datetime) -> None:
    """Check the gym habit off for a finished workout; a failure is logged, never raised, and
    never undoes the finish (its own savepoint)."""
    try:
        with session.begin_nested():
            fitness.check_off_from_workout(session, workout, now=now)
    except Exception as exc:  # noqa: BLE001 - the finish must stand on its own
        log.warning("gym habit check-off failed for %s: %s", workout.id, exc)
        _event(
            "gym_habit_check_off_error",
            workout_id=str(workout.id),
            error_type=type(exc).__name__,
        )


def _default_name(session: Session, user_id: str, day_type_id: uuid.UUID) -> str | None:
    return session.scalar(
        select(GymDayType.name).where(GymDayType.id == day_type_id, GymDayType.user_id == user_id)
    )


def delete_workout(session: Session, workout: GymWorkout) -> None:
    _remove_drops(session, workout, [item for item in workout.sets if item.drop_of_set_id])
    session.delete(workout)
    session.flush()


def _remove_drops(session: Session, workout: GymWorkout, drops: list[GymSet]) -> None:
    """Delete drops in a flush of their own, before the main sets they name.

    With no relationship on ``drop_of_set_id`` the unit of work doesn't know a drop depends on
    its main set; deleted in one flush, the main set could go first and the database cascade
    would take the drop before the session's own delete of it ran."""
    if not drops:
        return
    for item in drops:
        workout.sets.remove(item)
    session.flush()


def add_set(
    session: Session,
    user_id: str,
    workout: GymWorkout,
    *,
    exercise_id: uuid.UUID,
    weight: float,
    reps: int | None,
    idempotency_key: str,
    now: datetime,
    reps_left: int | None = None,
    reps_right: int | None = None,
    drop_of_key: str | None = None,
    drop_of: uuid.UUID | str | None = None,
) -> GymWorkout:
    """Log one set; the same key on the same workout adds it only once.

    With ``reps_left`` and ``reps_right`` it is one set done one side at a time, and ``reps``
    becomes the weaker side.

    ``drop_of_key`` is the idempotency key of the main set this one is a drop of; ``drop_of`` is
    that set's id, for a phone that no longer knows the key (the app was reopened mid-workout).
    The key wins when both are sent. A set is never lost over a bad parent: when the parent named
    is no set of this workout, a set of another lift, or a set that is itself a drop (or the id
    is no id at all), this one is saved as an ordinary set (``drop_of`` null in the answer).

    Load ``workout`` with ``lock=True`` so concurrent adds take positions one after another. An
    archived lift can still get sets in a workout that already has it."""
    if any(item.idempotency_key == idempotency_key for item in workout.sets):
        return workout
    load_exercise(
        session,
        user_id,
        exercise_id,
        allow_archived=any(item.exercise_id == exercise_id for item in workout.sets),
    )
    reps_columns = {"reps": reps, **sides(reps_left, reps_right)}
    if reps_columns["reps"] is None:
        raise DomainError(422, "give the reps")
    position = max((item.position for item in workout.sets), default=-1) + 1
    if drop_of_key:
        named = [item for item in workout.sets if item.idempotency_key == drop_of_key]
    elif drop_of:
        named = [item for item in workout.sets if str(item.id) == str(drop_of).strip().lower()]
    else:
        named = []
    parent = next(
        (item for item in named if item.exercise_id == exercise_id and item.drop_of_set_id is None),
        None,
    )
    row = GymSet(
        workout_id=workout.id,
        exercise_id=exercise_id,
        position=position,
        weight=Decimal(str(weight)),
        **reps_columns,
        drop_of_set_id=parent.id if parent is not None else None,
        idempotency_key=idempotency_key,
        created_at=now,
    )
    try:
        with session.begin_nested():
            workout.sets.append(row)
            session.flush()
    except IntegrityError:
        session.expire(workout, ["sets"])
        if any(item.idempotency_key == idempotency_key for item in workout.sets):
            return workout
        raise
    workout.updated_at = now
    return workout


def load_set(session: Session, user_id: str, set_id: uuid.UUID) -> GymSet:
    row = session.scalar(
        select(GymSet)
        .join(GymWorkout, GymWorkout.id == GymSet.workout_id)
        .where(GymSet.id == set_id, GymWorkout.user_id == user_id)
    )
    if row is None:
        raise DomainError(404, "set not found")
    return row


def update_set(session: Session, row: GymSet, changes: dict[str, Any], *, now: datetime) -> None:
    """Change a set's weight or reps, or whether it is a drop.

    Both sides make it one side at a time. Sides sent as null, or ``reps`` that differ from the
    set's, make it an ordinary set. ``reps`` equal to the set's own (some app versions send
    them with every weight change) and weight alone keep its reps and sides as they are.

    ``drop_of`` (only when sent) is the main set this one becomes a drop of, or null for an
    ordinary set; a parent that can't be one is 422 and changes nothing."""
    if "drop_of" in changes:
        row.drop_of_set_id = drop_parent(row, changes["drop_of"])
    if changes.get("weight") is not None:
        row.weight = Decimal(str(changes["weight"]))
    left, right = changes.get("reps_left"), changes.get("reps_right")
    reps = changes.get("reps")
    if left is not None or right is not None:
        for key, value in sides(left, right).items():
            setattr(row, key, value)
    elif (
        "reps_left" in changes or "reps_right" in changes or (reps is not None and reps != row.reps)
    ):
        if reps is not None:
            row.reps = reps
        row.reps_left = row.reps_right = None
    row.workout.updated_at = now
    session.flush()


def drop_parent(row: GymSet, parent_id: uuid.UUID | None) -> uuid.UUID | None:
    """Check the main set an edit names for ``row``: same workout, same lift, not a drop, not
    ``row`` itself, and ``row`` has no drops of its own."""
    if parent_id is None:
        return None
    if parent_id == row.id:
        raise DomainError(422, "a set can't be a drop of itself")
    siblings = row.workout.sets
    parent = next((item for item in siblings if item.id == parent_id), None)
    if parent is None:
        raise DomainError(422, "the main set is not in this workout")
    if parent.exercise_id != row.exercise_id:
        raise DomainError(422, "the main set is a different exercise")
    if parent.drop_of_set_id is not None:
        raise DomainError(422, "a drop can't be the main set of another drop")
    if any(item.drop_of_set_id == row.id for item in siblings):
        raise DomainError(422, "this set has drops of its own")
    return parent.id


def delete_set(session: Session, row: GymSet, *, now: datetime) -> GymWorkout:
    """Delete one set. A main set takes its drops with it (they are one set); deleting a drop
    leaves its main set alone. Done here, not left to the database cascade, so the workout
    returned never holds a drop whose main set is gone."""
    workout = row.workout
    _remove_drops(
        session, workout, [item for item in workout.sets if item.drop_of_set_id == row.id]
    )
    workout.sets.remove(row)
    workout.updated_at = now
    session.flush()
    return workout


# --- Views and maths -----------------------------------------------------------------------


def _exercises_by_id(session: Session, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, GymExercise]:
    wanted = set(ids)
    if not wanted:
        return {}
    return {
        row.id: row
        for row in session.scalars(select(GymExercise).where(GymExercise.id.in_(wanted)))
    }


def muscle_load(sets: Iterable[GymSet], exercises: dict[uuid.UUID, GymExercise]) -> dict:
    """Load per muscle over the main sets; a drop adds nothing (it is part of its main set)."""
    load = empty_load()
    for item in main_sets(sets):
        exercise = exercises.get(item.exercise_id)
        if exercise is None:
            continue
        for muscle in exercise.primary_muscles or []:
            if muscle in load:
                load[muscle] += 1
        for muscle in exercise.secondary_muscles or []:
            if muscle in load:
                load[muscle] += 0.5
    return load


def workout_minutes(workout: GymWorkout, now: datetime) -> int:
    """Whole minutes from the start to the finish.

    While in progress the end is now, but never past the last set plus ``LIMITS.active_grace``,
    so a workout left open stops counting. After a reopen it is the earlier finish, or a set
    logged since plus the grace. A finished workout with sets ends no later than its last set
    plus the grace too, so one whose stored finish came hours after its last set (the live case
    of 1,058 minutes) counts its training time, not the idle hours. No workout counts more than
    ``LIMITS.max_duration``.
    """
    start = aware(workout.started_at)
    end = aware(workout.finished_at)
    if end is not None:
        last = last_set_at(workout)
        if last is not None:
            end = min(end, max(last + LIMITS.active_grace, start))
    else:
        last = last_set_at(workout)
        prior = aware(workout.prior_finished_at)
        cap = None
        if last is not None and (prior is None or last > prior):
            cap = last + LIMITS.active_grace
        if prior is not None:
            cap = max(cap, prior) if cap is not None else prior
        end = min(now, cap) if cap is not None else now
    seconds = min((end - start).total_seconds(), LIMITS.max_duration.total_seconds())
    return max(0, int(seconds // 60))


def workout_volume(sets: Iterable[GymSet]) -> float | int:
    """Weight times reps over every set, drops included; a set done one side at a time counts
    both sides."""
    return number(sum((Decimal(item.weight) * set_reps_done(item) for item in sets), Decimal(0)))


def _set_view(item: GymSet) -> dict[str, Any]:
    return {
        "id": item.id,
        "exercise_id": item.exercise_id,
        "position": item.position,
        "weight": number(item.weight),
        "reps": item.reps,
        **side_fields(item.reps_left, item.reps_right),
        "drop_of": item.drop_of_set_id,
    }


def _summary(
    workout: GymWorkout, exercises: dict[uuid.UUID, GymExercise], now: datetime
) -> dict[str, Any]:
    sets = list(workout.sets)
    return {
        "id": workout.id,
        "day_type_id": workout.day_type_id,
        "name": workout.name,
        "habit_day": workout.habit_day,
        "started_at": aware(workout.started_at),
        "finished_at": aware(workout.finished_at),
        "note": workout.note,
        "minutes": workout_minutes(workout, now),
        "auto_finished": bool(workout.auto_finished),
        "last_set_at": last_set_at(workout),
        "volume": workout_volume(sets),
        "set_count": len(main_sets(sets)),
        "drop_count": len(sets) - len(main_sets(sets)),
        "muscle_load": _tidy_load(muscle_load(sets, exercises)),
    }


def workout_summaries(
    session: Session, workouts: list[GymWorkout], now: datetime
) -> list[dict[str, Any]]:
    exercises = _exercises_by_id(
        session, (item.exercise_id for workout in workouts for item in workout.sets)
    )
    result = []
    for workout in workouts:
        view = _summary(workout, exercises, now)
        view["exercise_count"] = len({item.exercise_id for item in workout.sets})
        result.append(view)
    return result


def workout_view(session: Session, workout: GymWorkout, now: datetime) -> dict[str, Any]:
    """The full workout: sets grouped by exercise in the order first logged (each main set
    followed by its drops, ``with_drops``), totals, records."""
    sets = sorted(workout.sets, key=lambda item: item.position)
    exercises = _exercises_by_id(session, (item.exercise_id for item in sets))
    view = _summary(workout, exercises, now)
    groups: dict[uuid.UUID, list[GymSet]] = {}
    for item in sets:
        groups.setdefault(item.exercise_id, []).append(item)
    view["exercises"] = [
        {
            "exercise": exercise_view(exercises[exercise_id]),
            "sets": [_set_view(s) for s in with_drops(group)],
        }
        for exercise_id, group in groups.items()
        if exercise_id in exercises
    ]
    view["records"] = workout_records(session, workout, groups)
    return view


def workout_records(
    session: Session, workout: GymWorkout, groups: dict[uuid.UUID, list[GymSet]]
) -> list[dict[str, Any]]:
    """Records this workout broke against every earlier workout of the same exercise.

    ``weight``: heaviest weight. ``e1rm``: best estimated one-rep max. ``reps``: more reps at a
    weight than ever done at that weight or heavier. An exercise done for the first time sets no
    record (there is nothing to break). One entry per kind and exercise, its best set.

    Drops are left out on both sides: a drop never sets a record and never stands as the mark to
    beat, so a reps record can be given at a weight where an earlier drop did more reps.
    """
    groups = {
        exercise_id: main_sets(group) for exercise_id, group in groups.items() if main_sets(group)
    }
    if not groups:
        return []
    earlier = session.execute(
        select(GymSet.exercise_id, GymSet.weight, GymSet.reps)
        .join(GymWorkout, GymWorkout.id == GymSet.workout_id)
        .where(
            GymWorkout.user_id == workout.user_id,
            GymWorkout.id != workout.id,
            GymWorkout.started_at < workout.started_at,
            GymSet.exercise_id.in_(list(groups)),
            GymSet.drop_of_set_id.is_(None),
        )
    ).all()
    history: dict[uuid.UUID, list[tuple[float, int]]] = defaultdict(list)
    for exercise_id, weight, reps in earlier:
        history[exercise_id].append((float(weight), reps))
    return records_against(groups, history)


def records_against(
    groups: dict[uuid.UUID, list[GymSet]], history: dict[uuid.UUID, list[tuple[float, int]]]
) -> list[dict[str, Any]]:
    """The rule of ``workout_records``, with no database: one workout's main sets by exercise
    (non-empty groups, each in ``position`` order, exercises in the order first logged) against
    the (weight, reps) of every earlier main set of each exercise. ``set_log`` runs it over the
    whole history in one pass; ``workout_records`` reads the earlier sets for one workout."""
    records = []
    for exercise_id, group in groups.items():
        before = history.get(exercise_id)
        if not before:
            continue
        best_weight = max(w for w, _ in before)
        best_e1rm = max(e1rm(w, r) for w, r in before)
        heaviest = max(group, key=lambda s: (float(s.weight), s.reps))
        if float(heaviest.weight) > best_weight:
            records.append(_record(exercise_id, heaviest, "weight"))
        strongest = max(group, key=lambda s: e1rm(float(s.weight), s.reps))
        if e1rm(float(strongest.weight), strongest.reps) > best_e1rm:
            records.append(_record(exercise_id, strongest, "e1rm"))
        rep_prs = [
            s
            for s in group
            if s.reps > max((r for w, r in before if w >= float(s.weight)), default=s.reps)
        ]
        if rep_prs:
            best = max(rep_prs, key=lambda s: (float(s.weight), s.reps))
            records.append(_record(exercise_id, best, "reps"))
    return records


def _record(exercise_id: uuid.UUID, item: GymSet, kind: str) -> dict[str, Any]:
    weight = float(item.weight)
    return {
        "exercise_id": exercise_id,
        "set_id": item.id,
        "kind": kind,
        "weight": number(weight),
        "reps": item.reps,
        **side_fields(item.reps_left, item.reps_right),
        "e1rm": e1rm(weight, item.reps),
    }


def finished_workouts(
    session: Session,
    user_id: str,
    *,
    start: date | None = None,
    end: date | None = None,
    limit: int | None = None,
) -> list[GymWorkout]:
    """Finished workouts, newest first, with their sets loaded."""
    query = (
        select(GymWorkout)
        .where(GymWorkout.user_id == user_id, GymWorkout.finished_at.is_not(None))
        .options(selectinload(GymWorkout.sets))
        .order_by(GymWorkout.started_at.desc())
    )
    if start is not None:
        query = query.where(GymWorkout.habit_day >= start)
    if end is not None:
        query = query.where(GymWorkout.habit_day <= end)
    if limit is not None:
        query = query.limit(limit)
    return list(session.scalars(query))


def overview(session: Session, user_id: str, *, now: datetime) -> dict[str, Any]:
    active = active_workout(session, user_id)
    return {
        "day_types": [day_type_view(row) for row in active_day_types(session, user_id)],
        "next_day_type_id": next_day_type_id(session, user_id),
        "active": workout_view(session, active, now) if active is not None else None,
        "recent": workout_summaries(session, finished_workouts(session, user_id, limit=10), now),
        "areas": {area: list(muscles) for area, muscles in AREAS.items()},
        "api_features": list(API_FEATURES),
    }


def summary(session: Session, user_id: str, *, now: datetime, today: date) -> dict[str, Any]:
    """The gym at a glance for dashboards (``GET /gym/summary``).

    ``week`` counts finished workouts of the last 7 Sol days, today included. ``last`` is the
    newest finished workout. Both ``set_count`` and ``week.sets`` count main sets.
    """
    active = active_workout(session, user_id)
    next_id = next_day_type_id(session, user_id)
    next_day = None
    if next_id is not None:
        row = session.get(GymDayType, next_id)
        if row is not None:
            view = day_type_view(row)
            next_day = {key: view[key] for key in ("id", "name", "focus", "muscles")}
    week = finished_workouts(session, user_id, start=today - timedelta(days=6), end=today)
    last = finished_workouts(session, user_id, limit=1)
    return {
        "active": (
            {
                "id": active.id,
                "name": active.name,
                "day_type_id": active.day_type_id,
                "started_at": aware(active.started_at),
                "minutes": workout_minutes(active, now),
                "set_count": len(main_sets(active.sets)),
                "last_set_at": last_set_at(active),
            }
            if active is not None
            else None
        ),
        "next_day_type": next_day,
        "week": {
            "workouts": len(week),
            "sets": sum(len(main_sets(workout.sets)) for workout in week),
            "minutes": sum(workout_minutes(workout, now) for workout in week),
        },
        "last": (
            {"id": last[0].id, "name": last[0].name, "habit_day": last[0].habit_day}
            if last
            else None
        ),
    }


def heatmap(
    session: Session,
    user_id: str,
    *,
    start: date | None,
    end: date,
    earliest: date | None = None,
) -> dict[str, Any]:
    """Muscle load of finished workouts from ``start`` to ``end`` (Sol days, inclusive).

    Without ``start`` the range begins at the first finished workout ("all"). Either way it
    begins no earlier than ``earliest``. ``by_week`` lists every Monday-start week in the range,
    empty ones included.
    """
    if start is None:
        first = session.scalar(
            select(func.min(GymWorkout.habit_day)).where(
                GymWorkout.user_id == user_id, GymWorkout.finished_at.is_not(None)
            )
        )
        start = min(first, end) if first is not None else end
    if earliest is not None and start < earliest:
        start = earliest
    if start > end:
        raise DomainError(422, "from must not be after to")
    workouts = finished_workouts(session, user_id, start=start, end=end)
    exercises = _exercises_by_id(
        session, (item.exercise_id for workout in workouts for item in workout.sets)
    )
    total = empty_load()
    weeks: dict[date, dict[str, Any]] = {}
    monday = week_start(start)
    while monday <= end:
        weeks[monday] = {"workouts": 0, "load": empty_load()}
        monday += timedelta(days=7)
    for workout in workouts:
        load = muscle_load(workout.sets, exercises)
        week = weeks[week_start(workout.habit_day)]
        week["workouts"] += 1
        for muscle, value in load.items():
            total[muscle] += value
            week["load"][muscle] += value
    return {
        "from": start,
        "to": end,
        "workouts": len(workouts),
        "muscle_load": _tidy_load(total),
        "by_week": [
            {
                "week_start": monday,
                "workouts": week["workouts"],
                "muscle_load": _tidy_load(week["load"]),
            }
            for monday, week in weeks.items()
        ],
    }


def reports(
    session: Session, user_id: str, *, weeks: int, today: date, now: datetime
) -> dict[str, Any]:
    """Weekly totals, lift progress, records, area balance, and rotation counts.

    The window is the last ``weeks`` Monday-start weeks up to and including this one. Records are
    all-time. Sets are main sets throughout (weekly ``sets``, the six most-done lifts, ``balance``,
    ``points``, ``records``); only ``volume`` counts drops. Each lift's ``drop_points`` are its
    drops as a series of their own: for each day that has a drop of the lift, the best first drop
    of that day (only the first drop of each main set counts; best by estimated max, then weight,
    then the earlier one), with the weight and reps of the main set it came from
    (``from_weight``, ``from_reps``). A drop usually follows the last set, which is rarely the
    day's best main set, so the drop is not tied to the set behind that day's point.
    """
    first_monday = week_start(today) - timedelta(days=7 * (weeks - 1))
    window = finished_workouts(session, user_id, start=first_monday, end=today)
    every = finished_workouts(session, user_id)
    exercises = _exercises_by_id(
        session, (item.exercise_id for workout in every for item in workout.sets)
    )

    weekly = {
        first_monday + timedelta(days=7 * i): {"workouts": 0, "volume": 0, "minutes": 0, "sets": 0}
        for i in range(weeks)
    }
    set_counts: dict[uuid.UUID, int] = defaultdict(int)
    balance = dict.fromkeys(AREAS, 0)
    # (day, first drop of a main set, that main set), oldest workout first.
    first_drops: list[tuple[date, GymSet, GymSet]] = []
    for workout in reversed(window):
        by_id = {item.id: item for item in workout.sets}
        seen: set[uuid.UUID] = set()
        for item in sorted(workout.sets, key=lambda s: s.position):
            parent = by_id.get(item.drop_of_set_id)
            if parent is not None and parent.id not in seen:
                seen.add(parent.id)
                first_drops.append((workout.habit_day, item, parent))
    for workout in window:
        row = weekly[week_start(workout.habit_day)]
        row["workouts"] += 1
        row["volume"] += float(workout_volume(workout.sets))
        row["minutes"] += workout_minutes(workout, now)
        row["sets"] += len(main_sets(workout.sets))
        for item in main_sets(workout.sets):
            set_counts[item.exercise_id] += 1
            exercise = exercises.get(item.exercise_id)
            primary = set(exercise.primary_muscles or []) if exercise else set()
            for area, muscles in AREAS.items():
                if primary.intersection(muscles):
                    balance[area] += 1

    top = sorted(
        (eid for eid in set_counts if eid in exercises),
        key=lambda eid: (-set_counts[eid], exercises[eid].name),
    )[:6]
    lifts = []
    for exercise_id in top:
        best_by_day: dict[date, tuple[tuple, GymSet]] = {}
        for workout in window:
            for item in main_sets(sorted(workout.sets, key=lambda s: s.position)):
                if item.exercise_id != exercise_id:
                    continue
                weight = float(item.weight)
                candidate = (
                    e1rm(weight, item.reps),
                    weight,
                    item.reps,
                    item.reps_left or 0,
                    item.reps_right or 0,
                )
                current = best_by_day.get(workout.habit_day)
                if current is None or candidate > current[0]:
                    best_by_day[workout.habit_day] = (candidate, item)
        days = sorted(best_by_day.items(), key=lambda pair: pair[0])
        best_drop: dict[date, tuple[tuple, GymSet, GymSet]] = {}
        for day, drop, parent in first_drops:
            if drop.exercise_id != exercise_id:
                continue
            score = (e1rm(float(drop.weight), drop.reps), float(drop.weight))
            if day not in best_drop or score > best_drop[day][0]:
                best_drop[day] = (score, drop, parent)
        lifts.append(
            {
                "exercise": exercise_view(exercises[exercise_id]),
                "points": [
                    {
                        "date": day,
                        "weight": number(w),
                        "reps": r,
                        **side_fields(left or None, right or None),
                        "e1rm": est,
                    }
                    for day, ((est, w, r, left, right), _) in days
                ],
                "drop_points": [
                    {
                        "date": day,
                        "weight": number(drop.weight),
                        "reps": drop.reps,
                        **side_fields(drop.reps_left, drop.reps_right),
                        "from_weight": number(item.weight),
                        "from_reps": item.reps,
                    }
                    for day, (_, drop, item) in sorted(best_drop.items(), key=lambda pair: pair[0])
                ],
            }
        )

    return {
        "weeks": [
            {"week_start": monday, **{**row, "volume": number(row["volume"])}}
            for monday, row in weekly.items()
        ],
        "lifts": lifts,
        "records": _all_time_records(every, exercises),
        "balance": balance,
        "rotation": _rotation_counts(session, user_id, window, every),
    }


def _all_time_records(
    workouts: list[GymWorkout], exercises: dict[uuid.UUID, GymExercise]
) -> list[dict[str, Any]]:
    """Per exercise: heaviest weight and best e1rm for weighted lifts, most reps otherwise.

    Ties go to the earliest set. Newest records first, at most 30. Main sets only: a drop never
    holds a record.
    """
    best: dict[tuple[uuid.UUID, str], tuple[tuple, dict[str, Any]]] = {}
    weighted: set[uuid.UUID] = set()
    ordered = sorted(workouts, key=lambda w: aware(w.started_at))
    for workout in ordered:
        for item in main_sets(sorted(workout.sets, key=lambda s: s.position)):
            weight = float(item.weight)
            if weight > 0:
                weighted.add(item.exercise_id)
            entry = {
                "weight": number(weight),
                "reps": item.reps,
                **side_fields(item.reps_left, item.reps_right),
                "e1rm": e1rm(weight, item.reps),
                "date": workout.habit_day,
            }
            for kind, score in (
                ("weight", (weight, item.reps)),
                ("e1rm", (e1rm(weight, item.reps),)),
                ("reps", (item.reps, weight)),
            ):
                key = (item.exercise_id, kind)
                if key not in best or score > best[key][0]:
                    best[key] = (score, entry)
    records = []
    for (exercise_id, kind), (_, entry) in best.items():
        if exercise_id not in exercises:
            continue
        if (kind == "reps") == (exercise_id in weighted):
            continue
        records.append({"exercise": exercise_view(exercises[exercise_id]), "kind": kind, **entry})
    records.sort(key=lambda r: (r["date"], r["exercise"]["name"]), reverse=True)
    return records[:30]


def _rotation_counts(
    session: Session, user_id: str, window: list[GymWorkout], every: list[GymWorkout]
) -> list[dict[str, Any]]:
    """Workouts per active day type in the window, plus custom ones, with the last date ever."""
    counts: dict[uuid.UUID | None, int] = defaultdict(int)
    for workout in window:
        counts[workout.day_type_id] += 1
    last: dict[uuid.UUID | None, date] = {}
    for workout in every:  # newest first
        last.setdefault(workout.day_type_id, workout.habit_day)
    rows = [
        {
            "day_type_id": row.id,
            "name": row.name,
            "count": counts.get(row.id, 0),
            "last_date": last.get(row.id),
        }
        for row in active_day_types(session, user_id)
    ]
    rows.append(
        {
            "day_type_id": None,
            "name": CUSTOM_WORKOUT_NAME,
            "count": counts.get(None, 0),
            "last_date": last.get(None),
        }
    )
    return rows


# --- Set log -------------------------------------------------------------------------------


def _best_entry(item: GymSet, habit_day: date) -> dict[str, Any]:
    weight = float(item.weight)
    return {
        "weight": number(weight),
        "reps": item.reps,
        **side_fields(item.reps_left, item.reps_right),
        "e1rm": e1rm(weight, item.reps),
        "date": habit_day,
    }


def set_log(
    session: Session,
    user_id: str,
    *,
    start: date | None = None,
    end: date | None = None,
    now: datetime,
) -> dict[str, Any]:
    """Every set of the finished workouts from ``start`` to ``end`` (Sol days, inclusive; open
    ends when not given), for the app's gym analytics (``GET /gym/set-log``).

    * ``workouts``: finished workouts, newest first, each with its sets as ``gym_workout`` shows
      them (``_set_view``; each main set followed by its drops, ``with_drops``) and the
      ``records`` it broke, the same items ``gym_workout`` sends (``workout_records``).
    * ``exercises``: every exercise those sets use, archived ones too, by id.
    * ``bests``: per exercise in ``exercises``, all time over the main sets of finished
      workouts: ``best`` by estimated one-rep max, then weight, then reps (the rule of
      ``gym_exercises`` ``best``), and ``heaviest`` by weight, then reps (the rule of the
      all-time ``weight`` record in ``gym_reports``); ties go to the earlier set.

    Records come from one pass over every workout in start order. "Earlier" is what
    ``workout_records`` means by it: every workout that started before, finished or not (a
    reopened older workout counts), and a workout that started at the same instant does not.
    So a record inside the range is still measured against everything before it. Drops are
    carried (``drop_of``) but never a record or a best. Three queries whatever the history.
    """
    every = list(
        session.scalars(
            select(GymWorkout)
            .where(GymWorkout.user_id == user_id)
            .options(selectinload(GymWorkout.sets))
            .order_by(GymWorkout.started_at)
        )
    )

    def shown(workout: GymWorkout) -> bool:
        return (
            workout.finished_at is not None
            and (start is None or workout.habit_day >= start)
            and (end is None or workout.habit_day <= end)
        )

    # Main sets of each workout by exercise, as workout_view groups them for workout_records.
    def groups_of(workout: GymWorkout) -> dict[uuid.UUID, list[GymSet]]:
        groups: dict[uuid.UUID, list[GymSet]] = {}
        for item in main_sets(sorted(workout.sets, key=lambda s: s.position)):
            groups.setdefault(item.exercise_id, []).append(item)
        return groups

    history: dict[uuid.UUID, list[tuple[float, int]]] = defaultdict(list)
    records: dict[uuid.UUID, list[dict[str, Any]]] = {}
    index = 0
    while index < len(every):
        # Workouts that started at the same instant are not earlier than each other.
        moment = aware(every[index].started_at)
        batch = []
        while index < len(every) and aware(every[index].started_at) == moment:
            batch.append(every[index])
            index += 1
        groups = {workout.id: groups_of(workout) for workout in batch}
        for workout in batch:
            if shown(workout):
                records[workout.id] = records_against(groups[workout.id], history)
        for workout in batch:
            for exercise_id, group in groups[workout.id].items():
                history[exercise_id].extend((float(item.weight), item.reps) for item in group)

    workouts = [workout for workout in reversed(every) if shown(workout)]
    exercises = _exercises_by_id(
        session, (item.exercise_id for workout in workouts for item in workout.sets)
    )

    best: dict[uuid.UUID, tuple[tuple, dict[str, Any]]] = {}
    heaviest: dict[uuid.UUID, tuple[tuple, dict[str, Any]]] = {}
    for workout in every:
        if workout.finished_at is None:
            continue
        for item in main_sets(sorted(workout.sets, key=lambda s: s.position)):
            if item.exercise_id not in exercises:
                continue
            weight = float(item.weight)
            for chosen, score in (
                (best, (e1rm(weight, item.reps), weight, item.reps)),
                (heaviest, (weight, item.reps)),
            ):
                current = chosen.get(item.exercise_id)
                if current is None or score > current[0]:
                    chosen[item.exercise_id] = (score, _best_entry(item, workout.habit_day))

    return {
        "workouts": [
            {
                "id": workout.id,
                "day_type_id": workout.day_type_id,
                "name": workout.name,
                "habit_day": workout.habit_day,
                "started_at": aware(workout.started_at),
                "finished_at": aware(workout.finished_at),
                "minutes": workout_minutes(workout, now),
                "auto_finished": bool(workout.auto_finished),
                "note": workout.note,
                # When each set was logged: rest between sets is read from it (gym-stats.js).
                "sets": [
                    {**_set_view(item), "created_at": aware(item.created_at)}
                    for item in with_drops(workout.sets)
                ],
                "records": records[workout.id],
            }
            for workout in workouts
        ],
        "exercises": {str(key): exercise_view(row) for key, row in exercises.items()},
        "bests": {
            str(key): {"best": best[key][1], "heaviest": heaviest[key][1]}
            for key in exercises
            if key in best
        },
    }


# --- Export --------------------------------------------------------------------------------


def export_gym(session: Session, user_id: str) -> dict[str, Any]:
    """The user's gym data for ``GET /export``: day types (archived too), custom exercises,
    archived catalog lifts, and every workout with its sets (in the order logged; a drop
    names its main set in ``drop_of``). Catalog lifts themselves come from gym_catalog.json, so
    sets name their exercise by id, key and name."""
    day_types = session.scalars(
        select(GymDayType)
        .where(GymDayType.user_id == user_id)
        .order_by(GymDayType.position, GymDayType.created_at)
    ).all()
    exercises = session.scalars(
        select(GymExercise).where(GymExercise.user_id == user_id).order_by(GymExercise.name)
    ).all()
    by_id = {row.id: row for row in exercises}
    workouts = session.scalars(
        select(GymWorkout)
        .where(GymWorkout.user_id == user_id)
        .options(selectinload(GymWorkout.sets))
        .order_by(GymWorkout.started_at)
    ).all()
    return {
        "day_types": [
            {
                **day_type_view(row),
                "seed_key": row.seed_key,
                "archived_at": aware(row.archived_at),
                "created_at": aware(row.created_at),
            }
            for row in day_types
        ],
        "exercises": [
            {
                **exercise_view(row),
                "catalog_key": row.catalog_key,
                "archived_at": aware(row.archived_at),
                "created_at": aware(row.created_at),
            }
            for row in exercises
            if row.custom or row.archived_at is not None
        ],
        "workouts": [
            {
                "id": workout.id,
                "day_type_id": workout.day_type_id,
                "name": workout.name,
                "habit_day": workout.habit_day,
                "started_at": aware(workout.started_at),
                "finished_at": aware(workout.finished_at),
                "auto_finished": bool(workout.auto_finished),
                "note": workout.note,
                "sets": [
                    {
                        **_set_view(item),
                        "exercise_key": getattr(by_id.get(item.exercise_id), "catalog_key", None),
                        "exercise_name": getattr(by_id.get(item.exercise_id), "name", None),
                        "created_at": aware(item.created_at),
                    }
                    for item in sorted(workout.sets, key=lambda s: s.position)
                ],
            }
            for workout in workouts
        ],
    }
