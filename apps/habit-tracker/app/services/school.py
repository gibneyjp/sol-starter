"""School assignments from the user's Canvas calendar feed.

Each assignment in the feed becomes one Vikunja task in the School project, matched by its Canvas
id so a re-read never adds it twice. A changed due date or title moves the task. A task the user
deleted is never added again. The feed has no submission status, so the user checks assignments
off in Sol; a checked-off task gets no more reminders.

Reminders: one two days ahead (10:00 local) and one on the day (09:00, or 19:00 the evening
before when it is due before 11:00). None are sent between 22:00 and 08:00; they wait for the
morning check.
"""

from __future__ import annotations

import logging
import re
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import SchoolAssignment, SchoolSync
from app.services.tasks import END_OF_DAY, default_project_id
from app.services.vikunja import VikunjaClient, VikunjaError, VikunjaNotFound

log = logging.getLogger(__name__)

FEED_MAX_BYTES = 5 * 1024 * 1024
SYNC_EVERY = timedelta(minutes=15)
UPCOMING_DAYS = 14
EARLY_DAYS = 2
EARLY_AT = time(10, 0)
DUE_DAY_AT = time(9, 0)
DUE_EVENING_BEFORE_AT = time(19, 0)
EARLY_MORNING_DUE = time(11, 0)
QUIET_FROM = time(22, 0)
QUIET_UNTIL = time(8, 0)


class FeedError(Exception):
    """The Canvas feed could not be read."""


@dataclass(frozen=True)
class FeedAssignment:
    uid: str
    title: str
    course: str | None
    due_at: datetime
    url: str | None


