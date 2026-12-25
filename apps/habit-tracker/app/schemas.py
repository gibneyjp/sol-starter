from __future__ import annotations

import json
import uuid
from datetime import date, datetime, time
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

HabitType = Literal["boolean", "duration", "quantity", "numeric", "reduction"]
# SparkyFitness signals that can check a habit off on their own (app/services/fitness.py).
AutoSource = Literal["sparky_strength", "sparky_cardio", "sparky_calories", "sparky_supplements"]
OccurrenceStatus = Literal[
    "pending",
    "in_progress",
    "completed",
    "minimum_completed",
    "skipped",
    "missed",
    "canceled",
]
EventSource = Literal[
    "manual",
    "dashboard",
    "shortcut",
    "home_assistant",
    "automation",
    "external_integration",
    "scheduler",
    "system",
    "voice",
]


class ScheduleInput(BaseModel):
    schedule_type: Literal["daily", "weekly"] = "daily"
    days_of_week: list[int] = Field(default_factory=list, max_length=7)
    effective_from: date | None = None

    @field_validator("days_of_week")
    @classmethod
    def valid_days(cls, value: list[int]) -> list[int]:
        if any(day < 0 or day > 6 for day in value):
            raise ValueError("days_of_week uses 0=Monday through 6=Sunday")
        if len(value) != len(set(value)):
            raise ValueError("days_of_week cannot contain duplicates")
        return sorted(value)

    @model_validator(mode="after")
    def weekly_has_days(self) -> ScheduleInput:
        if self.schedule_type == "weekly" and not self.days_of_week:
            raise ValueError("weekly schedules require at least one day_of_week")
        if self.schedule_type == "daily" and self.days_of_week:
            raise ValueError("daily schedules do not accept days_of_week")
        return self


class IdentityCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=1000)


class IdentityRead(IdentityCreate):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: datetime


class HabitCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    category: str = Field(min_length=1, max_length=80)
    identity_id: uuid.UUID | None = None
    habit_type: HabitType = "boolean"
    target_value: Decimal | None = Field(default=None, ge=0)
    target_unit: str | None = Field(default=None, max_length=40)
    minimum_value: Decimal | None = Field(default=None, ge=0)
    minimum_unit: str | None = Field(default=None, max_length=40)
    # Empty means SOL_HABITS_TIMEZONE, filled in by the API.
    timezone: str | None = None
    preferred_time: time = time(8, 0)
    allow_minimum_consistency: bool = True
    active: bool = True
    auto_source: AutoSource | None = None
    schedule: ScheduleInput = Field(default_factory=ScheduleInput)

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                ZoneInfo(value)
            except ZoneInfoNotFoundError as exc:
                raise ValueError("timezone must be a valid IANA time zone") from exc
        return value

    @model_validator(mode="after")
    def valid_targets(self) -> HabitCreate:
        if (self.target_value is None) != (self.target_unit is None):
            raise ValueError("target_value and target_unit must be provided together")
        if (self.minimum_value is None) != (self.minimum_unit is None):
            raise ValueError("minimum_value and minimum_unit must be provided together")
        if self.minimum_value is not None and self.target_value is None:
            raise ValueError("a minimum version requires a normal target")
        return self


class HabitPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    category: str | None = Field(default=None, min_length=1, max_length=80)
    identity_id: uuid.UUID | None = None
    habit_type: HabitType | None = None
    target_value: Decimal | None = Field(default=None, ge=0)
    target_unit: str | None = Field(default=None, max_length=40)
    minimum_value: Decimal | None = Field(default=None, ge=0)
    minimum_unit: str | None = Field(default=None, max_length=40)
    timezone: str | None = None
    preferred_time: time | None = None
    allow_minimum_consistency: bool | None = None
    active: bool | None = None
    auto_source: AutoSource | None = None
    schedule: ScheduleInput | None = None

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                ZoneInfo(value)
            except ZoneInfoNotFoundError as exc:
                raise ValueError("timezone must be a valid IANA time zone") from exc
        return value


class ScheduleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    schedule_type: str
    schedule_configuration: dict[str, Any]
    timezone: str
    effective_from: date
    effective_until: date | None


class HabitRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str | None
    category: str
    identity_id: uuid.UUID | None
    habit_type: str
    target_value: Decimal | None
    target_unit: str | None
    minimum_value: Decimal | None
    minimum_unit: str | None
    timezone: str
    preferred_time: time
    allow_minimum_consistency: bool
    active: bool
    auto_source: str | None = None
    created_at: datetime
    updated_at: datetime
    schedules: list[ScheduleRead] = Field(default_factory=list)


class OccurrenceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    habit_id: uuid.UUID
    scheduled_at: datetime
    due_at: datetime
    local_date: date
    status: str
    created_at: datetime
    updated_at: datetime


class HabitTodayRead(BaseModel):
    habit: HabitRead
    occurrence: OccurrenceRead
    recovery_suggested: bool = False


class HabitDayRead(BaseModel):
    """One user-visible habit day and the date-navigation guardrail."""

    day: date
    current_day: date
    is_current: bool
    habits: list[HabitTodayRead]
    # What this API can do beyond the first habit-day contract, for the integration to pass on
    # to the app (`habit_day.features`). "backdate": complete and skip accept a checked
    # `occurred_at` inside the occurrence's habit day (services/actions.py check_backdate).
    # "travel": travel mode (`/travel`, services/travel.py).
    api_features: list[str] = Field(default_factory=lambda: ["backdate", "travel"])


class VoiceInboxCreate(BaseModel):
    content_type: str = Field(min_length=5, max_length=100)
    audio_base64: str = Field(min_length=1, max_length=17_000_000)
    captured_at: datetime | None = None
    duration_ms: int | None = Field(default=None, ge=0, le=30 * 60 * 1000)

    @field_validator("content_type")
    @classmethod
    def supported_audio_type(cls, value: str) -> str:
        media_type = value.split(";", 1)[0].strip().lower()
        if media_type not in {
            "audio/webm",
            "audio/mp4",
            "audio/m4a",
            "audio/x-m4a",
            "audio/aac",
            "audio/ogg",
            "audio/wav",
            "audio/x-wav",
            "audio/mpeg",
            "audio/mp3",
            "audio/3gpp",
            "audio/3gpp2",
        }:
            raise ValueError("unsupported audio content type")
        return value.strip().lower()

    @field_validator("captured_at")
    @classmethod
    def captured_at_has_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("captured_at must include a time zone")
        return value


