from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    false,
)
from sqlalchemy import (
    text as sql_text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


class Identity(Base):
    __tablename__ = "identities"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    habits: Mapped[list[Habit]] = relationship(back_populates="identity")

    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_identity_user_name"),)


class Habit(Base):
    __tablename__ = "habits"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(80), nullable=False)
    identity_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("identities.id", ondelete="SET NULL")
    )
    habit_type: Mapped[str] = mapped_column(String(32), nullable=False)
    target_value: Mapped[Decimal | None] = mapped_column(Numeric(12, 3))
    target_unit: Mapped[str | None] = mapped_column(String(40))
    minimum_value: Mapped[Decimal | None] = mapped_column(Numeric(12, 3))
    minimum_unit: Mapped[str | None] = mapped_column(String(40))
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    preferred_time: Mapped[time] = mapped_column(Time, nullable=False)
    allow_minimum_consistency: Mapped[bool] = mapped_column(Boolean, default=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    # When set, SparkyFitness can check the habit off (app/services/fitness.py). Manual
    # check-offs keep working either way.
    auto_source: Mapped[str | None] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    identity: Mapped[Identity | None] = relationship(back_populates="habits")
    schedules: Mapped[list[HabitSchedule]] = relationship(
        back_populates="habit", cascade="all, delete-orphan"
    )
    occurrences: Mapped[list[HabitOccurrence]] = relationship(back_populates="habit")
    events: Mapped[list[HabitEvent]] = relationship(back_populates="habit")

    __table_args__ = (Index("ix_habit_user_active", "user_id", "active"),)


class HabitSchedule(Base):
    __tablename__ = "habit_schedules"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    habit_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("habits.id", ondelete="CASCADE"), nullable=False, index=True
    )
    schedule_type: Mapped[str] = mapped_column(String(32), nullable=False)
    schedule_configuration: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    effective_until: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    habit: Mapped[Habit] = relationship(back_populates="schedules")
    occurrences: Mapped[list[HabitOccurrence]] = relationship(back_populates="schedule")

    __table_args__ = (
        Index("ix_schedule_habit_effective", "habit_id", "effective_from", "effective_until"),
    )


class HabitOccurrence(Base):
    __tablename__ = "habit_occurrences"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    habit_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("habits.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    schedule_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("habit_schedules.id", ondelete="RESTRICT"), nullable=False
    )
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    local_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    habit: Mapped[Habit] = relationship(back_populates="occurrences")
    schedule: Mapped[HabitSchedule] = relationship(back_populates="occurrences")
    events: Mapped[list[HabitEvent]] = relationship(back_populates="occurrence")
    reminders: Mapped[list[Reminder]] = relationship(back_populates="occurrence")

    __table_args__ = (
        UniqueConstraint("habit_id", "scheduled_at", name="uq_occurrence_habit_scheduled"),
        Index("ix_occurrence_status_due", "status", "due_at"),
    )


class HabitEvent(Base):
    __tablename__ = "habit_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    habit_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("habits.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    occurrence_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("habit_occurrences.id", ondelete="RESTRICT"), index=True
    )
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    event_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    source: Mapped[str] = mapped_column(String(40), nullable=False)
    source_event_id: Mapped[str | None] = mapped_column(String(200))
    value: Mapped[Decimal | None] = mapped_column(Numeric(12, 3))
    unit: Mapped[str | None] = mapped_column(String(40))
    event_metadata: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    identity_id_snapshot: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    identity_name_snapshot: Mapped[str | None] = mapped_column(String(160))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    habit: Mapped[Habit] = relationship(back_populates="events")
    occurrence: Mapped[HabitOccurrence | None] = relationship(back_populates="events")

    __table_args__ = (
        UniqueConstraint("source", "source_event_id", name="uq_event_source_external_id"),
        Index("ix_event_habit_timestamp", "habit_id", "event_timestamp"),
    )


