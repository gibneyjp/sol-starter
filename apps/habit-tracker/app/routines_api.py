from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.clock import request_now
from app.models import Habit, Routine, RoutineStep, WakeOverride, WakeScheduleDay
from app.schemas import (
    GradeOverrideSet,
    MonthGradesRead,
    RestDaySet,
    RoutineAction,
    RoutineComplete,
    RoutineCreate,
    RoutineDayRead,
    RoutinePatch,
    RoutineRead,
    RoutineRunRead,
    RoutineStart,
    RoutineStepDone,
    RoutineStepRead,
    RoutineStepsReplace,
    TravelRead,
    TravelSet,
    WakeCalendarInput,
    WakeCalendarRead,
    WakeDayInput,
    WakeNextRead,
    WakeOverrideInput,
    WakeOverrideRead,
    WakeScheduleRead,
    WakeScheduleUpdate,
    WeeklyReviewRead,
)
from app.services.actions import DomainError, check_in_habit_day
from app.services.deep_work import close_stale
from app.services.grades import (
    DeepWorkRules,
    build_month_grades,
    clear_grade_override,
    set_grade_override,
)
from app.services.habit_day import operational_date
from app.services.links import sync_habit_from_step
from app.services.rest_days import clear_rest_day, rest_days_between, set_rest_day
from app.services.review import build_weekly_review
from app.services.routines import (
    active_steps,
    complete_run,
    existing_idempotent_run,
    get_or_create_run,
    load_routine,
    load_run,
    mark_step,
    replace_steps,
    routine_due,
    run_view,
    skip_step,
    start_run,
    unmark_step,
    wake_plan,
)
from app.services.travel import clear_travel, read_travel, set_travel
from app.services.wake_calendar import CalendarEvent, apply_calendar

router = APIRouter(prefix="/api/v1", tags=["routines"])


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
IdempotencyKey = Annotated[str | None, Header(alias="Idempotency-Key", max_length=150)]


def _owner(request: Request) -> str:
    return request.app.state.settings.owner_id


def _check_linked_habits(session: Session, owner: str, steps) -> None:
    habit_ids = {step.habit_id for step in steps if step.habit_id is not None}
    if not habit_ids:
        return
    found = set(
        session.scalars(select(Habit.id).where(Habit.id.in_(habit_ids), Habit.user_id == owner))
    )
    if found != habit_ids:
        raise DomainError(422, "linked habits must be your own existing habits")


def _sync_habit(session, request, run, step_id, *, done, completion, source, when, key) -> None:
    sync_habit_from_step(
        session,
        run,
        step_id,
        done=done,
        completion=completion,
        source=source,
        when=when,
        key=key,
        user_id=_owner(request),
        rollover_time=request.app.state.settings.habit_day_rollover_time,
    )


def _habit_day(request: Request, timezone: str) -> date:
    return operational_date(
        request_now(request),
        timezone=timezone,
        rollover_time=request.app.state.settings.habit_day_rollover_time,
    )


def _routine_read(routine: Routine) -> RoutineRead:
    return RoutineRead(
        id=routine.id,
        name=routine.name,
        description=routine.description,
        days_of_week=routine.days_of_week,
        timezone=routine.timezone,
        active=routine.active,
        steps=[RoutineStepRead.model_validate(step) for step in active_steps(routine)],
        created_at=routine.created_at,
        updated_at=routine.updated_at,
    )


# --- Wake schedule -------------------------------------------------------------------


@router.get("/wake/schedule", response_model=WakeScheduleRead)
def read_wake_schedule(session: DbSession, request: Request) -> WakeScheduleRead:
    rows = {
        row.weekday: row.wake_time
        for row in session.scalars(
            select(WakeScheduleDay).where(WakeScheduleDay.user_id == _owner(request))
        )
    }
    return WakeScheduleRead(
        timezone=request.app.state.settings.timezone,
        days=[WakeDayInput(weekday=day, wake_time=rows.get(day)) for day in range(7)],
    )


@router.put("/wake/schedule", response_model=WakeScheduleRead)
def update_wake_schedule(
    payload: WakeScheduleUpdate, session: DbSession, request: Request
) -> WakeScheduleRead:
    owner = _owner(request)
    existing = {
        row.weekday: row
        for row in session.scalars(select(WakeScheduleDay).where(WakeScheduleDay.user_id == owner))
    }
    for item in payload.days:
        row = existing.get(item.weekday)
        if row is None:
            session.add(
                WakeScheduleDay(user_id=owner, weekday=item.weekday, wake_time=item.wake_time)
            )
        else:
            row.wake_time = item.wake_time
    session.flush()
    return read_wake_schedule(session, request)