class VoiceInboxTextCreate(BaseModel):
    """One typed message for the inbox; it is routed like a transcript, never transcribed."""

    text: str = Field(min_length=1, max_length=4000)
    captured_at: datetime | None = None
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=200)

    @field_validator("text")
    @classmethod
    def text_has_words(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("text must not be blank")
        return value

    @field_validator("captured_at")
    @classmethod
    def captured_at_has_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("captured_at must include a time zone")
        return value


class VoiceInboxRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    captured_at: datetime
    habit_day: date
    content_type: str
    size_bytes: int
    duration_ms: int | None
    status: str
    transcript: str | None
    proposals: list[dict[str, Any]]
    error_message: str | None
    attempt_count: int
    lease_expires_at: datetime | None
    processed_at: datetime | None
    created_at: datetime


class VoiceInboxDayRead(BaseModel):
    day: date
    count: int
    needs_review: int


class WorkerLeaseRequest(BaseModel):
    worker_id: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
    # Only a worker that says it can route typed messages is offered them; older workers
    # (which would try to download and transcribe audio) never see a text entry.
    accepts_text: bool = False


class WorkerLeaseRead(BaseModel):
    entry_id: uuid.UUID
    lease_token: str
    captured_at: datetime
    habit_day: date
    content_type: str
    size_bytes: int
    duration_ms: int | None
    sha256: str
    lease_expires_at: datetime
    # "text" entries carry their message here and have no audio to download.
    kind: Literal["audio", "text"] = "audio"
    text: str | None = None


class ProposalBase(BaseModel):
    confidence: float = Field(ge=0, le=1)
    evidence: str = Field(min_length=1, max_length=500)


class HabitCompletionProposal(ProposalBase):
    kind: Literal["habit_completion"]
    habit_name: str = Field(min_length=1, max_length=160)
    habit_day: date
    completion: Literal["full", "minimum"] = "full"
    value: Decimal | None = Field(default=None, ge=0)
    unit: str | None = Field(default=None, max_length=40)


class RoutineStepProposal(ProposalBase):
    kind: Literal["routine_step_completion"]
    routine_name: str = Field(min_length=1, max_length=160)
    step_name: str = Field(min_length=1, max_length=160)
    habit_day: date
    completion: Literal["full", "minimum"] = "full"


class LabelNutrition(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    brand: str | None = Field(default=None, max_length=200)
    calories: float = Field(ge=0, le=20_000)
    protein: float = Field(ge=0, le=2_000)
    carbs: float = Field(ge=0, le=2_000)
    fat: float = Field(ge=0, le=2_000)
    saturated_fat: float | None = Field(default=None, ge=0, le=2_000)
    fiber: float | None = Field(default=None, ge=0, le=2_000)
    sugar: float | None = Field(default=None, ge=0, le=2_000)
    sodium: float | None = Field(default=None, ge=0, le=100_000)
    trans_fat: float | None = Field(default=None, ge=0, le=2_000)
    cholesterol: float | None = Field(default=None, ge=0, le=100_000)
    potassium: float | None = Field(default=None, ge=0, le=100_000)
    # SparkyFitness stores calcium and iron as percent Daily Value.
    calcium: float | None = Field(default=None, ge=0, le=10_000)
    iron: float | None = Field(default=None, ge=0, le=10_000)
    vitamin_d: float | None = Field(default=None, ge=0, le=10_000)
    added_sugar: float | None = Field(default=None, ge=0, le=2_000)
    serving_size: float = Field(gt=0, le=100_000)
    serving_unit: str = Field(min_length=1, max_length=60)


class WebNutrition(BaseModel):
    """Values the PC read from a public web page for a food the databases could not match."""

    nutrition: LabelNutrition
    quantity: float = Field(gt=0, le=100_000)
    unit: str = Field(min_length=1, max_length=60)
    source_url: str = Field(min_length=8, max_length=500, pattern=r"^https?://")


class MealItemMatch(BaseModel):
    provider_type: str = Field(min_length=1, max_length=60)
    external_id: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=300)
    brand: str | None = Field(default=None, max_length=200)


class MealItemProposal(ProposalBase):
    kind: Literal["meal_item"]
    habit_day: date
    meal_type: Literal["breakfast", "lunch", "dinner", "snacks"]
    spoken: str = Field(min_length=1, max_length=300)
    match: MealItemMatch | None = None
    quantity: float | None = Field(default=None, gt=0, le=100_000)
    unit: str | None = Field(default=None, min_length=1, max_length=60)
    review_reason: str | None = Field(default=None, max_length=300)
    candidates: list[dict[str, Any]] = Field(default_factory=list, max_length=8)
    web_nutrition: WebNutrition | None = None
    package_source: str | None = Field(default=None, max_length=300)
    # Set when the amount came from the user (calories they said, or their last entry of a
    # saved food) rather than a serving the PC chose.
    amount_source: str | None = Field(default=None, max_length=300)


class NoteProposal(ProposalBase):
    kind: Literal["note"]
    text: str = Field(min_length=1, max_length=10_000)
    habit_day: date


class TaskProposal(ProposalBase):
    """A new task for the user's Vikunja Inbox."""

    kind: Literal["task"]
    title: str = Field(min_length=1, max_length=500)
    due_at: datetime | None = None
    due_date: date | None = None


class TaskCompletionProposal(ProposalBase):
    """The user said they finished an open Vikunja task; applied only after they confirm."""

    kind: Literal["task_completion"]
    task_id: int = Field(ge=1)
    task_title: str = Field(min_length=1, max_length=500)


class RoutineDraftProposal(ProposalBase):
    kind: Literal["routine_draft"]
    title: str = Field(min_length=1, max_length=300)
    description: str = Field(min_length=1, max_length=4000)


VoiceProposal = Annotated[
    HabitCompletionProposal
    | RoutineStepProposal
    | MealItemProposal
    | NoteProposal
    | TaskProposal
    | TaskCompletionProposal
    | RoutineDraftProposal,
    Field(discriminator="kind"),
]


class WorkerCompleteRequest(BaseModel):
    lease_token: str = Field(min_length=32, max_length=200)
    transcript: str = Field(min_length=1, max_length=100_000)
    proposals: list[VoiceProposal] = Field(default_factory=list, max_length=50)
    processor: str = Field(min_length=1, max_length=100)
    model: str = Field(min_length=1, max_length=200)
    processing_ms: int | None = Field(default=None, ge=0, le=24 * 60 * 60 * 1000)
    # Where the time went (per-stage milliseconds, model calls per prompt). Numbers and short
    # keys only; kept in processor_metadata for latency measurement.
    timings: dict[str, Any] | None = None

    @field_validator("timings")
    @classmethod
    def timings_stay_small(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        if value is not None and len(json.dumps(value)) > 4000:
            raise ValueError("timings must be at most 4000 characters of JSON")
        return value


class WorkerCatalogHabit(BaseModel):
    name: str
    habit_type: str
    target_value: Decimal | None
    target_unit: str | None
    minimum_value: Decimal | None
    minimum_unit: str | None


class WorkerCatalogStep(BaseModel):
    name: str
    minimum_name: str | None


class WorkerCatalogRoutine(BaseModel):
    name: str
    days_of_week: list[int]
    steps: list[WorkerCatalogStep]


class WorkerCatalogTask(BaseModel):
    id: int
    title: str
    due_date: date | None


class WorkerCatalogFood(BaseModel):
    name: str
    brand: str | None
    times: int


class WorkerCatalogRead(BaseModel):
    """Names the router may match against. Habit and routine ids are withheld; the Pi resolves
    names itself. Open tasks carry their Vikunja id because titles need not be unique."""

    habit_day: date
    habits: list[WorkerCatalogHabit]
    routines: list[WorkerCatalogRoutine]
    tasks: list[WorkerCatalogTask] = Field(default_factory=list)
    # The user's own words, for speech recognition hints and for the food prompt: the foods
    # logged most in the last 90 days, and the lifts with logged sets.
    foods: list[WorkerCatalogFood] = Field(default_factory=list)
    exercises: list[str] = Field(default_factory=list)


class FoodCandidatesRead(BaseModel):
    candidates: list[dict[str, Any]]


class WebResultsRead(BaseModel):
    results: list[dict[str, Any]]


class LabelJobRead(BaseModel):
    entry_id: uuid.UUID
    index: int
    habit_day: date
    meal_type: str
    spoken: str
    label_text: str


class LabelJobComplete(BaseModel):
    entry_id: uuid.UUID
    index: int = Field(ge=0, le=49)
    nutrition: LabelNutrition | None = None
    quantity: float | None = Field(default=None, gt=0, le=100_000)
    unit: str | None = Field(default=None, min_length=1, max_length=60)
    error: str | None = Field(default=None, max_length=300)


class LabelSubmit(BaseModel):
    text: str = Field(min_length=3, max_length=4000)


class ProposalApply(BaseModel):
    """The user's amount for a meal item, in place of the worker's guess."""

    quantity: float | None = Field(default=None, gt=0, le=100_000)
    unit: str | None = Field(default=None, min_length=1, max_length=60)


class FoodReviewItem(BaseModel):
    entry_id: uuid.UUID
    index: int
    captured_at: datetime
    habit_day: date
    meal_type: str | None
    spoken: str | None
    state: str
    state_reason: str | None
    match: MealItemMatch | None = None
    quantity: float | None = None
    unit: str | None = None
    candidates: list[dict[str, Any]]


class MacroValues(BaseModel):
    calories: float
    protein: float
    carbs: float
    fat: float


class MealCalories(BaseModel):
    meal_type: str
    calories: float


class FoodDayItem(MacroValues):
    id: str
    meal_type: str
    name: str
    brand: str | None
    quantity: float
    unit: str
    fiber: float | None
    sugar: float | None
    saturated_fat: float | None
    sodium: float | None


class FoodDayRead(BaseModel):
    day: date
    available: bool
    reason: str | None
    totals: MacroValues | None
    goals: MacroValues | None
    meals: list[MealCalories]
    items: list[FoodDayItem] = []
    entry_count: int


class FoodWeekDay(BaseModel):
    day: date
    logged: bool
    complete: bool
    calories: float
    protein: float


class FoodGoals(BaseModel):
    calories: float
    protein: float


class FoodAdherence(BaseModel):
    days: int
    logged_days: int
    protein_met_days: int | None
    calories_in_band_days: int | None
    average_protein: float | None
    average_calories: float | None


class FoodWeekBefore(BaseModel):
    start: date
    summary: FoodAdherence


class FoodWeekRead(BaseModel):
    start: date
    end: date
    available: bool
    reason: str | None
    goals: FoodGoals | None
    calorie_band: float
    days: list[FoodWeekDay]
    summary: FoodAdherence | None
    previous: FoodWeekBefore | None


class WorkerFailureRequest(BaseModel):
    lease_token: str = Field(min_length=32, max_length=200)
    code: str = Field(pattern=r"^[a-z][a-z0-9_]{0,63}$")
    message: str = Field(min_length=1, max_length=1000)
    retryable: bool = True


class WorkerResultRead(BaseModel):
    entry_id: uuid.UUID
    status: Literal["queued", "transcribed", "review_required", "failed"]
    attempt_count: int


class HabitAction(BaseModel):
    occurrence_id: uuid.UUID | None = None
    source: EventSource = "manual"
    value: Decimal | None = Field(default=None, ge=0)
    unit: str | None = Field(default=None, max_length=40)
    occurred_at: datetime | None = None


class CompleteHabit(HabitAction):
    completion: Literal["full", "minimum"] = "full"


class SkipHabit(HabitAction):
    reason: str | None = Field(default=None, max_length=500)


class SnoozeHabit(HabitAction):
    minutes: int = Field(ge=5, le=1440)


class CorrectionCreate(BaseModel):
    status: OccurrenceStatus
    reason: str = Field(min_length=1, max_length=500)
    source: EventSource = "manual"
    occurred_at: datetime | None = None


class EventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    habit_id: uuid.UUID
    occurrence_id: uuid.UUID | None
    event_type: str
    event_timestamp: datetime
    source: str
    source_event_id: str | None
    value: Decimal | None
    unit: str | None
    event_metadata: dict[str, Any]
    identity_id_snapshot: uuid.UUID | None
    identity_name_snapshot: str | None
    created_at: datetime


class HistoryRead(BaseModel):
    occurrences: list[OccurrenceRead]
    events: list[EventRead]


class AnalyticsRead(BaseModel):
    start_date: date
    end_date: date
    scheduled: int
    completed: int
    minimum_completed: int
    missed: int
    skipped: int
    eligible: int
    completion_rate: float
    consistency_rate: float


class HealthRead(BaseModel):
    status: Literal["healthy"]
    version: str
    database: Literal["reachable"]


RoutineSource = Literal["manual", "dashboard", "voice", "home_assistant", "button", "automation"]
RoutineStartedBy = Literal["manual", "alarm", "button"]


def _valid_weekdays(value: list[int]) -> list[int]:
    if any(day < 0 or day > 6 for day in value):
        raise ValueError("days use 0=Monday through 6=Sunday")
    if len(value) != len(set(value)):
        raise ValueError("days cannot contain duplicates")
    return sorted(value)


class WakeDayInput(BaseModel):
    weekday: int = Field(ge=0, le=6)
    wake_time: time | None = None


class WakeScheduleUpdate(BaseModel):
    """Set one or more weekdays of the user's wake skeleton; omitted weekdays are unchanged."""

    days: list[WakeDayInput] = Field(min_length=1, max_length=7)

    @model_validator(mode="after")
    def unique_weekdays(self) -> WakeScheduleUpdate:
        _valid_weekdays([item.weekday for item in self.days])
        return self


class WakeScheduleRead(BaseModel):
    timezone: str
    days: list[WakeDayInput]


class WakeOverrideInput(BaseModel):
    wake_time: time | None = None
    note: str | None = Field(default=None, max_length=200)


class WakeOverrideRead(WakeOverrideInput):
    model_config = ConfigDict(from_attributes=True)

    wake_date: date


class WakeDayPlan(BaseModel):
    wake_date: date
    wake_time: time | None
    wake_at: datetime | None
    source: Literal["schedule", "override"]
    note: str | None = None


class CalendarEventInput(BaseModel):
    title: str = Field(default="", max_length=300)
    start: datetime

    @field_validator("start")
    @classmethod
    def aware(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("start needs a time zone")
        return value


class WakeCalendarInput(BaseModel):
    """The timed calendar events of one morning, from Home Assistant."""

    wake_date: date
    lead_minutes: int = Field(default=60, ge=15, le=240)
    events: list[CalendarEventInput] = Field(default_factory=list, max_length=200)


class WakeCalendarRead(BaseModel):
    action: Literal["set", "unchanged", "cleared", "none", "manual", "too_late"]
    wake_date: date
    wake_time: time | None
    usual_time: time | None
    note: str | None
    event_title: str | None
    event_start: datetime | None


class WakeNextRead(BaseModel):
    timezone: str
    next: WakeDayPlan | None
    upcoming: list[WakeDayPlan]


class RoutineStepInput(BaseModel):
    id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=160)
    minimum_name: str | None = Field(default=None, min_length=1, max_length=160)
    # Omit to keep an existing link; send null to remove it.
    habit_id: uuid.UUID | None = None


class RoutineCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    days_of_week: list[int] = Field(default_factory=list, max_length=7)
    # Empty means SOL_HABITS_TIMEZONE, filled in by the API.
    timezone: str | None = None
    active: bool = True
    steps: list[RoutineStepInput] = Field(min_length=1, max_length=30)

    @field_validator("days_of_week")
    @classmethod
    def valid_days(cls, value: list[int]) -> list[int]:
        return _valid_weekdays(value)

    @field_validator("timezone")
    @classmethod
    def valid_timezone(cls, value: str | None) -> str | None:
        if value is not None:
            try:
                ZoneInfo(value)
            except ZoneInfoNotFoundError as exc:
                raise ValueError("timezone must be a valid IANA time zone") from exc
        return value

    @model_validator(mode="after")
    def new_steps_have_no_ids(self) -> RoutineCreate:
        if any(step.id is not None for step in self.steps):
            raise ValueError("new routines cannot reference existing step ids")
        return self


class RoutinePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    days_of_week: list[int] | None = Field(default=None, max_length=7)
    active: bool | None = None

    @field_validator("days_of_week")
    @classmethod
    def valid_days(cls, value: list[int] | None) -> list[int] | None:
        return None if value is None else _valid_weekdays(value)


class RoutineStepsReplace(BaseModel):
    """The complete ordered step list. Known ids are kept; missing steps are archived."""

    steps: list[RoutineStepInput] = Field(min_length=1, max_length=30)

    @model_validator(mode="after")
    def unique_ids(self) -> RoutineStepsReplace:
        ids = [step.id for step in self.steps if step.id is not None]
        if len(ids) != len(set(ids)):
            raise ValueError("step ids cannot repeat")
        return self


class RoutineStepRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    position: int
    name: str
    minimum_name: str | None
    habit_id: uuid.UUID | None = None


class RoutineRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    days_of_week: list[int]
    timezone: str
    active: bool
    steps: list[RoutineStepRead]
    created_at: datetime
    updated_at: datetime


class RoutineAction(BaseModel):
    day: date | None = None
    source: RoutineSource = "manual"
    occurred_at: datetime | None = None

    @field_validator("occurred_at")
    @classmethod
    def occurred_at_has_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError("occurred_at must include a time zone")
        return value


class RoutineStart(RoutineAction):
    started_by: RoutineStartedBy = "manual"


class RoutineStepDone(RoutineAction):
    completion: Literal["full", "minimum"] = "full"


class RoutineComplete(RoutineAction):
    completion: Literal["full", "minimum"] = "full"
    except_step_ids: list[uuid.UUID] = Field(default_factory=list, max_length=30)


class RoutineStepState(BaseModel):
    step_id: uuid.UUID
    name: str
    minimum_name: str | None
    done: bool
    completion: Literal["full", "minimum"] | None
    done_at: datetime | None
    source: str | None
    skipped: bool = False
    skipped_at: datetime | None = None


class RoutineRunRead(BaseModel):
    routine_id: uuid.UUID
    name: str
    day: date
    run_id: uuid.UUID | None
    status: Literal["pending", "in_progress", "completed", "partial", "missed"]
    started_at: datetime | None
    started_by: str | None
    completed_steps: int
    skipped_steps: int = 0
    total_steps: int
    steps: list[RoutineStepState]


class RoutineDayRead(BaseModel):
    day: date
    current_day: date
    is_current: bool
    routines: list[RoutineRunRead]


class ReviewHabitRead(BaseModel):
    habit_id: uuid.UUID
    name: str
    category: str
    scheduled: int
    eligible: int
    completed: int
    minimum_completed: int
    skipped: int
    missed: int
    consistency_rate: float


class ReviewStepRead(BaseModel):
    step_id: uuid.UUID
    name: str
    done_days: int
    days: int


class ReviewRoutineRead(BaseModel):
    routine_id: uuid.UUID
    name: str
    days: int
    completed: int
    partial: int
    not_recorded: int
    today_open: bool
    steps: list[ReviewStepRead]


class ReviewWakeDay(BaseModel):
    wake_date: date
    planned_time: time | None
    planned_source: Literal["schedule", "override"]
    alarm_started_at: datetime | None
    got_up_at: datetime | None
    # How Get out of bed was recorded, e.g. "button" or "dashboard".
    got_up_source: str | None = None
    minutes_after_planned: int | None
    # True when got_up_at is a real wake time (the grade's rule); False for no check-off or
    # one logged later by hand.
    measured: bool = False


class ReviewWakeRead(BaseModel):
    days: list[ReviewWakeDay]
    # Both averages use measured mornings only; None when none were measured.
    average_got_up: time | None
    average_minutes_after_planned: int | None
    measured_mornings: int = 0
    # Mornings with an alarm planned, leaving out today while it is still open.
    planned_mornings: int = 0
    # "On time" means up within this many minutes of the planned time (the grade's rule).
    on_time_grace_minutes: int = 10


class WeeklyReviewRead(BaseModel):
    week_start: date
    week_end: date
    current_day: date
    is_current_week: bool
    habits_summary: AnalyticsRead
    previous_summary: AnalyticsRead
    habits: list[ReviewHabitRead]
    routines: list[ReviewRoutineRead]
    wake: ReviewWakeRead


class TaskRead(BaseModel):
    id: int
    title: str
    project_id: int | None
    project_title: str | None
    due_at: datetime | None
    due_date: date | None
    priority: int
    repeats: bool
    done: bool
    focused: bool = False
    url: str | None


class TaskFocusRead(BaseModel):
    task_id: int
    title: str
    project_title: str | None
    due_at: datetime | None
    done: bool
    url: str | None


class TaskGroups(BaseModel):
    overdue: list[TaskRead]
    today: list[TaskRead]
    upcoming: list[TaskRead]
    later: list[TaskRead]
    no_date: list[TaskRead]


class TaskProjectRead(BaseModel):
    id: int
    title: str


class TaskBoardRead(BaseModel):
    connected: bool
    error: str | None
    today: date
    projects: list[TaskProjectRead]
    groups: TaskGroups
    focus: list[TaskFocusRead] = Field(default_factory=list)
    focus_limit: int


class TaskDoneRead(BaseModel):
    id: int
    title: str
    project_title: str | None
    done_at: datetime | None
    url: str | None


class TaskCompletedRead(BaseModel):
    page: int
    items: list[TaskDoneRead]
    total: int
    has_more: bool


class RestDaySet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = Field(default=None, max_length=200)


class TravelSet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The habits kept while away; every other habit is left out.
    habit_ids: list[uuid.UUID] = Field(max_length=200)
    start_day: date | None = None


class TravelPeriodRead(BaseModel):
    start_day: date
    end_day: date | None
    habit_ids: list[uuid.UUID]


class TravelRead(BaseModel):
    active: bool
    # The open period; null and [] when travel mode is off.
    start_day: date | None
    end_day: date | None
    habit_ids: list[uuid.UUID]
    # Most recent first, the open one included.
    periods: list[TravelPeriodRead]


class TaskReschedule(BaseModel):
    """A new due date for an open task; null takes the date away."""

    model_config = ConfigDict(extra="forbid")

    due_date: date | None


class TaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=250)
    due_date: date | None = None
    project_id: int | None = Field(default=None, ge=1)
    priority: int | None = Field(default=None, ge=0, le=5)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title must not be blank")
        return value


GradeLetter = Literal["A", "B", "C", "D", "F"]


class GradeOverrideSet(BaseModel):
    letter: GradeLetter
    reason: str | None = Field(default=None, max_length=200)


GradeOutcome = Literal[
    "completed",
    "minimum",
    "partial",
    "missed",
    "skipped",
    "open",
    "on_time",
    "late",
    "not_recorded",
    "running",
    "too_short",
    "unreflected",
    "reflected",
    "not_stopped",
    "none",
]


class GradeItemRead(BaseModel):
    name: str
    outcome: GradeOutcome
    # Share of full credit earned, 0 to 1; None when the item is not counted.
    credit: float | None
    detail: str


class GradeCategoryRead(BaseModel):
    key: Literal["deep_work", "habits", "routines", "wake"]
    label: str
    # The category's share of the day's score after unmeasured categories drop out.
    weight: float
    # 0 to 100; None when nothing in the category was measured that day.
    score: float | None
    items: list[GradeItemRead]


class DayGradeRead(BaseModel):
    day: date
    status: Literal["graded", "in_progress", "not_measured", "future", "rest"]
    # Final once the habit day closes; today's value is a provisional "so far".
    final: bool
    score: float | None
    letter: GradeLetter | None
    categories: list[GradeCategoryRead]
    # "deep_work" from SOL_HABITS_DEEP_WORK_GRADES_FROM on; "habits" is the original formula.
    formula: Literal["habits", "deep_work"] = "habits"
    # Why the score was held below an A, when it was; or what a hand-set grade replaced.
    note: str | None = None
    # True when the letter was set by hand (``PUT /days/{day}/grade``).
    overridden: bool = False
    # True on a travel day: graded on the habits kept while away, nothing else.
    travel: bool = False


class MonthGradesRead(BaseModel):
    month_start: date
    month_end: date
    current_day: date
    days: list[DayGradeRead]
    graded_days: int
    average_score: float | None
    average_letter: GradeLetter | None


class SchoolAssignmentRead(BaseModel):
    title: str
    course: str | None
    due_at: datetime
    url: str | None
    task_id: int | None
    done: bool | None = None


class SchoolReminderRead(BaseModel):
    kind: Literal["early", "due"]
    title: str
    course: str | None
    due_at: datetime
    url: str | None
    task_id: int | None
    message: str


class SchoolStatusRead(BaseModel):
    configured: bool
    last_success_at: datetime | None
    error: str | None
    upcoming: list[SchoolAssignmentRead]
    reminders: list[SchoolReminderRead] = []
    changes: dict[str, int] = {}


class FitnessCompletion(BaseModel):
    habit_id: uuid.UUID
    habit_name: str
    local_date: date
    detail: str


class FitnessSyncRead(BaseModel):
    """What one SparkyFitness check found and checked off."""

    available: bool
    reason: str | None = None
    checked_days: list[date] = Field(default_factory=list)
    completed: list[FitnessCompletion] = Field(default_factory=list)


# --- Sol Gym (vocabulary in app/services/gym.py) -------------------

GymMuscle = Literal[
    "chest",
    "front_delts",
    "side_delts",
    "rear_delts",
    "biceps",
    "triceps",
    "forearms",
    "abs",
    "obliques",
    "traps",
    "lats",
    "upper_back",
    "lower_back",
    "glutes",
    "quads",
    "hamstrings",
    "adductors",
    "abductors",
    "calves",
]
GymArea = Literal[
    "chest",
    "shoulders",
    "rear_delts",
    "back",
    "traps",
    "biceps",
    "triceps",
    "forearms",
    "core",
    "quads",
    "hamstrings",
    "glutes",
    "calves",
    "adductors",
    "abductors",
]
GymEquipment = Literal["barbell", "dumbbell", "cable", "machine", "bodyweight", "other"]
GymName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
GymKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=200)]
GymWeight = Annotated[float, Field(ge=0, le=2000, allow_inf_nan=False)]
GymReps = Annotated[int, Field(ge=1, le=200)]
# How a new set names its main set (a key or an id): loose on purpose, see ``GymSetAdd``.
GymParent = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]


