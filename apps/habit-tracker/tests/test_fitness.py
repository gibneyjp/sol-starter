from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import fitness_api
from app.factory import create_app
from app.models import HabitEvent
from app.services import actions, fitness
from app.services.scheduler import generate_occurrences
from app.services.sparky import SparkyError

NY = ZoneInfo("America/New_York")
# 2026-11-14 at 21:00 Eastern: habit day 2026-11-14, with 11-12 and 11-13 in the lookback.
NOW = datetime(2026, 11, 14, 21, 0, tzinfo=NY).astimezone(UTC)
TODAY = "2026-11-14"

LEG_DAY = [
    {
        "type": "preset",
        "name": "Legs",
        "exercises": [
            {
                "name": "Leg Press",
                "duration_minutes": 0,
                "sets": [{"reps": 12, "weight": 70}, {"reps": 12, "weight": 70}],
                "exercise_snapshot": {"category": "Legs", "modality": None},
            },
            {
                "name": "Seated Leg Curl",
                "duration_minutes": 0,
                "sets": [{"reps": 9, "weight": 35}],
                "exercise_snapshot": {"category": "strength", "modality": "weight_reps"},
            },
        ],
    }
]
WATCH_RUN = [
    {
        "type": "individual",
        "exercise_name": "Outdoor Run",
        "category": "Cardio",
        "duration_minutes": 20,
        "source": "HealthKit",
        "exercise_snapshot": {"category": "Cardio", "modality": "duration_distance"},
    }
]
WATCH_STRENGTH = [
    {
        "type": "individual",
        "exercise_name": "Traditional Strength Training",
        "category": "Strength",
        "duration_minutes": 45,
        "source": "HealthKit",
        "exercise_snapshot": {"category": "Strength", "modality": "weight_reps"},
    }
]
SHORT_WALK = [
    {
        "type": "individual",
        "exercise_name": "Walk",
        "duration_minutes": 6,
        "exercise_snapshot": {"category": "Cardio", "modality": "duration_distance"},
    }
]


class FakeSparky:
    def __init__(self) -> None:
        self.timeout_seconds = 30
        self.exercise: dict[str, list] = {}
        self.food: dict[str, list] = {}
        self.doses: dict[str, list] = {}
        self.meds: list = []
        self.fail = False
        self.calls: list[str] = []

    def _check(self, name: str) -> None:
        self.calls.append(name)
        if self.fail:
            raise SparkyError("SparkyFitness is unreachable: down")

    def exercise_groups_on(self, day: str) -> list:
        self._check(f"exercise:{day}")
        return self.exercise.get(day, [])

    def entries_on(self, day: str) -> list:
        self._check(f"food:{day}")
        return self.food.get(day, [])

    def goals_on(self, day: str) -> dict:
        return {}

    def medications(self) -> list:
        self._check("meds")
        return self.meds

    def medication_entries_on(self, day: str) -> list:
        self._check(f"doses:{day}")
        return self.doses.get(day, [])


def food(calories: float) -> dict:
    return {
        "food_name": "Meal",
        "calories": calories,
        "protein": 0,
        "carbs": 0,
        "fat": 0,
        "quantity": 1,
        "serving_size": 1,
        "meal_type": "dinner",
    }


@pytest.fixture
def fake() -> FakeSparky:
    return FakeSparky()


@pytest.fixture
def app_client(settings, engine, session_factory, fake):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        sparky_factory=lambda: fake,
    )
    app.state.clock = lambda: NOW
    with TestClient(app) as value:
        yield value


