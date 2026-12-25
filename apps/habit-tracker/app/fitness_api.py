"""Checks habits off from SparkyFitness (app/services/fitness.py).

The API checks every ``fitness_sync_interval_seconds`` (five minutes) on a background thread, and
``POST /fitness/sync`` runs the same check on demand. Only the API container can reach
SparkyFitness and holds its key, so the check runs here rather than in the scheduler worker.
"""

from __future__ import annotations

import json
import threading
from datetime import UTC, datetime

from fastapi import APIRouter, FastAPI, Request

from app.api import DbSession, current_owner, habit_day_rollover
from app.clock import app_now, request_now
from app.schemas import FitnessSyncRead
from app.services import fitness

router = APIRouter(prefix="/api/v1/fitness", tags=["fitness"])


@router.post("/sync", response_model=FitnessSyncRead)
def fitness_sync(request: Request, session: DbSession) -> dict:
    now = request_now(request)
    sparky = request.app.state.sparky_factory()
    if sparky is not None:
        # Keep the five-minute poll short when SparkyFitness is slow.
        sparky.timeout_seconds = min(sparky.timeout_seconds, 10)
    result = fitness.sync(
        session,
        sparky,
        user_id=current_owner(request),
        now=now,
        timezone=request.app.state.settings.timezone,
        rollover_time=habit_day_rollover(request),
    )
    session.commit()
    return result


def _log(event: str, **values: object) -> None:
    print(
        json.dumps({"event": event, "timestamp": datetime.now(UTC).isoformat(), **values}),
        flush=True,
    )


def run_once(app: FastAPI) -> dict:
    settings = app.state.settings
    sparky = app.state.sparky_factory()
    if sparky is not None:
        sparky.timeout_seconds = min(sparky.timeout_seconds, 10)
    with app.state.session_factory() as session:
        try:
            result = fitness.sync(
                session,
                sparky,
                user_id=settings.owner_id,
                now=app_now(app),
                timezone=settings.timezone,
                rollover_time=settings.habit_day_rollover_time,
            )
            session.commit()
        except Exception:
            session.rollback()
            raise
    return result


def start_background_sync(app: FastAPI) -> threading.Event | None:
    """Start the periodic check; returns the event that stops it, or None when it is off."""
    settings = app.state.settings
    interval = settings.fitness_sync_interval_seconds
    if settings.environment == "test" or interval <= 0 or app.state.sparky_factory() is None:
        return None
    stop = threading.Event()

    def loop() -> None:
        delay = 30  # A short first wait lets the API finish starting.
        first = True
        while not stop.wait(delay):
            delay = interval
            try:
                result = run_once(app)
                if first:
                    # One line per start, so the logs show the check is alive.
                    _log("fitness_sync_running", interval_seconds=interval)
                    first = False
                if result["completed"] or result["reason"]:
                    _log(
                        "fitness_sync",
                        completed=[
                            f"{item['habit_name']} {item['local_date']}"
                            for item in result["completed"]
                        ],
                        reason=result["reason"],
                    )
            except Exception as exc:  # noqa: BLE001 - one failed check must not stop the loop
                _log("fitness_sync_error", error_type=type(exc).__name__, error=str(exc)[:300])

    threading.Thread(target=loop, name="fitness-sync", daemon=True).start()
    return stop