def _round_weight(value: float | None) -> float | None:
    """Pounds to the hundredth, half up (22.555 is 22.56)."""
    if value is None:
        return None
    return float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


class GymFocusItem(BaseModel):
    area: GymArea
    exercises: int = Field(ge=1, le=10)


class GymDayTypeInput(BaseModel):
    id: uuid.UUID | None = None
    name: GymName
    in_rotation: bool = True
    focus: list[GymFocusItem] = Field(default_factory=list, max_length=14)

    @field_validator("focus")
    @classmethod
    def distinct_areas(cls, value: list[GymFocusItem]) -> list[GymFocusItem]:
        areas = [item.area for item in value]
        if len(areas) != len(set(areas)):
            raise ValueError("each area may appear once in a day's focus")
        return value


class GymDayTypesSave(BaseModel):
    day_types: list[GymDayTypeInput] = Field(max_length=20)


class GymExerciseSave(BaseModel):
    id: uuid.UUID | None = None
    name: GymName
    primary: list[GymMuscle] = Field(min_length=1, max_length=6)
    secondary: list[GymMuscle] = Field(default_factory=list, max_length=8)
    equipment: GymEquipment = "other"

    @model_validator(mode="after")
    def distinct_muscles(self) -> GymExerciseSave:
        if len(set(self.primary)) != len(self.primary) or len(set(self.secondary)) != len(
            self.secondary
        ):
            raise ValueError("a muscle is listed twice")
        if set(self.primary) & set(self.secondary):
            raise ValueError("a muscle can't be both primary and secondary")
        return self


