"""Deep work routes under /api/v1/deep-work.

Every route first stops a session left running past its habit day (marked ``not_stopped``), so
the one-open-session rule never blocks a new start the next morning.
"""

from __future__ import annotations

import logging
import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Request, Response, status

from app.clock import request_now
from app.dependencies import DbSession, current_owner, habit_day_rollover
from app.schemas import (
    DeepWorkDayRead,
    DeepWorkItems,
    DeepWorkLog,
    DeepWorkPatch,
    DeepWorkRangeDay,
    DeepWorkRangeRead,
    DeepWorkReflection,
    DeepWorkSessionRead,
    DeepWorkStart,
    DeepWorkStop,
    DeepWorkSuggestion,
    DeepWorkSuggestionsRead,
)
from app.services import deep_work
from app.services.actions import DomainError
from app.services.habit_day import operational_date
from app.services.tasks import default_project_id
from app.services.vikunja import VikunjaError

# Vikunja calls made while a request waits are kept short; the worker retries the rest.
VIKUNJA_REQUEST_TIMEOUT = 5

router = APIRouter(prefix="/api/v1/deep-work", tags=["deep-work"])
logger = logging.getLogger(__name__)


class _Context:
    def __init__(self, request: Request, session) -> None:
        settings = request.app.state.settings
        self.settings = settings
        self.owner = current_owner(request)
        self.now = request_now(request)
        self.timezone = settings.timezone
        self.rollover = habit_day_rollover(request)
        self.today = operational_date(self.now, timezone=self.timezone, rollover_time=self.rollover)
        deep_work.close_stale(
            session, self.owner, today=self.today, timezone=self.timezone, rollover=self.rollover
        )

    def targets(self, day: date) -> deep_work.Targets:
        return deep_work.targets_for(
            day,
            weekday_target=self.settings.deep_work_weekday_target_minutes,
            weekend_target=self.settings.deep_work_weekend_target_minutes,
            extra=self.settings.deep_work_stretch_extra_minutes,
        )


def _items(payload_items) -> list[dict] | None:
    if payload_items is None:
        return None
    return [entry.model_dump() for entry in payload_items]


def _vikunja(request: Request):
    """The Vikunja client with a short timeout, or None when Vikunja is not connected."""
    client = request.app.state.vikunja_factory()
    if client is not None:
        client.timeout_seconds = min(client.timeout_seconds, VIKUNJA_REQUEST_TIMEOUT)
    return client


def sync_session_tasks(request: Request, session, ctx: _Context, row) -> None:
    """Create or finish the Vikunja tasks a reflection or checklist change asked for.

    The change is committed first, so a slow or failed Vikunja never loses it; anything not
    done here stays ``pending`` for the worker.
    """
    if not any(item.task_state == "pending" for item in row.items):
        return
    session.commit()
    _sync(request, session, ctx, session_id=row.id)


def _sync(request: Request, session, ctx: _Context, **where) -> None:
    client = _vikunja(request)
    if client is None:
        return
    configured = ctx.settings.vikunja_default_project_id
    try:
        deep_work.sync_tasks(
            session,
            ctx.owner,
            client=client,
            project=lambda: default_project_id(client, configured),
            now=ctx.now,
            **where,
        )
    except Exception:  # noqa: BLE001 - the change is saved; a sync bug must not fail the request
        session.rollback()
        logger.exception("deep work task sync failed")


def retry_pending(request: Request, session, ctx: _Context) -> None:
    """Retry items still waiting for Vikunja, at most every few minutes, on a day read."""
    if not deep_work.has_pending(
        session, ctx.owner, tried_before=ctx.now - deep_work.TASK_RETRY_GAP
    ):
        return
    session.commit()
    _sync(request, session, ctx, limit=5, tried_before=ctx.now - deep_work.TASK_RETRY_GAP)


