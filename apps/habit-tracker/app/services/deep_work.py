"""Deep work sessions and how they score.

A session runs from a start (the Sol app or holding a smart knob) to a stop, and then the user
reflects on it: focus and productivity from 1 to 5, whether the intention set at the start was
met, and what got done. A day's deep work score is half time and half quality:

- time: counted minutes against the day's target. Reaching the target earns ``TARGET_CREDIT``
  (80%); the stretch (target plus ``deep_work_stretch_extra_minutes``) earns 100%. A session under
  ``MIN_SESSION_MINUTES`` adds nothing, and a session not reflected on yet adds half its minutes.
- quality: the minute-weighted mean of each counted session's quality, the mean of its focus,
  productivity, and intention credits. A session not reflected on scores ``UNREFLECTED_QUALITY``
  so skipping the reflection never beats an honest low rating.

A session can carry a checklist (``deep_work_items``). For such a session the
intention credit is the share of items checked, ``0.3 + 0.7 * checked / total``, instead of the
yes / partly / no answer, and ``intention_met`` is derived from the checks. A session without
items keeps the old rule, so no past grade moves. Items left unchecked at the reflection become
Vikunja tasks; those are created after the reflection is saved and retried on later reads (only
the API holds the Vikunja token), so Vikunja being down never blocks a reflection.

A session still open when its habit day closes is stopped at the rollover by Sol and marked
``not_stopped``; it counts nothing until the user sets the real end time, so forgetting to stop
never earns hours of credit.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import DeepWorkItem, DeepWorkSession
from app.schemas import DeepWorkItemRead, DeepWorkSessionRead, GradeItemRead
from app.services.actions import DomainError
from app.services.habit_day import due_instant, operational_date
from app.services.scheduler import as_utc

MIN_SESSION_MINUTES = 15
MAX_SESSION_MINUTES = 12 * 60
TARGET_CREDIT = 0.8
UNREFLECTED_TIME_SHARE = 0.5
UNREFLECTED_QUALITY = 0.5
RATING_CREDIT = {5: 1.0, 4: 0.85, 3: 0.70, 2: 0.50, 1: 0.25}
INTENTION_CREDIT = {"yes": 1.0, "partly": 0.7, "no": 0.3}
# An A needs at least this deep work score; otherwise the day is held just under an A.
A_GATE_SCORE = 90.0
A_CAP_SCORE = 89.9
# How far back the app is reminded about sessions waiting for a reflection.
REFLECTION_REMINDER_DAYS = 3
NOT_STOPPED = "not_stopped"
# Checklists.
MAX_ITEMS = 10
MAX_ITEM_CHARS = 120
MAX_INTENTION_CHARS = 300
ITEM_FLOOR_CREDIT = 0.3
# Vikunja tasks for unchecked items: tries per item, how long they are retried, and the gap
# between retries made on reads.
TASK_MAX_ATTEMPTS = 12
TASK_RETRY_DAYS = 3
TASK_RETRY_GAP = timedelta(minutes=10)
# Suggestions offered at the next start.
SUGGESTION_LIMIT = 6
SUGGESTION_DAYS = 30


@dataclass(frozen=True)
class Targets:
    target: int
    stretch: int


def targets_for(day: date, *, weekday_target: int, weekend_target: int, extra: int) -> Targets:
    target = weekend_target if day.weekday() >= 5 else weekday_target
    return Targets(target=target, stretch=target + extra)


def _minutes(started: datetime, ended: datetime) -> float:
    return max(0.0, (as_utc(ended) - as_utc(started)).total_seconds() / 60)


def session_minutes(row: DeepWorkSession, now: datetime) -> float:
    return _minutes(row.started_at, row.ended_at or now)


def needs_end_time(row: DeepWorkSession) -> bool:
    return row.end_source == NOT_STOPPED


def reflected(row: DeepWorkSession) -> bool:
    return row.reflected_at is not None


def counted_minutes(row: DeepWorkSession, now: datetime) -> float:
    if needs_end_time(row):
        return 0.0
    minutes = session_minutes(row, now)
    if minutes < MIN_SESSION_MINUTES:
        return 0.0
    return minutes if reflected(row) else minutes * UNREFLECTED_TIME_SHARE


def row_items(row) -> list:
    # Scoring stand-ins in tests have no ``items``; a real row always does.
    return list(getattr(row, "items", None) or [])


def checked_share(items) -> float:
    return sum(1 for item in items if item.done_at is not None) / len(items)


def met_from_items(items) -> str:
    done = sum(1 for item in items if item.done_at is not None)
    if done == len(items):
        return "yes"
    return "no" if done == 0 else "partly"


def intention_credit(row) -> float | None:
    """The intention part of a reflected session's quality; None until it is reflected on.

    With a checklist it is the share checked (all = 1.0, none = 0.3); without one it is the
    stored yes / partly / no, exactly as before checklists existed.
    """
    if not reflected(row):
        return None
    items = row_items(row)
    if items:
        return ITEM_FLOOR_CREDIT + (1 - ITEM_FLOOR_CREDIT) * checked_share(items)
    return INTENTION_CREDIT[row.intention_met]


def session_quality(row: DeepWorkSession) -> float:
    if not reflected(row):
        return UNREFLECTED_QUALITY
    return (
        RATING_CREDIT[row.focus_rating]
        + RATING_CREDIT[row.productivity_rating]
        + intention_credit(row)
    ) / 3


def time_credit(minutes: float, targets: Targets) -> float:
    if minutes <= 0:
        return 0.0
    if minutes >= targets.stretch:
        return 1.0
    if minutes <= targets.target:
        return TARGET_CREDIT * minutes / targets.target
    span = targets.stretch - targets.target
    return TARGET_CREDIT + (1 - TARGET_CREDIT) * (minutes - targets.target) / span


def format_minutes(minutes: float) -> str:
    whole = int(round(minutes))
    hours, rest = divmod(whole, 60)
    if hours and rest:
        return f"{hours}h {rest:02d}m"
    if hours:
        return f"{hours}h"
    return f"{rest} min"


@dataclass
class DayScore:
    targets: Targets
    minutes: float
    counted: float
    time_credit: float
    quality: float | None
    # 0-100, or None while the current day is still short of its target (not counted yet).
    score: float | None
    items: list[GradeItemRead] = field(default_factory=list)


def score_day(
    rows: list[DeepWorkSession], targets: Targets, *, now: datetime, is_current_day: bool
) -> DayScore:
    """Score one habit day's sessions, with one grade item per session plus a time item."""
    if not is_current_day:
        # A past day's session still open was never stopped; it counts nothing (close_stale
        # normally marks it first, this keeps a read without that step honest too).
        stale = [row for row in rows if row.ended_at is None]
        rows = [row for row in rows if row.ended_at is not None]
    else:
        stale = []
    minutes = sum(session_minutes(row, now) for row in rows if not needs_end_time(row))
    counted = sum(counted_minutes(row, now) for row in rows)
    credit = time_credit(counted, targets)
    weighted = [(counted_minutes(row, now), session_quality(row)) for row in rows]
    weight = sum(share for share, _ in weighted)
    quality = sum(share * value for share, value in weighted) / weight if weight else None
    items = [_session_item(row, now) for row in rows] + [
        GradeItemRead(
            name=session_name(row),
            outcome="not_stopped",
            credit=None,
            detail="Never stopped; set when it ended to count it",
        )
        for row in stale
    ]
    goal = f"target {format_minutes(targets.target)}, A needs {format_minutes(targets.stretch)}"
    if is_current_day and counted < targets.target:
        score = None
        detail = (
            f"{format_minutes(counted)} counted so far ({goal}), not counted yet"
            if counted
            else f"None yet ({goal}), not counted yet"
        )
        items.insert(0, GradeItemRead(name="Time", outcome="open", credit=None, detail=detail))
    else:
        score = round(50 * credit + 50 * (quality or 0.0), 1)
        if counted:
            detail = f"{format_minutes(counted)} counted ({goal})"
            outcome = "completed" if counted >= targets.target else "partial"
        else:
            detail = f"No deep work ({goal})"
            outcome = "none"
        items.insert(
            0, GradeItemRead(name="Time", outcome=outcome, credit=round(credit, 4), detail=detail)
        )
    return DayScore(
        targets=targets,
        minutes=minutes,
        counted=counted,
        time_credit=credit,
        quality=quality,
        score=score,
        items=items,
    )


