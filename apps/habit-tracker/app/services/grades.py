"""Daily grades: one letter per habit day, earned only from what Sol measured that day.

A day is graded from three measured sources, each scored 0-100:

- habits: every scheduled occurrence. Full completion earns full credit, a minimum version
  earns ``MINIMUM_CREDIT``, a miss earns nothing, and an intentional skip is left out.
- routines: each routine that applied that day, by the share of its steps checked off
  (a step done in its minimum form earns ``MINIMUM_CREDIT``).
- wake: on mornings with a planned alarm, how soon after the planned time **Get out of bed**
  was checked off. A check-off from the bedside button or Home Assistant always counts; one made
  by hand on the dashboard or by voice counts only within ``WAKE_MANUAL_WINDOW_MINUTES`` of the
  alarm, because a check-off made while logging the day that evening says nothing about when the
  user got up. Mornings without a usable time are left out here; an unchecked step already costs
  credit in the routines category.

The day's score is the weighted mean of the categories that measured something; a category
with nothing measured drops out and the remaining weights are rescaled. A day with nothing
measured at all is "not measured" rather than failed. Grades are derived on every request
from the canonical event history, so corrections and late check-offs update past grades.

The day still in progress is graded provisionally from what has already been decided: open
habits, unfinished routines, and a morning not yet started are not counted against it.

From ``deep_work_grades_from`` on a fourth category, deep work, joins at 35% with
habits 35%, routines 20%, and getting up 10%. Unlike the others it never drops out on a day that
is not a rest day: no deep work scores 0, so a day with everything else perfect lands at 65. The
current day leaves it out until the day's target is reached. An A also needs a deep work score of
at least 90; a higher total without it is held at 89.9. Days before that date keep the original
formula, so history does not change.

A travel day (services/travel.py) is graded on the habits kept while away and nothing else: no
deep work, routines or getting up, and no A cap.
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import GradeOverride, Habit, HabitOccurrence, Routine, RoutineRun
from app.schemas import (
    DayGradeRead,
    GradeCategoryRead,
    GradeItemRead,
    MonthGradesRead,
    ReviewWakeDay,
)
from app.services import deep_work
from app.services.actions import DomainError
from app.services.rest_days import rest_days_between
from app.services.review import (
    WAKE_GRACE_MINUTES,
    WAKE_LIVE_SOURCES,  # noqa: F401 (kept importable from here)
    WAKE_MANUAL_WINDOW_MINUTES,  # noqa: F401
    _wake_review,
    wake_measured,
)
from app.services.routines import routine_applies, run_view
from app.services.scheduler import as_utc
from app.services.travel_days import travel_days_between

WEIGHTS = {"habits": 0.5, "routines": 0.3, "wake": 0.2}
DEEP_WORK_WEIGHTS = {"deep_work": 0.35, "habits": 0.35, "routines": 0.2, "wake": 0.1}
LABELS = {
    "deep_work": "Deep work",
    "habits": "Habits",
    "routines": "Routines",
    "wake": "Getting up",
}
MINIMUM_CREDIT = 0.75
# Getting up within WAKE_GRACE_MINUTES (review.py) of the planned time earns full wake credit,
# and credit falls linearly to nothing at this many minutes late.
WAKE_ZERO_MINUTES = 60
LETTERS = [(90, "A"), (80, "B"), (70, "C"), (60, "D")]
# A grade set by hand counts in averages as the middle of its letter's band.
OVERRIDE_SCORES = {"A": 95.0, "B": 85.0, "C": 75.0, "D": 65.0, "F": 50.0}


def letter_for(score: float | None) -> str | None:
    if score is None:
        return None
    for threshold, letter in LETTERS:
        if score >= threshold:
            return letter
    return "F"


def month_bounds(day: date) -> tuple[date, date]:
    last = calendar.monthrange(day.year, day.month)[1]
    return day.replace(day=1), day.replace(day=last)


def _days(start: date, end: date) -> list[date]:
    return [start + timedelta(days=offset) for offset in range((end - start).days + 1)]


def _category_score(items: list[GradeItemRead]) -> float | None:
    counted = [item.credit for item in items if item.credit is not None]
    if not counted:
        return None
    return round(sum(counted) / len(counted) * 100, 1)


def _habit_items(
    session: Session,
    *,
    user_id: str,
    start: date,
    end: date,
    now: datetime,
    travel: dict[date, set[str]],
) -> dict[date, list[GradeItemRead]]:
    rows = session.execute(
        select(HabitOccurrence, Habit.name)
        .join(Habit)
        .where(
            Habit.user_id == user_id,
            HabitOccurrence.local_date >= start,
            HabitOccurrence.local_date <= end,
        )
        .order_by(HabitOccurrence.local_date, Habit.name)
    ).all()
    result: dict[date, list[GradeItemRead]] = defaultdict(list)
    for occurrence, name in rows:
        status = occurrence.status
        if status == "canceled":
            continue
        kept = travel.get(occurrence.local_date)
        if kept is not None and str(occurrence.habit_id) not in kept:
            continue
        if status == "completed":
            item = GradeItemRead(name=name, outcome="completed", credit=1.0, detail="Done")
        elif status == "minimum_completed":
            item = GradeItemRead(
                name=name,
                outcome="minimum",
                credit=MINIMUM_CREDIT,
                detail=f"Minimum version, {round(MINIMUM_CREDIT * 100)}% credit",
            )
        elif status == "skipped":
            item = GradeItemRead(
                name=name, outcome="skipped", credit=None, detail="Skipped on purpose, not counted"
            )
        elif status in {"pending", "in_progress"} and as_utc(occurrence.due_at) > as_utc(now):
            item = GradeItemRead(
                name=name, outcome="open", credit=None, detail="Still open, not counted yet"
            )
        else:
            item = GradeItemRead(name=name, outcome="missed", credit=0.0, detail="Not recorded")
        result[occurrence.local_date].append(item)
    return result


def _routine_items(
    session: Session, *, user_id: str, days: list[date], current_day: date
) -> dict[date, list[GradeItemRead]]:
    result: dict[date, list[GradeItemRead]] = defaultdict(list)
    routines = session.scalars(
        select(Routine)
        .where(Routine.user_id == user_id)
        .options(selectinload(Routine.steps))
        .order_by(Routine.name)
    ).unique()
    for routine in routines:
        created = as_utc(routine.created_at).astimezone(ZoneInfo(routine.timezone)).date()
        runs = {
            run.local_date: run
            for run in session.scalars(
                select(RoutineRun)
                .where(RoutineRun.routine_id == routine.id, RoutineRun.local_date.in_(days))
                .options(selectinload(RoutineRun.events))
            )
        }
        for day in days:
            run = runs.get(day)
            if day < created or not (run or (routine.active and routine_applies(routine, day))):
                continue
            view = run_view(routine, day, run, current_day=current_day)
            total = view.total_steps
            if not total:
                continue
            done = view.completed_steps
            if day == current_day and view.status != "completed":
                item = GradeItemRead(
                    name=routine.name,
                    outcome="open",
                    credit=None,
                    detail=f"{done} of {total} steps so far, not counted yet",
                )
            else:
                credit = (
                    sum(
                        (MINIMUM_CREDIT if step.completion == "minimum" else 1.0)
                        for step in view.steps
                        if step.done
                    )
                    / total
                )
                missing = [step.name for step in view.steps if not step.done]
                if done == total:
                    outcome = "completed"
                    detail = f"All {total} steps"
                    minimum = sum(step.completion == "minimum" for step in view.steps)
                    if minimum:
                        detail += f", {minimum} in minimum form"
                elif done:
                    outcome = "partial"
                    detail = f"{done} of {total} steps; missed {', '.join(missing)}"
                else:
                    outcome = "missed"
                    detail = f"None of {total} steps recorded"
                item = GradeItemRead(
                    name=routine.name, outcome=outcome, credit=round(credit, 4), detail=detail
                )
            result[day].append(item)
    return result


def _wake_credit(minutes_after: int) -> float:
    if minutes_after <= WAKE_GRACE_MINUTES:
        return 1.0
    if minutes_after >= WAKE_ZERO_MINUTES:
        return 0.0
    span = WAKE_ZERO_MINUTES - WAKE_GRACE_MINUTES
    return round(1 - (minutes_after - WAKE_GRACE_MINUTES) / span, 4)


def _wake_item(wake: ReviewWakeDay, *, current_day: date, zone: ZoneInfo) -> GradeItemRead | None:
    if wake.planned_time is None:
        return None
    planned = wake.planned_time.strftime("%-I:%M %p")
    name = f"Alarm at {planned}"
    if wake.got_up_at is None or wake.minutes_after_planned is None:
        if wake.wake_date == current_day:
            return GradeItemRead(
                name=name, outcome="open", credit=None, detail="Not up yet, not counted yet"
            )
        return GradeItemRead(
            name=name,
            outcome="not_recorded",
            credit=None,
            detail="No wake-up time was recorded after this alarm",
        )
    got_up = wake.got_up_at.astimezone(zone).strftime("%-I:%M %p")
    after = wake.minutes_after_planned
    if not wake_measured(wake.got_up_source, after):
        return GradeItemRead(
            name=name,
            outcome="not_recorded",
            credit=None,
            detail=f"Get out of bed was logged later, at {got_up}, so the wake time is unknown",
        )
    credit = _wake_credit(after)
    if after <= WAKE_GRACE_MINUTES:
        when = "on time" if after >= -WAKE_GRACE_MINUTES else f"{-after} min early"
        return GradeItemRead(
            name=name, outcome="on_time", credit=credit, detail=f"Up at {got_up}, {when}"
        )
    return GradeItemRead(
        name=name,
        outcome="late",
        credit=credit,
        detail=f"Up at {got_up}, {after} min after the alarm",
    )


@dataclass(frozen=True)
class DeepWorkRules:
    """Settings that turn on deep work grading; ``None`` keeps the original formula."""

    grades_from: date
    weekday_target: int
    weekend_target: int
    stretch_extra: int

    @classmethod
    def from_settings(cls, settings) -> DeepWorkRules:
        return cls(
            grades_from=settings.deep_work_grades_from,
            weekday_target=settings.deep_work_weekday_target_minutes,
            weekend_target=settings.deep_work_weekend_target_minutes,
            stretch_extra=settings.deep_work_stretch_extra_minutes,
        )

    def targets(self, day: date) -> deep_work.Targets:
        return deep_work.targets_for(
            day,
            weekday_target=self.weekday_target,
            weekend_target=self.weekend_target,
            extra=self.stretch_extra,
        )


def grade_day(
    day: date,
    *,
    current_day: date,
    sources: dict[str, list[GradeItemRead]],
    deep: deep_work.DayScore | None = None,
) -> DayGradeRead:
    """Grade one day. Passing ``deep`` grades it with the deep work formula."""
    if day > current_day:
        return DayGradeRead(
            day=day, status="future", final=False, score=None, letter=None, categories=[]
        )
    weights = DEEP_WORK_WEIGHTS if deep is not None else WEIGHTS
    scored = {key: _category_score(sources.get(key, [])) for key in weights}
    if deep is not None:
        sources = {**sources, "deep_work": deep.items}
        scored["deep_work"] = deep.score
    measured_weight = sum(weights[key] for key, score in scored.items() if score is not None)
    categories = []
    for key, weight in weights.items():
        items = sources.get(key, [])
        if not items:
            continue
        share = weight / measured_weight if scored[key] is not None and measured_weight else 0.0
        categories.append(
            GradeCategoryRead(
                key=key,
                label=LABELS[key],
                weight=round(share, 4),
                score=scored[key],
                items=items,
            )
        )
    score = None
    if measured_weight:
        score = round(
            sum(weights[key] * value for key, value in scored.items() if value is not None)
            / measured_weight,
            1,
        )
    note = None
    if (
        deep is not None
        and score is not None
        and score >= 90
        and (deep.score is None or deep.score < deep_work.A_GATE_SCORE)
    ):
        score = deep_work.A_CAP_SCORE
        note = (
            "Held under an A: an A needs a deep work score of 90, which takes "
            f"{deep_work.format_minutes(deep.targets.stretch)} with strong reflections"
        )
    if day == current_day:
        status = "in_progress"
    else:
        status = "graded" if score is not None else "not_measured"
    return DayGradeRead(
        day=day,
        status=status,
        final=day < current_day,
        score=score,
        letter=letter_for(score),
        categories=categories,
        formula="deep_work" if deep is not None else "habits",
        note=note,
    )


def grade_overrides_between(
    session: Session, user_id: str, start: date, end: date
) -> dict[date, GradeOverride]:
    rows = session.scalars(
        select(GradeOverride).where(
            GradeOverride.user_id == user_id,
            GradeOverride.local_date >= start,
            GradeOverride.local_date <= end,
        )
    )
    return {row.local_date: row for row in rows}


def set_grade_override(
    session: Session,
    *,
    user_id: str,
    day: date,
    current_day: date,
    letter: str,
    reason: str | None,
) -> dict:
    """Set a past day's letter by hand. Today is still being earned, so it cannot be set."""
    if day >= current_day:
        raise DomainError(422, "only a past day's grade can be set by hand")
    if letter not in OVERRIDE_SCORES:
        raise DomainError(422, "the grade must be A, B, C, D or F")
    row = session.scalars(
        select(GradeOverride).where(
            GradeOverride.user_id == user_id, GradeOverride.local_date == day
        )
    ).first()
    if row is None:
        session.add(
            GradeOverride(user_id=user_id, local_date=day, letter=letter, reason=reason or None)
        )
    else:
        row.letter = letter
        row.reason = reason or None
    session.commit()
    return {"day": day, "letter": letter, "reason": reason or None}