def day_view(session, ctx: _Context, day: date) -> DeepWorkDayRead:
    rows = deep_work.sessions_between(session, ctx.owner, day, day).get(day, [])
    targets = ctx.targets(day)
    scored = deep_work.score_day(rows, targets, now=ctx.now, is_current_day=day == ctx.today)
    active = deep_work.open_session(session, ctx.owner)
    pending = deep_work.needs_reflection(session, ctx.owner, today=ctx.today, now=ctx.now)
    return DeepWorkDayRead(
        day=day,
        current_day=ctx.today,
        graded=day >= ctx.settings.deep_work_grades_from,
        target_minutes=targets.target,
        stretch_minutes=targets.stretch,
        minimum_session_minutes=deep_work.MIN_SESSION_MINUTES,
        minutes=int(scored.minutes),
        counted_minutes=round(scored.counted, 1),
        score=scored.score,
        time_credit=round(scored.time_credit, 4),
        quality=None if scored.quality is None else round(scored.quality, 4),
        sessions=[deep_work.view(row, ctx.now) for row in rows],
        active=deep_work.view(active, ctx.now) if active else None,
        needs_reflection=[deep_work.view(row, ctx.now) for row in pending],
    )


@router.get("", response_model=DeepWorkDayRead)
def read_day(request: Request, session: DbSession, day: date | None = None) -> DeepWorkDayRead:
    """One habit day's sessions, score so far, and anything waiting for a reflection."""
    ctx = _Context(request, session)
    selected = day or ctx.today
    if selected > ctx.today:
        raise DomainError(422, "future days have no deep work")
    retry_pending(request, session, ctx)
    return day_view(session, ctx, selected)


# The longest span one range read answers (a little over a year).
RANGE_MAX_DAYS = 400
# The span when no start is given: eight weeks, the trends view's default.
RANGE_DEFAULT_DAYS = 56


@router.get("/range", response_model=DeepWorkRangeRead)
def read_range(
    request: Request, session: DbSession, start: date | None = None, end: date | None = None
) -> DeepWorkRangeRead:
    """Deep work for every habit day from ``start`` to ``end``: per-day totals and sessions.

    One read for a span instead of one ``?day=`` read per day. Defaults: ``end`` today and
    ``start`` eight weeks before it. Future days and spans over ``RANGE_MAX_DAYS`` are refused.
    """
    ctx = _Context(request, session)
    last = end or ctx.today
    first = start or last - timedelta(days=RANGE_DEFAULT_DAYS - 1)
    if last > ctx.today:
        raise DomainError(422, "future days have no deep work")
    if first > last:
        raise DomainError(422, "start must be on or before end")
    if (last - first).days + 1 > RANGE_MAX_DAYS:
        raise DomainError(422, f"a range can be at most {RANGE_MAX_DAYS} days")
    rows = deep_work.sessions_between(session, ctx.owner, first, last)
    days = []
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        targets = ctx.targets(day)
        listed = rows.get(day, [])
        scored = deep_work.score_day(listed, targets, now=ctx.now, is_current_day=day == ctx.today)
        days.append(
            DeepWorkRangeDay(
                day=day,
                graded=day >= ctx.settings.deep_work_grades_from,
                target_minutes=targets.target,
                stretch_minutes=targets.stretch,
                minutes=int(scored.minutes),
                counted_minutes=round(scored.counted, 1),
                score=scored.score,
                quality=None if scored.quality is None else round(scored.quality, 4),
                sessions=len(listed),
            )
        )
    return DeepWorkRangeRead(
        start=first,
        end=last,
        current_day=ctx.today,
        graded_from=ctx.settings.deep_work_grades_from,
        minimum_session_minutes=deep_work.MIN_SESSION_MINUTES,
        days=days,
        sessions=[deep_work.view(row, ctx.now) for listed in rows.values() for row in listed],
    )


@router.post("/start", response_model=DeepWorkDayRead)
def start_session(payload: DeepWorkStart, request: Request, session: DbSession) -> DeepWorkDayRead:
    """Start a session. If one is already running it is returned unchanged (``changed`` false)."""
    ctx = _Context(request, session)
    row, changed = deep_work.start(
        session,
        ctx.owner,
        intention=payload.intention,
        source=payload.source,
        now=ctx.now,
        today=ctx.today,
        items=_items(payload.items),
    )
    result = day_view(session, ctx, ctx.today)
    return result.model_copy(update={"changed": changed, "session": deep_work.view(row, ctx.now)})


@router.post("/stop", response_model=DeepWorkDayRead)
def stop_session(payload: DeepWorkStop, request: Request, session: DbSession) -> DeepWorkDayRead:
    """Stop the running session. With nothing running this changes nothing (``changed`` false)."""
    ctx = _Context(request, session)
    row, changed = deep_work.stop(session, ctx.owner, source=payload.source, now=ctx.now)
    day = row.local_date if row is not None else ctx.today
    result = day_view(session, ctx, day)
    return result.model_copy(
        update={"changed": changed, "session": deep_work.view(row, ctx.now) if row else None}
    )