def session_name(row) -> str:
    """A short name for a session: its first item and how many more, else its intention."""
    items = row_items(row)
    if items:
        more = len(items) - 1
        return items[0].text + (f" +{more} more" if more else "")
    return row.intention or "Deep work"


def _session_item(row: DeepWorkSession, now: datetime) -> GradeItemRead:
    name = session_name(row)
    length = format_minutes(session_minutes(row, now))
    if needs_end_time(row):
        return GradeItemRead(
            name=name,
            outcome="not_stopped",
            credit=None,
            detail="Never stopped; set when it ended to count it",
        )
    if row.ended_at is None:
        return GradeItemRead(
            name=name, outcome="running", credit=None, detail=f"Running, {length} so far"
        )
    if session_minutes(row, now) < MIN_SESSION_MINUTES:
        return GradeItemRead(
            name=name,
            outcome="too_short",
            credit=None,
            detail=f"{length}, under {MIN_SESSION_MINUTES} min so not counted",
        )
    if not reflected(row):
        return GradeItemRead(
            name=name,
            outcome="unreflected",
            credit=UNREFLECTED_QUALITY,
            detail=f"{length}, no reflection yet: half the time counts",
        )
    items = row_items(row)
    if items:
        done = sum(1 for item in items if item.done_at is not None)
        intention = f"{done} of {len(items)} done"
    else:
        intention = f"intention met: {row.intention_met}"
    return GradeItemRead(
        name=name,
        outcome="reflected",
        credit=round(session_quality(row), 4),
        detail=(
            f"{length}, focus {row.focus_rating}/5, productivity {row.productivity_rating}/5, "
            f"{intention}"
        ),
    )


