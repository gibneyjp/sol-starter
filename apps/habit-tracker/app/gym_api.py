"""Sol Gym routes under /api/v1/gym.

The catalog is validated and synced once when the API starts (app/factory.py). Every route first
runs ``prepare_gym``: the cheap rotation seed (one read once seeded) and the catalog sync only
while the user has no exercise at all. The routes that don't act on one workout (overview,
summary, start, history, set log, heat map, reports) also run ``finish_idle``, the auto-finish of a
workout left idle in progress. A request that touches a workout (its sets, an update, a read by
id, the exercise list the workout sheet opens) is activity for it and never finishes or removes
it. The worker's tick runs the same check. A failure in either is logged and never breaks the
route itself.
"""

from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import select

from app.clock import request_now
from app.dependencies import DbSession, current_owner, habit_day_rollover
from app.log import log_event
from app.models import GymExercise
from app.schemas import (
    GymArea,
    GymDayTypesSave,
    GymExerciseSave,
    GymSetAdd,
    GymSetPatch,
    GymWorkoutPatch,
    GymWorkoutStart,
)
from app.services import gym
from app.services.habit_day import operational_date

log = logging.getLogger(__name__)

# The heat map never reaches further than this past today (Sol days), nor back more than
# HEATMAP_MAX_DAYS from its end.
HEATMAP_FUTURE_DAYS = 7
HEATMAP_MAX_DAYS = 3700
# Dates before this are not gym dates; refusing them also keeps date arithmetic in range.
EARLIEST_DATE = date(2000, 1, 1)


def _check_range(from_: date | None, to: date | None) -> None:
    for value in (from_, to):
        if value is not None and value < EARLIEST_DATE:
            raise HTTPException(status_code=422, detail="dates must be 2000-01-01 or later")
    if from_ is not None and to is not None and from_ > to:
        raise HTTPException(status_code=422, detail="from must not be after to")


def _now(request: Request) -> datetime:
    return request_now(request)


def _today(request: Request, now: datetime) -> date:
    return operational_date(
        now,
        timezone=request.app.state.settings.timezone,
        rollover_time=habit_day_rollover(request),
    )


def _guarded(session, step: str, run) -> None:
    """Run one housekeeping step in a savepoint; log and carry on when it fails."""
    try:
        with session.begin_nested():
            run()
    except Exception as exc:  # noqa: BLE001 - housekeeping must never break a gym read or a set
        log.warning("gym %s failed: %s: %s", step, type(exc).__name__, exc)
        log_event("gym_housekeeping_error", step=step, error_type=type(exc).__name__)


def prepare_gym(request: Request, session: DbSession) -> None:
    owner = current_owner(request)
    now = _now(request)

    def seed() -> None:
        gym.ensure_day_types(session, owner, now=now)
        # Startup syncs the catalog; this only covers a user who has no exercise yet.
        if (
            session.scalar(select(GymExercise.id).where(GymExercise.user_id == owner).limit(1))
            is None
        ):
            gym.sync_catalog(session, owner, now=now)

    _guarded(session, "seed", seed)


def finish_idle(request: Request, session: DbSession) -> None:
    """Auto-finish a workout left idle in progress (services/gym.finish_stale)."""
    owner = current_owner(request)
    now = _now(request)
    _guarded(session, "auto_finish", lambda: gym.finish_stale(session, owner, now=now))


router = APIRouter(prefix="/api/v1/gym", tags=["gym"], dependencies=[Depends(prepare_gym)])
# For routes that don't act on one workout; it runs after prepare_gym.
FinishIdle = [Depends(finish_idle)]


class GymExerciseArchive(BaseModel):
    archived: bool


def _active_conflict(error: gym.ActiveWorkoutExists, session, now: datetime) -> JSONResponse:
    """409 that names the workout already in progress, so the app can offer to continue it."""
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content=jsonable_encoder(
            {
                "detail": error.detail,
                "active_workout_id": error.workout.id,
                "active": gym.workout_view(session, error.workout, now),
            }
        ),
    )


@router.get("", dependencies=FinishIdle)
def gym_overview(request: Request, session: DbSession) -> dict[str, Any]:
    return gym.overview(session, current_owner(request), now=_now(request))


@router.put("/day-types")
def save_day_types(
    payload: GymDayTypesSave, request: Request, session: DbSession
) -> list[dict[str, Any]]:
    rows = gym.save_day_types(
        session,
        current_owner(request),
        [item.model_dump() for item in payload.day_types],
        now=_now(request),
    )
    return [gym.day_type_view(row) for row in rows]


@router.get("/exercises")
def list_exercises(
    request: Request,
    session: DbSession,
    q: Annotated[str | None, Query(max_length=80)] = None,
    area: GymArea | None = None,
    include_archived: bool = False,
) -> list[dict[str, Any]]:
    return gym.list_exercises(
        session, current_owner(request), q=q, area=area, include_archived=include_archived
    )


@router.post("/exercises")
def save_exercise(payload: GymExerciseSave, request: Request, session: DbSession) -> dict[str, Any]:
    row = gym.save_exercise(
        session, current_owner(request), payload.model_dump(), now=_now(request)
    )
    return gym.exercise_view(row)


@router.post("/exercises/{exercise_id}/archive")
def archive_exercise(
    exercise_id: uuid.UUID, payload: GymExerciseArchive, request: Request, session: DbSession
) -> dict[str, Any]:
    row = gym.archive_exercise(
        session, current_owner(request), exercise_id, archived=payload.archived, now=_now(request)
    )
    return gym.exercise_view(row)


