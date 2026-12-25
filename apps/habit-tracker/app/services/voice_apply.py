"""Apply Voice Inbox proposals to habits and routine steps.

Clear habit and routine-step completions are applied when the worker submits them; anything
uncertain stays ``needs_review`` for the user. Every applied proposal records what it changed so
the user can undo it. Proposal state lives on the proposal dict itself:

- ``applied``: changed a habit occurrence or routine step; ``applied_ref`` holds the undo data.
- ``needs_review``: not applied; ``state_reason`` says why.
- ``skipped``: nothing to change (already done, or the day no longer accepts it).
- ``noted``: informational note, nothing to apply.
- ``undone`` / ``dismissed``: the user's decisions.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.clock import system_now
from app.models import Habit, Routine, VoiceInboxEntry
from app.services import voice_tasks
from app.services.actions import (
    DomainError,
    complete_occurrence,
    correct_occurrence,
    load_occurrence,
)
from app.services.links import sync_habit_from_step, sync_steps_from_habit
from app.services.meals import (
    REVIEW_STATES,
    guessed_amount,
    log_meal_item,
    log_web_meal_item,
    undo_meal_item,
)
from app.services.routines import (
    active_steps,
    get_or_create_run,
    load_run,
    mark_step,
    routine_due,
    unmark_step,
)

ACTIONABLE_KINDS = {"habit_completion", "routine_step_completion"}
APPLIABLE_KINDS = ACTIONABLE_KINDS | {"meal_item"} | voice_tasks.TASK_KINDS


def _find_habit(session: Session, user_id: str, name: str) -> Habit | None:
    return session.scalar(
        select(Habit)
        .where(Habit.user_id == user_id, func.lower(Habit.name) == name.strip().lower())
        .options(selectinload(Habit.identity), selectinload(Habit.schedules))
    )


def _find_routine(session: Session, user_id: str, name: str) -> Routine | None:
    return session.scalar(
        select(Routine)
        .where(Routine.user_id == user_id, func.lower(Routine.name) == name.strip().lower())
        .options(selectinload(Routine.steps))
    )


def _find_step(routine: Routine, name: str):
    wanted = name.strip().lower()
    return next((step for step in active_steps(routine) if step.name.lower() == wanted), None)


def _captured_utc(entry: VoiceInboxEntry) -> datetime:
    value = entry.captured_at
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _review(proposal: dict[str, Any], reason: str) -> dict[str, Any]:
    return {**proposal, "state": "needs_review", "state_reason": reason}


def _apply_habit(
    session: Session,
    entry: VoiceInboxEntry,
    proposal: dict[str, Any],
    key: str,
    *,
    user_id: str,
    rollover_time: time,
) -> dict[str, Any]:
    habit = _find_habit(session, user_id, proposal["habit_name"])
    if habit is None or not habit.active:
        return _review(proposal, "no active habit with that name")
    if proposal["completion"] == "minimum" and habit.minimum_value is None:
        return _review(proposal, "partial amount, and this habit has no minimum version")
    when = _captured_utc(entry)
    try:
        occurrence = load_occurrence(
            session, habit=habit, occurrence_id=None, when=when, rollover_time=rollover_time
        )
        prior_status = occurrence.status
        result = complete_occurrence(
            session,
            habit_id=habit.id,
            user_id=user_id,
            occurrence_id=occurrence.id,
            completion=proposal["completion"],
            source="voice",
            idempotency_key=key,
            value=None,
            unit=None,
            occurred_at=when,
            rollover_time=rollover_time,
        )
    except DomainError as exc:
        return {**proposal, "state": "skipped", "state_reason": exc.detail}
    if result.status == prior_status:
        return {**proposal, "state": "skipped", "state_reason": f"already {prior_status}"}
    sync_steps_from_habit(session, result, source="voice", when=when, key=key)
    return {
        **proposal,
        "state": "applied",
        "state_reason": None,
        "applied_ref": {"occurrence_id": str(result.id), "prior_status": prior_status},
    }


def _apply_routine_step(
    session: Session,
    entry: VoiceInboxEntry,
    proposal: dict[str, Any],
    key: str,
    *,
    user_id: str,
    rollover_time: time,
) -> dict[str, Any]:
    routine = _find_routine(session, user_id, proposal["routine_name"])
    if routine is None or not routine.active:
        return _review(proposal, "no active routine with that name")
    step = _find_step(routine, proposal["step_name"])
    if step is None:
        return _review(proposal, "no step with that name in the routine")
    if proposal["completion"] == "minimum" and not step.minimum_name:
        return _review(proposal, "partial completion, and this step has no minimum version")
    day = entry.habit_day
    if not routine_due(session, routine, day):
        return {**proposal, "state": "skipped", "state_reason": "routine is not scheduled that day"}
    run = get_or_create_run(session, routine, day)
    try:
        changed = mark_step(
            session,
            run,
            step.id,
            completion=proposal["completion"],
            source="voice",
            when=_captured_utc(entry),
            key=key,
        )
    except DomainError as exc:
        return {**proposal, "state": "skipped", "state_reason": exc.detail}
    if not changed:
        return {**proposal, "state": "skipped", "state_reason": "step was already done"}
    sync_habit_from_step(
        session,
        run,
        step.id,
        done=True,
        completion=proposal["completion"],
        source="voice",
        when=_captured_utc(entry),
        key=key,
        user_id=user_id,
        rollover_time=rollover_time,
    )
    return {
        **proposal,
        "state": "applied",
        "state_reason": None,
        "applied_ref": {
            "routine_id": str(routine.id),
            "step_id": str(step.id),
            "day": day.isoformat(),
        },
    }


def _apply_one(
    session: Session,
    entry: VoiceInboxEntry,
    index: int,
    proposal: dict[str, Any],
    *,
    user_id: str,
    rollover_time: time,
) -> dict[str, Any]:
    attempt = int(proposal.get("apply_count", 0)) + 1
    proposal = {**proposal, "apply_count": attempt}
    retry = int((entry.processor_metadata or {}).get("retry_count", 0))
    # Retried recordings get their own keys so they never collide with an earlier run's events.
    key = (
        f"voice:{entry.id}:{index}:{attempt}"
        if not retry
        else f"voice:{entry.id}:r{retry}:{index}:{attempt}"
    )
    if proposal["kind"] == "habit_completion":
        return _apply_habit(
            session, entry, proposal, key, user_id=user_id, rollover_time=rollover_time
        )
    return _apply_routine_step(
        session, entry, proposal, key, user_id=user_id, rollover_time=rollover_time
    )


def refresh_entry_status(entry: VoiceInboxEntry) -> None:
    _refresh_status(entry)


def _refresh_status(entry: VoiceInboxEntry) -> None:
    pending = any(proposal.get("state") in REVIEW_STATES for proposal in entry.proposals)
    entry.status = "review_required" if pending else "transcribed"


def auto_apply(
    session: Session,
    entry: VoiceInboxEntry,
    *,
    user_id: str,
    rollover_time: time,
    enabled: bool,
    min_confidence: float,
    sparky=None,
    vikunja=None,
    task_project: int | None = None,
    timezone: str = "UTC",
) -> None:
    """Classify freshly submitted proposals and apply the clear ones."""
    updated = []
    for index, proposal in enumerate(entry.proposals):
        kind = proposal["kind"]
        if kind == "note":
            updated.append({**proposal, "state": "noted"})
        elif kind in voice_tasks.TASK_KINDS:
            updated.append(
                voice_tasks.classify(
                    proposal,
                    vikunja,
                    enabled=enabled,
                    min_confidence=min_confidence,
                    default_project=task_project,
                    timezone=timezone,
                )
            )
        elif kind == "meal_item":
            if not enabled:
                updated.append(_review(proposal, "auto-apply is turned off"))
            elif not proposal.get("match") and proposal.get("web_nutrition"):
                updated.append(log_web_meal_item(sparky, entry, proposal))
            elif not proposal.get("match"):
                reason = proposal.get("review_reason") or "no confident database match"
                updated.append(_review(proposal, reason))
            elif proposal["confidence"] < min_confidence:
                updated.append(_review(proposal, "the match was not confident enough"))
            elif sparky is not None and (guess := guessed_amount(session, sparky, entry, proposal)):
                updated.append(_review(proposal, guess))
            else:
                updated.append(log_meal_item(sparky, entry, proposal))
        elif kind not in ACTIONABLE_KINDS:
            updated.append(_review(proposal, "needs a decision"))
        elif not enabled:
            updated.append(_review(proposal, "auto-apply is turned off"))
        elif proposal["confidence"] < min_confidence:
            updated.append(_review(proposal, "the router was not confident enough"))
        elif date_mismatch(entry, proposal):
            updated.append(_review(proposal, "refers to a different day than the recording"))
        else:
            updated.append(
                _apply_one(
                    session, entry, index, proposal, user_id=user_id, rollover_time=rollover_time
                )
            )
    entry.proposals = updated
    _refresh_status(entry)


def date_mismatch(entry: VoiceInboxEntry, proposal: dict[str, Any]) -> bool:
    day = proposal.get("habit_day")
    return day is not None and day != entry.habit_day.isoformat()


def _proposal_at(entry: VoiceInboxEntry, index: int) -> dict[str, Any]:
    if index < 0 or index >= len(entry.proposals):
        raise DomainError(404, "proposal not found")
    return entry.proposals[index]


def _replace(entry: VoiceInboxEntry, index: int, proposal: dict[str, Any]) -> None:
    proposals = list(entry.proposals)
    proposals[index] = proposal
    entry.proposals = proposals
    _refresh_status(entry)


def apply_proposal(
    session: Session,
    entry: VoiceInboxEntry,
    index: int,
    *,
    user_id: str,
    rollover_time: time,
    sparky=None,
    quantity: float | None = None,
    unit: str | None = None,
    vikunja=None,
    task_project: int | None = None,
    timezone: str = "UTC",
) -> None:
    """User-confirmed apply of a reviewable or undone proposal.

    A meal item can be logged with the user's own amount in place of the worker's guess; either
    way the amount counts as confirmed, so the same amount per item is trusted next time.
    """
    proposal = _proposal_at(entry, index)
    if proposal["kind"] not in APPLIABLE_KINDS:
        raise DomainError(422, "only habit, routine-step, meal and task proposals can be applied")
    if proposal.get("state") == "applied":
        return
    if proposal["kind"] in voice_tasks.TASK_KINDS:
        applied = voice_tasks.apply(
            proposal, vikunja, default_project=task_project, timezone=timezone
        )
        _replace(entry, index, applied)
        return
    if proposal["kind"] == "meal_item":
        if not proposal.get("match"):
            raise DomainError(422, "paste the label or macros for this item instead")
        if quantity is not None:
            proposal = {**proposal, "quantity": quantity, "unit": unit or proposal.get("unit")}
        if not proposal.get("quantity") or not proposal.get("unit"):
            raise DomainError(422, "say how much was eaten")
        _replace(entry, index, log_meal_item(sparky, entry, {**proposal, "confirmed": True}))
        return
    _replace(
        entry,
        index,
        _apply_one(session, entry, index, proposal, user_id=user_id, rollover_time=rollover_time),
    )


def undo_proposal(
    session: Session,
    entry: VoiceInboxEntry,
    index: int,
    *,
    user_id: str,
    rollover_time: time,
    sparky=None,
    vikunja=None,
    now: datetime | None = None,
) -> None:
    """Reverse an applied proposal using the occurrence, step, diary entry or task it changed.

    Undoing a proposal that is already undone changes nothing, so a retried request (the app
    resending after a dropped answer) gets the entry back instead of a 409.
    """
    proposal = _proposal_at(entry, index)
    if proposal.get("state") == "undone":
        return
    if proposal.get("state") != "applied":
        raise DomainError(409, "only applied proposals can be undone")
    if proposal["kind"] in voice_tasks.TASK_KINDS:
        _replace(entry, index, voice_tasks.undo(proposal, vikunja))
        return
    if proposal["kind"] == "meal_item":
        undo_meal_item(sparky, proposal)
        _replace(entry, index, {**proposal, "state": "undone", "state_reason": None})
        return
    ref = proposal["applied_ref"]
    key = f"voice-undo:{entry.id}:{index}:{proposal.get('apply_count', 1)}"
    now = now or system_now()
    if proposal["kind"] == "habit_completion":
        occurrence = correct_occurrence(
            session,
            occurrence_id=uuid.UUID(ref["occurrence_id"]),
            user_id=user_id,
            new_status=ref["prior_status"],
            reason="voice auto-apply undone by user",
            source="voice",
            idempotency_key=key,
            occurred_at=now,
        )
        sync_steps_from_habit(session, occurrence, source="voice", when=now, key=key)
    else:
        routine = session.get(Routine, uuid.UUID(ref["routine_id"]))
        if routine is None or routine.user_id != user_id:
            raise DomainError(404, "routine not found")
        run = load_run(session, routine, datetime.fromisoformat(ref["day"]).date(), lock=True)
        if run is not None:
            step_id = uuid.UUID(ref["step_id"])
            unmark_step(session, run, step_id, source="voice", when=now, key=key)
            sync_habit_from_step(
                session,
                run,
                step_id,
                done=False,
                completion="full",
                source="voice",
                when=now,
                key=key,
                user_id=user_id,
                rollover_time=rollover_time,
            )
    _replace(entry, index, {**proposal, "state": "undone", "state_reason": None})


def dismiss_proposal(entry: VoiceInboxEntry, index: int) -> None:
    proposal = _proposal_at(entry, index)
    if proposal.get("state") == "applied":
        raise DomainError(409, "undo an applied proposal instead of dismissing it")
    _replace(entry, index, {**proposal, "state": "dismissed", "state_reason": None})
