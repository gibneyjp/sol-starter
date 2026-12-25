from __future__ import annotations

import base64
import binascii
import uuid
from collections.abc import Iterator
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.encoders import jsonable_encoder
from sqlalchemy import case, delete, func, select, text
from sqlalchemy.orm import Session, selectinload

from app import __version__
from app.clock import request_now
from app.models import (
    Habit,
    HabitEvent,
    HabitOccurrence,
    HabitSchedule,
    Identity,
    Reminder,
    RestDay,
    TaskFocus,
    TravelPeriod,
    VoiceInboxEntry,
)
from app.schemas import (
    AnalyticsRead,
    CompleteHabit,
    CorrectionCreate,
    EventRead,
    FoodDayRead,
    FoodReviewItem,
    FoodWeekRead,
    HabitCreate,
    HabitDayRead,
    HabitPatch,
    HabitRead,
    HabitTodayRead,
    HealthRead,
    HistoryRead,
    IdentityCreate,
    IdentityRead,
    LabelSubmit,
    OccurrenceRead,
    ProposalApply,
    SkipHabit,
    SnoozeHabit,
    VoiceInboxCreate,
    VoiceInboxDayRead,
    VoiceInboxRead,
    VoiceInboxTextCreate,
)
from app.services.actions import (
    append_event,
    aware_utc,
    complete_occurrence,
    correct_occurrence,
    load_habit,
    skip_occurrence,
    snooze_occurrence,
)
from app.services.analytics import calculate_adherence
from app.services.gym import export_gym
from app.services.habit_day import operational_date
from app.services.inbox import (
    CaptureTooLarge,
    EmptyCapture,
    is_text_entry,
    save_capture,
    save_text_capture,
)
from app.services.links import sync_steps_from_habit
from app.services.meals import day_nutrition, food_week, review_items, submit_label
from app.services.routines import export_routines
from app.services.scheduler import generate_occurrences
from app.services.voice_apply import (
    apply_proposal,
    dismiss_proposal,
    refresh_entry_status,
    undo_proposal,
)
from app.services.voice_retry import start_retry

router = APIRouter(prefix="/api/v1")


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
IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key", max_length=200)]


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


@router.get("/health", response_model=HealthRead)
def health(session: DbSession) -> HealthRead:
    try:
        session.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="database unavailable") from exc
    return HealthRead(status="healthy", version=__version__, database="reachable")


# An entry the user removed never shows in a day's conversation. No route sets this yet; the
# filter keeps the day views honest if one is added.
_HIDDEN_INBOX_STATUSES = ("deleted",)


@router.get("/inbox", response_model=list[VoiceInboxRead])
def list_voice_inbox(
    session: DbSession,
    request: Request,
    limit: int | None = Query(default=None, ge=1, le=200),
    day: date | None = None,
) -> list[VoiceInboxEntry]:
    """List recent private captures without exposing audio paths or bytes.

    Without ``day``: the newest ``limit`` entries (default 20, at most 100), newest first. With
    ``day``: that habit day's newest ``limit`` entries (default and maximum 200), returned oldest
    first, as the Sol app's chat shows a day.
    """
    query = select(VoiceInboxEntry).where(VoiceInboxEntry.user_id == current_owner(request))
    if day is None:
        if limit is not None and limit > 100:
            raise HTTPException(status_code=422, detail="limit is at most 100 without a day")
        query = query.order_by(VoiceInboxEntry.created_at.desc()).limit(limit or 20)
        return list(session.scalars(query).all())
    query = (
        query.where(
            VoiceInboxEntry.habit_day == day,
            VoiceInboxEntry.status.not_in(_HIDDEN_INBOX_STATUSES),
        )
        .order_by(VoiceInboxEntry.captured_at.desc(), VoiceInboxEntry.created_at.desc())
        .limit(limit or 200)
    )
    return list(reversed(session.scalars(query).all()))


