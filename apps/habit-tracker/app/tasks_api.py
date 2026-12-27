"""User routes for tasks kept in Vikunja.

The Habit API is the only Sol component that talks to Vikunja. Reads degrade to a board with an
error message so the dashboard never breaks; writes report Vikunja failures as 502 or 503.
"""

from __future__ import annotations

from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Request, status

from app.dependencies import DbSession, current_habit_day, current_owner
from app.schemas import TaskBoardRead, TaskCompletedRead, TaskCreate, TaskRead, TaskReschedule
from app.services.tasks import (
    add_focus,
    attach_focus,
    build_board,
    completed_page,
    default_project_id,
    focus_rows,
    mark_focus_done,
    remove_focus,
    task_fields,
    task_view,
)
from app.services.vikunja import NO_DATE, VikunjaClient, VikunjaError, VikunjaNotFound

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])


def _client(request: Request) -> VikunjaClient:
    client = request.app.state.vikunja_factory()
    if client is None:
        raise HTTPException(status_code=503, detail="Vikunja is not connected yet")
    return client


def _view(request: Request, client: VikunjaClient, task: dict) -> dict:
    settings = request.app.state.settings
    titles = {project["id"]: project["title"] for project in client.projects()}
    return task_view(
        task,
        zone=ZoneInfo(settings.timezone),
        projects=titles,
        public_url=settings.vikunja_public_url,
    )


def _today(request: Request):
    return current_habit_day(request, timezone=request.app.state.settings.timezone)


@router.get("", response_model=TaskBoardRead)
def task_board(request: Request, session: DbSession) -> dict:
    """Every open task, grouped as overdue, today, upcoming, later, and no date, with today's
    focus items."""
    settings = request.app.state.settings
    client = request.app.state.vikunja_factory()
    if client is not None:
        # The dashboard waits for this read, so a slow Vikunja must not hold it up.
        client.timeout_seconds = min(client.timeout_seconds, 5)
    today = _today(request)
    board = build_board(
        client, today=today, timezone=settings.timezone, public_url=settings.vikunja_public_url
    )
    attach_focus(
        board,
        focus_rows(session, current_owner(request), today),
        public_url=settings.vikunja_public_url,
        timezone=settings.timezone,
    )
    return board


@router.get("/completed", response_model=TaskCompletedRead)
def completed_tasks(request: Request, page: int = Query(1, ge=1, le=200)) -> dict:
    """Finished tasks, the most recently finished first, a page at a time (the app's history)."""
    settings = request.app.state.settings
    client = _client(request)
    client.timeout_seconds = min(client.timeout_seconds, 5)
    try:
        return completed_page(
            client, page=page, timezone=settings.timezone, public_url=settings.vikunja_public_url
        )
    except VikunjaError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("", response_model=TaskRead, status_code=status.HTTP_201_CREATED)
def create_task(payload: TaskCreate, request: Request) -> dict:
    settings = request.app.state.settings
    client = _client(request)
    try:
        project_id = payload.project_id or default_project_id(
            client, settings.vikunja_default_project_id
        )
        task = client.create_task(
            project_id,
            task_fields(
                title=payload.title,
                due_date=payload.due_date,
                priority=payload.priority,
                timezone=settings.timezone,
            ),
        )
        return _view(request, client, task)
    except VikunjaError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _set_done(request: Request, session, task_id: int, done: bool) -> dict:
    client = _client(request)
    try:
        view = _view(request, client, client.set_done(task_id, done))
    except VikunjaNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except VikunjaError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    mark_focus_done(
        session, user_id=current_owner(request), day=_today(request), task_id=task_id, done=done
    )
    return view


@router.post("/{task_id}/complete", response_model=TaskRead)
def complete_task(task_id: int, request: Request, session: DbSession) -> dict:
    """Mark a task done. A repeating task stays open with its next due date."""
    return _set_done(request, session, task_id, True)


@router.post("/{task_id}/reopen", response_model=TaskRead)
def reopen_task(task_id: int, request: Request, session: DbSession) -> dict:
    """Undo a completion."""
    return _set_done(request, session, task_id, False)


@router.put("/{task_id}/due", response_model=TaskRead)
def reschedule_task(task_id: int, payload: TaskReschedule, request: Request) -> dict:
    """Move a task to another day, due at the end of it, or take its date away."""
    settings = request.app.state.settings
    client = _client(request)
    # Vikunja reads its zero time as "no date"; a JSON null may leave the old date in place.
    due = (
        NO_DATE
        if payload.due_date is None
        else task_fields(
            title="", due_date=payload.due_date, priority=None, timezone=settings.timezone
        )["due_date"]
    )
    try:
        return _view(request, client, client.set_due(task_id, due))
    except VikunjaNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except VikunjaError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.put("/{task_id}/focus", status_code=status.HTTP_204_NO_CONTENT)
def focus_task(task_id: int, request: Request, session: DbSession) -> None:
    """Make an open task one of today's few focus items. Repeating the call changes nothing."""
    client = _client(request)
    try:
        add_focus(
            session,
            client,
            user_id=current_owner(request),
            day=_today(request),
            task_id=task_id,
            timezone=request.app.state.settings.timezone,
        )
    except VikunjaError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.delete("/{task_id}/focus", status_code=status.HTTP_204_NO_CONTENT)
def unfocus_task(task_id: int, request: Request, session: DbSession) -> None:
    """Take a task off today's focus list. The task itself is not changed."""
    remove_focus(session, user_id=current_owner(request), day=_today(request), task_id=task_id)