def _calendar_today(request: Request) -> date:
    # Wake times belong to calendar mornings, not habit days: at 01:30 the next alarm
    # is later this same calendar morning even though the habit day is still yesterday.
    return request_now(request).astimezone(ZoneInfo(request.app.state.settings.timezone)).date()


@router.get("/wake/overrides", response_model=list[WakeOverrideRead])
def list_wake_overrides(session: DbSession, request: Request) -> list[WakeOverride]:
    return list(
        session.scalars(
            select(WakeOverride)
            .where(
                WakeOverride.user_id == _owner(request),
                WakeOverride.wake_date >= _calendar_today(request),
            )
            .order_by(WakeOverride.wake_date)
            .limit(60)
        )
    )


@router.put("/wake/overrides/{wake_date}", response_model=WakeOverrideRead)
def set_wake_override(
    wake_date: date, payload: WakeOverrideInput, session: DbSession, request: Request
) -> WakeOverride:
    if wake_date < _calendar_today(request):
        raise DomainError(422, "past mornings cannot be changed")
    owner = _owner(request)
    override = session.scalar(
        select(WakeOverride).where(
            WakeOverride.user_id == owner, WakeOverride.wake_date == wake_date
        )
    )
    if override is None:
        override = WakeOverride(user_id=owner, wake_date=wake_date)
        session.add(override)
    override.wake_time = payload.wake_time
    override.note = payload.note
    session.flush()
    return override


@router.delete("/wake/overrides/{wake_date}", status_code=status.HTTP_204_NO_CONTENT)
def clear_wake_override(wake_date: date, session: DbSession, request: Request) -> Response:
    override = session.scalar(
        select(WakeOverride).where(
            WakeOverride.user_id == _owner(request), WakeOverride.wake_date == wake_date
        )
    )
    if override is None:
        raise DomainError(404, "no override for that morning")
    session.delete(override)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/wake/next", response_model=WakeNextRead)
def next_wake(
    session: DbSession,
    request: Request,
    days: int = Query(default=7, ge=1, le=31),
) -> WakeNextRead:
    timezone = request.app.state.settings.timezone
    now = request_now(request)
    # Look one day past the requested window so a passed alarm today still finds tomorrow's.
    plan = wake_plan(
        session,
        user_id=_owner(request),
        timezone=timezone,
        start=_calendar_today(request),
        days=days + 1,
    )
    upcoming = [item for item in plan if item.wake_at is None or item.wake_at > now][:days]
    following = next((item for item in plan if item.wake_at and item.wake_at > now), None)
    return WakeNextRead(timezone=timezone, next=following, upcoming=upcoming)


@router.post("/wake/calendar", response_model=WakeCalendarRead)
def wake_from_calendar(
    payload: WakeCalendarInput, session: DbSession, request: Request
) -> WakeCalendarRead:
    """Move one morning's alarm earlier for an early calendar event, or undo an earlier move.

    Mornings the user changed by hand are left alone (``manual``).
    """
    if payload.wake_date < _calendar_today(request):
        raise DomainError(422, "past mornings cannot be changed")
    result = apply_calendar(
        session,
        user_id=_owner(request),
        timezone=request.app.state.settings.timezone,
        wake_date=payload.wake_date,
        events=[CalendarEvent(title=e.title, start=e.start) for e in payload.events],
        lead_minutes=payload.lead_minutes,
        now=request_now(request),
    )
    return WakeCalendarRead(**result.__dict__)


# --- Routines ------------------------------------------------------------------------


@router.get("/routines", response_model=list[RoutineRead])
def list_routines(
    session: DbSession, request: Request, include_inactive: bool = False
) -> list[RoutineRead]:
    query = (
        select(Routine)
        .where(Routine.user_id == _owner(request))
        .options(selectinload(Routine.steps))
        .order_by(Routine.name)
    )
    if not include_inactive:
        query = query.where(Routine.active.is_(True))
    return [_routine_read(routine) for routine in session.scalars(query).unique()]