@router.get("/inbox/days", response_model=list[VoiceInboxDayRead])
def list_voice_inbox_days(
    session: DbSession,
    request: Request,
    limit: int = Query(default=60, ge=1, le=366),
) -> list[VoiceInboxDayRead]:
    """Habit days that have messages, newest first, with how many still need the user.

    ``needs_review`` counts entries waiting for the user's decision (status ``review_required``).
    It matches the app's "needs you" rule: every write of proposals goes through
    ``refresh_entry_status``, which sets ``review_required`` whenever a proposal still waits, and a
    retry clears the proposals, so no other status carries a waiting proposal.
    """
    rows = session.execute(
        select(
            VoiceInboxEntry.habit_day,
            func.count(VoiceInboxEntry.id),
            func.sum(case((VoiceInboxEntry.status == "review_required", 1), else_=0)),
        )
        .where(
            VoiceInboxEntry.user_id == current_owner(request),
            VoiceInboxEntry.status.not_in(_HIDDEN_INBOX_STATUSES),
        )
        .group_by(VoiceInboxEntry.habit_day)
        .order_by(VoiceInboxEntry.habit_day.desc())
        .limit(limit)
    ).all()
    return [
        VoiceInboxDayRead(day=day, count=int(count), needs_review=int(review or 0))
        for day, count, review in rows
    ]


