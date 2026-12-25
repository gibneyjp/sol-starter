"""Shape Vikunja tasks into the Sol task board.

Tasks are grouped by the local date they are due, measured against the current habit day so a
task due "today" stays in Today until the 4:00 AM rollover, like habits and routines do.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import system_now
from app.models import TaskFocus
from app.services.actions import DomainError
from app.services.vikunja import NO_DATE, VikunjaClient, VikunjaError

GROUPS = ("overdue", "today", "upcoming", "later", "no_date")
# A focus list is a few things that matter today, not a second to-do list.
FOCUS_LIMIT = 3
UPCOMING_DAYS = 7
# A task given only a date is due at the end of that local day.
END_OF_DAY = time(23, 59)


def _due(task: dict[str, Any], zone: ZoneInfo) -> datetime | None:
    raw = task.get("due_date")
    if not raw or raw == NO_DATE:
        return None
    return datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone(zone)


def _group(due: datetime | None, today: date) -> str:
    if due is None:
        return "no_date"
    due_day = due.date()
    if due_day < today:
        return "overdue"
    if due_day == today:
        return "today"
    if due_day <= today + timedelta(days=UPCOMING_DAYS):
        return "upcoming"
    return "later"


def task_view(
    task: dict[str, Any], *, zone: ZoneInfo, projects: dict[int, str], public_url: str
) -> dict[str, Any]:
    due = _due(task, zone)
    return {
        "id": task["id"],
        "title": task["title"],
        "project_id": task.get("project_id"),
        "project_title": projects.get(task.get("project_id")),
        "due_at": due,
        "due_date": due.date() if due else None,
        "priority": task.get("priority") or 0,
        "repeats": bool(task.get("repeat_after")) or bool(task.get("repeat_mode")),
        "done": bool(task.get("done")),
        "url": f"{public_url.rstrip('/')}/tasks/{task['id']}" if public_url else None,
    }


def build_board(
    client: VikunjaClient | None, *, today: date, timezone: str, public_url: str
) -> dict[str, Any]:
    """Every open task grouped by when it is due. Degrades to an error message, never a 500."""
    board: dict[str, Any] = {
        "connected": client is not None,
        "error": None,
        "today": today,
        "projects": [],
        "groups": {name: [] for name in GROUPS},
        "focus": [],
        "focus_limit": FOCUS_LIMIT,
    }
    if client is None:
        board["error"] = "Vikunja is not connected yet"
        return board
    try:
        projects = client.projects()
        tasks = client.open_tasks()
    except VikunjaError as exc:
        board["error"] = str(exc)
        return board
    zone = ZoneInfo(timezone)
    titles = {project["id"]: project["title"] for project in projects}
    board["projects"] = [{"id": key, "title": value} for key, value in titles.items()]
    for task in tasks:
        view = task_view(task, zone=zone, projects=titles, public_url=public_url)
        board["groups"][_group(view["due_at"], today)].append(view)
    for name, items in board["groups"].items():
        if name == "no_date":
            items.sort(key=lambda item: (-item["priority"], item["id"]))
        else:
            items.sort(key=lambda item: (item["due_at"], -item["priority"], item["id"]))
    return board


def default_project_id(client: VikunjaClient, configured: int | None) -> int:
    """The configured project, else the user's "Inbox", else their first project."""
    if configured:
        return configured
    projects = client.projects()
    if not projects:
        raise VikunjaError("Vikunja has no project to add tasks to")
    inbox = next((p for p in projects if p["title"].strip().lower() == "inbox"), None)
    return (inbox or projects[0])["id"]


def task_fields(
    *, title: str, due_date: date | None, priority: int | None, timezone: str
) -> dict[str, Any]:
    fields: dict[str, Any] = {"title": title}
    if due_date is not None:
        fields["due_date"] = datetime.combine(
            due_date, END_OF_DAY, tzinfo=ZoneInfo(timezone)
        ).isoformat()
    if priority:
        fields["priority"] = priority
    return fields