@router.post("/routines", response_model=RoutineRead, status_code=status.HTTP_201_CREATED)
def create_routine(payload: RoutineCreate, session: DbSession, request: Request) -> RoutineRead:
    owner = _owner(request)
    duplicate = session.scalar(
        select(Routine.id).where(Routine.user_id == owner, Routine.name == payload.name)
    )
    if duplicate is not None:
        raise DomainError(409, "a routine with that name already exists")
    _check_linked_habits(session, owner, payload.steps)
    routine = Routine(
        user_id=owner,
        name=payload.name,
        description=payload.description,
        days_of_week=payload.days_of_week,
        timezone=payload.timezone or request.app.state.settings.timezone,
        active=payload.active,
    )
    session.add(routine)
    for position, step in enumerate(payload.steps):
        session.add(
            RoutineStep(
                routine=routine,
                position=position,
                name=step.name,
                minimum_name=step.minimum_name,
                habit_id=step.habit_id,
                archived=False,
            )
        )
    session.flush()
    return _routine_read(load_routine(session, routine.id, owner))


@router.patch("/routines/{routine_id}", response_model=RoutineRead)
def patch_routine(
    routine_id: uuid.UUID, payload: RoutinePatch, session: DbSession, request: Request
) -> RoutineRead:
    routine = load_routine(session, routine_id, _owner(request))
    for field, value in payload.model_dump(exclude_unset=True).items():
        if value is None and field in {"name", "days_of_week", "active"}:
            raise DomainError(422, f"{field} cannot be null")
        setattr(routine, field, value)
    session.flush()
    return _routine_read(routine)


@router.put("/routines/{routine_id}/steps", response_model=RoutineRead)
def replace_routine_steps(
    routine_id: uuid.UUID, payload: RoutineStepsReplace, session: DbSession, request: Request
) -> RoutineRead:
    owner = _owner(request)
    routine = load_routine(session, routine_id, owner)
    _check_linked_habits(session, owner, payload.steps)
    replace_steps(session, routine, payload.steps)
    return _routine_read(load_routine(session, routine_id, owner))


@router.get("/routines/day", response_model=RoutineDayRead)
def routines_on_day(
    session: DbSession, request: Request, day: date | None = None
) -> RoutineDayRead:
    timezone = request.app.state.settings.timezone
    current_day = _habit_day(request, timezone)
    selected = day or current_day
    if selected > current_day:
        raise DomainError(422, "future habit days cannot be selected")
    routines = session.scalars(
        select(Routine)
        .where(Routine.user_id == _owner(request))
        .options(selectinload(Routine.steps))
        .order_by(Routine.name)
    ).unique()
    views = []
    for routine in routines:
        run = load_run(session, routine, selected)
        # Inactive or unscheduled routines still show a day they were actually used.
        if run is None and (not routine.active or not routine_due(session, routine, selected)):
            continue
        views.append(run_view(routine, selected, run, current_day=current_day))
    return RoutineDayRead(
        day=selected,
        current_day=current_day,
        is_current=selected == current_day,
        routines=views,
    )


def _action_target(
    session: Session, request: Request, routine_id: uuid.UUID, payload: RoutineAction
) -> tuple[Routine, date, date, datetime]:
    routine = load_routine(session, routine_id, _owner(request))
    current_day = _habit_day(request, routine.timezone)
    day = payload.day or current_day
    if day > current_day:
        raise DomainError(422, "future habit days cannot be changed")
    if not routine.active:
        raise DomainError(409, "routine is inactive")
    if not routine_due(session, routine, day):
        raise DomainError(409, "routine is not scheduled on that day")
    when = (payload.occurred_at or request_now(request)).astimezone(UTC)
    if payload.occurred_at is not None:
        check_in_habit_day(
            when,
            now=request_now(request),
            timezone=routine.timezone,
            local_date=day,
            rollover_time=request.app.state.settings.habit_day_rollover_time,
        )
    return routine, day, current_day, when


def _replay_or_none(session, payload, key, action, routine, current_day):
    run = existing_idempotent_run(
        session, source=payload.source, idempotency_key=key, action=action, routine=routine
    )
    if run is None:
        return None
    return run_view(routine, run.local_date, run, current_day=current_day)