class Reminder(Base):
    __tablename__ = "reminders"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    habit_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("habits.id", ondelete="CASCADE"), nullable=False, index=True
    )
    occurrence_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("habit_occurrences.id", ondelete="CASCADE"), nullable=False
    )
    scheduled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    delivery_method: Mapped[str] = mapped_column(String(40), default="dashboard")
    status: Mapped[str] = mapped_column(String(32), default="scheduled")
    attempt_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    occurrence: Mapped[HabitOccurrence] = relationship(back_populates="reminders")


class VoiceInboxEntry(Base):
    """An immutable local audio capture awaiting transcription and routing."""

    __tablename__ = "voice_inbox_entries"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    habit_day: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    audio_filename: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="queued", index=True)
    transcript: Mapped[str | None] = mapped_column(Text)
    proposals: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    error_message: Mapped[str | None] = mapped_column(Text)
    attempt_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=sql_text("0")
    )
    lease_owner: Mapped[str | None] = mapped_column(String(100))
    lease_token_sha256: Mapped[str | None] = mapped_column(String(64))
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    processor_metadata: Mapped[dict[str, Any]] = mapped_column(
        JSON, default=dict, server_default=sql_text("'{}'")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    __table_args__ = (
        Index("ix_voice_inbox_user_created", "user_id", "created_at"),
        Index("ix_voice_inbox_status_lease", "status", "lease_expires_at"),
    )


class WakeScheduleDay(Base):
    """The user's default wake time for one weekday; no time means no alarm."""

    __tablename__ = "wake_schedule_days"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    weekday: Mapped[int] = mapped_column(Integer, nullable=False)
    wake_time: Mapped[time | None] = mapped_column(Time)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    __table_args__ = (
        UniqueConstraint("user_id", "weekday", name="uq_wake_schedule_weekday"),
        CheckConstraint("weekday BETWEEN 0 AND 6", name="ck_wake_schedule_weekday"),
    )


class WakeOverride(Base):
    """A one-off wake time, or no alarm, for one calendar morning."""

    __tablename__ = "wake_overrides"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    wake_date: Mapped[date] = mapped_column(Date, nullable=False)
    wake_time: Mapped[time | None] = mapped_column(Time)
    note: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    __table_args__ = (UniqueConstraint("user_id", "wake_date", name="uq_wake_override_date"),)


class Routine(Base):
    __tablename__ = "routines"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    # Empty means every day; otherwise 0=Monday through 6=Sunday.
    days_of_week: Mapped[list[int]] = mapped_column(JSON, default=list)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    steps: Mapped[list[RoutineStep]] = relationship(
        back_populates="routine", order_by="RoutineStep.position"
    )
    runs: Mapped[list[RoutineRun]] = relationship(back_populates="routine")

    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_routine_user_name"),)


class RoutineStep(Base):
    """An ordered routine step. Removed steps are archived so history stays readable."""

    __tablename__ = "routine_steps"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    routine_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("routines.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    minimum_name: Mapped[str | None] = mapped_column(String(160))
    # The habit this step stands for; checking off either one checks off both (services/links.py).
    habit_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("habits.id", name="fk_routine_steps_habit_id", ondelete="SET NULL"),
        index=True,
    )
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    routine: Mapped[Routine] = relationship(back_populates="steps")


class RoutineRun(Base):
    """One routine on one habit day, with the step list as it was when the day began."""

    __tablename__ = "routine_runs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    routine_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("routines.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    local_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    steps_snapshot: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_by: Mapped[str | None] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    routine: Mapped[Routine] = relationship(back_populates="runs")
    events: Mapped[list[RoutineEvent]] = relationship(
        back_populates="run", order_by="RoutineEvent.event_timestamp"
    )

    __table_args__ = (UniqueConstraint("routine_id", "local_date", name="uq_routine_run_day"),)


class RoutineEvent(Base):
    """Append-only routine history; run and step state are derived from these rows."""

    __tablename__ = "routine_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    run_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("routine_runs.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    step_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("routine_steps.id", ondelete="RESTRICT")
    )
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    completion: Mapped[str | None] = mapped_column(String(16))
    event_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    source: Mapped[str] = mapped_column(String(40), nullable=False)
    source_event_id: Mapped[str | None] = mapped_column(String(200))
    event_metadata: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    run: Mapped[RoutineRun] = relationship(back_populates="events")

    __table_args__ = (
        UniqueConstraint("source", "source_event_id", name="uq_routine_event_source_external_id"),
    )