def make_habit(client, headers, name, auto_source, **extra):
    payload = {
        "name": name,
        "category": "Health and Fitness",
        "habit_type": "boolean",
        "timezone": "America/New_York",
        "preferred_time": "18:00:00",
        "auto_source": auto_source,
        "schedule": {"schedule_type": "daily", "effective_from": "2026-11-10"},
        **extra,
    }
    response = client.post("/api/v1/habits", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def status_on(client, headers, habit_id, day=TODAY):
    body = client.get(f"/api/v1/habits/day?day={day}", headers=headers).json()
    return next(h["occurrence"]["status"] for h in body["habits"] if h["habit"]["id"] == habit_id)


def sync(client, headers):
    response = client.post("/api/v1/fitness/sync", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


# --- classification ------------------------------------------------------------------------


def test_lifting_and_watch_strength_count_as_gym():
    assert all(fitness.is_strength(e) for e in fitness.flatten_entries(LEG_DAY))
    assert fitness.is_strength(fitness.flatten_entries(WATCH_STRENGTH)[0])
    assert not fitness.is_strength(fitness.flatten_entries(WATCH_RUN)[0])


def test_cardio_minutes_ignore_lifting():
    assert fitness.cardio_minutes(WATCH_RUN[0]) == 20
    assert fitness.cardio_minutes(WATCH_STRENGTH[0]) == 0
    assert fitness.cardio_minutes(LEG_DAY[0]["exercises"][0]) == 0


# --- sync ----------------------------------------------------------------------------------


def test_auto_source_round_trips_and_is_validated(app_client, auth_headers):
    habit = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    assert habit["auto_source"] == "sparky_strength"
    bad = app_client.post(
        "/api/v1/habits",
        json={"name": "x", "category": "y", "auto_source": "garmin"},
        headers=auth_headers,
    )
    assert bad.status_code == 422
    patched = app_client.patch(
        f"/api/v1/habits/{habit['id']}", json={"auto_source": None}, headers=auth_headers
    )
    assert patched.status_code == 200 and patched.json()["auto_source"] is None


def test_each_signal_checks_off_its_habit(app_client, auth_headers, fake):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    cardio = make_habit(app_client, auth_headers, "Exercise daily", "sparky_cardio")
    eat = make_habit(
        app_client,
        auth_headers,
        "Nutrition daily",
        "sparky_calories",
        target_value=1300,
        target_unit="kcal",
    )
    pills = make_habit(app_client, auth_headers, "Supplements daily", "sparky_supplements")
    manual = make_habit(app_client, auth_headers, "Read", None)
    fake.exercise[TODAY] = LEG_DAY + WATCH_RUN
    fake.food[TODAY] = [food(900), food(600)]
    fake.meds = [{"id": "m1", "is_supplement": True}, {"id": "m2", "is_supplement": False}]
    fake.doses[TODAY] = [
        {"medication_id": "m1", "status": "taken", "med_name_snapshot": "Vitamin C"}
    ]

    result = sync(app_client, auth_headers)

    done = {(c["habit_name"], c["local_date"]) for c in result["completed"]}
    assert done == {
        ("Gym daily", TODAY),
        ("Exercise daily", TODAY),
        ("Nutrition daily", TODAY),
        ("Supplements daily", TODAY),
    }
    for habit in (gym, cardio, eat, pills):
        assert status_on(app_client, auth_headers, habit["id"]) == "completed"
    assert status_on(app_client, auth_headers, manual["id"]) == "pending"
    details = {c["habit_name"]: c["detail"] for c in result["completed"]}
    assert details["Nutrition daily"] == "1500 kcal logged in SparkyFitness"
    assert details["Gym daily"] == "2 exercises, 3 sets in SparkyFitness"
    # Done habits are not read again.
    fake.calls.clear()
    assert sync(app_client, auth_headers)["completed"] == []
    assert not any(call.endswith(TODAY) for call in fake.calls)


def test_thresholds_are_respected(app_client, auth_headers, fake):
    cardio = make_habit(app_client, auth_headers, "Exercise daily", "sparky_cardio")
    eat = make_habit(
        app_client,
        auth_headers,
        "Nutrition daily",
        "sparky_calories",
        target_value=1300,
        target_unit="kcal",
    )
    pills = make_habit(app_client, auth_headers, "Supplements daily", "sparky_supplements")
    fake.exercise[TODAY] = SHORT_WALK + WATCH_STRENGTH
    fake.food[TODAY] = [food(1299)]
    fake.meds = [{"id": "m1", "is_supplement": True}]
    fake.doses[TODAY] = [
        {"medication_id": "m1", "status": "skipped"},
        {"medication_id": "rx", "status": "taken"},
    ]
    assert sync(app_client, auth_headers)["completed"] == []
    for habit in (cardio, eat, pills):
        assert status_on(app_client, auth_headers, habit["id"]) == "pending"


def test_late_sync_checks_off_an_earlier_missed_day(
    app_client, auth_headers, fake, session_factory
):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    with session_factory() as session:
        generate_occurrences(
            session, start_date=date(2026, 11, 13), end_date=date(2026, 11, 13), user_id="owner"
        )
        session.commit()
    fake.exercise["2026-11-13"] = WATCH_STRENGTH
    result = sync(app_client, auth_headers)
    assert [(c["habit_name"], c["local_date"]) for c in result["completed"]] == [
        ("Gym daily", "2026-11-13")
    ]
    assert status_on(app_client, auth_headers, gym["id"], "2026-11-13") == "completed"
    assert status_on(app_client, auth_headers, gym["id"], TODAY) == "pending"


def test_owner_uncheck_is_not_overridden(app_client, auth_headers, fake):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    fake.exercise[TODAY] = LEG_DAY
    sync(app_client, auth_headers)
    day = app_client.get(f"/api/v1/habits/day?day={TODAY}", headers=auth_headers).json()
    occurrence = next(h["occurrence"] for h in day["habits"] if h["habit"]["id"] == gym["id"])
    undo = app_client.post(
        f"/api/v1/occurrences/{occurrence['id']}/correct",
        json={"status": "pending", "reason": "That was yesterday's workout"},
        headers=auth_headers,
    )
    assert undo.status_code in (200, 201), undo.text
    assert sync(app_client, auth_headers)["completed"] == []
    assert status_on(app_client, auth_headers, gym["id"]) == "pending"


def test_manual_check_off_still_works_and_is_left_alone(app_client, auth_headers, fake):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    done = app_client.post(
        f"/api/v1/habits/{gym['id']}/complete",
        json={"completion": "full", "occurred_at": NOW.isoformat()},
        headers={**auth_headers, "Idempotency-Key": "manual-1"},
    )
    assert done.status_code in (200, 201), done.text
    fake.exercise[TODAY] = LEG_DAY
    assert sync(app_client, auth_headers)["completed"] == []
    assert status_on(app_client, auth_headers, gym["id"]) == "completed"


def test_sparky_outage_is_reported_not_raised(app_client, auth_headers, fake):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    fake.fail = True
    result = sync(app_client, auth_headers)
    assert result["completed"] == []
    assert result["available"] is False
    assert "unreachable" in result["reason"]
    assert status_on(app_client, auth_headers, gym["id"]) == "pending"


def test_without_sparkyfitness_nothing_happens(settings, engine, session_factory, auth_headers):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        sparky_factory=lambda: None,
    )
    app.state.clock = lambda: NOW
    with TestClient(app) as client:
        result = client.post("/api/v1/fitness/sync", headers=auth_headers).json()
    assert result == {
        "available": False,
        "reason": "SparkyFitness is not connected",
        "checked_days": ["2026-11-12", "2026-11-13", TODAY],
        "completed": [],
    }


def test_background_check_is_off_in_tests_and_run_once_checks_off(
    settings, engine, session_factory, auth_headers, fake
):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        sparky_factory=lambda: fake,
    )
    assert fitness_api.start_background_sync(app) is None
    with TestClient(app) as client:
        gym = make_habit(client, auth_headers, "Gym daily", "sparky_strength")
        fake.exercise[datetime.now(UTC).astimezone(NY).date().isoformat()] = LEG_DAY
        fake.exercise[TODAY] = LEG_DAY
        result = fitness_api.run_once(app)
        assert [c["habit_name"] for c in result["completed"]] == ["Gym daily"]
        day = result["completed"][0]["local_date"].isoformat()
        assert status_on(client, auth_headers, gym["id"], day) == "completed"


