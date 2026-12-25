from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.clock import request_now
from app.models import GymExercise, GymSet, Habit, Routine, VoiceInboxEntry
from app.schemas import (
    FoodCandidatesRead,
    LabelJobComplete,
    LabelJobRead,
    WebResultsRead,
    WorkerCatalogFood,
    WorkerCatalogHabit,
    WorkerCatalogRead,
    WorkerCatalogRoutine,
    WorkerCatalogStep,
    WorkerCatalogTask,
    WorkerCompleteRequest,
    WorkerFailureRequest,
    WorkerLeaseRead,
    WorkerLeaseRequest,
    WorkerResultRead,
)
from app.services.habit_day import operational_date
from app.services.inbox import TEXT_CONTENT_TYPE, is_text_entry
from app.services.meals import (
    lease_label_job,
    log_label_nutrition,
    most_logged_foods,
    search_candidates,
)
from app.services.routines import active_steps
from app.services.vikunja import NO_DATE, VikunjaError
from app.services.voice_apply import auto_apply, refresh_entry_status
from app.services.voice_retry import split_for_retry
from app.services.voice_tasks import TASK_KINDS
from app.services.web_search import WebSearchError, search_web

router = APIRouter(prefix="/api/v1/worker/inbox", tags=["voice-worker"])
catalog_router = APIRouter(prefix="/api/v1/worker", tags=["voice-worker"])
LeaseToken = Annotated[
    str,
    Header(alias="X-Lease-Token", min_length=32, max_length=200),
]


def get_session(request: Request):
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


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _token_digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _audio_path(request: Request, entry: VoiceInboxEntry) -> Path:
    inbox_dir = Path(request.app.state.settings.inbox_dir).resolve()
    audio_path = (inbox_dir / entry.audio_filename).resolve()
    if audio_path.parent != inbox_dir:
        raise HTTPException(status_code=500, detail="invalid audio storage path")
    return audio_path


def _leased_entry(
    session: Session,
    entry_id: uuid.UUID,
    lease_token: str,
    *,
    now: datetime,
) -> VoiceInboxEntry:
    entry = session.get(VoiceInboxEntry, entry_id)
    supplied_digest = _token_digest(lease_token)
    if (
        entry is None
        or entry.status != "leased"
        or entry.lease_token_sha256 is None
        or not hmac.compare_digest(supplied_digest, entry.lease_token_sha256)
    ):
        raise HTTPException(status_code=409, detail="lease is not active")
    if entry.lease_expires_at is None or _as_utc(entry.lease_expires_at) <= now:
        raise HTTPException(status_code=409, detail="lease has expired")
    return entry