def fetch_feed(url: str, *, timeout: float = 20) -> str:
    """Read the feed. Error messages never include the address, which works like a password."""
    url = url.strip()
    if not url.startswith("https://") or any(c.isspace() for c in url):
        raise FeedError("the Canvas feed address is not a valid https:// link")
    request = urllib.request.Request(url, headers={"User-Agent": "Sol/1.0 (calendar feed)"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read(FEED_MAX_BYTES + 1)
    except urllib.error.HTTPError as exc:
        raise FeedError(f"Canvas returned {exc.code}") from None
    except urllib.error.URLError as exc:
        reason = exc.reason if isinstance(exc.reason, str) else type(exc.reason).__name__
        raise FeedError(f"Canvas is unreachable ({reason})") from None
    except TimeoutError:
        raise FeedError("Canvas did not answer in time") from None
    except Exception as exc:  # noqa: BLE001 - never echo the exception text (it may hold the URL)
        raise FeedError(f"Canvas could not be read ({type(exc).__name__})") from None
    if len(body) > FEED_MAX_BYTES:
        raise FeedError("the Canvas feed is larger than 5 MB")
    return body.decode("utf-8", errors="replace")


def _unescape(value: str) -> str:
    return re.sub(r"\\([\;,nN])", lambda m: "\n" if m.group(1) in "nN" else m.group(1), value)


def _when(value: str, params: dict[str, str], zone: ZoneInfo) -> datetime | None:
    value = value.strip()
    try:
        if params.get("VALUE") == "DATE" or re.fullmatch(r"\d{8}", value):
            day = datetime.strptime(value[:8], "%Y%m%d").date()
            return datetime.combine(day, END_OF_DAY, tzinfo=zone)
        if value.endswith("Z"):
            return datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC)
        local = datetime.strptime(value, "%Y%m%dT%H%M%S")
        tz = params.get("TZID", "").strip('"')
        return local.replace(tzinfo=ZoneInfo(tz) if tz else zone)
    except (ValueError, KeyError):
        return None


def parse_feed(text: str, *, timezone: str) -> list[FeedAssignment]:
    """Assignments in a Canvas iCalendar feed. Plain calendar events are left out."""
    zone = ZoneInfo(timezone)
    lines: list[str] = []
    for raw in text.replace("\r\n", "\n").split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        else:
            lines.append(raw)
    found: list[FeedAssignment] = []
    event: dict[str, tuple[str, dict[str, str]]] | None = None
    for line in lines:
        if line == "BEGIN:VEVENT":
            event = {}
            continue
        if line == "END:VEVENT":
            if event is not None:
                item = _assignment(event, zone)
                if item is not None:
                    found.append(item)
            event = None
            continue
        if event is None or ":" not in line:
            continue
        head, value = line.split(":", 1)
        name, *raw_params = head.split(";")
        params = dict(p.split("=", 1) for p in raw_params if "=" in p)
        event.setdefault(name.upper(), (value, params))
    # One entry per assignment; a later copy (an override after the base event) wins.
    return list({item.uid: item for item in found}.values())


def _assignment(event: dict[str, tuple[str, dict[str, str]]], zone: ZoneInfo):
    uid = event.get("UID", ("", {}))[0].strip()
    if not uid.startswith("event-assignment-"):
        return None
    start = event.get("DTSTART") or event.get("DUE")
    due = _when(*start, zone) if start else None
    if due is None:
        return None
    summary = _unescape(event.get("SUMMARY", ("", {}))[0]).strip()
    course = None
    match = re.fullmatch(r"(.*?)\s*\[([^\[\]]+)\]", summary)
    if match:
        summary, course = match.group(1).strip(), match.group(2).strip()[:120]
    url = event.get("URL", ("", {}))[0].strip() or None
    # An extension or section date arrives as event-assignment-override-<id>, a different UID for
    # the same assignment; the assignment id in the URL keeps it one task.
    found = re.search(r"/assignments/(\d+)", url or "")
    key = f"assignment-{found.group(1)}" if found else uid
    return FeedAssignment(
        uid=key[:200],
        title=(summary or "Untitled assignment")[:200],
        course=course,
        due_at=due.astimezone(UTC),
        url=url[:500] if url and url.startswith("https://") else None,
    )


def task_title(title: str, course: str | None) -> str:
    return f"{title} ({course})" if course else title


def _school_project(client: VikunjaClient, name: str, fallback: int | None) -> int:
    for project in client.projects():
        if project["title"].strip().casefold() == name.strip().casefold():
            return project["id"]
    return default_project_id(client, fallback)


def sync_state(session: Session, user_id: str) -> SchoolSync:
    state = session.get(SchoolSync, user_id)
    if state is None:
        state = SchoolSync(user_id=user_id)
        session.add(state)
        session.flush()
    return state


def sync(
    session: Session,
    client: VikunjaClient,
    feed: list[FeedAssignment],
    *,
    user_id: str,
    now: datetime,
    project_name: str,
    fallback_project: int | None,
) -> dict[str, int]:
    """Bring the School tasks in line with the feed. Returns counts of what changed.

    A Vikunja failure on one assignment is counted in ``failed`` and the rest carry on, so tasks
    already added are always recorded and never added twice.
    """
    counts = {"added": 0, "moved": 0, "dropped": 0, "failed": 0, "skipped": 0}
    with _sync_lock(session) as acquired:
        if not acquired:
            counts["skipped"] = 1  # Another sync is running right now.
            return counts
        return _sync(
            session,
            client,
            feed,
            counts,
            user_id=user_id,
            now=now,
            project_name=project_name,
            fallback_project=fallback_project,
        )


SYNC_LOCK = (1397705800, 1396919119)


@contextmanager
def _sync_lock(session: Session) -> Iterator[bool]:
    """Hold the school-sync advisory lock on one dedicated connection for the whole sync.

    ``_sync`` commits after each new task (the Vikunja task already exists), and each commit
    hands the session's connection back to the pool. A session-level lock taken on the session
    would then be unlocked on whichever connection the session has next, which fails ("you don't
    own a lock") and leaves the lock held on the first one, so later syncs were skipped. Taking
    and releasing it on a connection of its own avoids that. If the unlock itself fails, that
    connection is discarded, which ends its database session and with it the lock. SQLite has no
    advisory locks and serialises writers anyway.
    """
    bind = session.get_bind()
    if bind.dialect.name != "postgresql":
        yield True
        return
    engine = bind.engine if hasattr(bind, "engine") else bind
    with engine.connect() as connection:
        acquired = bool(
            connection.scalar(
                text("SELECT pg_try_advisory_lock(:a, :b)"), {"a": SYNC_LOCK[0], "b": SYNC_LOCK[1]}
            )
        )
        connection.commit()
        original: BaseException | None = None
        try:
            yield acquired
        except BaseException as exc:
            original = exc
            raise
        finally:
            if acquired:
                try:
                    _unlock(connection)
                except Exception as unlock_error:
                    # Never return a connection holding the lock: discarding it ends its session.
                    connection.invalidate()
                    if original is None:
                        raise
                    # The sync's own failure is the one that matters; it keeps propagating.
                    log.warning(
                        "school sync lock release failed (%s) after the sync failed: %s: %s",
                        unlock_error,
                        type(original).__name__,
                        original,
                    )


def _unlock(connection) -> None:
    connection.scalar(
        text("SELECT pg_advisory_unlock(:a, :b)"), {"a": SYNC_LOCK[0], "b": SYNC_LOCK[1]}
    )
    connection.commit()


def _sync(
    session: Session,
    client: VikunjaClient,
    feed: list[FeedAssignment],
    counts: dict[str, int],
    *,
    user_id: str,
    now: datetime,
    project_name: str,
    fallback_project: int | None,
) -> dict[str, int]:
    rows = {
        row.canvas_uid: row
        for row in session.scalars(
            select(SchoolAssignment).where(SchoolAssignment.user_id == user_id)
        )
    }
    project_id: int | None = None
    seen: set[str] = set()
    for item in feed:
        seen.add(item.uid)
        row = rows.get(item.uid)
        if row is None:
            if item.due_at <= now:
                continue  # Past work stays out; the feed keeps 30 days of it.
            try:
                if project_id is None:
                    project_id = _school_project(client, project_name, fallback_project)
                task = client.create_task(
                    project_id,
                    {
                        "title": task_title(item.title, item.course),
                        "due_date": item.due_at.isoformat(),
                    },
                )
            except VikunjaError:
                counts["failed"] += 1
                continue
            row = SchoolAssignment(
                user_id=user_id,
                canvas_uid=item.uid,
                title=item.title,
                course=item.course,
                due_at=item.due_at,
                url=item.url,
                vikunja_task_id=task["id"],
                state="active",
            )
            session.add(row)
            # Saved at once: the Vikunja task exists now, so a later failure must not lose it.
            session.commit()
            rows[item.uid] = row
            counts["added"] += 1
            continue
        if row.state == "removed":
            continue
        changed = (
            _utc(row.due_at) != item.due_at or row.title != item.title or row.course != item.course
        )
        if row.state == "dropped":
            row.state = "active"
        if changed:
            if _utc(row.due_at) != item.due_at:
                # A new due date deserves new reminders.
                row.reminded_early_at = None
                row.reminded_due_at = None
            row.title, row.course, row.due_at, row.url = (
                item.title,
                item.course,
                item.due_at,
                item.url,
            )
            if row.vikunja_task_id is not None:
                try:
                    client.update_task(
                        row.vikunja_task_id,
                        {
                            "title": task_title(item.title, item.course),
                            "due_date": item.due_at.isoformat(),
                        },
                    )
                except VikunjaNotFound:
                    row.state = "removed"
                    continue
                except VikunjaError:
                    counts["failed"] += 1
                    session.expire(row)  # Try again on the next read.
                    continue
            counts["moved"] += 1
    for uid, row in rows.items():
        if uid not in seen and row.state == "active" and _utc(row.due_at) > now:
            row.state = "dropped"
            counts["dropped"] += 1
    return counts


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _quiet(local: datetime) -> bool:
    return local.time() >= QUIET_FROM or local.time() < QUIET_UNTIL


def reminder_times(due_at: datetime, zone: ZoneInfo) -> tuple[datetime, datetime]:
    """When the two-days-ahead and the due-day reminders become due, in UTC."""
    due = _utc(due_at).astimezone(zone)
    early = datetime.combine(due.date() - timedelta(days=EARLY_DAYS), EARLY_AT, tzinfo=zone)
    if due.time() >= EARLY_MORNING_DUE:
        on_day = datetime.combine(due.date(), DUE_DAY_AT, tzinfo=zone)
    else:
        on_day = datetime.combine(
            due.date() - timedelta(days=1), DUE_EVENING_BEFORE_AT, tzinfo=zone
        )
    return early.astimezone(UTC), on_day.astimezone(UTC)


def when_text(due_at: datetime, now: datetime, zone: ZoneInfo) -> str:
    due = _utc(due_at).astimezone(zone)
    today = _utc(now).astimezone(zone).date()
    clock = due.strftime("%I:%M %p").lstrip("0")
    if due.date() == today:
        day = "today"
    elif due.date() == today + timedelta(days=1):
        day = "tomorrow"
    elif due.date() < today + timedelta(days=7):
        day = due.strftime("%A")
    else:
        day = f"{due.strftime('%a %b')} {due.day}"
    return f"due {day} at {clock}"


def claim_reminders(
    session: Session,
    open_task_ids: set[int],
    *,
    user_id: str,
    now: datetime,
    timezone: str,
) -> list[dict[str, Any]]:
    """Reminders due now, marked as sent. Done or deleted tasks get none."""
    zone = ZoneInfo(timezone)
    now = _utc(now)
    if _quiet(now.astimezone(zone)):
        return []
    rows = session.scalars(
        select(SchoolAssignment)
        .where(
            SchoolAssignment.user_id == user_id,
            SchoolAssignment.state == "active",
            SchoolAssignment.due_at > now,
            SchoolAssignment.reminded_due_at.is_(None),
        )
        .order_by(SchoolAssignment.due_at)
    ).all()
    sent: list[dict[str, Any]] = []
    for row in rows:
        if row.vikunja_task_id not in open_task_ids:
            continue  # Checked off (or deleted) in Sol: nothing to remind about.
        early, on_day = reminder_times(row.due_at, zone)
        kind = None
        if now >= on_day:
            kind = "due"
            row.reminded_due_at = now
            row.reminded_early_at = row.reminded_early_at or now
        elif now >= early and row.reminded_early_at is None:
            kind = "early"
            row.reminded_early_at = now
        if kind is None:
            continue
        sent.append(
            {
                "kind": kind,
                "title": row.title,
                "course": row.course,
                "due_at": _utc(row.due_at),
                "url": row.url,
                "task_id": row.vikunja_task_id,
                "message": " · ".join(
                    part for part in (row.course, when_text(row.due_at, now, zone)) if part
                ),
            }
        )
    return sent


def upcoming(
    session: Session, open_task_ids: set[int] | None, *, user_id: str, now: datetime
) -> list[dict[str, Any]]:
    rows = session.scalars(
        select(SchoolAssignment)
        .where(
            SchoolAssignment.user_id == user_id,
            SchoolAssignment.state == "active",
            SchoolAssignment.due_at > _utc(now),
            SchoolAssignment.due_at <= _utc(now) + timedelta(days=UPCOMING_DAYS),
        )
        .order_by(SchoolAssignment.due_at)
    ).all()
    return [
        {
            "title": row.title,
            "course": row.course,
            "due_at": _utc(row.due_at),
            "url": row.url,
            "task_id": row.vikunja_task_id,
            "done": None if open_task_ids is None else row.vikunja_task_id not in open_task_ids,
        }
        for row in rows
    ]


def due_for_sync(state: SchoolSync, now: datetime) -> bool:
    last = state.last_attempt_at
    return last is None or _utc(now) - _utc(last) >= SYNC_EVERY


def record(state: SchoolSync, now: datetime, error: str | None) -> None:
    state.last_attempt_at = now
    if error is None:
        state.last_success_at = now
    state.last_error = None if error is None else error[:500]