@router.post("/sessions", response_model=DeepWorkSessionRead, status_code=status.HTTP_201_CREATED)
def log_session(payload: DeepWorkLog, request: Request, session: DbSession) -> DeepWorkSessionRead:
    """Log a finished block after the fact."""
    ctx = _Context(request, session)
    row = deep_work.log(
        session,
        ctx.owner,
        started_at=payload.started_at,
        ended_at=payload.ended_at,
        intention=payload.intention,
        source=payload.source,
        now=ctx.now,
        timezone=ctx.timezone,
        rollover=ctx.rollover,
        items=_items(payload.items),
    )
    return deep_work.view(row, ctx.now)


@router.patch("/sessions/{session_id}", response_model=DeepWorkSessionRead)
def update_session(
    session_id: uuid.UUID, payload: DeepWorkPatch, request: Request, session: DbSession
) -> DeepWorkSessionRead:
    """Correct a session's times or intention, such as the end of one Sol stopped at rollover."""
    ctx = _Context(request, session)
    row = deep_work.load(session, ctx.owner, session_id)
    changes = payload.model_dump(exclude_unset=True)
    if "items" in changes:
        changes["items"] = _items(payload.items)
    deep_work.update(
        session, row, changes, now=ctx.now, timezone=ctx.timezone, rollover=ctx.rollover
    )
    sync_session_tasks(request, session, ctx, row)
    return deep_work.view(row, ctx.now)


@router.put("/sessions/{session_id}/items", response_model=DeepWorkSessionRead)
def replace_items(
    session_id: uuid.UUID, payload: DeepWorkItems, request: Request, session: DbSession
) -> DeepWorkSessionRead:
    """Replace a session's checklist: add, edit, reorder, remove or tick items, at any time."""
    ctx = _Context(request, session)
    row = deep_work.load(session, ctx.owner, session_id)
    deep_work.set_items(session, row, _items(payload.items), now=ctx.now)
    sync_session_tasks(request, session, ctx, row)
    return deep_work.view(row, ctx.now)


@router.post("/sessions/{session_id}/tasks/retry", response_model=DeepWorkSessionRead)
def retry_tasks(session_id: uuid.UUID, request: Request, session: DbSession) -> DeepWorkSessionRead:
    """Try again to add the session's unchecked items to Vikunja after they failed."""
    ctx = _Context(request, session)
    row = deep_work.load(session, ctx.owner, session_id)
    deep_work.retry_failed(session, row)
    sync_session_tasks(request, session, ctx, row)
    return deep_work.view(row, ctx.now)


@router.get("/suggestions", response_model=DeepWorkSuggestionsRead)
def read_suggestions(request: Request, session: DbSession) -> DeepWorkSuggestionsRead:
    """Unfinished items from recent sessions to offer at the next start."""
    ctx = _Context(request, session)
    client = _vikunja(request)
    open_ids: set[int] | None = None
    if client is not None:
        try:
            open_ids = {int(task["id"]) for task in client.open_tasks()}
        except VikunjaError:
            open_ids = None
    found = deep_work.suggestions(session, ctx.owner, today=ctx.today, open_task_ids=open_ids)
    return DeepWorkSuggestionsRead(
        items=[DeepWorkSuggestion(**entry) for entry in found],
        stale=client is not None and open_ids is None,
    )


@router.post("/sessions/{session_id}/reflection", response_model=DeepWorkSessionRead)
def reflect_on_session(
    session_id: uuid.UUID, payload: DeepWorkReflection, request: Request, session: DbSession
) -> DeepWorkSessionRead:
    """Save, or replace, the reflection on a finished session."""
    ctx = _Context(request, session)
    row = deep_work.load(session, ctx.owner, session_id)
    deep_work.reflect(
        row,
        focus=payload.focus_rating,
        productivity=payload.productivity_rating,
        intention_met=payload.intention_met,
        accomplished=payload.accomplished,
        now=ctx.now,
        checked=payload.checked,
    )
    session.flush()
    sync_session_tasks(request, session, ctx, row)
    return deep_work.view(row, ctx.now)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(session_id: uuid.UUID, request: Request, session: DbSession) -> Response:
    ctx = _Context(request, session)
    session.delete(deep_work.load(session, ctx.owner, session_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