class GymWorkoutStart(BaseModel):
    day_type_id: uuid.UUID | None = None
    name: GymName | None = None
    idempotency_key: GymKey


class GymWorkoutPatch(BaseModel):
    """Only the fields sent change; ``day_type_id: null`` makes it a custom workout."""

    name: GymName | None = None
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] | None = None
    day_type_id: uuid.UUID | None = None
    finish: bool = False
    reopen: bool = False


def _check_sides(left: int | None, right: int | None) -> None:
    if (left is None) != (right is None):
        raise ValueError("give the reps for both sides")


class GymSetAdd(BaseModel):
    """``reps``, or ``reps_left`` and ``reps_right`` for one arm or one leg at a time (one set).

    ``drop_of_key`` makes it a drop of the main set logged with that idempotency key in the same
    workout; ``drop_of`` names that main set by id instead (the key wins when both are sent).
    Both are deliberately loose strings: a value that names no usable main set never refuses
    the set, which is then saved as an ordinary one (services/gym.py ``add_set``)."""

    exercise_id: uuid.UUID
    weight: GymWeight
    reps: GymReps | None = None
    reps_left: GymReps | None = None
    reps_right: GymReps | None = None
    idempotency_key: GymKey
    drop_of_key: GymParent | None = None
    drop_of: GymParent | None = None
    # When the set was done, for a set the phone queued offline and sends later. Never refuses
    # the set: it is kept between the workout's start and now (app/gym_api.py ``add_set``).
    performed_at: datetime | None = None

    @model_validator(mode="after")
    def reps_given(self) -> GymSetAdd:
        _check_sides(self.reps_left, self.reps_right)
        if self.reps is None and self.reps_left is None:
            raise ValueError("give the reps, or the reps for each side")
        return self

    @field_validator("weight")
    @classmethod
    def round_weight(cls, value: float) -> float:
        return _round_weight(value)