class RestDay(Base):
    """A habit day the user marked as rest (sick, travel): its habits are skipped, so streaks hold,
    and the day is left out of grades."""

    __tablename__ = "rest_days"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    local_date: Mapped[date] = mapped_column(Date, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    __table_args__ = (UniqueConstraint("user_id", "local_date", name="uq_rest_days_user_day"),)


class GradeOverride(Base):
    """A past habit day's grade set by hand (for example days the user did not log while
    travelling). The letter replaces the measured one; the measured breakdown is still shown."""

    __tablename__ = "grade_overrides"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    local_date: Mapped[date] = mapped_column(Date, nullable=False)
    letter: Mapped[str] = mapped_column(String(1), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    __table_args__ = (
        UniqueConstraint("user_id", "local_date", name="uq_grade_overrides_user_day"),
        CheckConstraint("letter IN ('A','B','C','D','F')", name="ck_grade_overrides_letter"),
    )


class TravelPeriod(Base):
    """A stretch of habit days in travel mode, both ends included; no end while it is still on.
    Only ``habit_ids`` (habit ids as strings) are kept on those days (services/travel.py)."""

    __tablename__ = "travel_periods"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    start_day: Mapped[date] = mapped_column(Date, nullable=False)
    end_day: Mapped[date | None] = mapped_column(Date)
    habit_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    __table_args__ = (
        CheckConstraint("end_day IS NULL OR end_day >= start_day", name="ck_travel_periods_days"),
    )


class TaskFocus(Base):
    """A Vikunja task the user chose as one of a habit day's few focus items.

    Vikunja owns the task. Sol keeps only the choice, with a title and due snapshot so the day
    still reads correctly after the task is renamed, finished, or deleted in Vikunja.
    """

    __tablename__ = "task_focus"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    local_date: Mapped[date] = mapped_column(Date, nullable=False)
    task_id: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(250), nullable=False)
    project_title: Mapped[str | None] = mapped_column(String(250))
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    __table_args__ = (
        UniqueConstraint("user_id", "local_date", "task_id", name="uq_task_focus_day_task"),
        Index("ix_task_focus_user_day", "user_id", "local_date"),
    )


class SchoolAssignment(Base):
    """A Canvas assignment from the user's calendar feed, mirrored as one Vikunja task.

    ``state`` is ``active``, ``removed`` (the user deleted its task, so it is never re-added), or
    ``dropped`` (it left the feed, for example the teacher deleted it; its task is left alone).
    """

    __tablename__ = "school_assignments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    canvas_uid: Mapped[str] = mapped_column(String(200), nullable=False)
    title: Mapped[str] = mapped_column(String(250), nullable=False)
    course: Mapped[str | None] = mapped_column(String(120))
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    url: Mapped[str | None] = mapped_column(String(500))
    vikunja_task_id: Mapped[int | None] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(20), nullable=False, default="active")
    reminded_early_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reminded_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    __table_args__ = (
        UniqueConstraint("user_id", "canvas_uid", name="uq_school_assignments_user_uid"),
        Index("ix_school_assignments_user_due", "user_id", "due_at"),
    )


class SchoolSync(Base):
    """When the Canvas feed was last read, and what went wrong if it failed."""

    __tablename__ = "school_sync"

    user_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(String(500))


class GymDayType(Base):
    """One day of the user's training rotation (Push, Pull, ...), or a day kept out of it.

    ``focus`` lists the body areas to hit and how many exercises each, as ``{area, exercises}``;
    the lifts themselves are chosen in each workout. Removed day types are archived, never
    deleted, so old workouts keep their day and the seed never comes back (services/gym.py).
    ``seed_key`` marks the six seeded days so a concurrent first seed cannot insert them twice.
    """

    __tablename__ = "gym_day_types"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    in_rotation: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    focus: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    seed_key: Mapped[str | None] = mapped_column(String(40))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    __table_args__ = (
        UniqueConstraint("user_id", "seed_key", name="uq_gym_day_types_user_seed"),
        Index("ix_gym_day_types_user_position", "user_id", "position"),
    )


