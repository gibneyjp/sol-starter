"""Create the whole Sol habit tracker schema.

Revision ID: 0001_initial
Revises:

The app role gets its table rights from ``python -m app.grant``, which the migrate job runs after
``alembic upgrade head``. The gym exercise catalog and the starter rotation are not seeded here:
the API inserts them on its first start (app/services/gym.py).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_initial"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "deep_work_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("local_date", sa.Date(), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("intention", sa.String(length=300), nullable=True),
        sa.Column("start_source", sa.String(length=40), nullable=False),
        sa.Column("end_source", sa.String(length=40), nullable=True),
        sa.Column("focus_rating", sa.Integer(), nullable=True),
        sa.Column("productivity_rating", sa.Integer(), nullable=True),
        sa.Column("intention_met", sa.String(length=8), nullable=True),
        sa.Column("accomplished", sa.Text(), nullable=True),
        sa.Column("reflected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "intention_met IS NULL OR intention_met IN ('yes', 'partly', 'no')",
            name="ck_deep_work_intention_met",
        ),
        sa.CheckConstraint("ended_at IS NULL OR ended_at > started_at", name="ck_deep_work_order"),
        sa.CheckConstraint(
            "focus_rating IS NULL OR (focus_rating >= 1 AND focus_rating <= 5)",
            name="ck_deep_work_focus",
        ),
        sa.CheckConstraint(
            "productivity_rating IS NULL"
            " OR (productivity_rating >= 1 AND productivity_rating <= 5)",
            name="ck_deep_work_productivity",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_deep_work_user_day", "deep_work_sessions", ["user_id", "local_date"], unique=False
    )
    op.create_index(
        "uq_deep_work_one_open",
        "deep_work_sessions",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("ended_at IS NULL"),
        sqlite_where=sa.text("ended_at IS NULL"),
    )
    op.create_table(
        "grade_overrides",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("local_date", sa.Date(), nullable=False),
        sa.Column("letter", sa.String(length=1), nullable=False),
        sa.Column("reason", sa.String(length=200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("letter IN ('A','B','C','D','F')", name="ck_grade_overrides_letter"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "local_date", name="uq_grade_overrides_user_day"),
    )
    op.create_table(
        "gym_day_types",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("in_rotation", sa.Boolean(), nullable=False),
        sa.Column("focus", sa.JSON(), nullable=False),
        sa.Column("seed_key", sa.String(length=40), nullable=True),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "seed_key", name="uq_gym_day_types_user_seed"),
    )
    op.create_index(
        "ix_gym_day_types_user_position", "gym_day_types", ["user_id", "position"], unique=False
    )
    op.create_table(
        "gym_exercises",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("catalog_key", sa.String(length=80), nullable=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("primary_muscles", sa.JSON(), nullable=False),
        sa.Column("secondary_muscles", sa.JSON(), nullable=False),
        sa.Column("equipment", sa.String(length=20), nullable=False),
        sa.Column("custom", sa.Boolean(), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "catalog_key", name="uq_gym_exercises_user_catalog"),
    )
    op.create_index(
        "ix_gym_exercises_user_name", "gym_exercises", ["user_id", "name"], unique=False
    )
    op.create_table(
        "identities",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "name", name="uq_identity_user_name"),
    )
    op.create_index(op.f("ix_identities_user_id"), "identities", ["user_id"], unique=False)
    op.create_table(
        "rest_days",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("local_date", sa.Date(), nullable=False),
        sa.Column("reason", sa.String(length=200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "local_date", name="uq_rest_days_user_day"),
    )
    op.create_table(
        "routines",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("days_of_week", sa.JSON(), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "name", name="uq_routine_user_name"),
    )
    op.create_index(op.f("ix_routines_user_id"), "routines", ["user_id"], unique=False)
    op.create_table(
        "school_assignments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("canvas_uid", sa.String(length=200), nullable=False),
        sa.Column("title", sa.String(length=250), nullable=False),
        sa.Column("course", sa.String(length=120), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("url", sa.String(length=500), nullable=True),
        sa.Column("vikunja_task_id", sa.Integer(), nullable=True),
        sa.Column("state", sa.String(length=20), nullable=False),
        sa.Column("reminded_early_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reminded_due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "canvas_uid", name="uq_school_assignments_user_uid"),
    )
    op.create_index(
        "ix_school_assignments_user_due", "school_assignments", ["user_id", "due_at"], unique=False
    )
    op.create_table(
        "school_sync",
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("last_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.String(length=500), nullable=True),
        sa.PrimaryKeyConstraint("user_id"),
    )
    op.create_table(
        "task_focus",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("local_date", sa.Date(), nullable=False),
        sa.Column("task_id", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=250), nullable=False),
        sa.Column("project_title", sa.String(length=250), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "local_date", "task_id", name="uq_task_focus_day_task"),
    )
    op.create_index("ix_task_focus_user_day", "task_focus", ["user_id", "local_date"], unique=False)
    op.create_table(
        "travel_periods",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("start_day", sa.Date(), nullable=False),
        sa.Column("end_day", sa.Date(), nullable=True),
        sa.Column("habit_ids", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "end_day IS NULL OR end_day >= start_day", name="ck_travel_periods_days"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "voice_inbox_entries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("habit_day", sa.Date(), nullable=False),
        sa.Column("content_type", sa.String(length=100), nullable=False),
        sa.Column("audio_filename", sa.String(length=255), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("transcript", sa.Text(), nullable=True),
        sa.Column("proposals", sa.JSON(), nullable=False),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("attempt_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("lease_owner", sa.String(length=100), nullable=True),
        sa.Column("lease_token_sha256", sa.String(length=64), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("processor_metadata", sa.JSON(), server_default=sa.text("'{}'"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("audio_filename"),
    )
    op.create_index(
        op.f("ix_voice_inbox_entries_habit_day"), "voice_inbox_entries", ["habit_day"], unique=False
    )
    op.create_index(
        op.f("ix_voice_inbox_entries_lease_expires_at"),
        "voice_inbox_entries",
        ["lease_expires_at"],
        unique=False,
    )
    op.create_index(
        op.f("ix_voice_inbox_entries_status"), "voice_inbox_entries", ["status"], unique=False
    )
    op.create_index(
        op.f("ix_voice_inbox_entries_user_id"), "voice_inbox_entries", ["user_id"], unique=False
    )
    op.create_index(
        "ix_voice_inbox_status_lease",
        "voice_inbox_entries",
        ["status", "lease_expires_at"],
        unique=False,
    )
    op.create_index(
        "ix_voice_inbox_user_created",
        "voice_inbox_entries",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_table(
        "wake_overrides",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("wake_date", sa.Date(), nullable=False),
        sa.Column("wake_time", sa.Time(), nullable=True),
        sa.Column("note", sa.String(length=200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "wake_date", name="uq_wake_override_date"),
    )
    op.create_index(op.f("ix_wake_overrides_user_id"), "wake_overrides", ["user_id"], unique=False)
    op.create_table(
        "wake_schedule_days",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("weekday", sa.Integer(), nullable=False),
        sa.Column("wake_time", sa.Time(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("weekday BETWEEN 0 AND 6", name="ck_wake_schedule_weekday"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "weekday", name="uq_wake_schedule_weekday"),
    )
    op.create_index(
        op.f("ix_wake_schedule_days_user_id"), "wake_schedule_days", ["user_id"], unique=False
    )
    op.create_table(
        "deep_work_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("text", sa.String(length=120), nullable=False),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("source_task_id", sa.Integer(), nullable=True),
        sa.Column("task_id", sa.Integer(), nullable=True),
        sa.Column("task_state", sa.String(length=12), nullable=True),
        sa.Column("task_attempts", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "task_state IS NULL OR task_state IN ('pending', 'created', 'failed', 'done_sent')",
            name="ck_deep_work_items_task_state",
        ),
        sa.ForeignKeyConstraint(["session_id"], ["deep_work_sessions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_deep_work_items_session", "deep_work_items", ["session_id", "position"], unique=False
    )
    op.create_index("ix_deep_work_items_user", "deep_work_items", ["user_id"], unique=False)
    op.create_table(
        "gym_workouts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("day_type_id", sa.Uuid(), nullable=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("habit_day", sa.Date(), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("idempotency_key", sa.String(length=200), nullable=True),
        sa.Column("auto_finished", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("reopened_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("prior_finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["day_type_id"], ["gym_day_types.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "idempotency_key", name="uq_gym_workouts_user_key"),
    )
    op.create_index(
        op.f("ix_gym_workouts_day_type_id"), "gym_workouts", ["day_type_id"], unique=False
    )
    op.create_index(
        "ix_gym_workouts_user_day", "gym_workouts", ["user_id", "habit_day"], unique=False
    )
    op.create_index(
        "ix_gym_workouts_user_started", "gym_workouts", ["user_id", "started_at"], unique=False
    )
    op.create_index(
        "uq_gym_workouts_one_active",
        "gym_workouts",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("finished_at IS NULL"),
        sqlite_where=sa.text("finished_at IS NULL"),
    )
    op.create_table(
        "habits",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("category", sa.String(length=80), nullable=False),
        sa.Column("identity_id", sa.Uuid(), nullable=True),
        sa.Column("habit_type", sa.String(length=32), nullable=False),
        sa.Column("target_value", sa.Numeric(precision=12, scale=3), nullable=True),
        sa.Column("target_unit", sa.String(length=40), nullable=True),
        sa.Column("minimum_value", sa.Numeric(precision=12, scale=3), nullable=True),
        sa.Column("minimum_unit", sa.String(length=40), nullable=True),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("preferred_time", sa.Time(), nullable=False),
        sa.Column("allow_minimum_consistency", sa.Boolean(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("auto_source", sa.String(length=40), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["identity_id"], ["identities.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_habit_user_active", "habits", ["user_id", "active"], unique=False)
    op.create_index(op.f("ix_habits_active"), "habits", ["active"], unique=False)
    op.create_index(op.f("ix_habits_user_id"), "habits", ["user_id"], unique=False)
    op.create_table(
        "routine_runs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("routine_id", sa.Uuid(), nullable=False),
        sa.Column("local_date", sa.Date(), nullable=False),
        sa.Column("steps_snapshot", sa.JSON(), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_by", sa.String(length=40), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["routine_id"], ["routines.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("routine_id", "local_date", name="uq_routine_run_day"),
    )
    op.create_index(
        op.f("ix_routine_runs_local_date"), "routine_runs", ["local_date"], unique=False
    )
    op.create_index(
        op.f("ix_routine_runs_routine_id"), "routine_runs", ["routine_id"], unique=False
    )
    op.create_table(
        "gym_sets",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workout_id", sa.Uuid(), nullable=False),
        sa.Column("exercise_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("weight", sa.Numeric(precision=7, scale=2), nullable=False),
        sa.Column("reps", sa.Integer(), nullable=False),
        sa.Column("reps_left", sa.Integer(), nullable=True),
        sa.Column("reps_right", sa.Integer(), nullable=True),
        sa.Column("drop_of_set_id", sa.Uuid(), nullable=True),
        sa.Column("idempotency_key", sa.String(length=200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "(reps_left IS NULL AND reps_right IS NULL) OR "
            "(reps_left IS NOT NULL AND reps_right IS NOT NULL "
            "AND reps_left >= 1 AND reps_left <= 200 AND reps_right >= 1 AND reps_right <= 200 "
            "AND reps <= reps_left AND reps <= reps_right "
            "AND (reps = reps_left OR reps = reps_right))",
            name="ck_gym_sets_sides",
        ),
        sa.CheckConstraint(
            "drop_of_set_id IS NULL OR drop_of_set_id <> id", name="ck_gym_sets_drop_not_self"
        ),
        sa.CheckConstraint("reps >= 1 AND reps <= 200", name="ck_gym_sets_reps"),
        sa.CheckConstraint("weight >= 0 AND weight <= 2000", name="ck_gym_sets_weight"),
        sa.ForeignKeyConstraint(
            ["drop_of_set_id"],
            ["gym_sets.id"],
            name="fk_gym_sets_drop_of_set_id",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["exercise_id"], ["gym_exercises.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["workout_id"], ["gym_workouts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("workout_id", "idempotency_key", name="uq_gym_sets_workout_key"),
    )
    op.create_index("ix_gym_sets_drop_of_set_id", "gym_sets", ["drop_of_set_id"], unique=False)
    op.create_index(op.f("ix_gym_sets_exercise_id"), "gym_sets", ["exercise_id"], unique=False)
    op.create_index(
        "ix_gym_sets_workout_position", "gym_sets", ["workout_id", "position"], unique=False
    )
    op.create_table(
        "habit_schedules",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("habit_id", sa.Uuid(), nullable=False),
        sa.Column("schedule_type", sa.String(length=32), nullable=False),
        sa.Column("schedule_configuration", sa.JSON(), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=False),
        sa.Column("effective_until", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["habit_id"], ["habits.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_habit_schedules_habit_id"), "habit_schedules", ["habit_id"], unique=False
    )
    op.create_index(
        "ix_schedule_habit_effective",
        "habit_schedules",
        ["habit_id", "effective_from", "effective_until"],
        unique=False,
    )
    op.create_table(
        "routine_steps",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("routine_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("minimum_name", sa.String(length=160), nullable=True),
        sa.Column("habit_id", sa.Uuid(), nullable=True),
        sa.Column("archived", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["habit_id"], ["habits.id"], name="fk_routine_steps_habit_id", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(["routine_id"], ["routines.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_routine_steps_habit_id"), "routine_steps", ["habit_id"], unique=False)
    op.create_index(
        op.f("ix_routine_steps_routine_id"), "routine_steps", ["routine_id"], unique=False
    )
    op.create_table(
        "habit_occurrences",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("habit_id", sa.Uuid(), nullable=False),
        sa.Column("schedule_id", sa.Uuid(), nullable=False),
        sa.Column("scheduled_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("local_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["habit_id"], ["habits.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["schedule_id"], ["habit_schedules.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("habit_id", "scheduled_at", name="uq_occurrence_habit_scheduled"),
    )
    op.create_index(
        op.f("ix_habit_occurrences_habit_id"), "habit_occurrences", ["habit_id"], unique=False
    )
    op.create_index(
        op.f("ix_habit_occurrences_local_date"), "habit_occurrences", ["local_date"], unique=False
    )
    op.create_index(
        op.f("ix_habit_occurrences_status"), "habit_occurrences", ["status"], unique=False
    )
    op.create_index(
        "ix_occurrence_status_due", "habit_occurrences", ["status", "due_at"], unique=False
    )
    op.create_table(
        "routine_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("step_id", sa.Uuid(), nullable=True),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column("completion", sa.String(length=16), nullable=True),
        sa.Column("event_timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source", sa.String(length=40), nullable=False),
        sa.Column("source_event_id", sa.String(length=200), nullable=True),
        sa.Column("event_metadata", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["run_id"], ["routine_runs.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["step_id"], ["routine_steps.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "source", "source_event_id", name="uq_routine_event_source_external_id"
        ),
    )
    op.create_index(op.f("ix_routine_events_run_id"), "routine_events", ["run_id"], unique=False)
    op.create_table(
        "habit_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("habit_id", sa.Uuid(), nullable=False),
        sa.Column("occurrence_id", sa.Uuid(), nullable=True),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column("event_timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source", sa.String(length=40), nullable=False),
        sa.Column("source_event_id", sa.String(length=200), nullable=True),
        sa.Column("value", sa.Numeric(precision=12, scale=3), nullable=True),
        sa.Column("unit", sa.String(length=40), nullable=True),
        sa.Column("event_metadata", sa.JSON(), nullable=False),
        sa.Column("identity_id_snapshot", sa.Uuid(), nullable=True),
        sa.Column("identity_name_snapshot", sa.String(length=160), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["habit_id"], ["habits.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["occurrence_id"], ["habit_occurrences.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("source", "source_event_id", name="uq_event_source_external_id"),
    )
    op.create_index(
        "ix_event_habit_timestamp", "habit_events", ["habit_id", "event_timestamp"], unique=False
    )
    op.create_index(op.f("ix_habit_events_habit_id"), "habit_events", ["habit_id"], unique=False)
    op.create_index(
        op.f("ix_habit_events_occurrence_id"), "habit_events", ["occurrence_id"], unique=False
    )
    op.create_table(
        "reminders",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("habit_id", sa.Uuid(), nullable=False),
        sa.Column("occurrence_id", sa.Uuid(), nullable=False),
        sa.Column("scheduled_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("delivery_method", sa.String(length=40), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("attempt_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["habit_id"], ["habits.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["occurrence_id"], ["habit_occurrences.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_reminders_habit_id"), "reminders", ["habit_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_reminders_habit_id"), table_name="reminders")
    op.drop_table("reminders")
    op.drop_index(op.f("ix_habit_events_occurrence_id"), table_name="habit_events")
    op.drop_index(op.f("ix_habit_events_habit_id"), table_name="habit_events")
    op.drop_index("ix_event_habit_timestamp", table_name="habit_events")
    op.drop_table("habit_events")
    op.drop_index(op.f("ix_routine_events_run_id"), table_name="routine_events")
    op.drop_table("routine_events")
    op.drop_index("ix_occurrence_status_due", table_name="habit_occurrences")
    op.drop_index(op.f("ix_habit_occurrences_status"), table_name="habit_occurrences")
    op.drop_index(op.f("ix_habit_occurrences_local_date"), table_name="habit_occurrences")
    op.drop_index(op.f("ix_habit_occurrences_habit_id"), table_name="habit_occurrences")
    op.drop_table("habit_occurrences")
    op.drop_index(op.f("ix_routine_steps_routine_id"), table_name="routine_steps")
    op.drop_index(op.f("ix_routine_steps_habit_id"), table_name="routine_steps")
    op.drop_table("routine_steps")
    op.drop_index("ix_schedule_habit_effective", table_name="habit_schedules")
    op.drop_index(op.f("ix_habit_schedules_habit_id"), table_name="habit_schedules")
    op.drop_table("habit_schedules")
    op.drop_index("ix_gym_sets_workout_position", table_name="gym_sets")
    op.drop_index(op.f("ix_gym_sets_exercise_id"), table_name="gym_sets")
    op.drop_index("ix_gym_sets_drop_of_set_id", table_name="gym_sets")
    op.drop_table("gym_sets")
    op.drop_index(op.f("ix_routine_runs_routine_id"), table_name="routine_runs")
    op.drop_index(op.f("ix_routine_runs_local_date"), table_name="routine_runs")
    op.drop_table("routine_runs")
    op.drop_index(op.f("ix_habits_user_id"), table_name="habits")
    op.drop_index(op.f("ix_habits_active"), table_name="habits")
    op.drop_index("ix_habit_user_active", table_name="habits")
    op.drop_table("habits")
    op.drop_index(
        "uq_gym_workouts_one_active",
        table_name="gym_workouts",
        postgresql_where=sa.text("finished_at IS NULL"),
        sqlite_where=sa.text("finished_at IS NULL"),
    )
    op.drop_index("ix_gym_workouts_user_started", table_name="gym_workouts")
    op.drop_index("ix_gym_workouts_user_day", table_name="gym_workouts")
    op.drop_index(op.f("ix_gym_workouts_day_type_id"), table_name="gym_workouts")
    op.drop_table("gym_workouts")
    op.drop_index("ix_deep_work_items_user", table_name="deep_work_items")
    op.drop_index("ix_deep_work_items_session", table_name="deep_work_items")
    op.drop_table("deep_work_items")
    op.drop_index(op.f("ix_wake_schedule_days_user_id"), table_name="wake_schedule_days")
    op.drop_table("wake_schedule_days")
    op.drop_index(op.f("ix_wake_overrides_user_id"), table_name="wake_overrides")
    op.drop_table("wake_overrides")
    op.drop_index("ix_voice_inbox_user_created", table_name="voice_inbox_entries")
    op.drop_index("ix_voice_inbox_status_lease", table_name="voice_inbox_entries")
    op.drop_index(op.f("ix_voice_inbox_entries_user_id"), table_name="voice_inbox_entries")
    op.drop_index(op.f("ix_voice_inbox_entries_status"), table_name="voice_inbox_entries")
    op.drop_index(op.f("ix_voice_inbox_entries_lease_expires_at"), table_name="voice_inbox_entries")
    op.drop_index(op.f("ix_voice_inbox_entries_habit_day"), table_name="voice_inbox_entries")
    op.drop_table("voice_inbox_entries")
    op.drop_table("travel_periods")
    op.drop_index("ix_task_focus_user_day", table_name="task_focus")
    op.drop_table("task_focus")
    op.drop_table("school_sync")
    op.drop_index("ix_school_assignments_user_due", table_name="school_assignments")
    op.drop_table("school_assignments")
    op.drop_index(op.f("ix_routines_user_id"), table_name="routines")
    op.drop_table("routines")
    op.drop_table("rest_days")
    op.drop_index(op.f("ix_identities_user_id"), table_name="identities")
    op.drop_table("identities")
    op.drop_index("ix_gym_exercises_user_name", table_name="gym_exercises")
    op.drop_table("gym_exercises")
    op.drop_index("ix_gym_day_types_user_position", table_name="gym_day_types")
    op.drop_table("gym_day_types")
    op.drop_table("grade_overrides")
    op.drop_index(
        "uq_deep_work_one_open",
        table_name="deep_work_sessions",
        postgresql_where=sa.text("ended_at IS NULL"),
        sqlite_where=sa.text("ended_at IS NULL"),
    )
    op.drop_index("ix_deep_work_user_day", table_name="deep_work_sessions")
    op.drop_table("deep_work_sessions")