class GymSetPatch(BaseModel):
    """Both sides make the set one side at a time; both sent as null (or reps that differ from
    the set's) make it an ordinary set (services/gym.py ``update_set``).

    ``drop_of`` is a main set's id (this set becomes its drop) or null (an ordinary set); left
    out, the set stays what it is."""

    weight: GymWeight | None = None
    reps: GymReps | None = None
    reps_left: GymReps | None = None
    reps_right: GymReps | None = None
    drop_of: uuid.UUID | None = None

    @model_validator(mode="after")
    def sides_together(self) -> GymSetPatch:
        _check_sides(self.reps_left, self.reps_right)
        return self

    @field_validator("weight")
    @classmethod
    def round_weight(cls, value: float | None) -> float | None:
        return _round_weight(value)


# --- Deep work ---------------------------------------------------------------------------------

DeepWorkSource = Literal["app", "knob", "voice", "home_assistant", "manual"]
DeepWorkIntentionMet = Literal["yes", "partly", "no"]
DeepWorkRating = Annotated[int, Field(ge=1, le=5)]
DeepWorkIntention = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
DeepWorkNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
DeepWorkItemText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
]
DeepWorkTaskState = Literal["pending", "created", "failed", "done_sent"]


class DeepWorkItemIn(BaseModel):
    """One checklist line. ``id`` keeps an existing item and its Vikunja links;
    ``source_task_id`` is the Vikunja task an item was carried from."""

    id: uuid.UUID | None = None
    text: DeepWorkItemText
    source_task_id: int | None = Field(default=None, ge=1)
    done: bool | None = None


