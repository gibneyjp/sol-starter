"""Shared fixtures. Tests run on a fresh SQLite file per test by default.

``SOL_HABITS_TEST_DATABASE_URL=postgresql+psycopg://user@host:port/<name>_test`` runs the same
suite on PostgreSQL instead: every test drops and recreates the schema from the models in that
database, so it must be a throwaway database whose name ends in ``_test``.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine, create_engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app import models  # noqa: F401
from app.config import Settings
from app.db import Base, build_session_factory
from app.factory import create_app

TOKEN = "test-token-that-is-longer-than-thirty-two-characters"
WORKER_TOKEN = "worker-test-token-that-is-longer-than-thirty-two-characters"
POSTGRES_URL = os.environ.get("SOL_HABITS_TEST_DATABASE_URL", "").strip()
if POSTGRES_URL and not (make_url(POSTGRES_URL).database or "").endswith("_test"):
    raise RuntimeError("SOL_HABITS_TEST_DATABASE_URL must name a throwaway *_test database")


def database_url(tmp_path: Path) -> str:
    return POSTGRES_URL or f"sqlite+pysqlite:///{tmp_path / 'habits.sqlite3'}"


@pytest.fixture
def engine(tmp_path: Path) -> Iterator[Engine]:
    if POSTGRES_URL:
        value = create_engine(POSTGRES_URL)
        Base.metadata.drop_all(value)
        Base.metadata.create_all(value)
        try:
            yield value
        finally:
            value.dispose()
        return
    database = tmp_path / "habits.sqlite3"
    value = create_engine(
        f"sqlite+pysqlite:///{database}", connect_args={"check_same_thread": False}
    )
    Base.metadata.create_all(value)
    try:
        yield value
    finally:
        value.dispose()


@pytest.fixture
def session_factory(engine: Engine) -> sessionmaker[Session]:
    return build_session_factory(engine)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        environment="test",
        api_token=SecretStr(TOKEN),
        worker_api_token=SecretStr(WORKER_TOKEN),
        owner_id="owner",
        timezone="America/New_York",
        database_url=SecretStr(database_url(tmp_path)),
        inbox_dir=str(tmp_path / "inbox"),
        scheduler_horizon_days=14,
        # Deep work joins the grades on this day, so earlier days test the grade without it.
        deep_work_grades_from=date(2026, 11, 17),
    )


@pytest.fixture
def client(
    settings: Settings, engine: Engine, session_factory: sessionmaker[Session]
) -> Iterator[TestClient]:
    app = create_app(settings=settings, engine=engine, session_factory=session_factory)
    with TestClient(app) as value:
        yield value


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def worker_auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {WORKER_TOKEN}"}


@pytest.fixture
def habit_payload() -> dict[str, object]:
    return {
        "name": "Read",
        "description": "Read something worthwhile.",
        "category": "Learning",
        "habit_type": "quantity",
        "target_value": 20,
        "target_unit": "pages",
        "minimum_value": 1,
        "minimum_unit": "page",
        "timezone": "America/New_York",
        "preferred_time": "20:00:00",
        "schedule": {"schedule_type": "daily"},
    }
