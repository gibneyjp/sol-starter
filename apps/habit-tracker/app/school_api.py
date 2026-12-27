"""User routes for school assignments read from the Canvas calendar feed.

``POST /school/check`` is what Home Assistant calls every 15 minutes: it re-reads the feed when the
last read is 15 minutes old (or ``force``), then hands back the reminders due now, marked sent.
"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Request

from app.clock import request_now
from app.dependencies import DbSession, current_owner
from app.schemas import SchoolStatusRead
from app.services import school
from app.services.vikunja import VikunjaError

router = APIRouter(prefix="/api/v1/school", tags=["school"])


def _now(request: Request) -> datetime:
    return request_now(request)


def _open_ids(client) -> set[int] | None:
    if client is None:
        return None
    try:
        return {task["id"] for task in client.open_tasks()}
    except VikunjaError:
        return None


def _status(session, state, *, user_id, now, open_ids, error=None) -> dict:
    return {
        "configured": True,
        "last_success_at": state.last_success_at,
        "error": error if error is not None else state.last_error,
        "upcoming": school.upcoming(session, open_ids, user_id=user_id, now=now),
    }


def _off() -> dict:
    return {
        "configured": False,
        "last_success_at": None,
        "error": None,
        "upcoming": [],
    }


@router.get("", response_model=SchoolStatusRead)
def school_status(request: Request, session: DbSession) -> dict:
    """Assignments due in the next two weeks and when the feed was last read."""
    settings = request.app.state.settings
    if not settings.canvas_feed_url.get_secret_value():
        return _off()
    user_id = current_owner(request)
    state = school.sync_state(session, user_id)
    session.commit()
    open_ids = _open_ids(request.app.state.vikunja_factory())
    return _status(session, state, user_id=user_id, now=_now(request), open_ids=open_ids)


def run_sync(app, *, user_id: str, now: datetime) -> dict[str, int]:
    """Read the feed and bring the School tasks in line, in a session of its own."""
    settings = app.state.settings
    client = app.state.vikunja_factory()
    fetch = getattr(app.state, "canvas_fetch", None) or school.fetch_feed
    with app.state.session_factory() as session:
        changes: dict[str, int] = {}
        try:
            feed = school.parse_feed(
                fetch(settings.canvas_feed_url.get_secret_value()), timezone=settings.timezone
            )
            changes = school.sync(
                session,
                client,
                feed,
                user_id=user_id,
                now=now,
                project_name=settings.school_project,
                fallback_project=settings.vikunja_default_project_id,
            )
            failed = changes.get("failed", 0)
            error = f"{failed} assignment(s) could not be saved to Vikunja" if failed else None
        except (school.FeedError, VikunjaError) as exc:
            session.rollback()
            error = str(exc)
        except Exception as exc:  # noqa: BLE001 - recorded, never raised into the request
            session.rollback()
            error = f"school sync failed ({type(exc).__name__})"
        if changes.get("skipped"):
            return changes  # Another sync held the lock; it records its own result.
        state = school.sync_state(session, user_id)
        school.record(state, now, error)
        session.commit()
        return changes


@router.post("/check", response_model=SchoolStatusRead)
def school_check(
    request: Request,
    session: DbSession,
    background: BackgroundTasks,
    force: bool = False,
    wait: bool = False,
) -> dict:
    """Claim the reminders due now and answer at once; the feed is read after the answer is sent
    (or before it, with ``wait``), so a slow Canvas never costs a reminder."""
    settings = request.app.state.settings
    if not settings.canvas_feed_url.get_secret_value():
        return _off()
    user_id = current_owner(request)
    now = _now(request)
    state = school.sync_state(session, user_id)
    session.commit()
    client = request.app.state.vikunja_factory()
    if client is None:
        return _status(
            session,
            state,
            user_id=user_id,
            now=now,
            open_ids=None,
            error="Vikunja is not connected yet",
        )
    changes: dict[str, int] = {}
    if force or school.due_for_sync(state, now):
        if wait:
            changes = run_sync(request.app, user_id=user_id, now=now)
            session.expire_all()
        else:
            background.add_task(run_sync, request.app, user_id=user_id, now=now)
    open_ids = _open_ids(client)
    reminders = (
        []
        if open_ids is None
        else school.claim_reminders(
            session, open_ids, user_id=user_id, now=now, timezone=settings.timezone
        )
    )
    session.commit()
    body = _status(session, state, user_id=user_id, now=now, open_ids=open_ids)
    if open_ids is None and body["error"] is None:
        body["error"] = "Vikunja is unreachable, so no reminders were sent"
    return {**body, "reminders": reminders, "changes": changes}