DeepWorkItemList = Annotated[list[DeepWorkItemIn], Field(max_length=10)]


class DeepWorkStart(BaseModel):
    intention: DeepWorkIntention | None = None
    items: DeepWorkItemList | None = None
    source: DeepWorkSource = "app"


class DeepWorkStop(BaseModel):
    source: DeepWorkSource = "app"


class DeepWorkReflection(BaseModel):
    focus_rating: DeepWorkRating
    productivity_rating: DeepWorkRating
    # Required for a session without a checklist; derived from ``checked`` for one with it.
    intention_met: DeepWorkIntentionMet | None = None
    checked: Annotated[list[uuid.UUID], Field(max_length=10)] | None = None
    accomplished: DeepWorkNote | None = None


class DeepWorkItems(BaseModel):
    """The whole checklist, replacing the one stored."""

    items: DeepWorkItemList


class DeepWorkSuggestion(BaseModel):
    text: str
    task_id: int | None
    from_day: date


class DeepWorkSuggestionsRead(BaseModel):
    """Unchecked items from recent sessions whose Vikunja task is still open."""

    items: list[DeepWorkSuggestion]
    # True when Vikunja could not be read, so finished tasks may still be listed.
    stale: bool


class DeepWorkLog(BaseModel):
    """A session logged after the fact, for a block that was never started in Sol."""

    started_at: datetime
    ended_at: datetime
    intention: DeepWorkIntention | None = None
    items: DeepWorkItemList | None = None
    source: DeepWorkSource = "manual"

    @model_validator(mode="after")
    def _aware(self) -> DeepWorkLog:
        if self.started_at.tzinfo is None or self.ended_at.tzinfo is None:
            raise ValueError("times must include a UTC offset")
        return self