@router.post("/lease", response_model=WorkerLeaseRead, responses={204: {"description": "Empty"}})
def lease_next_entry(
    payload: WorkerLeaseRequest,
    request: Request,
    session: DbSession,
) -> WorkerLeaseRead | Response:
    """Atomically lease the oldest eligible recording to one authenticated worker."""
    now = request_now(request)
    settings = request.app.state.settings
    exhausted = session.scalars(
        select(VoiceInboxEntry)
        .where(
            VoiceInboxEntry.status == "leased",
            VoiceInboxEntry.lease_expires_at <= now,
            VoiceInboxEntry.attempt_count >= settings.worker_max_attempts,
        )
        .with_for_update(skip_locked=True)
    ).all()
    for entry in exhausted:
        entry.status = "failed"
        entry.error_message = "worker lease expired after maximum attempts"
        entry.lease_token_sha256 = None
        entry.lease_expires_at = None

    # Typed messages only go to a worker that announced it can route them (see the request).
    kinds = [] if payload.accepts_text else [VoiceInboxEntry.content_type != TEXT_CONTENT_TYPE]
    entry = session.scalar(
        select(VoiceInboxEntry)
        .where(
            *kinds,
            or_(
                VoiceInboxEntry.status == "queued",
                and_(
                    VoiceInboxEntry.status == "leased",
                    VoiceInboxEntry.lease_expires_at <= now,
                ),
            ),
            VoiceInboxEntry.attempt_count < settings.worker_max_attempts,
        )
        .order_by(VoiceInboxEntry.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if entry is None:
        return Response(status_code=204)

    text = is_text_entry(entry)
    if not text and not _audio_path(request, entry).is_file():
        entry.status = "failed"
        entry.error_message = "audio file is missing"
        return Response(status_code=204)

    lease_token = secrets.token_urlsafe(32)
    lease_expires_at = now + timedelta(seconds=settings.worker_lease_seconds)
    entry.status = "leased"
    entry.attempt_count += 1
    entry.lease_owner = payload.worker_id
    entry.lease_token_sha256 = _token_digest(lease_token)
    entry.lease_expires_at = lease_expires_at
    entry.error_message = None
    session.flush()
    return WorkerLeaseRead(
        entry_id=entry.id,
        lease_token=lease_token,
        captured_at=entry.captured_at,
        habit_day=entry.habit_day,
        content_type=entry.content_type,
        size_bytes=entry.size_bytes,
        duration_ms=entry.duration_ms,
        sha256=entry.sha256,
        lease_expires_at=lease_expires_at,
        kind="text" if text else "audio",
        text=entry.transcript if text else None,
    )


@router.get("/{entry_id}/audio")
def download_leased_audio(
    entry_id: uuid.UUID,
    lease_token: LeaseToken,
    request: Request,
    session: DbSession,
) -> FileResponse:
    entry = _leased_entry(session, entry_id, lease_token, now=request_now(request))
    if is_text_entry(entry):
        raise HTTPException(status_code=409, detail="a typed message has no audio")
    audio_path = _audio_path(request, entry)
    if not audio_path.is_file():
        raise HTTPException(status_code=410, detail="audio file is missing")
    digest = hashlib.sha256(audio_path.read_bytes()).hexdigest()
    if not hmac.compare_digest(digest, entry.sha256):
        raise HTTPException(status_code=500, detail="audio integrity check failed")
    return FileResponse(
        audio_path,
        media_type=entry.content_type.split(";", 1)[0],
        filename=f"voice-inbox-{entry.id}{audio_path.suffix}",
    )


def _has_tasks(proposals: list[dict]) -> bool:
    return any(proposal.get("kind") in TASK_KINDS for proposal in proposals)


# The router reads at most this many open tasks, soonest due first, to keep its prompt short.
CATALOG_TASK_LIMIT = 60


def _catalog_tasks(request: Request) -> list[WorkerCatalogTask]:
    """Open tasks the router may mark finished. Empty when Vikunja is down or not connected."""
    client = request.app.state.vikunja_factory()
    if client is None:
        return []
    client.timeout_seconds = min(client.timeout_seconds, 5)
    try:
        tasks = client.open_tasks()
    except VikunjaError:
        return []
    zone = ZoneInfo(request.app.state.settings.timezone)

    def due(task: dict) -> datetime | None:
        raw = task.get("due_date")
        if not raw or raw == NO_DATE:
            return None
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone(zone)

    ordered = sorted(tasks, key=lambda t: (due(t) is None, due(t) or request_now(request), t["id"]))
    return [
        WorkerCatalogTask(
            id=task["id"],
            title=task["title"][:200],
            due_date=d.date() if (d := due(task)) else None,
        )
        for task in ordered[:CATALOG_TASK_LIMIT]
    ]


CATALOG_EXERCISE_LIMIT = 40


def _catalog_foods(request: Request, today) -> list[WorkerCatalogFood]:
    sparky = request.app.state.sparky_factory()
    if sparky is None:
        return []
    sparky.timeout_seconds = min(sparky.timeout_seconds, 5)
    return [WorkerCatalogFood(**food) for food in most_logged_foods(sparky, today)]


def _catalog_exercises(session: Session, owner_id: str) -> list[str]:
    """Lifts the user has logged sets for, most sets first."""
    rows = session.execute(
        select(GymExercise.name, func.count(GymSet.id))
        .join(GymSet, GymSet.exercise_id == GymExercise.id)
        .where(GymExercise.user_id == owner_id)
        .group_by(GymExercise.name)
        .order_by(func.count(GymSet.id).desc(), GymExercise.name)
        .limit(CATALOG_EXERCISE_LIMIT)
    ).all()
    return [name for name, _ in rows]


@catalog_router.get("/catalog", response_model=WorkerCatalogRead)
def worker_catalog(request: Request, session: DbSession) -> WorkerCatalogRead:
    """Active habit and routine-step names the local router may match against."""
    settings = request.app.state.settings
    habits = session.scalars(
        select(Habit).where(Habit.user_id == settings.owner_id, Habit.active).order_by(Habit.name)
    ).all()
    routines = session.scalars(
        select(Routine)
        .where(Routine.user_id == settings.owner_id, Routine.active)
        .options(selectinload(Routine.steps))
        .order_by(Routine.name)
    ).all()
    today = operational_date(
        request_now(request),
        timezone=settings.timezone,
        rollover_time=settings.habit_day_rollover_time,
    )
    return WorkerCatalogRead(
        habit_day=today,
        habits=[WorkerCatalogHabit.model_validate(habit, from_attributes=True) for habit in habits],
        routines=[
            WorkerCatalogRoutine(
                name=routine.name,
                days_of_week=routine.days_of_week or [],
                steps=[
                    WorkerCatalogStep(name=step.name, minimum_name=step.minimum_name)
                    for step in active_steps(routine)
                ],
            )
            for routine in routines
        ],
        tasks=_catalog_tasks(request),
        foods=_catalog_foods(request, today),
        exercises=_catalog_exercises(session, settings.owner_id),
    )


@catalog_router.get("/food/search", response_model=FoodCandidatesRead)
def worker_food_search(request: Request, q: str) -> FoodCandidatesRead:
    """Candidates for one spoken food: the user's recent and own foods first, then databases."""
    query = q.strip()
    if not 2 <= len(query) <= 200:
        raise HTTPException(status_code=422, detail="query must contain 2-200 characters")
    sparky = request.app.state.sparky_factory()
    if sparky is None:
        raise HTTPException(status_code=503, detail="SparkyFitness is not connected")
    settings = request.app.state.settings
    providers = [p.strip() for p in settings.sparky_providers.split(",")]
    today = operational_date(
        request_now(request),
        timezone=settings.timezone,
        rollover_time=settings.habit_day_rollover_time,
    )
    return FoodCandidatesRead(
        candidates=search_candidates(sparky, query, [p for p in providers if p], today=today)
    )


@catalog_router.get("/food/web-search", response_model=WebResultsRead)
def worker_food_web_search(request: Request, q: str) -> WebResultsRead:
    """Result links from the private SearXNG for a food the databases missed."""
    query = q.strip()
    if not 2 <= len(query) <= 200:
        raise HTTPException(status_code=422, detail="query must contain 2-200 characters")
    base_url = request.app.state.settings.searxng_url
    if not base_url:
        raise HTTPException(status_code=503, detail="web search is turned off")
    try:
        return WebResultsRead(results=search_web(base_url, query))
    except WebSearchError as exc:
        raise HTTPException(status_code=503, detail=str(exc)[:200]) from exc


@catalog_router.post(
    "/food/labels/lease", response_model=LabelJobRead, responses={204: {"description": "Empty"}}
)
def lease_label(request: Request, session: DbSession) -> LabelJobRead | Response:
    """Hand the PC one pasted label or macro text to read."""
    claimed = lease_label_job(
        session, request.app.state.settings.owner_id, now=request_now(request)
    )
    if claimed is None:
        return Response(status_code=204)
    entry, index = claimed
    proposal = entry.proposals[index]
    return LabelJobRead(
        entry_id=entry.id,
        index=index,
        habit_day=entry.habit_day,
        meal_type=proposal["meal_type"],
        spoken=proposal.get("spoken") or "",
        label_text=proposal.get("label_text") or "",
    )


@catalog_router.post("/food/labels/complete", response_model=WorkerResultRead)
def complete_label(
    payload: LabelJobComplete, request: Request, session: DbSession
) -> WorkerResultRead:
    """Log the food the PC read from a pasted label, or send it back to review."""
    entry = session.get(VoiceInboxEntry, payload.entry_id, with_for_update=True)
    if entry is None or payload.index >= len(entry.proposals or []):
        raise HTTPException(status_code=404, detail="label job not found")
    proposal = entry.proposals[payload.index]
    if proposal.get("state") != "label_leased":
        raise HTTPException(status_code=409, detail="label job is not leased")
    if payload.nutrition is not None and payload.quantity and payload.unit:
        updated = log_label_nutrition(
            request.app.state.sparky_factory(),
            entry,
            proposal,
            nutrition=payload.nutrition.model_dump(),
            quantity=payload.quantity,
            unit=payload.unit,
        )
    else:
        reason = payload.error or "the PC could not read those values"
        updated = {**proposal, "state": "needs_review", "state_reason": reason}
    proposals = list(entry.proposals)
    proposals[payload.index] = {**updated, "label_lease_until": None}
    entry.proposals = proposals
    refresh_entry_status(entry)
    return WorkerResultRead(
        entry_id=entry.id, status=entry.status, attempt_count=entry.attempt_count
    )


@router.post("/{entry_id}/complete", response_model=WorkerResultRead)
def complete_entry(
    entry_id: uuid.UUID,
    payload: WorkerCompleteRequest,
    request: Request,
    session: DbSession,
) -> WorkerResultRead:
    now = request_now(request)
    entry = _leased_entry(session, entry_id, payload.lease_token, now=now)
    entry.transcript = payload.transcript
    new_proposals = [proposal.model_dump(mode="json") for proposal in payload.proposals]
    previous_meta = dict(entry.processor_metadata or {})
    previous = previous_meta.get("previous_proposals")
    kept: list[dict] = []
    if previous is not None:
        # A retry: keep what was already applied or decided, auto-apply only the rest.
        kept, new_proposals = split_for_retry(previous, new_proposals)
    entry.proposals = new_proposals
    settings = request.app.state.settings
    auto_apply(
        session,
        entry,
        user_id=entry.user_id,
        rollover_time=settings.habit_day_rollover_time,
        enabled=settings.voice_auto_apply,
        min_confidence=settings.voice_auto_apply_min_confidence,
        sparky=request.app.state.sparky_factory(),
        vikunja=request.app.state.vikunja_factory() if _has_tasks(entry.proposals) else None,
        task_project=settings.vikunja_default_project_id,
        timezone=settings.timezone,
    )
    if kept:
        entry.proposals = kept + list(entry.proposals)
        refresh_entry_status(entry)
    entry.processed_at = now
    entry.processor_metadata = {
        "worker_id": entry.lease_owner,
        "processor": payload.processor,
        "model": payload.model,
        "processing_ms": payload.processing_ms,
        "retry_count": int(previous_meta.get("retry_count", 0)),
    }
    if payload.timings is not None:
        entry.processor_metadata["timings"] = payload.timings
    entry.error_message = None
    entry.lease_token_sha256 = None
    entry.lease_expires_at = None
    return WorkerResultRead(
        entry_id=entry.id,
        status=entry.status,
        attempt_count=entry.attempt_count,
    )


@router.post("/{entry_id}/fail", response_model=WorkerResultRead)
def fail_entry(
    entry_id: uuid.UUID,
    payload: WorkerFailureRequest,
    request: Request,
    session: DbSession,
) -> WorkerResultRead:
    entry = _leased_entry(session, entry_id, payload.lease_token, now=request_now(request))
    retry_allowed = payload.retryable and (
        entry.attempt_count < request.app.state.settings.worker_max_attempts
    )
    entry.status = "queued" if retry_allowed else "failed"
    entry.error_message = f"{payload.code}: {payload.message}"
    entry.lease_token_sha256 = None
    entry.lease_expires_at = None
    return WorkerResultRead(
        entry_id=entry.id,
        status=entry.status,
        attempt_count=entry.attempt_count,
    )