@router.post("/routines/{routine_id}/start", response_model=RoutineRunRead)
def start_routine(
    routine_id: uuid.UUID,
    payload: RoutineStart,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> RoutineRunRead:
    routine, day, current_day, when = _action_target(session, request, routine_id, payload)
    replay = _replay_or_none(session, payload, idempotency_key, "start", routine, current_day)
    if replay is not None:
        return replay
    run = get_or_create_run(session, routine, day)
    start_run(
        session,
        run,
        started_by=payload.started_by,
        source=payload.source,
        when=when,
        key=idempotency_key,
    )
    return run_view(routine, day, run, current_day=current_day)


@router.post("/routines/{routine_id}/steps/{step_id}/done", response_model=RoutineRunRead)
def mark_routine_step(
    routine_id: uuid.UUID,
    step_id: uuid.UUID,
    payload: RoutineStepDone,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> RoutineRunRead:
    routine, day, current_day, when = _action_target(session, request, routine_id, payload)
    replay = _replay_or_none(session, payload, idempotency_key, "step_done", routine, current_day)
    if replay is not None:
        return replay
    run = get_or_create_run(session, routine, day)
    changed = mark_step(
        session,
        run,
        step_id,
        completion=payload.completion,
        source=payload.source,
        when=when,
        key=idempotency_key,
    )
    if changed:
        _sync_habit(
            session,
            request,
            run,
            step_id,
            done=True,
            completion=payload.completion,
            source=payload.source,
            when=when,
            key=idempotency_key,
        )
    return run_view(routine, day, run, current_day=current_day)


@router.post("/routines/{routine_id}/steps/{step_id}/undo", response_model=RoutineRunRead)
def undo_routine_step(
    routine_id: uuid.UUID,
    step_id: uuid.UUID,
    payload: RoutineAction,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> RoutineRunRead:
    routine, day, current_day, when = _action_target(session, request, routine_id, payload)
    replay = _replay_or_none(session, payload, idempotency_key, "step_undone", routine, current_day)
    if replay is not None:
        return replay
    run = get_or_create_run(session, routine, day)
    cleared = unmark_step(
        session, run, step_id, source=payload.source, when=when, key=idempotency_key
    )
    if cleared != "skipped":
        # Undoing a skip never touches a linked habit, because skips never propagate.
        _sync_habit(
            session,
            request,
            run,
            step_id,
            done=False,
            completion="full",
            source=payload.source,
            when=when,
            key=idempotency_key,
        )
    return run_view(routine, day, run, current_day=current_day)


@router.post("/routines/{routine_id}/steps/{step_id}/skip", response_model=RoutineRunRead)
def skip_routine_step(
    routine_id: uuid.UUID,
    step_id: uuid.UUID,
    payload: RoutineAction,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> RoutineRunRead:
    """Skip one step for the day. Skips count as not done and never touch a linked habit."""
    routine, day, current_day, when = _action_target(session, request, routine_id, payload)
    replay = _replay_or_none(
        session, payload, idempotency_key, "step_skipped", routine, current_day
    )
    if replay is not None:
        return replay
    run = get_or_create_run(session, routine, day)
    skip_step(session, run, step_id, source=payload.source, when=when, key=idempotency_key)
    return run_view(routine, day, run, current_day=current_day)


@router.post("/routines/{routine_id}/complete", response_model=RoutineRunRead)
def complete_routine(
    routine_id: uuid.UUID,
    payload: RoutineComplete,
    session: DbSession,
    request: Request,
    idempotency_key: IdempotencyKey = None,
) -> RoutineRunRead:
    """Mark all remaining steps done, optionally except some: 'all except stretching'."""
    routine, day, current_day, when = _action_target(session, request, routine_id, payload)
    replay = _replay_or_none(session, payload, idempotency_key, "complete", routine, current_day)
    if replay is not None:
        return replay
    run = get_or_create_run(session, routine, day)
    marked = complete_run(
        session,
        run,
        completion=payload.completion,
        except_step_ids=payload.except_step_ids,
        source=payload.source,
        when=when,
        key=idempotency_key,
    )
    for step_id in marked:
        _sync_habit(
            session,
            request,
            run,
            step_id,
            done=True,
            completion=payload.completion,
            source=payload.source,
            when=when,
            key=f"{idempotency_key}:{step_id}" if idempotency_key else None,
        )
    return run_view(routine, day, run, current_day=current_day)


# --- Weekly review --------------------------------------------------------------------


@router.get("/review/weekly", response_model=WeeklyReviewRead)
def weekly_review(
    session: DbSession, request: Request, day: date | None = None
) -> WeeklyReviewRead:
    """The Monday-to-Sunday week containing ``day`` (default: this week)."""
    timezone = request.app.state.settings.timezone
    current_day = _habit_day(request, timezone)
    selected = day or current_day
    if selected > current_day:
        raise DomainError(422, "future weeks cannot be reviewed")
    return build_weekly_review(
        session,
        user_id=_owner(request),
        timezone=timezone,
        selected_day=selected,
        current_day=current_day,
        now=request_now(request),
    )


# --- Rest days -------------------------------------------------------------------------


@router.put("/days/{day}/rest")
def mark_rest_day(day: date, payload: RestDaySet, session: DbSession, request: Request) -> dict:
    """Take a habit day off: skip its open habits (streaks hold) and leave it out of grades."""
    return set_rest_day(
        session,
        user_id=_owner(request),
        day=day,
        current_day=_habit_day(request, request.app.state.settings.timezone),
        reason=payload.reason,
        now=request_now(request),
    )


@router.delete("/days/{day}/rest")
def unmark_rest_day(day: date, session: DbSession, request: Request) -> dict:
    """Undo a rest day: reopen exactly the habits it skipped."""
    return clear_rest_day(
        session,
        user_id=_owner(request),
        day=day,
        current_day=_habit_day(request, request.app.state.settings.timezone),
        now=request_now(request),
    )


@router.get("/days/rest")
def list_rest_days(
    session: DbSession, request: Request, start: date, end: date
) -> dict[str, list[date]]:
    """Rest days between two dates, inclusive."""
    if (end - start).days > 366:
        raise DomainError(422, "ask for a year or less")
    return {"days": sorted(rest_days_between(session, _owner(request), start, end))}


# --- Travel mode ------------------------------------------------------------------------


@router.get("/travel", response_model=TravelRead)
def get_travel(session: DbSession, request: Request) -> dict:
    """Whether travel mode is on, the habits it keeps, and the last trips."""
    return read_travel(
        session,
        user_id=_owner(request),
        current_day=_habit_day(request, request.app.state.settings.timezone),
    )


@router.put("/travel", response_model=TravelRead)
def turn_travel_on(payload: TravelSet, session: DbSession, request: Request) -> dict:
    """Turn travel mode on, or replace the kept habits (and the start) while it is on."""
    return set_travel(
        session,
        user_id=_owner(request),
        habit_ids=payload.habit_ids,
        start_day=payload.start_day,
        current_day=_habit_day(request, request.app.state.settings.timezone),
        now=request_now(request),
    )


@router.delete("/travel", response_model=TravelRead)
def turn_travel_off(session: DbSession, request: Request) -> dict:
    """Turn travel mode off; today is a normal day again."""
    return clear_travel(
        session,
        user_id=_owner(request),
        current_day=_habit_day(request, request.app.state.settings.timezone),
        now=request_now(request),
    )


# --- Daily grades ---------------------------------------------------------------------


@router.put("/days/{day}/grade")
def override_grade(
    day: date, payload: GradeOverrideSet, session: DbSession, request: Request
) -> dict:
    """Set a past habit day's letter by hand, for a day that was not logged."""
    return set_grade_override(
        session,
        user_id=_owner(request),
        day=day,
        current_day=_habit_day(request, request.app.state.settings.timezone),
        letter=payload.letter,
        reason=payload.reason,
    )


@router.delete("/days/{day}/grade")
def clear_grade(day: date, session: DbSession, request: Request) -> dict:
    """Go back to the day's measured grade."""
    return clear_grade_override(session, user_id=_owner(request), day=day)


@router.get("/grades/month", response_model=MonthGradesRead)
def month_grades(session: DbSession, request: Request, day: date | None = None) -> MonthGradesRead:
    """Every habit day's grade in the calendar month containing ``day`` (default: this month)."""
    timezone = request.app.state.settings.timezone
    current_day = _habit_day(request, timezone)
    selected = day or current_day
    if selected.replace(day=1) > current_day.replace(day=1):
        raise DomainError(422, "future months cannot be graded")
    settings = request.app.state.settings
    close_stale(
        session,
        _owner(request),
        today=current_day,
        timezone=timezone,
        rollover=settings.habit_day_rollover_time,
    )
    return build_month_grades(
        session,
        user_id=_owner(request),
        timezone=timezone,
        selected_day=selected,
        current_day=current_day,
        now=request_now(request),
        deep_rules=DeepWorkRules.from_settings(settings),
    )
