from __future__ import annotations

import hmac
from datetime import date, time
from functools import cached_property
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

DEEP_WORK_GRADES_FROM = date(2000, 1, 1)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SOL_HABITS_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: Literal["development", "test", "production"] = "production"
    api_token: SecretStr = SecretStr("")
    worker_api_token: SecretStr = SecretStr("")
    owner_id: str = Field(default="owner", min_length=1, max_length=100)
    # IANA name of the home time zone, for example Europe/London; every day starts and ends in it.
    timezone: str = "UTC"
    habit_day_rollover_time: time = time(4, 0)
    # Deep work: daily targets in minutes, Monday-Friday and Saturday-Sunday. Hitting
    # the target earns 80% of the time score; the stretch (target plus the extra) earns 100%.
    deep_work_weekday_target_minutes: int = Field(default=90, ge=15, le=720)
    deep_work_weekend_target_minutes: int = Field(default=120, ge=15, le=720)
    deep_work_stretch_extra_minutes: int = Field(default=60, ge=15, le=480)
    # Habit days from this date on are graded with deep work; earlier days are graded without it.
    # The default (also used when the variable is empty) is early enough to cover every day.
    deep_work_grades_from: date = DEEP_WORK_GRADES_FROM
    inbox_dir: str = "/data/inbox"
    inbox_max_bytes: int = Field(default=6 * 1024 * 1024, ge=1024, le=12 * 1024 * 1024)
    # Wyoming speech-to-text listener that queues Home Assistant Assist recordings.
    capture_uri: str = "tcp://0.0.0.0:10300"
    # Returned as the "transcript"; a Home Assistant sentence trigger answers it.
    capture_reply: str = Field(default="sol capture saved", min_length=1, max_length=100)
    # A recording shorter than this, or with essentially no signal (16-bit RMS below the floor;
    # quiet speech is far above it), is not saved; the listener answers with the too-short phrase,
    # which a Home Assistant automation turns into "Too short, try again."
    capture_min_seconds: float = Field(default=1.5, ge=0, le=10)
    capture_min_rms: float = Field(default=50, ge=0, le=5000)
    capture_too_short_reply: str = Field(
        default="sol capture too short", min_length=1, max_length=100
    )
    worker_lease_seconds: int = Field(default=1200, ge=30, le=3600)
    worker_max_attempts: int = Field(default=5, ge=1, le=20)
    voice_auto_apply: bool = True
    voice_auto_apply_min_confidence: float = Field(default=0.85, ge=0, le=1)
    sparky_url: str = "http://sparkyfitness-server:3010"
    sparky_api_key: SecretStr = SecretStr("")
    # Searched in order; providers that are inactive in SparkyFitness are skipped.
    sparky_providers: str = "usda,openfoodfacts,canadian-nutrient-file"
    # How often the API checks SparkyFitness to check off gym, cardio, calorie, and supplement
    # habits (app/services/fitness.py). 0 turns the background check off.
    fitness_sync_interval_seconds: int = Field(default=300, ge=0, le=3600)
    # Optional private SearXNG for web food lookups; empty turns them off.
    searxng_url: str = ""
    # Vikunja on the internal sol-vikunja-bridge network; an empty token turns tasks off.
    vikunja_url: str = "http://vikunja:3456"
    vikunja_token: SecretStr = SecretStr("")
    # Where a task opens in Vikunja's own web app.
    vikunja_public_url: str = ""
    # New tasks go here; unset means the "Inbox" project of the token's user.
    vikunja_default_project_id: int | None = Field(default=None, ge=1)
    # A private Canvas calendar feed (Canvas > Calendar > Calendar Feed); empty turns
    # school assignments off. It works like a password, so it lives only in the protected .env.
    canvas_feed_url: SecretStr = SecretStr("")
    # Assignments become tasks in the Vikunja project with this title (else the default project).
    school_project: str = "School"

    # Sure, the self-hosted finance app, on the internal sol-finance network. The key
    # is a Sure API key with the read scope only; empty turns Money's real numbers off. Sure
    # checks the Host header against its own allow list, so requests can name the host it expects.
    sure_url: str = "http://sure-web:3000"
    sure_api_key: SecretStr = SecretStr("")
    sure_host: str = ""
    # Where the app's Open Sure row goes.
    sure_public_url: str = ""
    database_url: SecretStr | None = None
    db_host: str = "habit-db"
    db_port: int = Field(default=5432, ge=1, le=65535)
    db_name: str = "sol_habits"
    db_user: str = "sol_habits_app"
    db_password: SecretStr = SecretStr("")
    scheduler_interval_seconds: int = Field(default=60, ge=10, le=3600)
    scheduler_horizon_days: int = Field(default=14, ge=1, le=90)
    auth_failures_per_minute: int = Field(default=10, ge=1, le=1000)
    mutations_per_minute: int = Field(default=120, ge=1, le=10000)
    worker_health_file: str = "/tmp/sol-habits-worker-health"
    # Gym (services/gym.py Limits): while in progress a workout counts only up to its last set plus
    # the grace; none counts more than the maximum; one idle past auto-finish is finished at its
    # last set (or removed when it has no sets).
    gym_active_grace_minutes: int = Field(default=15, ge=1, le=240)
    gym_max_workout_minutes: int = Field(default=360, ge=30, le=1440)
    gym_auto_finish_minutes: int = Field(default=240, ge=30, le=2880)

    @field_validator("deep_work_grades_from", mode="before")
    @classmethod
    def empty_is_default(cls, value: object) -> object:
        return DEEP_WORK_GRADES_FROM if isinstance(value, str) and not value.strip() else value

    @field_validator("vikunja_default_project_id", mode="before")
    @classmethod
    def empty_is_unset(cls, value: object) -> object:
        # Compose passes an unset variable through as "" (``${VAR:-}``); that means "no project".
        return None if isinstance(value, str) and not value.strip() else value

    def validate_runtime(self) -> None:
        if self.environment != "test" and len(self.api_token.get_secret_value()) < 32:
            raise ValueError("SOL_HABITS_API_TOKEN must contain at least 32 characters")
        if self.environment != "test" and len(self.worker_api_token.get_secret_value()) < 32:
            raise ValueError("SOL_HABITS_WORKER_API_TOKEN must contain at least 32 characters")
        if self.worker_api_token.get_secret_value() and hmac.compare_digest(
            self.api_token.get_secret_value(), self.worker_api_token.get_secret_value()
        ):
            raise ValueError("owner and worker API tokens must be different")
        if self.database_url is None and len(self.db_password.get_secret_value()) < 32:
            raise ValueError(
                "SOL_HABITS_DB_PASSWORD must contain at least 32 characters "
                "when DATABASE_URL is unset"
            )

    @cached_property
    def sqlalchemy_url(self) -> str | URL:
        if self.database_url is not None:
            return self.database_url.get_secret_value()
        return URL.create(
            "postgresql+psycopg",
            username=self.db_user,
            password=self.db_password.get_secret_value(),
            host=self.db_host,
            port=self.db_port,
            database=self.db_name,
        )