# --- Persistence --------------------------------------------------------------------------


def sessions_between(
    session: Session, user_id: str, start: date, end: date
) -> dict[date, list[DeepWorkSession]]:
    result: dict[date, list[DeepWorkSession]] = {}
    for row in session.scalars(
        select(DeepWorkSession)
        .where(
            DeepWorkSession.user_id == user_id,
            DeepWorkSession.local_date >= start,
            DeepWorkSession.local_date <= end,
        )
        .order_by(DeepWorkSession.started_at)
    ):
        result.setdefault(row.local_date, []).append(row)
    return result


def open_session(session: Session, user_id: str) -> DeepWorkSession | None:
    return session.scalar(
        select(DeepWorkSession).where(
            DeepWorkSession.user_id == user_id, DeepWorkSession.ended_at.is_(None)
        )
    )


def close_stale(
    session: Session, user_id: str, *, today: date, timezone: str, rollover
) -> DeepWorkSession | None:
    """Stop a session left running past its habit day at that day's rollover, marked not_stopped."""
    row = open_session(session, user_id)
    if row is None or row.local_date >= today:
        return None
    closes = due_instant(row.local_date, timezone=timezone, rollover_time=rollover)
    row.ended_at = max(closes, as_utc(row.started_at) + timedelta(minutes=1))
    row.end_source = NOT_STOPPED
    session.flush()
    return row


def load(session: Session, user_id: str, session_id: uuid.UUID) -> DeepWorkSession:
    row = session.get(DeepWorkSession, session_id)
    if row is None or row.user_id != user_id:
        raise DomainError(404, "deep work session not found")
    return row