class GymExercise(Base):
    """A lift: one of the seeded catalog (``catalog_key`` set) or one of the user's own.

    Muscles use the fixed vocabulary in services/gym.py. The catalog seed inserts keys the user
    does not have yet and brings catalog rows' name, muscles and equipment in line with the file;
    custom rows are never written (services/gym.sync_catalog).
    """

    __tablename__ = "gym_exercises"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    catalog_key: Mapped[str | None] = mapped_column(String(80))
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    primary_muscles: Mapped[list[str]] = mapped_column(JSON, default=list)
    secondary_muscles: Mapped[list[str]] = mapped_column(JSON, default=list)
    equipment: Mapped[str] = mapped_column(String(20), nullable=False)
    custom: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    __table_args__ = (
        UniqueConstraint("user_id", "catalog_key", name="uq_gym_exercises_user_catalog"),
        Index("ix_gym_exercises_user_name", "user_id", "name"),
    )


class GymWorkout(Base):
    """One gym session on one Sol day; ``finished_at`` is empty while it is in progress.

    A partial unique index allows only one unfinished workout per user.
    """

    __tablename__ = "gym_workouts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    day_type_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("gym_day_types.id", ondelete="SET NULL"), index=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    habit_day: Mapped[date] = mapped_column(Date, nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str | None] = mapped_column(Text)
    idempotency_key: Mapped[str | None] = mapped_column(String(200))
    # Finished by Sol after the idle limit, not by the user.
    auto_finished: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # Set by a reopen: when it happened and the finish time it undid (services/gym.py).
    reopened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    prior_finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    sets: Mapped[list[GymSet]] = relationship(
        back_populates="workout",
        cascade="all, delete-orphan",
        order_by="GymSet.position",
    )

    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_gym_workouts_user_key"),
        Index("ix_gym_workouts_user_day", "user_id", "habit_day"),
        Index("ix_gym_workouts_user_started", "user_id", "started_at"),
        Index(
            "uq_gym_workouts_one_active",
            "user_id",
            unique=True,
            postgresql_where=finished_at.is_(None),
            sqlite_where=finished_at.is_(None),
        ),
    )


# A set done one arm or one leg at a time has both sides, and ``reps`` is the weaker side
# (the migration holds the same rule).
GYM_SIDES_CHECK = (
    "(reps_left IS NULL AND reps_right IS NULL) OR "
    "(reps_left IS NOT NULL AND reps_right IS NOT NULL "
    "AND reps_left >= 1 AND reps_left <= 200 AND reps_right >= 1 AND reps_right <= 200 "
    "AND reps <= reps_left AND reps <= reps_right "
    "AND (reps = reps_left OR reps = reps_right))"
)

# A drop set names its main set; a set is never its own main set (the migration holds the
# same rule and the same foreign key name).
GYM_DROP_FK = "fk_gym_sets_drop_of_set_id"
GYM_DROP_CHECK = "drop_of_set_id IS NULL OR drop_of_set_id <> id"


class GymSet(Base):
    """One set: weight in pounds (0 for bodyweight) times reps.

    One side at a time (``reps_left`` and ``reps_right`` both set) is still one set; ``reps`` is
    then the weaker side, and volume counts both sides (services/gym.py ``set_reps_done``).

    A drop set (lighter, straight after a set, no rest) names its main set in ``drop_of_set_id``.
    A main set and its drops count as one set (services/gym.py ``main_sets``). The service keeps
    parent and drop in one workout and one lift and never lets a drop be a parent; there is no
    relationship on the column on purpose (a self-relationship would lazy-load per set)."""

    __tablename__ = "gym_sets"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    workout_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("gym_workouts.id", ondelete="CASCADE"), nullable=False
    )
    exercise_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("gym_exercises.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    weight: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False)
    reps: Mapped[int] = mapped_column(Integer, nullable=False)
    reps_left: Mapped[int | None] = mapped_column(Integer)
    reps_right: Mapped[int | None] = mapped_column(Integer)
    drop_of_set_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("gym_sets.id", name=GYM_DROP_FK, ondelete="CASCADE")
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)

    workout: Mapped[GymWorkout] = relationship(back_populates="sets")

    __table_args__ = (
        UniqueConstraint("workout_id", "idempotency_key", name="uq_gym_sets_workout_key"),
        Index("ix_gym_sets_workout_position", "workout_id", "position"),
        CheckConstraint("weight >= 0 AND weight <= 2000", name="ck_gym_sets_weight"),
        CheckConstraint("reps >= 1 AND reps <= 200", name="ck_gym_sets_reps"),
        CheckConstraint(GYM_SIDES_CHECK, name="ck_gym_sets_sides"),
        Index("ix_gym_sets_drop_of_set_id", "drop_of_set_id"),
        CheckConstraint(GYM_DROP_CHECK, name="ck_gym_sets_drop_not_self"),
    )