# --- Sol gym workouts share the strength check-off -------------------------------------------


def sol_workout(client, headers, label: str = "one") -> dict:
    base = "/api/v1/gym"
    workout = client.post(
        f"{base}/workouts",
        headers=headers,
        json={"day_type_id": None, "idempotency_key": f"fitness-workout-{label}"},
    ).json()
    lift = client.get(f"{base}/exercises", headers=headers).json()[0]
    client.post(
        f"{base}/workouts/{workout['id']}/sets",
        headers=headers,
        json={
            "exercise_id": lift["id"],
            "weight": 50,
            "reps": 8,
            "idempotency_key": f"fitness-set-{label}",
        },
    )
    done = client.patch(f"{base}/workouts/{workout['id']}", headers=headers, json={"finish": True})
    assert done.status_code == 200, done.text
    return done.json()


def completion_sources(session_factory) -> list[str]:
    with session_factory() as session:
        return sorted(
            session.scalars(
                select(HabitEvent.source).where(HabitEvent.event_type == "completed")
            ).all()
        )


def occurrence_of(client, headers, habit_id) -> dict:
    body = client.get(f"/api/v1/habits/day?day={TODAY}", headers=headers).json()
    return next(h["occurrence"] for h in body["habits"] if h["habit"]["id"] == habit_id)