class DeepWorkPatch(BaseModel):
    """Only the fields sent change. Setting ``ended_at`` on a running session stops it."""

    started_at: datetime | None = None
    ended_at: datetime | None = None
    intention: DeepWorkIntention | None = None
    items: DeepWorkItemList | None = None

    @model_validator(mode="after")
    def _aware(self) -> DeepWorkPatch:
        for value in (self.started_at, self.ended_at):
            if value is not None and value.tzinfo is None:
                raise ValueError("times must include a UTC offset")
        return self


class DeepWorkItemRead(BaseModel):
    id: uuid.UUID
    position: int
    text: str
    done: bool
    done_at: datetime | None
    # The Vikunja task this item was carried from, and the one standing for it now.
    source_task_id: int | None
    task_id: int | None
    task_state: DeepWorkTaskState | None


class DeepWorkSessionRead(BaseModel):
    id: uuid.UUID
    local_date: date
    started_at: datetime
    ended_at: datetime | None
    running: bool
    # Whole minutes from start to end (or to now while running).
    minutes: int
    # Minutes this session adds toward the day's target: 0 under the minimum or never stopped,
    # half when not reflected on yet.
    counted_minutes: float
    intention: str | None
    start_source: str
    end_source: str | None
    focus_rating: int | None
    productivity_rating: int | None
    intention_met: DeepWorkIntentionMet | None
    accomplished: str | None
    reflected: bool
    # Sol stopped tracking it at the day's rollover; it counts once the real end is set.
    needs_end_time: bool
    # The checklist, in order; empty for a session with only a one-line intention.
    items: list[DeepWorkItemRead] = Field(default_factory=list)
    # The intention part of the quality, 0-1, as the grade counts it; None until reflected.
    intention_credit: float | None = None