@router.get("/summary", dependencies=FinishIdle)
def gym_summary(request: Request, session: DbSession) -> dict[str, Any]:
    now = _now(request)
    return gym.summary(session, current_owner(request), now=now, today=_today(request, now))


@router.post("/workouts", status_code=status.HTTP_201_CREATED, dependencies=FinishIdle)
def start_workout(payload: GymWorkoutStart, request: Request, session: DbSession):
    now = _now(request)
    try:
        workout = gym.start_workout(
            session,
            current_owner(request),
            day_type_id=payload.day_type_id,
            name=payload.name,
            idempotency_key=payload.idempotency_key,
            now=now,
            habit_day=_today(request, now),
        )
    except gym.ActiveWorkoutExists as error:
        return _active_conflict(error, session, now)
    return gym.workout_view(session, workout, now)


@router.get("/workouts", dependencies=FinishIdle)
def workout_history(
    request: Request,
    session: DbSession,
    from_: Annotated[date | None, Query(alias="from")] = None,
    to: date | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[dict[str, Any]]:
    _check_range(from_, to)
    rows = gym.finished_workouts(session, current_owner(request), start=from_, end=to, limit=limit)
    return gym.workout_summaries(session, rows, _now(request))


@router.get("/set-log", dependencies=FinishIdle)
def set_log(
    request: Request,
    session: DbSession,
    from_: Annotated[date | None, Query(alias="from")] = None,
    to: date | None = None,
) -> dict[str, Any]:
    """Every set of the finished workouts in the range, with records and all-time bests."""
    _check_range(from_, to)
    return gym.set_log(session, current_owner(request), start=from_, end=to, now=_now(request))


@router.get("/workouts/{workout_id}")
def read_workout(workout_id: uuid.UUID, request: Request, session: DbSession) -> dict[str, Any]:
    workout = gym.load_workout(session, current_owner(request), workout_id)
    return gym.workout_view(session, workout, _now(request))


@router.patch("/workouts/{workout_id}")
def update_workout(
    workout_id: uuid.UUID, payload: GymWorkoutPatch, request: Request, session: DbSession
):
    now = _now(request)
    owner = current_owner(request)
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("reopen"):
        # The workout being reopened is finished, so this never touches it; an idle one in
        # progress would otherwise block the reopen with a 409.
        finish_idle(request, session)
    workout = gym.load_workout(session, owner, workout_id)
    try:
        gym.update_workout(session, owner, workout, changes, now=now)
    except gym.ActiveWorkoutExists as error:
        return _active_conflict(error, session, now)
    return gym.workout_view(session, workout, now)


@router.delete("/workouts/{workout_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workout(workout_id: uuid.UUID, request: Request, session: DbSession) -> Response:
    workout = gym.load_workout(session, current_owner(request), workout_id)
    gym.delete_workout(session, workout)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/workouts/{workout_id}/sets", status_code=status.HTTP_201_CREATED)
def add_set(
    workout_id: uuid.UUID, payload: GymSetAdd, request: Request, session: DbSession
) -> dict[str, Any]:
    now = _now(request)
    owner = current_owner(request)
    workout = gym.load_workout(session, owner, workout_id, lock=True)
    done_at = now
    if payload.performed_at is not None and payload.performed_at.tzinfo is not None:
        done_at = min(max(payload.performed_at, gym.aware(workout.started_at)), now)
    gym.add_set(
        session,
        owner,
        workout,
        exercise_id=payload.exercise_id,
        weight=payload.weight,
        reps=payload.reps,
        reps_left=payload.reps_left,
        reps_right=payload.reps_right,
        idempotency_key=payload.idempotency_key,
        drop_of_key=payload.drop_of_key,
        drop_of=payload.drop_of,
        now=done_at,
    )
    return gym.workout_view(session, workout, now)


@router.patch("/sets/{set_id}")
def update_set(
    set_id: uuid.UUID, payload: GymSetPatch, request: Request, session: DbSession
) -> dict[str, Any]:
    now = _now(request)
    row = gym.load_set(session, current_owner(request), set_id)
    gym.update_set(session, row, payload.model_dump(exclude_unset=True), now=now)
    return gym.workout_view(session, row.workout, now)


@router.delete("/sets/{set_id}")
def delete_set(set_id: uuid.UUID, request: Request, session: DbSession) -> dict[str, Any]:
    now = _now(request)
    row = gym.load_set(session, current_owner(request), set_id)
    workout = gym.delete_set(session, row, now=now)
    return gym.workout_view(session, workout, now)


@router.get("/heatmap", dependencies=FinishIdle)
def heatmap(
    request: Request,
    session: DbSession,
    from_: Annotated[date | None, Query(alias="from")] = None,
    to: date | None = None,
) -> dict[str, Any]:
    """``to`` is at most today plus a week; the range spans at most HEATMAP_MAX_DAYS days,
    including the default start (the first finished workout)."""
    _check_range(from_, to)
    today = _today(request, _now(request))
    end = min(to or today, today + timedelta(days=HEATMAP_FUTURE_DAYS))
    if from_ is not None and from_ > end:
        raise HTTPException(status_code=422, detail="from must not be after to")
    return gym.heatmap(
        session,
        current_owner(request),
        start=from_,
        end=end,
        earliest=end - timedelta(days=HEATMAP_MAX_DAYS),
    )


@router.get("/reports", dependencies=FinishIdle)
def reports(
    request: Request,
    session: DbSession,
    weeks: Annotated[int, Query(ge=1, le=52)] = 8,
) -> dict[str, Any]:
    now = _now(request)
    return gym.reports(
        session, current_owner(request), weeks=weeks, today=_today(request, now), now=now
    )