def start(
    session: Session,
    user_id: str,
    *,
    intention: str | None,
    source: str,
    now: datetime,
    today: date,
    items: list[dict] | None = None,
) -> tuple[DeepWorkSession, bool]:
    """Start a session, or hand back the one already running (a double knob hold is harmless).

    A running session takes the new intention or checklist only when it has none yet.
    """
    running = open_session(session, user_id)
    if running is not None:
        if items and not running.items and not running.intention:
            set_items(session, running, items, now=now)
        elif intention and not running.intention:
            running.intention = intention
        return running, False
    row = DeepWorkSession(
        user_id=user_id,
        local_date=today,
        started_at=now,
        intention=intention or None,
        start_source=source,
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
            if items:
                # Inside the savepoint, so a lost race never leaves items on the losing row.
                set_items(session, row, items, now=now)
    except IntegrityError:
        # Two starts at once (uq_deep_work_one_open): hand back the one that won.
        running = open_session(session, user_id)
        if running is None:
            raise
        return running, False
    return row, True


def stop(
    session: Session, user_id: str, *, source: str, now: datetime
) -> tuple[DeepWorkSession | None, bool]:
    row = open_session(session, user_id)
    if row is None:
        return None, False
    row.ended_at = max(as_utc(now), as_utc(row.started_at) + timedelta(seconds=1))
    row.end_source = source
    session.flush()
    return row, True


def reflect(
    row: DeepWorkSession,
    *,
    focus: int,
    productivity: int,
    intention_met: str | None,
    accomplished: str | None,
    now: datetime,
    checked: list[uuid.UUID] | None = None,
) -> None:
    """Save or replace the reflection. With a checklist, ``checked`` (item ids) sets the ticks
    and ``intention_met`` is derived from them; without one, ``intention_met`` is required."""
    if row.ended_at is None:
        raise DomainError(409, "stop the session before reflecting on it")
    items = row_items(row)
    if items:
        if checked is not None:
            known = {item.id for item in items}
            unknown = set(checked) - known
            if unknown:
                raise DomainError(422, "a checked item is not on this session's list")
            for item in items:
                _tick(item, item.id in set(checked), now)
        intention_met = met_from_items(items)
    elif intention_met is None:
        raise DomainError(422, "say whether you finished what you set out to do")
    elif checked:
        raise DomainError(422, "this session has no checklist")
    row.focus_rating = focus
    row.productivity_rating = productivity
    row.intention_met = intention_met
    row.accomplished = accomplished or None
    row.reflected_at = now
    plan_tasks(row)


def _check_window(
    session: Session,
    user_id: str,
    started: datetime,
    ended: datetime | None,
    *,
    now: datetime,
    ignore: uuid.UUID | None = None,
) -> None:
    started = as_utc(started)
    if started > as_utc(now) + timedelta(minutes=1):
        raise DomainError(422, "a session cannot start in the future")
    if ended is not None:
        ended = as_utc(ended)
        if ended <= started:
            raise DomainError(422, "a session must end after it starts")
        if ended > as_utc(now) + timedelta(minutes=1):
            raise DomainError(422, "a session cannot end in the future")
        if _minutes(started, ended) > MAX_SESSION_MINUTES:
            raise DomainError(422, "a session can be at most 12 hours")
    finish = ended or as_utc(now)
    for other in session.scalars(
        select(DeepWorkSession).where(
            DeepWorkSession.user_id == user_id,
            DeepWorkSession.started_at < finish,
        )
    ):
        if other.id == ignore:
            continue
        other_end = as_utc(other.ended_at) if other.ended_at else as_utc(now)
        if other_end > started:
            raise DomainError(409, "that time overlaps another deep work session")


def log(
    session: Session,
    user_id: str,
    *,
    started_at: datetime,
    ended_at: datetime,
    intention: str | None,
    source: str,
    now: datetime,
    timezone: str,
    rollover,
    items: list[dict] | None = None,
) -> DeepWorkSession:
    _check_window(session, user_id, started_at, ended_at, now=now)
    row = DeepWorkSession(
        user_id=user_id,
        local_date=operational_date(started_at, timezone=timezone, rollover_time=rollover),
        started_at=started_at,
        ended_at=ended_at,
        intention=intention or None,
        start_source=source,
        end_source=source,
    )
    session.add(row)
    session.flush()
    if items:
        set_items(session, row, items, now=now)
    return row


def update(
    session: Session,
    row: DeepWorkSession,
    changes: dict,
    *,
    now: datetime,
    timezone: str,
    rollover,
) -> None:
    started = changes.get("started_at", row.started_at)
    ended = changes.get("ended_at", row.ended_at)
    if "started_at" in changes or "ended_at" in changes:
        _check_window(session, row.user_id, started, ended, now=now, ignore=row.id)
        row.started_at = started
        row.local_date = operational_date(started, timezone=timezone, rollover_time=rollover)
        if "ended_at" in changes and changes["ended_at"] is not None:
            if row.ended_at is None or needs_end_time(row):
                row.end_source = "edited"
            row.ended_at = ended
    if changes.get("items") is not None:
        set_items(session, row, changes["items"], now=now)
    elif "intention" in changes:
        if row_items(row):
            raise DomainError(422, "this session has a checklist: change its items instead")
        row.intention = changes["intention"] or None
    session.flush()


def needs_reflection(
    session: Session, user_id: str, *, today: date, now: datetime
) -> list[DeepWorkSession]:
    rows = session.scalars(
        select(DeepWorkSession)
        .where(
            DeepWorkSession.user_id == user_id,
            DeepWorkSession.local_date >= today - timedelta(days=REFLECTION_REMINDER_DAYS),
            DeepWorkSession.ended_at.is_not(None),
            DeepWorkSession.reflected_at.is_(None),
        )
        .order_by(DeepWorkSession.started_at.desc())
    )
    return [
        row
        for row in rows
        if not needs_end_time(row) and session_minutes(row, now) >= MIN_SESSION_MINUTES
    ]


def view(row: DeepWorkSession, now: datetime) -> DeepWorkSessionRead:
    return DeepWorkSessionRead(
        id=row.id,
        local_date=row.local_date,
        started_at=row.started_at,
        ended_at=row.ended_at,
        running=row.ended_at is None,
        minutes=int(session_minutes(row, now)),
        counted_minutes=round(counted_minutes(row, now), 1),
        intention=row.intention,
        start_source=row.start_source,
        end_source=row.end_source,
        focus_rating=row.focus_rating,
        productivity_rating=row.productivity_rating,
        intention_met=row.intention_met,
        accomplished=row.accomplished,
        reflected=reflected(row),
        needs_end_time=needs_end_time(row),
        items=[item_view(item) for item in row_items(row)],
        intention_credit=(None if (credit := intention_credit(row)) is None else round(credit, 4)),
    )


def item_view(item: DeepWorkItem) -> DeepWorkItemRead:
    return DeepWorkItemRead(
        id=item.id,
        position=item.position,
        text=item.text,
        done=item.done_at is not None,
        done_at=item.done_at,
        source_task_id=item.source_task_id,
        task_id=item.task_id,
        task_state=item.task_state,
    )


# --- Checklists ------------------------------------------------------------------------------


def clean_item_text(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()[:MAX_ITEM_CHARS].strip()


def joined_intention(texts: list[str]) -> str | None:
    """Items joined with ", ", cut at an item boundary to fit the 300-character intention."""
    joined = ""
    for text in texts:
        candidate = f"{joined}, {text}" if joined else text
        if len(candidate) > MAX_INTENTION_CHARS:
            if not joined:
                joined = text[:MAX_INTENTION_CHARS]
            break
        joined = candidate
    return joined or None


def _tick(item: DeepWorkItem, done: bool, now: datetime) -> None:
    if done and item.done_at is None:
        item.done_at = now
    elif not done:
        item.done_at = None


def set_items(session: Session, row: DeepWorkSession, items: list[dict], *, now: datetime) -> None:
    """Replace a session's checklist. An item sent with its ``id`` keeps its Vikunja links.

    Each entry: ``text``, optional ``id``, ``source_task_id`` and ``done``. Blank texts are
    dropped; at most ``MAX_ITEMS``. The session's intention is rewritten from the list.
    """
    cleaned = []
    for entry in items:
        text = clean_item_text(entry.get("text") or "")
        if text:
            cleaned.append({**entry, "text": text})
    if len(cleaned) > MAX_ITEMS:
        raise DomainError(422, f"a session can have at most {MAX_ITEMS} items")
    existing = {item.id: item for item in row_items(row)}
    kept: list[DeepWorkItem] = []
    for position, entry in enumerate(cleaned):
        item_id = entry.get("id")
        if item_id is not None and item_id not in existing:
            raise DomainError(422, "an item is not on this session's list")
        item = existing.pop(item_id) if item_id is not None else None
        if item is None:
            item = DeepWorkItem(
                user_id=row.user_id,
                source_task_id=entry.get("source_task_id"),
                task_attempts=0,
            )
        item.position = position
        item.text = entry["text"]
        if "done" in entry and entry["done"] is not None:
            _tick(item, bool(entry["done"]), now)
        kept.append(item)
    row.items = kept
    row.intention = joined_intention([item.text for item in kept])
    if reflected(row):
        if kept:
            row.intention_met = met_from_items(kept)
        plan_tasks(row)
    session.flush()


def plan_tasks(row: DeepWorkSession) -> None:
    """Mark which items need Vikunja work, once the session is reflected on.

    Unchecked and new: a task is to be created. Unchecked and carried from a task: that task is
    reused. Checked with a task: the task is to be marked done. ``pending`` items are acted on
    by ``sync_tasks``, right after the change and again on later deep work reads.
    """
    if not reflected(row):
        return
    for item in row_items(row):
        task = item.task_id or item.source_task_id
        if item.done_at is None:
            if task is not None:
                item.task_id = task
                if item.task_state != "done_sent":
                    item.task_state = "created"
            elif item.task_state != "failed":
                item.task_state = "pending"
        elif task is not None and item.task_state != "done_sent":
            item.task_id = task
            item.task_state = "pending"
        elif task is None and item.task_state == "pending":
            # Checked before its task was ever made: nothing to send.
            item.task_state = None


def task_description(row: DeepWorkSession) -> str:
    day = row.local_date
    return f"From deep work on {day.strftime('%a')} {day.day} {day.strftime('%b')}"


def sync_tasks(
    session: Session,
    user_id: str,
    *,
    client,
    project: Callable[[], int],
    now: datetime,
    limit: int = 20,
    session_id: uuid.UUID | None = None,
    tried_before: datetime | None = None,
) -> dict[str, int]:
    """Create or finish the Vikunja tasks for pending items. Never raises for Vikunja errors.

    ``project`` resolves the project to add to (the Inbox) only when a task is created. An item
    that keeps failing is marked ``failed`` after ``TASK_MAX_ATTEMPTS`` tries or
    ``TASK_RETRY_DAYS`` days, and the app offers to retry it. ``tried_before`` skips items
    tried more recently (``updated_at`` is set to ``now`` on each failed try).
    """
    from app.services.vikunja import VikunjaError, VikunjaNotFound

    query = (
        select(DeepWorkItem)
        .where(DeepWorkItem.user_id == user_id, DeepWorkItem.task_state == "pending")
        .order_by(DeepWorkItem.created_at)
        .limit(limit)
    )
    if session_id is not None:
        query = query.where(DeepWorkItem.session_id == session_id)
    if tried_before is not None:
        query = query.where(DeepWorkItem.updated_at <= tried_before)
    counts = {"created": 0, "done": 0, "failed": 0, "waiting": 0}
    project_id: int | None = None
    for item in session.scalars(query):
        try:
            if item.done_at is None:
                if item.task_id is None:
                    if project_id is None:
                        project_id = project()
                    made = client.create_task(
                        project_id,
                        {
                            "title": item.text,
                            "description": task_description(item.session),
                        },
                    )
                    item.task_id = int(made["id"])
                item.task_state = "created"
                counts["created"] += 1
            else:
                try:
                    client.set_done(item.task_id, True)
                except VikunjaNotFound:
                    pass  # deleted in Vikunja: nothing left to finish
                item.task_state = "done_sent"
                counts["done"] += 1
        except VikunjaError:
            item.task_attempts = (item.task_attempts or 0) + 1
            item.updated_at = now
            since = item.session.reflected_at or now
            age = as_utc(now) - as_utc(since)
            if item.task_attempts >= TASK_MAX_ATTEMPTS or age > timedelta(days=TASK_RETRY_DAYS):
                item.task_state = "failed"
                counts["failed"] += 1
            else:
                counts["waiting"] += 1
            # One failure means Vikunja is down or refusing; try the rest later.
            break
        finally:
            session.flush()
    return counts


def has_pending(session: Session, user_id: str, *, tried_before: datetime) -> bool:
    return (
        session.scalar(
            select(DeepWorkItem.id)
            .where(
                DeepWorkItem.user_id == user_id,
                DeepWorkItem.task_state == "pending",
                DeepWorkItem.updated_at <= tried_before,
            )
            .limit(1)
        )
        is not None
    )


def retry_failed(session: Session, row: DeepWorkSession) -> int:
    """Put a session's failed items back in the queue (the app's Retry)."""
    count = 0
    for item in row_items(row):
        if item.task_state == "failed":
            item.task_state = "pending"
            item.task_attempts = 0
            count += 1
    session.flush()
    return count


def suggestions(
    session: Session, user_id: str, *, today: date, open_task_ids: set[int] | None
) -> list[dict]:
    """Unchecked items from recent sessions whose Vikunja task is still open, newest first.

    ``open_task_ids`` None means Vikunja could not be read: items are offered without that
    check. Items still waiting for their task are offered too (without a task id).
    """
    rows = session.scalars(
        select(DeepWorkItem)
        .join(DeepWorkSession, DeepWorkItem.session_id == DeepWorkSession.id)
        .where(
            DeepWorkItem.user_id == user_id,
            DeepWorkItem.done_at.is_(None),
            DeepWorkSession.reflected_at.is_not(None),
            DeepWorkSession.local_date >= today - timedelta(days=SUGGESTION_DAYS),
        )
        .order_by(DeepWorkSession.started_at.desc(), DeepWorkItem.position)
    )
    seen_text: set[str] = set()
    seen_task: set[int] = set()
    result: list[dict] = []
    for item in rows:
        if item.task_state == "done_sent":
            continue
        task = item.task_id
        if task is not None and open_task_ids is not None and task not in open_task_ids:
            continue
        key = item.text.casefold()
        if key in seen_text or (task is not None and task in seen_task):
            continue
        seen_text.add(key)
        if task is not None:
            seen_task.add(task)
        result.append({"text": item.text, "task_id": task, "from_day": item.session.local_date})
        if len(result) >= SUGGESTION_LIMIT:
            break
    return result