class DeepWorkDayRead(BaseModel):
    day: date
    current_day: date
    # True when this day's grade includes deep work.
    graded: bool
    target_minutes: int
    stretch_minutes: int
    minimum_session_minutes: int
    minutes: int
    counted_minutes: float
    # 0-100 by the grade's rules; None before anything was done on the current day.
    score: float | None
    time_credit: float
    quality: float | None
    sessions: list[DeepWorkSessionRead]
    active: DeepWorkSessionRead | None
    # Finished sessions from the last few days still waiting for a reflection, newest first.
    needs_reflection: list[DeepWorkSessionRead]
    # Set by start and stop: whether the call changed anything, and the session it acted on.
    changed: bool | None = None
    session: DeepWorkSessionRead | None = None


class DeepWorkRangeDay(BaseModel):
    day: date
    graded: bool
    target_minutes: int
    stretch_minutes: int
    minutes: int
    counted_minutes: float
    # 0-100 by the grade's rules; None on the current day until its target is reached.
    score: float | None
    quality: float | None
    sessions: int


class DeepWorkRangeRead(BaseModel):
    """Deep work over a span of habit days (the app's trends and Week in review)."""

    start: date
    end: date
    current_day: date
    graded_from: date
    minimum_session_minutes: int
    # One entry per day from start to end, oldest first, sessions or not.
    days: list[DeepWorkRangeDay]
    # Every session in the span, oldest first.
    sessions: list[DeepWorkSessionRead]


# --- Finance: Money's real numbers, read from Sure ---------------------------------------------


class FinanceAccountRead(BaseModel):
    id: str
    name: str
    classification: Literal["asset", "liability"]
    account_type: str | None = None
    subtype: str | None = None
    institution: str | None = None
    balance_cents: int
    currency: str


class FinanceRead(BaseModel):
    connected: bool
    stale: bool
    error: str | None = None
    currency: str | None = None
    net_worth_cents: int | None = None
    assets_cents: int | None = None
    liabilities_cents: int | None = None
    accounts: list[FinanceAccountRead] = []
    synced_at: datetime | None = None
    sync_state: Literal["ok", "running", "failed"] | None = None
    fetched_at: datetime | None = None
    open_url: str | None = None


# Money analytics: spending by category from Sure, all amounts in cents.
class FinanceMonthRead(BaseModel):
    month: str
    start: date
    end: date
    full: bool
    current: bool
    spending_cents: int
    income_cents: int
    unplaced_in_cents: int
    invested_cents: int
    net_cents: int
    by_category: dict[str, int] = {}


class FinanceWeekRead(BaseModel):
    week: date
    end: date
    full: bool
    current: bool
    spending_cents: int
    by_category: dict[str, int] = {}


class FinanceSubcategoryRead(BaseModel):
    name: str
    total_cents: int


class FinanceCategoryRead(BaseModel):
    key: str
    name: str
    sure_color: str | None = None
    total_cents: int
    count: int
    this_month_cents: int
    this_week_cents: int
    avg_month_cents: int | None = None
    median_month_cents: int | None = None
    avg_week_cents: int | None = None
    median_week_cents: int | None = None
    typical_by_today_cents: int | None = None
    forecast_month_cents: int | None = None
    trend: Literal["up", "down", "flat"] | None = None
    suggested_month_cents: int
    suggested_week_cents: int
    limit_basis: Literal["median", "estimate", "none"]
    subcategories: list[FinanceSubcategoryRead] = []


class FinanceIncomeSourceRead(BaseModel):
    name: str
    total_cents: int
    by_month: dict[str, int] = {}


class FinancePayeeRead(BaseModel):
    name: str
    total_cents: int
    count: int
    category: str


class FinancePurchaseRead(BaseModel):
    date: date
    name: str
    amount_cents: int
    category: str
    account: str = ""


class FinanceUnusualRead(BaseModel):
    date: date
    name: str
    amount_cents: int
    category: str
    account: str
    basis: Literal["payee", "category"]
    typical_cents: int
    of: int


class FinanceRecurringRead(BaseModel):
    name: str
    category: str
    amount_cents: int
    cadence: Literal["weekly", "every 2 weeks", "monthly"]
    every_days: int
    count: int
    first: date
    last: date
    next: date
    monthly_cents: int


class FinanceUnplacedRead(BaseModel):
    date: date
    name: str
    amount_cents: int
    account: str = ""


class FinanceTotalsRead(BaseModel):
    spending_cents: int
    income_cents: int
    unplaced_in_cents: int
    invested_cents: int
    this_month_cents: int
    this_week_cents: int
    avg_month_cents: int | None = None
    median_month_cents: int | None = None
    avg_week_cents: int | None = None
    median_week_cents: int | None = None
    typical_by_today_cents: int | None = None
    forecast_month_cents: int | None = None
    forecast_low_cents: int | None = None
    forecast_high_cents: int | None = None
    days_left: int = 0
    recurring_month_cents: int = 0
    suggested_month_cents: int
    suggested_week_cents: int
    limit_basis: Literal["median", "estimate", "none"]
    left_out_rows: int


class FinanceAnalyticsRead(BaseModel):
    connected: bool
    stale: bool
    error: str | None = None
    fetched_at: datetime | None = None
    open_url: str | None = None
    currency: str | None = None
    months_asked: int
    start: date | None = None
    today: date | None = None
    covered_from: date | None = None
    full_months: int = 0
    full_weeks: int = 0
    months: list[FinanceMonthRead] = []
    weeks: list[FinanceWeekRead] = []
    categories: list[FinanceCategoryRead] = []
    income_sources: list[FinanceIncomeSourceRead] = []
    payees: list[FinancePayeeRead] = []
    recurring: list[FinanceRecurringRead] = []
    unusual: list[FinanceUnusualRead] = []
    largest: list[FinancePurchaseRead] = []
    unplaced: list[FinanceUnplacedRead] = []
    totals: FinanceTotalsRead | None = None
