"""What every router needs from a request."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date, datetime
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.clock import request_now
from app.services.habit_day import operational_date


def get_session(request: Request) -> Iterator[Session]:
    session = request.app.state.session_factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


# Commit before the response is sent so a reported success is always durable.
DbSession = Annotated[Session, Depends(get_session, scope="function")]


def current_owner(request: Request) -> str:
    return request.app.state.settings.owner_id


def current_horizon(request: Request) -> int:
    return request.app.state.settings.scheduler_horizon_days


def habit_day_rollover(request: Request):
    return request.app.state.settings.habit_day_rollover_time


def current_habit_day(request: Request, *, timezone: str, now: datetime | None = None) -> date:
    return operational_date(
        now or request_now(request),
        timezone=timezone,
        rollover_time=habit_day_rollover(request),
    )
