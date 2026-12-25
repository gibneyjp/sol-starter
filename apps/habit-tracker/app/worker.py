from __future__ import annotations

import json
import time
from datetime import UTC, datetime
from pathlib import Path

from app.config import Settings
from app.db import build_engine, build_session_factory
from app.services import gym
from app.services.scheduler import run_scheduler_tick


def log(event: str, **values: object) -> None:
    print(
        json.dumps({"event": event, "timestamp": datetime.now(UTC).isoformat(), **values}),
        flush=True,
    )


def finish_idle_workout(factory, settings: Settings, now: datetime) -> dict | None:
    """Finish (or remove) a gym workout left idle in progress; the API also does it on reads.

    Its own transaction, so a gym failure never holds up the habit scheduler.
    """
    session = factory()
    try:
        result = gym.finish_stale(session, settings.owner_id, now=now)
        session.commit()
        return result
    except Exception as exc:  # noqa: BLE001 - one failed check must not stop the worker
        session.rollback()
        log("gym_auto_finish_error", error_type=type(exc).__name__, error=str(exc)[:300])
        return None
    finally:
        session.close()


def run() -> None:
    settings = Settings()
    settings.validate_runtime()
    gym.configure(settings)
    factory = build_session_factory(build_engine(settings))
    health_file = Path(settings.worker_health_file)
    while True:
        session = factory()
        try:
            generated, missed = run_scheduler_tick(
                session,
                now=datetime.now(UTC),
                user_id=settings.owner_id,
                horizon_days=settings.scheduler_horizon_days,
                rollover_time=settings.habit_day_rollover_time,
            )
            session.commit()
            health_file.touch()
            log("scheduler_tick", generated=generated, missed=missed)
        except Exception as exc:  # noqa: BLE001 - the long-running worker must survive one tick
            session.rollback()
            log("scheduler_error", error_type=type(exc).__name__, error=str(exc))
        finally:
            session.close()
        finish_idle_workout(factory, settings, datetime.now(UTC))
        time.sleep(settings.scheduler_interval_seconds)


if __name__ == "__main__":
    run()