def _task_url(public_url: str, task_id: int) -> str | None:
    return f"{public_url.rstrip('/')}/tasks/{task_id}" if public_url else None


def focus_rows(session: Session, user_id: str, day: date) -> list[TaskFocus]:
    return list(
        session.scalars(
            select(TaskFocus)
            .where(TaskFocus.user_id == user_id, TaskFocus.local_date == day)
            .order_by(TaskFocus.created_at, TaskFocus.task_id)
        )
    )


def _stored_local(value: datetime | None, zone: ZoneInfo) -> datetime | None:
    """Snapshots are saved in UTC; SQLite returns them without a zone."""
    if value is None:
        return None
    return (value if value.tzinfo else value.replace(tzinfo=UTC)).astimezone(zone)


def attach_focus(
    board: dict[str, Any], rows: list[TaskFocus], *, public_url: str, timezone: str
) -> None:
    """Mark focused tasks on the board and list the day's focus items.

    A focus item counts as done once Sol completed it, or once it is no longer open in Vikunja.
    When Vikunja is unreachable the snapshots still show, with only Sol's own completions.
    """
    open_ids = {task["id"] for items in board["groups"].values() for task in items}
    chosen = {row.task_id for row in rows}
    for items in board["groups"].values():
        for task in items:
            task["focused"] = task["id"] in chosen
    reachable = board["connected"] and board["error"] is None
    board["focus"] = [
        {
            "task_id": row.task_id,
            "title": row.title,
            "project_title": row.project_title,
            "due_at": _stored_local(row.due_at, ZoneInfo(timezone)),
            "done": row.completed_at is not None or (reachable and row.task_id not in open_ids),
            "url": _task_url(public_url, row.task_id),
        }
        for row in rows
    ]


def add_focus(
    session: Session,
    client: VikunjaClient,
    *,
    user_id: str,
    day: date,
    task_id: int,
    timezone: str,
) -> None:
    rows = focus_rows(session, user_id, day)
    if any(row.task_id == task_id for row in rows):
        return
    if len(rows) >= FOCUS_LIMIT:
        raise DomainError(409, f"Today already has {FOCUS_LIMIT} focus items; finish or remove one")
    task = next((item for item in client.open_tasks() if item["id"] == task_id), None)
    if task is None:
        raise DomainError(404, "that task is not open in Vikunja")
    titles = {project["id"]: project["title"] for project in client.projects()}
    session.add(
        TaskFocus(
            user_id=user_id,
            local_date=day,
            task_id=task_id,
            title=task["title"][:250],
            project_title=titles.get(task.get("project_id")),
            due_at=due.astimezone(UTC) if (due := _due(task, ZoneInfo(timezone))) else None,
        )
    )


def remove_focus(session: Session, *, user_id: str, day: date, task_id: int) -> None:
    for row in focus_rows(session, user_id, day):
        if row.task_id == task_id:
            session.delete(row)


def mark_focus_done(session: Session, *, user_id: str, day: date, task_id: int, done: bool) -> None:
    for row in focus_rows(session, user_id, day):
        if row.task_id == task_id:
            row.completed_at = system_now() if done else None


COMPLETED_PAGE = 25


def completed_page(
    client: VikunjaClient, *, page: int, timezone: str, public_url: str
) -> dict[str, Any]:
    """One page of finished tasks for the app's Completed history, newest first."""
    result = client.done_tasks(page=page, per_page=COMPLETED_PAGE)
    zone = ZoneInfo(timezone)
    titles = {project["id"]: project["title"] for project in client.projects()}
    items = []
    for task in result.get("items") or []:
        raw = task.get("done_at")
        done_at = (
            datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone(zone)
            if raw and raw != NO_DATE
            else None
        )
        items.append(
            {
                "id": task["id"],
                "title": task["title"],
                "project_title": titles.get(task.get("project_id")),
                "done_at": done_at,
                "url": _task_url(public_url, task["id"]),
            }
        )
    return {
        "page": page,
        "items": items,
        "total": int(result.get("total") or len(items)),
        "has_more": page < int(result.get("total_pages") or 1),
    }
