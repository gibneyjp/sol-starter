"""Voice Inbox proposals that add or finish Vikunja tasks.

- ``task``: a new task. Added to the Inbox as soon as the worker submits it, when it is confident
  enough; Undo deletes it from Vikunja again, or marks it done when the token cannot delete.
- ``task_completion``: the user said they finished an open task. Never applied on its own; the
  user confirms it, and Undo reopens it. A repeating task keeps its moved due date after Undo.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from app.services.actions import DomainError
from app.services.tasks import default_project_id, task_fields
from app.services.vikunja import VikunjaClient, VikunjaError, VikunjaForbidden, VikunjaNotFound

TASK_KINDS = {"task", "task_completion"}
CONFIRM_REASON = "confirm that you finished this task"


def _review(proposal: dict[str, Any], reason: str) -> dict[str, Any]:
    return {**proposal, "state": "needs_review", "state_reason": reason}


def _applied(proposal: dict[str, Any], ref: dict[str, Any]) -> dict[str, Any]:
    return {**proposal, "state": "applied", "state_reason": None, "applied_ref": ref}


def _require(client: VikunjaClient | None) -> VikunjaClient:
    if client is None:
        raise DomainError(503, "Vikunja is not connected yet")
    return client


def classify(
    proposal: dict[str, Any],
    client: VikunjaClient | None,
    *,
    enabled: bool,
    min_confidence: float,
    default_project: int | None,
    timezone: str,
) -> dict[str, Any]:
    """Auto-apply step for a freshly submitted task proposal."""
    if proposal["kind"] == "task_completion":
        return _review(proposal, CONFIRM_REASON)
    if not enabled:
        return _review(proposal, "auto-apply is turned off")
    if proposal["confidence"] < min_confidence:
        return _review(proposal, "the router was not confident enough")
    if client is None:
        return _review(proposal, "Vikunja is not connected yet")
    try:
        return create(proposal, client, default_project=default_project, timezone=timezone)
    except VikunjaError as exc:
        return _review(proposal, f"could not add it: {str(exc)[:200]}")


def create(
    proposal: dict[str, Any], client: VikunjaClient, *, default_project: int | None, timezone: str
) -> dict[str, Any]:
    project_id = default_project_id(client, default_project)
    due = proposal.get("due_date")
    task = client.create_task(
        project_id,
        task_fields(
            title=proposal["title"].strip(),
            due_date=None if due is None else _date(due),
            priority=None,
            timezone=timezone,
        ),
    )
    return _applied(proposal, {"task_id": task["id"], "project_id": project_id})


def _date(value: Any) -> date:
    return value if isinstance(value, date) else date.fromisoformat(str(value))


def apply(
    proposal: dict[str, Any],
    client: VikunjaClient | None,
    *,
    default_project: int | None,
    timezone: str,
) -> dict[str, Any]:
    """User-confirmed apply."""
    client = _require(client)
    try:
        if proposal["kind"] == "task":
            return create(proposal, client, default_project=default_project, timezone=timezone)
        client.set_done(proposal["task_id"], True)
    except VikunjaNotFound as exc:
        raise DomainError(404, "that task no longer exists in Vikunja") from exc
    except VikunjaError as exc:
        raise DomainError(502, str(exc)[:300]) from exc
    return _applied(proposal, {"task_id": proposal["task_id"]})


def undo(proposal: dict[str, Any], client: VikunjaClient | None) -> dict[str, Any]:
    client = _require(client)
    task_id = proposal["applied_ref"]["task_id"]
    reason = None
    try:
        if proposal["kind"] == "task":
            try:
                client.delete_task(task_id)
            except VikunjaForbidden:
                client.set_done(task_id, True)
                reason = "marked done in Vikunja; the token cannot delete tasks"
        else:
            client.set_done(task_id, False)
    except VikunjaNotFound:
        if proposal["kind"] != "task":
            raise DomainError(404, "that task no longer exists in Vikunja") from None
        # Already deleted in Vikunja: the undo has nothing left to do.
    except VikunjaError as exc:
        raise DomainError(502, str(exc)[:300]) from exc
    return {**proposal, "state": "undone", "state_reason": reason}