def clear_grade_override(session: Session, *, user_id: str, day: date) -> dict:
    row = session.scalars(
        select(GradeOverride).where(
            GradeOverride.user_id == user_id, GradeOverride.local_date == day
        )
    ).first()
    if row is not None:
        session.delete(row)
        session.commit()
    return {"day": day, "letter": None}


def _overridden(graded: DayGradeRead, override: GradeOverride) -> DayGradeRead:
    """The day with its letter set by hand; the measured breakdown stays for reference."""
    measured = (
        f"measured {graded.letter} ({graded.score:g})"
        if graded.score is not None
        else "nothing measured"
    )
    note = f"Set by hand to {override.letter}; {measured}"
    if override.reason:
        note = f"{note}. {override.reason}"
    return graded.model_copy(
        update={
            "status": "graded",
            "score": OVERRIDE_SCORES[override.letter],
            "letter": override.letter,
            "note": note,
            "overridden": True,
        }
    )


def build_month_grades(
    session: Session,
    *,
    user_id: str,
    timezone: str,
    selected_day: date,
    current_day: date,
    now: datetime,
    deep_rules: DeepWorkRules | None = None,
) -> MonthGradesRead:
    month_start, month_end = month_bounds(selected_day)
    measured_days = _days(month_start, min(month_end, current_day))
    travel = travel_days_between(session, user_id, month_start, min(month_end, current_day))
    # Routines, deep work and getting up are measured on the days at home only.
    home_days = [day for day in measured_days if day not in travel]
    habits: dict[date, list[GradeItemRead]] = {}
    routines: dict[date, list[GradeItemRead]] = {}
    wake: dict[date, list[GradeItemRead]] = {}
    if measured_days:
        habits = _habit_items(
            session,
            user_id=user_id,
            start=month_start,
            end=measured_days[-1],
            now=now,
            travel=travel,
        )
        routines = _routine_items(session, user_id=user_id, days=home_days, current_day=current_day)
        zone = ZoneInfo(timezone)
        for wake_day in _wake_review(
            session, user_id=user_id, timezone=timezone, days=home_days
        ).days:
            item = _wake_item(wake_day, current_day=current_day, zone=zone)
            if item is not None:
                wake[wake_day.wake_date] = [item]
    rest = rest_days_between(session, user_id, month_start, month_end)
    deep_scores: dict[date, deep_work.DayScore] = {}
    if deep_rules is not None and measured_days and measured_days[-1] >= deep_rules.grades_from:
        first = max(month_start, deep_rules.grades_from)
        rows = deep_work.sessions_between(session, user_id, first, measured_days[-1])
        for day in home_days:
            if day < first or day in rest:
                continue
            deep_scores[day] = deep_work.score_day(
                rows.get(day, []),
                deep_rules.targets(day),
                now=now,
                is_current_day=day == current_day,
            )
    days = [
        DayGradeRead(
            day=day, status="rest", final=day < current_day, score=None, letter=None, categories=[]
        )
        if day in rest and day <= current_day
        else grade_day(
            day,
            current_day=current_day,
            sources={
                "habits": habits.get(day, []),
                "routines": routines.get(day, []),
                "wake": wake.get(day, []),
            },
            deep=deep_scores.get(day),
        )
        for day in _days(month_start, month_end)
    ]
    days = [
        day.model_copy(update={"travel": True})
        if day.day in travel and day.status != "rest"
        else day
        for day in days
    ]
    # A hand-set letter replaces a closed day's measured one. Rest days stay rest days.
    overrides = grade_overrides_between(session, user_id, month_start, month_end)
    days = [
        _overridden(day, overrides[day.day])
        if day.day in overrides and day.final and day.status != "rest"
        else day
        for day in days
    ]
    finals = [day.score for day in days if day.final and day.score is not None]
    average = round(sum(finals) / len(finals), 1) if finals else None
    return MonthGradesRead(
        month_start=month_start,
        month_end=month_end,
        current_day=current_day,
        days=days,
        graded_days=len(finals),
        average_score=average,
        average_letter=letter_for(average),
    )