def uncheck(client, headers, habit_id) -> None:
    occurrence = occurrence_of(client, headers, habit_id)
    response = client.post(
        f"/api/v1/occurrences/{occurrence['id']}/correct",
        headers=headers,
        json={"status": "pending", "reason": "not really", "source": "dashboard"},
    )
    assert response.status_code == 200, response.text


def test_sol_workout_first_then_sparkyfitness_does_nothing(
    app_client, auth_headers, fake, session_factory
):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    sol_workout(app_client, auth_headers)
    assert status_on(app_client, auth_headers, gym["id"]) == "completed"
    fake.exercise[TODAY] = LEG_DAY
    assert sync(app_client, auth_headers)["completed"] == []
    assert completion_sources(session_factory) == ["sol_gym"]


def test_sparkyfitness_first_then_sol_workout_does_nothing(
    app_client, auth_headers, fake, session_factory
):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    fake.exercise[TODAY] = LEG_DAY
    assert len(sync(app_client, auth_headers)["completed"]) == 1
    sol_workout(app_client, auth_headers)
    assert status_on(app_client, auth_headers, gym["id"]) == "completed"
    assert completion_sources(session_factory) == ["sparkyfitness"]


def test_owner_uncheck_after_a_sol_workout_is_not_overridden(app_client, auth_headers, fake):
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    sol_workout(app_client, auth_headers)
    uncheck(app_client, auth_headers, gym["id"])
    fake.exercise[TODAY] = LEG_DAY
    assert sync(app_client, auth_headers)["completed"] == []
    sol_workout(app_client, auth_headers, "two")
    assert status_on(app_client, auth_headers, gym["id"]) == "pending"


def test_concurrent_check_off_is_treated_as_done(app_client, auth_headers, fake, monkeypatch):
    """The background sync and POST /fitness/sync both pass the "already done" checks, then race
    on the unique external id: the loser's insert fails, and that must not fail the sync."""
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    fake.exercise[TODAY] = LEG_DAY
    assert len(sync(app_client, auth_headers)["completed"]) == 1
    # The day open again, as the loser saw it before the winner's commit.
    uncheck(app_client, auth_headers, gym["id"])
    monkeypatch.setattr(fitness, "already_checked_off", lambda session, key: False)
    monkeypatch.setattr(actions, "existing_idempotent_event", lambda session, **kw: None)
    result = sync(app_client, auth_headers)
    assert result["completed"] == [] and result["reason"] is None
    assert status_on(app_client, auth_headers, gym["id"]) == "pending"


def test_check_off_rechecks_under_the_row_lock(app_client, auth_headers, fake, monkeypatch):
    """The sync and a workout finish both saw the day open; the one that gets the occurrence
    second finds the first one's check-off and does nothing (no second completion event)."""
    gym = make_habit(app_client, auth_headers, "Gym daily", "sparky_strength")
    fake.exercise[TODAY] = LEG_DAY
    assert len(sync(app_client, auth_headers)["completed"]) == 1
    uncheck(app_client, auth_headers, gym["id"])
    real = fitness.already_checked_off
    calls = {"n": 0}

    def stale_first_look(session, key):
        calls["n"] += 1
        return False if calls["n"] == 1 else real(session, key)

    monkeypatch.setattr(fitness, "already_checked_off", stale_first_look)
    sol_workout(app_client, auth_headers)
    assert calls["n"] >= 2
    assert status_on(app_client, auth_headers, gym["id"]) == "pending"