class DeepWorkSession(Base):
    """One block of deep work: when it ran, what it was for, and the user's reflection on it.

    ``local_date`` is the habit day the session started in, so a session that runs past the
    rollover still belongs to the day it was started on. At most one session is open (no
    ``ended_at``) at a time. The reflection fields stay empty until the user reflects; grades
    count unreflected time at half (services/deep_work.py).
    """

    __tablename__ = "deep_work_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    local_date: Mapped[date] = mapped_column(Date, nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    intention: Mapped[str | None] = mapped_column(String(300))
    start_source: Mapped[str] = mapped_column(String(40), nullable=False)
    end_source: Mapped[str | None] = mapped_column(String(40))
    focus_rating: Mapped[int | None] = mapped_column(Integer)
    productivity_rating: Mapped[int | None] = mapped_column(Integer)
    intention_met: Mapped[str | None] = mapped_column(String(8))
    accomplished: Mapped[str | None] = mapped_column(Text)
    reflected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    __table_args__ = (
        Index("ix_deep_work_user_day", "user_id", "local_date"),
        Index(
            "uq_deep_work_one_open",
            "user_id",
            unique=True,
            postgresql_where=ended_at.is_(None),
            sqlite_where=ended_at.is_(None),
        ),
        CheckConstraint(
            "focus_rating IS NULL OR (focus_rating >= 1 AND focus_rating <= 5)",
            name="ck_deep_work_focus",
        ),
        CheckConstraint(
            "productivity_rating IS NULL"
            " OR (productivity_rating >= 1 AND productivity_rating <= 5)",
            name="ck_deep_work_productivity",
        ),
        CheckConstraint(
            "intention_met IS NULL OR intention_met IN ('yes', 'partly', 'no')",
            name="ck_deep_work_intention_met",
        ),
        CheckConstraint("ended_at IS NULL OR ended_at > started_at", name="ck_deep_work_order"),
    )

    items: Mapped[list[DeepWorkItem]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="DeepWorkItem.position",
        lazy="selectin",
    )


DEEP_WORK_TASK_STATES = ("pending", "created", "failed", "done_sent")


class DeepWorkItem(Base):
    """One line of a deep work session's checklist.

    The session's ``intention`` is rewritten from these, joined with ", ", so everything that
    reads the one-line intention keeps working. An item left unchecked at the reflection becomes
    a Vikunja task (``task_id``); one carried from such a task keeps it in ``source_task_id`` so
    finishing it later marks that task done instead of making another.
    """

    __tablename__ = "deep_work_items"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("deep_work_sessions.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(String(100), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    text: Mapped[str] = mapped_column(String(120), nullable=False)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    source_task_id: Mapped[int | None] = mapped_column(Integer)
    task_id: Mapped[int | None] = mapped_column(Integer)
    task_state: Mapped[str | None] = mapped_column(String(12))
    task_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=sql_text("0")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now
    )

    session: Mapped[DeepWorkSession] = relationship(back_populates="items")

    __table_args__ = (
        Index("ix_deep_work_items_session", "session_id", "position"),
        Index("ix_deep_work_items_user", "user_id"),
        CheckConstraint(
            "task_state IS NULL OR task_state IN ('pending', 'created', 'failed', 'done_sent')",
            name="ck_deep_work_items_task_state",
        ),
    )