@router.post(
    "/inbox/audio",
    response_model=VoiceInboxRead,
    status_code=status.HTTP_201_CREATED,
)
def capture_voice_inbox(
    payload: VoiceInboxCreate,
    session: DbSession,
    request: Request,
) -> VoiceInboxEntry:
    """Persist a bounded audio capture locally and queue it for later processing."""
    settings = request.app.state.settings
    if len(payload.audio_base64) > ((settings.inbox_max_bytes + 2) // 3) * 4 + 4:
        raise HTTPException(status_code=413, detail="audio capture is too large")
    try:
        audio = base64.b64decode(payload.audio_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail="audio_base64 is not valid base64") from exc
    if not audio:
        raise HTTPException(status_code=422, detail="audio capture is empty")

    try:
        return save_capture(
            session,
            settings,
            audio=audio,
            content_type=payload.content_type,
            captured_at=payload.captured_at,
            duration_ms=payload.duration_ms,
        )
    except CaptureTooLarge as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc


@router.post(
    "/inbox/text",
    response_model=VoiceInboxRead,
    status_code=status.HTTP_201_CREATED,
)
def capture_text_inbox(
    payload: VoiceInboxTextCreate,
    session: DbSession,
    request: Request,
) -> VoiceInboxEntry:
    """Queue one typed message for the PC to route; nothing is transcribed or stored on disk."""
    try:
        return save_text_capture(
            session,
            request.app.state.settings,
            text=payload.text,
            captured_at=payload.captured_at,
            idempotency_key=payload.idempotency_key,
        )
    except EmptyCapture as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except CaptureTooLarge as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc


def _owned_inbox_entry(session: Session, request: Request, entry_id: uuid.UUID) -> VoiceInboxEntry:
    entry = session.scalar(
        select(VoiceInboxEntry)
        .where(VoiceInboxEntry.id == entry_id, VoiceInboxEntry.user_id == current_owner(request))
        .with_for_update()
    )
    if entry is None or entry.status == "deleted":
        raise HTTPException(status_code=404, detail="inbox entry not found")
    return entry


@router.post("/inbox/{entry_id}/proposals/{index}/apply", response_model=VoiceInboxRead)
def apply_voice_proposal(
    entry_id: uuid.UUID,
    index: int,
    session: DbSession,
    request: Request,
    payload: ProposalApply | None = None,
) -> VoiceInboxEntry:
    """Apply a reviewable proposal the user confirmed, optionally with their meal amount."""
    entry = _owned_inbox_entry(session, request, entry_id)
    apply_proposal(
        session,
        entry,
        index,
        user_id=current_owner(request),
        rollover_time=habit_day_rollover(request),
        sparky=request.app.state.sparky_factory(),
        quantity=payload.quantity if payload else None,
        unit=payload.unit if payload else None,
        vikunja=request.app.state.vikunja_factory(),
        task_project=request.app.state.settings.vikunja_default_project_id,
        timezone=request.app.state.settings.timezone,
    )
    return entry


@router.post("/inbox/{entry_id}/proposals/{index}/undo", response_model=VoiceInboxRead)
def undo_voice_proposal(
    entry_id: uuid.UUID, index: int, session: DbSession, request: Request
) -> VoiceInboxEntry:
    """Reverse a habit, routine step, meal item or task that a voice proposal applied."""
    entry = _owned_inbox_entry(session, request, entry_id)
    undo_proposal(
        session,
        entry,
        index,
        user_id=current_owner(request),
        rollover_time=habit_day_rollover(request),
        sparky=request.app.state.sparky_factory(),
        vikunja=request.app.state.vikunja_factory(),
        now=request_now(request),
    )
    return entry


@router.post("/inbox/{entry_id}/proposals/{index}/dismiss", response_model=VoiceInboxRead)
def dismiss_voice_proposal(
    entry_id: uuid.UUID, index: int, session: DbSession, request: Request
) -> VoiceInboxEntry:
    entry = _owned_inbox_entry(session, request, entry_id)
    dismiss_proposal(entry, index)
    return entry


@router.post("/inbox/{entry_id}/retry", response_model=VoiceInboxRead)
def retry_voice_entry(entry_id: uuid.UUID, session: DbSession, request: Request) -> VoiceInboxEntry:
    """Send a recording back through the PC pipeline; already-logged items are not repeated."""
    entry = _owned_inbox_entry(session, request, entry_id)
    inbox_dir = Path(request.app.state.settings.inbox_dir).resolve()
    # A typed message keeps its text in the transcript; it has no recording to check for.
    if not is_text_entry(entry) and not (inbox_dir / entry.audio_filename).resolve().is_file():
        raise HTTPException(status_code=410, detail="the original recording is no longer stored")
    start_retry(entry)
    return entry


@router.post("/inbox/{entry_id}/proposals/{index}/label", response_model=VoiceInboxRead)
def submit_food_label(
    entry_id: uuid.UUID, index: int, payload: LabelSubmit, session: DbSession, request: Request
) -> VoiceInboxEntry:
    """Queue pasted label or macro text for the PC to read and log."""
    entry = _owned_inbox_entry(session, request, entry_id)
    if index < 0 or index >= len(entry.proposals or []):
        raise HTTPException(status_code=404, detail="proposal not found")
    proposals = list(entry.proposals)
    proposals[index] = submit_label(entry, index, payload.text.strip())
    entry.proposals = proposals
    refresh_entry_status(entry)
    return entry


@router.get("/food/review", response_model=list[FoodReviewItem])
def food_review(session: DbSession, request: Request) -> list[dict]:
    """Meal items waiting for the user: unmatched foods and pasted labels being read."""
    return review_items(session, current_owner(request))


@router.get("/food/day", response_model=FoodDayRead)
def food_day(request: Request, day: date | None = None) -> dict:
    """Read-only calories and macros logged in SparkyFitness for one habit day, with goals."""
    current_day = current_habit_day(request, timezone=request.app.state.settings.timezone)
    selected_day = day or current_day
    if selected_day > current_day:
        raise HTTPException(status_code=422, detail="future habit days cannot be selected")
    sparky = request.app.state.sparky_factory()
    if sparky is not None:
        # The dashboard waits for every read, so a slow SparkyFitness must not hold it up.
        sparky.timeout_seconds = min(sparky.timeout_seconds, 5)
    return day_nutrition(sparky, selected_day.isoformat())


@router.get("/food/week", response_model=FoodWeekRead)
def food_week_read(request: Request, day: date | None = None) -> dict:
    """Read-only: the week holding ``day``, food logged per day against the goals."""
    current_day = current_habit_day(request, timezone=request.app.state.settings.timezone)
    selected_day = day or current_day
    if selected_day > current_day:
        raise HTTPException(status_code=422, detail="future habit days cannot be selected")
    sparky = request.app.state.sparky_factory()
    if sparky is not None:
        sparky.timeout_seconds = min(sparky.timeout_seconds, 10)
    return food_week(sparky, selected_day, current_day)


@router.get("/identities", response_model=list[IdentityRead])
def list_identities(session: DbSession, request: Request) -> list[Identity]:
    return list(
        session.scalars(
            select(Identity)
            .where(Identity.user_id == current_owner(request))
            .order_by(Identity.name)
        ).all()
    )


@router.post("/identities", response_model=IdentityRead, status_code=status.HTTP_201_CREATED)
def create_identity(payload: IdentityCreate, session: DbSession, request: Request) -> Identity:
    owner = current_owner(request)
    duplicate = session.scalar(
        select(Identity.id).where(Identity.user_id == owner, Identity.name == payload.name)
    )
    if duplicate is not None:
        raise HTTPException(status_code=409, detail="identity name already exists")
    identity = Identity(user_id=owner, **payload.model_dump())
    session.add(identity)
    session.flush()
    return identity


@router.get("/export")
def export_data(session: DbSession, request: Request) -> dict[str, object]:
    owner = current_owner(request)
    habits = (
        session.scalars(
            select(Habit)
            .where(Habit.user_id == owner)
            .options(selectinload(Habit.schedules))
            .order_by(Habit.created_at)
        )
        .unique()
        .all()
    )
    habit_ids = [habit.id for habit in habits]
    identities = session.scalars(
        select(Identity).where(Identity.user_id == owner).order_by(Identity.created_at)
    ).all()
    occurrences: list[HabitOccurrence] = []
    events: list[HabitEvent] = []
    reminders: list[Reminder] = []
    if habit_ids:
        occurrences = list(
            session.scalars(
                select(HabitOccurrence)
                .where(HabitOccurrence.habit_id.in_(habit_ids))
                .order_by(HabitOccurrence.scheduled_at)
            ).all()
        )
        events = list(
            session.scalars(
                select(HabitEvent)
                .where(HabitEvent.habit_id.in_(habit_ids))
                .order_by(HabitEvent.event_timestamp, HabitEvent.created_at)
            ).all()
        )
        reminders = list(
            session.scalars(
                select(Reminder)
                .where(Reminder.habit_id.in_(habit_ids))
                .order_by(Reminder.scheduled_at)
            ).all()
        )
    return jsonable_encoder(
        {
            "schema_version": 1,
            "exported_at": request_now(request),
            "identities": [IdentityRead.model_validate(item) for item in identities],
            "habits": [HabitRead.model_validate(item) for item in habits],
            "occurrences": [OccurrenceRead.model_validate(item) for item in occurrences],
            "events": [EventRead.model_validate(item) for item in events],
            "reminders": [
                {
                    "id": item.id,
                    "habit_id": item.habit_id,
                    "occurrence_id": item.occurrence_id,
                    "scheduled_at": item.scheduled_at,
                    "delivery_method": item.delivery_method,
                    "status": item.status,
                    "attempt_count": item.attempt_count,
                    "created_at": item.created_at,
                }
                for item in reminders
            ],
            **export_routines(session, owner),
            "rest_days": [
                {"local_date": row.local_date, "reason": row.reason, "created_at": row.created_at}
                for row in session.scalars(
                    select(RestDay).where(RestDay.user_id == owner).order_by(RestDay.local_date)
                )
            ],
            "travel_periods": [
                {
                    "start_day": row.start_day,
                    "end_day": row.end_day,
                    "habit_ids": row.habit_ids,
                    "created_at": row.created_at,
                }
                for row in session.scalars(
                    select(TravelPeriod)
                    .where(TravelPeriod.user_id == owner)
                    .order_by(TravelPeriod.start_day)
                )
            ],
            "task_focus": [
                {
                    "local_date": row.local_date,
                    "task_id": row.task_id,
                    "title": row.title,
                    "project_title": row.project_title,
                    "due_at": row.due_at,
                    "completed_at": row.completed_at,
                }
                for row in session.scalars(
                    select(TaskFocus)
                    .where(TaskFocus.user_id == owner)
                    .order_by(TaskFocus.local_date, TaskFocus.created_at)
                )
            ],
            # What the user said or typed and what Sol made of it; recordings stay on disk.
            "inbox": [
                {
                    "id": row.id,
                    "captured_at": row.captured_at,
                    "habit_day": row.habit_day,
                    "kind": "text" if is_text_entry(row) else "audio",
                    "duration_ms": row.duration_ms,
                    "status": row.status,
                    "transcript": row.transcript,
                    "proposals": row.proposals,
                }
                for row in session.scalars(
                    select(VoiceInboxEntry)
                    .where(VoiceInboxEntry.user_id == owner)
                    .order_by(VoiceInboxEntry.captured_at)
                )
            ],
            "gym": export_gym(session, owner),
        }
    )


def new_schedule(habit: Habit, payload: HabitCreate, *, today: date) -> HabitSchedule:
    effective_from = payload.schedule.effective_from or today
    return HabitSchedule(
        habit=habit,
        schedule_type=payload.schedule.schedule_type,
        schedule_configuration={"days_of_week": payload.schedule.days_of_week},
        timezone=habit.timezone,
        effective_from=effective_from,
    )


@router.post("/habits", response_model=HabitRead, status_code=status.HTTP_201_CREATED)
def create_habit(payload: HabitCreate, session: DbSession, request: Request) -> Habit:
    owner = current_owner(request)
    if payload.identity_id is not None:
        identity = session.scalar(
            select(Identity).where(Identity.id == payload.identity_id, Identity.user_id == owner)
        )
        if identity is None:
            raise HTTPException(status_code=422, detail="identity_id is not owned by this user")
    values = payload.model_dump(exclude={"schedule"})
    values["timezone"] = payload.timezone or request.app.state.settings.timezone
    habit = Habit(user_id=owner, **values)
    session.add(habit)
    session.flush()
    today = current_habit_day(request, timezone=habit.timezone)
    session.add(new_schedule(habit, payload, today=today))
    session.flush()
    session.add(
        HabitEvent(
            habit=habit,
            event_type="habit_created",
            event_timestamp=request_now(request),
            source="manual",
            event_metadata={"habit_name": habit.name, "category": habit.category},
            identity_id_snapshot=habit.identity_id,
            identity_name_snapshot=identity.name if payload.identity_id is not None else None,
        )
    )
    if habit.active:
        generate_occurrences(
            session,
            start_date=today,
            end_date=today + timedelta(days=current_horizon(request)),
            user_id=owner,
            rollover_time=habit_day_rollover(request),
        )
    session.flush()
    return session.scalar(
        select(Habit).where(Habit.id == habit.id).options(selectinload(Habit.schedules))
    )


@router.get("/habits", response_model=list[HabitRead])
def list_habits(
    session: DbSession,
    request: Request,
    include_inactive: bool = False,
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> list[Habit]:
    query = (
        select(Habit)
        .where(Habit.user_id == current_owner(request))
        .options(selectinload(Habit.schedules))
        .order_by(Habit.name)
        .limit(limit)
        .offset(offset)
    )
    if not include_inactive:
        query = query.where(Habit.active.is_(True))
    return list(session.scalars(query).unique().all())


def habits_for_day(
    session: Session,
    request: Request,
    *,
    selected_day: date,
) -> list[HabitTodayRead]:
    owner = current_owner(request)
    habits = (
        session.scalars(
            select(Habit)
            .where(Habit.user_id == owner)
            .options(selectinload(Habit.schedules))
            .order_by(Habit.preferred_time, Habit.name)
        )
        .unique()
        .all()
    )
    result: list[HabitTodayRead] = []
    now = request_now(request)
    for habit in habits:
        local_today = current_habit_day(request, timezone=habit.timezone, now=now)
        # A requested date is already constrained by the endpoint to not be in
        # the future relative to the current habit day. Habits normally share one
        # time zone, but this keeps the query correct per habit.
        habit_day = min(selected_day, local_today)
        occurrence = session.scalar(
            select(HabitOccurrence).where(
                HabitOccurrence.habit_id == habit.id,
                HabitOccurrence.local_date == habit_day,
                HabitOccurrence.status != "canceled",
            )
        )
        if occurrence is None:
            continue
        prior = session.scalar(
            select(HabitOccurrence)
            .where(
                HabitOccurrence.habit_id == habit.id,
                HabitOccurrence.local_date < habit_day,
                HabitOccurrence.status != "canceled",
            )
            .order_by(HabitOccurrence.local_date.desc())
            .limit(1)
        )
        result.append(
            HabitTodayRead(
                habit=HabitRead.model_validate(habit),
                occurrence=OccurrenceRead.model_validate(occurrence),
                recovery_suggested=prior is not None and prior.status == "missed",
            )
        )
    return result


@router.get("/habits/today", response_model=list[HabitTodayRead])
def today_habits(session: DbSession, request: Request) -> list[HabitTodayRead]:
    """Compatibility endpoint for clients that only need the current habit day."""
    current_day = current_habit_day(request, timezone=request.app.state.settings.timezone)
    return habits_for_day(session, request, selected_day=current_day)


@router.get("/habits/day", response_model=HabitDayRead)
def habits_on_day(
    session: DbSession,
    request: Request,
    day: date | None = None,
) -> HabitDayRead:
    """Read one operating day without mutating its historical completion state."""
    current_day = current_habit_day(request, timezone=request.app.state.settings.timezone)
    selected_day = day or current_day
    if selected_day > current_day:
        raise HTTPException(status_code=422, detail="future habit days cannot be selected")
    return HabitDayRead(
        day=selected_day,
        current_day=current_day,
        is_current=selected_day == current_day,
        habits=habits_for_day(session, request, selected_day=selected_day),
    )


@router.get("/habits/{habit_id}", response_model=HabitRead)
def get_habit(habit_id: uuid.UUID, session: DbSession, request: Request) -> Habit:
    return load_habit(session, habit_id, current_owner(request))


@router.patch("/habits/{habit_id}", response_model=HabitRead)
def patch_habit(
    habit_id: uuid.UUID,
    payload: HabitPatch,
    session: DbSession,
    request: Request,
) -> Habit:
    owner = current_owner(request)
    habit = load_habit(session, habit_id, owner)
    changes = payload.model_dump(exclude_unset=True)
    schedule_payload = changes.pop("schedule", None)
    if ("preferred_time" in changes or "timezone" in changes) and schedule_payload is None:
        raise HTTPException(
            status_code=422,
            detail="preferred_time or timezone changes require a replacement schedule",
        )
    identity_id = changes.get("identity_id", habit.identity_id)
    if identity_id is not None:
        identity = session.scalar(
            select(Identity).where(Identity.id == identity_id, Identity.user_id == owner)
        )
        if identity is None:
            raise HTTPException(status_code=422, detail="identity_id is not owned by this user")
    for field, value in changes.items():
        setattr(habit, field, value)
    if (habit.target_value is None) != (habit.target_unit is None):
        raise HTTPException(status_code=422, detail="target value and unit must be paired")
    if (habit.minimum_value is None) != (habit.minimum_unit is None):
        raise HTTPException(status_code=422, detail="minimum value and unit must be paired")
    now = request_now(request)
    local_today = current_habit_day(request, timezone=habit.timezone, now=now)
    if schedule_payload is not None:
        replacement = payload.schedule
        assert replacement is not None
        effective = replacement.effective_from or local_today
        for existing in habit.schedules:
            if existing.effective_until is None or existing.effective_until >= effective:
                existing.effective_until = effective - timedelta(days=1)
        pending = session.scalars(
            select(HabitOccurrence).where(
                HabitOccurrence.habit_id == habit.id,
                HabitOccurrence.local_date >= effective,
                HabitOccurrence.status.in_(["pending", "in_progress"]),
            )
        ).all()
        for occurrence in pending:
            occurrence.status = "canceled"
            append_event(
                session,
                habit=habit,
                occurrence=occurrence,
                event_type="corrected",
                source="system",
                event_timestamp=now,
                source_event_id=None,
                metadata={
                    "prior_status": "pending",
                    "resulting_status": "canceled",
                    "reason": "schedule_replaced",
                },
            )
        session.add(
            HabitSchedule(
                habit=habit,
                schedule_type=replacement.schedule_type,
                schedule_configuration={"days_of_week": replacement.days_of_week},
                timezone=habit.timezone,
                effective_from=effective,
            )
        )
        session.flush()
    if changes.get("active") is False:
        future = session.scalars(
            select(HabitOccurrence).where(
                HabitOccurrence.habit_id == habit.id,
                HabitOccurrence.local_date >= local_today,
                HabitOccurrence.status.in_(["pending", "in_progress"]),
            )
        ).all()
        for occurrence in future:
            occurrence.status = "canceled"
    session.add(
        HabitEvent(
            habit=habit,
            event_type="habit_updated",
            event_timestamp=now,
            source="manual",
            event_metadata={
                "habit_name": habit.name,
                "category": habit.category,
                "changed_fields": sorted(payload.model_fields_set),
            },
            identity_id_snapshot=habit.identity_id,
            identity_name_snapshot=habit.identity.name if habit.identity else None,
        )
    )
    if habit.active:
        generate_occurrences(
            session,
            start_date=local_today,
            end_date=local_today + timedelta(days=current_horizon(request)),
            user_id=owner,
            rollover_time=habit_day_rollover(request),
        )
    session.flush()
    return session.scalar(
        select(Habit).where(Habit.id == habit.id).options(selectinload(Habit.schedules))
    )


@router.delete("/habits/{habit_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_habit(
    habit_id: uuid.UUID,
    session: DbSession,
    request: Request,
    confirmation: Annotated[str | None, Header(alias="X-Confirm-Delete")] = None,
) -> None:
    load_habit(session, habit_id, current_owner(request))
    if confirmation != str(habit_id):
        raise HTTPException(
            status_code=409,
            detail="X-Confirm-Delete must exactly match the habit ID",
        )
    session.execute(delete(Reminder).where(Reminder.habit_id == habit_id))
    session.execute(delete(HabitEvent).where(HabitEvent.habit_id == habit_id))
    session.execute(delete(HabitOccurrence).where(HabitOccurrence.habit_id == habit_id))
    session.execute(delete(HabitSchedule).where(HabitSchedule.habit_id == habit_id))
    session.execute(delete(Habit).where(Habit.id == habit_id))


@router.get("/habits/{habit_id}/history", response_model=HistoryRead)
def habit_history(
    habit_id: uuid.UUID,
    session: DbSession,
    request: Request,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    until: date | None = None,
) -> HistoryRead:
    """Newest first. ``until`` leaves out days after it, such as the scheduler's next two weeks,
    so a streak count reads back from today instead of from the future."""
    load_habit(session, habit_id, current_owner(request))
    query = select(HabitOccurrence).where(HabitOccurrence.habit_id == habit_id)
    if until is not None:
        query = query.where(HabitOccurrence.local_date <= until)
    occurrences = session.scalars(
        query.order_by(HabitOccurrence.scheduled_at.desc()).limit(limit).offset(offset)
    ).all()
    events = session.scalars(
        select(HabitEvent)
        .where(HabitEvent.habit_id == habit_id)
        .order_by(HabitEvent.event_timestamp.desc(), HabitEvent.created_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return HistoryRead(occurrences=list(occurrences), events=list(events))


@router.post("/habits/{habit_id}/complete", response_model=OccurrenceRead)
def complete_habit(
    habit_id: uuid.UUID,
    payload: CompleteHabit,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> HabitOccurrence:
    occurrence = complete_occurrence(
        session,
        habit_id=habit_id,
        user_id=current_owner(request),
        occurrence_id=payload.occurrence_id,
        completion=payload.completion,
        source=payload.source,
        idempotency_key=idempotency_key,
        value=payload.value,
        unit=payload.unit,
        occurred_at=payload.occurred_at or request_now(request),
        rollover_time=habit_day_rollover(request),
        now=request_now(request) if payload.occurred_at else None,
    )
    sync_steps_from_habit(
        session,
        occurrence,
        source=payload.source,
        # In UTC, as the habit event is stored (a backdated time arrives with the phone's offset).
        when=aware_utc(payload.occurred_at) if payload.occurred_at else request_now(request),
        key=idempotency_key,
    )
    return occurrence


@router.post("/habits/{habit_id}/skip", response_model=OccurrenceRead)
def skip_habit(
    habit_id: uuid.UUID,
    payload: SkipHabit,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> HabitOccurrence:
    return skip_occurrence(
        session,
        habit_id=habit_id,
        user_id=current_owner(request),
        occurrence_id=payload.occurrence_id,
        source=payload.source,
        idempotency_key=idempotency_key,
        reason=payload.reason,
        occurred_at=payload.occurred_at or request_now(request),
        rollover_time=habit_day_rollover(request),
        now=request_now(request) if payload.occurred_at else None,
    )


@router.post("/habits/{habit_id}/snooze", response_model=OccurrenceRead)
def snooze_habit(
    habit_id: uuid.UUID,
    payload: SnoozeHabit,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> HabitOccurrence:
    return snooze_occurrence(
        session,
        habit_id=habit_id,
        user_id=current_owner(request),
        occurrence_id=payload.occurrence_id,
        source=payload.source,
        idempotency_key=idempotency_key,
        minutes=payload.minutes,
        occurred_at=payload.occurred_at or request_now(request),
        rollover_time=habit_day_rollover(request),
    )


@router.post("/occurrences/{occurrence_id}/correct", response_model=OccurrenceRead)
def correct_habit_occurrence(
    occurrence_id: uuid.UUID,
    payload: CorrectionCreate,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> HabitOccurrence:
    occurrence = correct_occurrence(
        session,
        occurrence_id=occurrence_id,
        user_id=current_owner(request),
        new_status=payload.status,
        reason=payload.reason,
        source=payload.source,
        idempotency_key=idempotency_key,
        occurred_at=payload.occurred_at or request_now(request),
    )
    sync_steps_from_habit(
        session,
        occurrence,
        source=payload.source,
        when=payload.occurred_at or request_now(request),
        key=idempotency_key,
    )
    return occurrence


def analytics_range(
    period: str,
    requested: date | None,
    timezone: str,
    rollover_time: time,
    *,
    now: datetime,
) -> tuple[date, date]:
    current = requested or operational_date(now, timezone=timezone, rollover_time=rollover_time)
    if period == "daily":
        return current, current
    if period == "weekly":
        start = current - timedelta(days=current.weekday())
        return start, start + timedelta(days=6)
    start = current.replace(day=1)
    next_month = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
    return start, next_month - timedelta(days=1)


def analytics_for_period(
    period: str,
    requested: date | None,
    session: Session,
    request: Request,
) -> AnalyticsRead:
    start, end = analytics_range(
        period,
        requested,
        request.app.state.settings.timezone,
        habit_day_rollover(request),
        now=request_now(request),
    )
    return calculate_adherence(
        session,
        user_id=current_owner(request),
        start_date=start,
        end_date=end,
        now=request_now(request),
    )


@router.get("/analytics/daily", response_model=AnalyticsRead)
def daily_analytics(session: DbSession, request: Request, day: date | None = None) -> AnalyticsRead:
    return analytics_for_period("daily", day, session, request)


@router.get("/analytics/weekly", response_model=AnalyticsRead)
def weekly_analytics(
    session: DbSession, request: Request, day: date | None = None
) -> AnalyticsRead:
    return analytics_for_period("weekly", day, session, request)


@router.get("/analytics/monthly", response_model=AnalyticsRead)
def monthly_analytics(
    session: DbSession, request: Request, day: date | None = None
) -> AnalyticsRead:
    return analytics_for_period("monthly", day, session, request)
