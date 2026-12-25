"""Gym lifecycle: idle workouts, durations, reopen, archive, history, summary, habit check-off."""

# ruff: noqa: F811 - the gym fixtures are imported from test_gym and used by name.

from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_gym import (  # noqa: F401 - fixtures
    BASE,
    Clock,
    add,
    api,
    client,
    clock,
    day_ids,
    exercise_id,
    finish,
    local,
    overview,
    start,
)

from app.factory import create_app
from app.models import GymExercise, GymWorkout, HabitEvent
from app.services import gym


def iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def events(capsys, name: str) -> list[dict]:
    found = []
    for line in capsys.readouterr().out.splitlines():
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if record.get("event") == name:
            found.append(record)
    return found


# --- Idle workouts -----------------------------------------------


def test_idle_workout_without_sets_is_removed_and_logged(api, clock, capsys):
    """A workout opened in the evening, never used, and found idle the next day."""
    days = day_ids(api)
    clock.value = datetime(2026, 11, 18, 0, 30, tzinfo=UTC)
    stale = start(api, days["Chest and back"])
    clock.advance(hours=3, minutes=59)
    assert overview(api)["active"]["id"] == stale["id"]
    capsys.readouterr()

    clock.value = datetime(2026, 11, 18, 19, 0, tzinfo=UTC)
    data = overview(api)
    assert data["active"] is None and data["recent"] == []
    assert api.get(f"/workouts/{stale['id']}").status_code == 404
    removed = events(capsys, "gym_workout_auto_removed")
    assert len(removed) == 1
    assert removed[0]["workout_id"] == stale["id"] and removed[0]["name"] == "Chest and back"
    # Nothing blocks a new start any more.
    assert start(api, days["Push"])["name"] == "Push"


def test_idle_workout_with_sets_finishes_at_its_last_set(api, clock, capsys):
    days = day_ids(api)
    w = start(api, days["Push"])
    bench = exercise_id(api, "Barbell bench press")
    add(api, w["id"], bench, 185, 5)
    clock.advance(minutes=20)
    add(api, w["id"], bench, 185, 5)
    last = clock()
    clock.advance(minutes=30)
    # In progress: counts to the last set plus 15 minutes, not to now.
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 35
    clock.advance(hours=4)
    capsys.readouterr()
    data = overview(api)
    assert data["active"] is None
    done = data["recent"][0]
    assert done["id"] == w["id"] and done["auto_finished"] is True
    assert iso(done["finished_at"]) == last and done["minutes"] == 20
    assert api.get(f"/workouts/{w['id']}").json()["auto_finished"] is True
    logged = events(capsys, "gym_workout_auto_finished")
    assert [(e["workout_id"], e["name"], e["set_count"]) for e in logged] == [(w["id"], "Push", 2)]


def test_workout_never_counts_more_than_six_hours(api, clock):
    w = start(api, None)
    bench = exercise_id(api, "Barbell bench press")
    for _ in range(15):  # a set every 30 minutes for 7 hours
        add(api, w["id"], bench, 100, 5)
        clock.advance(minutes=30)
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 360
    assert finish(api, w["id"])["minutes"] == 360


def test_finished_workout_counts_to_its_last_set_plus_the_grace(api, clock, session_factory):
    """A finish stored hours after the last set."""
    w = start(api, None)
    bench = exercise_id(api, "Barbell bench press")
    add(api, w["id"], bench, 185, 5)
    clock.advance(minutes=40)
    add(api, w["id"], bench, 185, 5)
    clock.advance(minutes=5)
    assert finish(api, w["id"])["minutes"] == 45
    with session_factory() as session:
        row = session.get(GymWorkout, uuid.UUID(w["id"]))
        row.finished_at = row.started_at + timedelta(minutes=1000)
        session.commit()
    # 40 minutes to the last set plus the 15-minute grace, never the 360-minute cap.
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 55
    # A finish before the grace runs out keeps the finish.
    with session_factory() as session:
        row = session.get(GymWorkout, uuid.UUID(w["id"]))
        row.finished_at = row.started_at + timedelta(minutes=48)
        session.commit()
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 48


def test_worker_tick_finishes_idle_workouts(api, clock, session_factory):
    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    clock.advance(hours=5)
    with session_factory() as session:
        result = gym.finish_stale(session, "owner", now=clock())
        session.commit()
    assert result["action"] == "finished" and result["workout_id"] == w["id"]
    with session_factory() as session:
        assert gym.finish_stale(session, "owner", now=clock()) is None
        row = session.get(GymWorkout, uuid.UUID(w["id"]))
        assert row.auto_finished and row.finished_at is not None


def test_thresholds_follow_settings(settings, engine, session_factory, auth_headers):
    settings.gym_auto_finish_minutes = 60
    settings.gym_active_grace_minutes = 5
    app = create_app(settings=settings, engine=engine, session_factory=session_factory)
    clock = Clock()
    app.state.clock = clock
    try:
        with TestClient(app) as client:
            w = client.post(
                BASE + "/workouts",
                headers=auth_headers,
                json={"day_type_id": None, "idempotency_key": "thresholds-1"},
            ).json()
            exercises = client.get(BASE + "/exercises", headers=auth_headers).json()
            client.post(
                f"{BASE}/workouts/{w['id']}/sets",
                headers=auth_headers,
                json={
                    "exercise_id": exercises[0]["id"],
                    "weight": 50,
                    "reps": 5,
                    "idempotency_key": "thresholds-set-1",
                },
            )
            clock.advance(minutes=30)
            body = client.get(f"{BASE}/workouts/{w['id']}", headers=auth_headers).json()
            assert body["minutes"] == 5
            clock.advance(minutes=31)
            assert client.get(BASE, headers=auth_headers).json()["active"] is None
    finally:
        gym.configure(type(settings)(environment="test"))


def test_housekeeping_failure_never_breaks_reads_or_sets(api, monkeypatch, capsys):
    w = start(api, None)

    def broken(*args, **kwargs):
        raise RuntimeError("catalog file vanished")

    monkeypatch.setattr(gym, "finish_stale", broken)
    monkeypatch.setattr(gym, "ensure_day_types", broken)
    assert overview(api)["active"]["id"] == w["id"]
    after = add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    assert after["set_count"] == 1
    assert events(capsys, "gym_housekeeping_error")


# --- Reopen --------------------------------------------------------------------------------


def test_reopen_and_finish_does_not_count_the_time_it_sat_closed(api, clock):
    w = start(api, None)
    bench = exercise_id(api, "Barbell bench press")
    add(api, w["id"], bench, 185, 5)
    clock.advance(minutes=45)
    add(api, w["id"], bench, 185, 5)
    clock.advance(minutes=5)
    done = finish(api, w["id"])
    assert done["minutes"] == 50

    clock.advance(hours=3)
    reopened = api.patch(f"/workouts/{w['id']}", {"reopen": True}).json()
    assert reopened["finished_at"] is None and reopened["minutes"] == 50
    clock.advance(minutes=5)
    again = finish(api, w["id"])
    assert iso(again["finished_at"]) == iso(done["finished_at"]) and again["minutes"] == 50

    # A set added after a reopen ends it at that set plus a two-minute margin.
    clock.advance(hours=1)
    api.patch(f"/workouts/{w['id']}", {"reopen": True})
    clock.advance(minutes=1)
    late = add(api, w["id"], bench, 185, 3)
    last = clock()
    clock.advance(minutes=30)
    third = finish(api, w["id"])
    assert iso(third["finished_at"]) == last + timedelta(minutes=2)
    assert late["set_count"] == 3


def test_reopened_workout_is_not_auto_finished_straight_away(api, clock):
    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    clock.advance(minutes=30)
    first = finish(api, w["id"])
    clock.advance(hours=6)
    api.patch(f"/workouts/{w['id']}", {"reopen": True})
    assert overview(api)["active"]["id"] == w["id"]
    clock.advance(hours=4)
    done = overview(api)["recent"][0]
    assert done["auto_finished"] is True and iso(done["finished_at"]) == iso(first["finished_at"])


# --- Ranges --------------------------------------------------------------------------------


def test_heatmap_and_history_ranges_are_bounded(api):
    far = api.get("/heatmap", params={"to": "2200-01-01"})
    assert far.status_code == 200 and far.json()["to"] == "2026-11-25"
    assert len(far.json()["by_week"]) <= 2
    assert api.get("/heatmap", params={"to": "9999-12-31"}).status_code == 200
    assert api.get("/heatmap", params={"to": "1900-01-01"}).status_code == 422
    assert api.get("/heatmap", params={"from": "0001-01-01"}).status_code == 422
    assert api.get("/heatmap", params={"to": "not-a-date"}).status_code == 422
    bad = api.get("/workouts", params={"from": "2026-11-20", "to": "2026-11-10"})
    assert bad.status_code == 422
    assert api.get("/workouts", params={"from": "2026-11-10", "to": "2026-11-20"}).json() == []


def test_heatmap_default_start_is_limited_too(session_factory, clock):
    with session_factory() as session:
        gym.ensure_seeded(session, "owner", now=clock())
        exercise = session.scalars(select(GymExercise)).first()
        old = GymWorkout(
            user_id="owner",
            name="Ancient",
            habit_day=date(2001, 1, 1),
            started_at=datetime(2001, 1, 1, 18, tzinfo=UTC),
            finished_at=datetime(2001, 1, 1, 19, tzinfo=UTC),
        )
        session.add(old)
        session.flush()
        gym.add_set(
            session,
            "owner",
            old,
            exercise_id=exercise.id,
            weight=10,
            reps=5,
            idempotency_key="ancient-set",
            now=clock(),
        )
        end = date(2026, 11, 18)
        result = gym.heatmap(
            session, "owner", start=None, end=end, earliest=end - timedelta(days=3700)
        )
    assert result["from"] == end - timedelta(days=3700)
    assert result["workouts"] == 0


# --- Archive and history -------------------------------------------------------------------


def test_archive_hides_a_lift_but_keeps_its_history(api, session_factory, clock):
    bench = exercise_id(api, "Barbell bench press")
    w = start(api, None)
    add(api, w["id"], bench, 185, 5)

    archived = api.post(f"/exercises/{bench}/archive", {"archived": True})
    assert archived.status_code == 200 and archived.json()["archived"] is True
    assert bench not in {e["id"] for e in api.get("/exercises").json()}
    listed = api.get("/exercises", params={"include_archived": True}).json()
    everything = {e["id"]: e for e in listed}
    assert everything[bench]["archived"] is True
    # Still works in the workout that has it, and in past workouts.
    assert add(api, w["id"], bench, 185, 4)["set_count"] == 2
    finish(api, w["id"])
    assert api.get(f"/workouts/{w['id']}").json()["exercises"][0]["exercise"]["id"] == bench
    # Not for a new workout.
    other = start(api, None)
    refused = api.post(
        f"/workouts/{other['id']}/sets",
        {"exercise_id": bench, "weight": 100, "reps": 5, "idempotency_key": "archived-set-1"},
    )
    assert refused.status_code == 404
    # The catalog sync neither un-archives nor re-adds it.
    with session_factory() as session:
        gym.ensure_seeded(session, "owner", now=clock())
        session.commit()
        rows = session.scalars(
            select(GymExercise).where(GymExercise.catalog_key == "barbell_bench_press")
        ).all()
        assert len(rows) == 1 and rows[0].archived_at is not None

    back = api.post(f"/exercises/{bench}/archive", {"archived": False})
    assert back.status_code == 200 and back.json()["archived"] is False
    assert bench in {e["id"] for e in api.get("/exercises").json()}


def test_archive_custom_lifts_and_name_clash_on_restore(api):
    body = {"name": "Sol test press", "primary": ["front_delts"], "secondary": []}
    first = api.post("/exercises", body).json()
    assert first["archived"] is False and first["custom"] is True
    api.post(f"/exercises/{first['id']}/archive", {"archived": True})
    second = api.post("/exercises", body)
    assert second.status_code == 200
    clash = api.post(f"/exercises/{first['id']}/archive", {"archived": False})
    assert clash.status_code == 409
    assert api.post(f"/exercises/{uuid.uuid4()}/archive", {"archived": True}).status_code == 404


def test_exercises_carry_last_sets_and_best(api, clock):
    bench = exercise_id(api, "Barbell bench press")
    w = start(api, None)
    add(api, w["id"], bench, 200, 3)  # e1rm 220
    add(api, w["id"], bench, 185, 5)  # e1rm 216
    finish(api, w["id"])
    clock.advance(days=1)
    w = start(api, None)
    for reps in (8, 8, 7):
        add(api, w["id"], bench, 155, reps)
    finish(api, w["id"])
    clock.advance(days=1)
    running = start(api, None)
    add(api, running["id"], bench, 100, 1)  # in progress: not the "last workout" yet

    item = next(e for e in api.get("/exercises").json() if e["id"] == bench)
    assert item["last_sets"] == [
        {"weight": 155, "reps": 8, "reps_left": None, "reps_right": None, "drop": False},
        {"weight": 155, "reps": 8, "reps_left": None, "reps_right": None, "drop": False},
        {"weight": 155, "reps": 7, "reps_left": None, "reps_right": None, "drop": False},
    ]
    assert item["best"] == {
        "weight": 200,
        "reps": 3,
        "reps_left": None,
        "reps_right": None,
        "e1rm": 220,
        "date": "2026-11-18",
    }
    assert item["last"]["weight"] == 100
    never = next(e for e in api.get("/exercises").json() if e["name"] == "Barbell curl")
    assert never["last_sets"] == [] and never["best"] is None and never["last"] is None


def test_last_sets_are_capped(api):
    curl = exercise_id(api, "Barbell curl")
    w = start(api, None)
    for _ in range(15):
        add(api, w["id"], curl, 50, 10)
    finish(api, w["id"])
    item = next(e for e in api.get("/exercises").json() if e["id"] == curl)
    assert len(item["last_sets"]) == gym.LAST_SETS_MAX == 12


# --- Summary -------------------------------------------------------------------------------


def test_summary_for_the_dashboard(api, clock):
    empty = api.get("/summary").json()
    days = day_ids(api)
    assert empty["active"] is None and empty["last"] is None
    assert empty["week"] == {"workouts": 0, "sets": 0, "minutes": 0}
    assert empty["next_day_type"]["id"] == days["Push"]
    assert empty["next_day_type"]["name"] == "Push"
    assert {"area": "chest", "exercises": 2} in empty["next_day_type"]["focus"]
    assert "chest" in empty["next_day_type"]["muscles"]

    bench = exercise_id(api, "Barbell bench press")
    old = start(api, days["Push"])
    add(api, old["id"], bench, 185, 5)
    finish(api, old["id"])
    clock.advance(days=8)  # out of the 7-day window
    w = start(api, days["Pull"])
    add(api, w["id"], bench, 185, 5)
    clock.advance(minutes=40)
    add(api, w["id"], bench, 185, 5)
    clock.advance(minutes=5)
    finish(api, w["id"])
    running = start(api, days["Legs"])
    add(api, running["id"], bench, 100, 5)
    clock.advance(minutes=10)

    data = api.get("/summary").json()
    active = data["active"]
    assert iso(active.pop("started_at")) == iso(running["started_at"])
    assert iso(active.pop("last_set_at")) == iso(running["started_at"])
    assert active == {
        "id": running["id"],
        "name": "Legs",
        "day_type_id": days["Legs"],
        "minutes": 10,
        "set_count": 1,
    }
    assert data["week"] == {"workouts": 1, "sets": 2, "minutes": 45}
    assert data["last"] == {"id": w["id"], "name": "Pull", "habit_day": "2026-11-26"}
    assert data["next_day_type"]["name"] == "Legs"


# --- Catalog -------------------------------------------------------------------------------


def test_catalog_is_validated_at_startup(settings, engine, session_factory, monkeypatch):
    good = list(gym.catalog())
    assert gym.validate_catalog() == len(good)
    broken = [*good, {**good[0], "key": "dupe_name"}]
    with pytest.raises(gym.CatalogError, match="repeats name"):
        gym.validate_catalog(broken)
    with pytest.raises(gym.CatalogError, match="invalid primary"):
        gym.validate_catalog([{**good[0], "primary": ["neck"]}])
    with pytest.raises(gym.CatalogError, match="empty"):
        gym.validate_catalog([])
    monkeypatch.setattr(gym, "catalog", lambda: tuple(broken))
    with pytest.raises(gym.CatalogError):
        create_app(settings=settings, engine=engine, session_factory=session_factory)


def test_catalog_rename_never_duplicates_an_active_name(session_factory, clock):
    with session_factory() as session:
        gym.sync_catalog(session, "owner", now=clock())
        bench = session.scalar(
            select(GymExercise).where(GymExercise.catalog_key == "barbell_bench_press")
        )
        curl = session.scalar(select(GymExercise).where(GymExercise.catalog_key == "barbell_curl"))
        # An older release named the curl "Barbell bench press"-to-be... and the bench row
        # carries a stale name, so the file's rename of bench would collide with the curl row.
        bench.name = "Bench (old)"
        curl.name = "Barbell bench press"
        session.commit()
    with session_factory() as session:
        gym.sync_catalog(session, "owner", now=clock())
        session.commit()
        names = [
            row.name.lower()
            for row in session.scalars(select(GymExercise).where(GymExercise.archived_at.is_(None)))
        ]
    assert len(names) == len(set(names))


def test_startup_sync_seeds_the_owner(settings, engine, session_factory, auth_headers):
    app = create_app(settings=settings, engine=engine, session_factory=session_factory)
    with TestClient(app):
        pass
    with session_factory() as session:
        count = len(session.scalars(select(GymExercise)).all())
    assert count == len(gym.catalog())


# --- Habit check-off -----------------------------------------------------------------------


def make_gym_habit(client, headers) -> dict:
    response = client.post(
        "/api/v1/habits",
        headers=headers,
        json={
            "name": "Gym",
            "category": "Health and Fitness",
            "habit_type": "boolean",
            "timezone": "America/New_York",
            "preferred_time": "18:00:00",
            "auto_source": "sparky_strength",
            "schedule": {"schedule_type": "daily", "effective_from": "2026-11-10"},
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def habit_status(client, headers, habit_id, day="2026-11-18") -> str:
    body = client.get(f"/api/v1/habits/day?day={day}", headers=headers).json()
    return next(h["occurrence"] for h in body["habits"] if h["habit"]["id"] == habit_id)


def test_finishing_a_workout_checks_the_gym_habit_off_once(
    api, client, auth_headers, session_factory
):
    habit = make_gym_habit(client, auth_headers)
    empty = start(api, None)
    finish(api, empty["id"])  # no sets: not a workout
    assert habit_status(client, auth_headers, habit["id"])["status"] == "pending"

    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    finish(api, w["id"])
    occurrence = habit_status(client, auth_headers, habit["id"])
    assert occurrence["status"] == "completed"
    with session_factory() as session:
        sources = session.scalars(
            select(HabitEvent.source).where(HabitEvent.event_type == "completed")
        ).all()
    assert sources == ["sol_gym"]

    # The user unchecks it; another workout the same day leaves it unchecked.
    corrected = client.post(
        f"/api/v1/occurrences/{occurrence['id']}/correct",
        headers=auth_headers,
        json={"status": "pending", "reason": "not today", "source": "dashboard"},
    )
    assert corrected.status_code == 200, corrected.text
    again = start(api, None)
    add(api, again["id"], exercise_id(api, "Barbell curl"), 60, 10)
    finish(api, again["id"])
    assert habit_status(client, auth_headers, habit["id"])["status"] == "pending"
    # Deleting a workout never unchecks anything either.
    assert api.delete(f"/workouts/{w['id']}").status_code == 204


def test_deleting_a_workout_keeps_the_check_off(api, client, auth_headers):
    habit = make_gym_habit(client, auth_headers)
    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    finish(api, w["id"])
    assert api.delete(f"/workouts/{w['id']}").status_code == 204
    assert habit_status(client, auth_headers, habit["id"])["status"] == "completed"


def test_auto_finished_workout_checks_the_habit_off(api, client, auth_headers, clock):
    habit = make_gym_habit(client, auth_headers)
    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    clock.advance(hours=5)
    overview(api)
    assert habit_status(client, auth_headers, habit["id"])["status"] == "completed"


def test_worker_loop_step_finishes_and_survives_errors(
    api, clock, session_factory, settings, monkeypatch
):
    from app import worker

    w = start(api, None)
    clock.advance(hours=5)
    result = worker.finish_idle_workout(session_factory, settings, clock())
    assert result["action"] == "removed" and result["workout_id"] == w["id"]
    assert result["name"] == "Custom workout" and result["idle_minutes"] == 300

    def broken(*args, **kwargs):
        raise RuntimeError("database went away")

    monkeypatch.setattr(gym, "finish_stale", broken)
    assert worker.finish_idle_workout(session_factory, settings, clock()) is None


def test_export_includes_gym_rest_days_and_the_inbox(api, client, auth_headers):
    bench = exercise_id(api, "Barbell bench press")
    w = start(api, None)
    add(api, w["id"], bench, 185, 5)
    finish(api, w["id"])
    api.post(f"/exercises/{exercise_id(api, 'Barbell curl')}/archive", {"archived": True})
    api.post("/exercises", {"name": "Sol test row", "primary": ["lats"], "secondary": []})
    rest = client.put(
        "/api/v1/days/2026-11-17/rest", headers=auth_headers, json={"reason": "travel"}
    )
    assert rest.status_code == 200, rest.text
    typed = client.post(
        "/api/v1/inbox/text",
        headers=auth_headers,
        json={"text": "bench 185 for 5", "idempotency_key": "export-text-1"},
    )
    assert typed.status_code == 201, typed.text

    data = client.get("/api/v1/export", headers=auth_headers).json()
    assert data["schema_version"] == 1
    assert [d["name"] for d in data["gym"]["day_types"]][:2] == ["Push", "Pull"]
    exported = {e["name"]: e for e in data["gym"]["exercises"]}
    assert set(exported) == {"Barbell curl", "Sol test row"}
    assert exported["Barbell curl"]["archived"] is True
    (workout,) = data["gym"]["workouts"]
    assert workout["id"] == w["id"] and workout["finished_at"] is not None
    assert workout["sets"][0]["exercise_key"] == "barbell_bench_press"
    assert workout["sets"][0]["weight"] == 185
    assert data["rest_days"] == [
        {
            "local_date": "2026-11-17",
            "reason": "travel",
            "created_at": data["rest_days"][0]["created_at"],
        }
    ]
    assert [e["transcript"] for e in data["inbox"]] == ["bench 185 for 5"]
    assert data["inbox"][0]["kind"] == "text"
    assert "task_focus" in data


def test_concurrent_set_adds_get_distinct_positions(api, session_factory, engine, clock):
    """Two set adds at once: the second waits for the first's row lock (Postgres)."""
    if engine.dialect.name != "postgresql":
        pytest.skip("row locks are PostgreSQL only; SQLite serialises writers")
    import threading

    w = start(api, None)
    lift = uuid.UUID(exercise_id(api, "Barbell curl"))
    workout_id = uuid.UUID(w["id"])
    first = session_factory()
    held = gym.load_workout(first, "owner", workout_id, lock=True)
    gym.add_set(
        first,
        "owner",
        held,
        exercise_id=lift,
        weight=50,
        reps=5,
        idempotency_key="race-one-1",
        now=clock(),
    )
    first.flush()
    done = threading.Event()

    def second_add() -> None:
        with session_factory() as second:
            row = gym.load_workout(second, "owner", workout_id, lock=True)
            gym.add_set(
                second,
                "owner",
                row,
                exercise_id=lift,
                weight=50,
                reps=6,
                idempotency_key="race-two-2",
                now=clock(),
            )
            second.commit()
        done.set()

    thread = threading.Thread(target=second_add)
    thread.start()
    assert not done.wait(0.5)  # blocked on the first add's lock
    first.commit()
    first.close()
    thread.join(timeout=10)
    assert done.is_set()
    body = api.get(f"/workouts/{w['id']}").json()
    assert [s["position"] for s in body["exercises"][0]["sets"]] == [0, 1]


# --- Late sets and slow finishes ------------------------------------------------------------


def test_first_set_after_a_long_idle_start_is_kept(api, clock):
    """Started, phone left for 5 h, then the first set: the set is logged on that workout."""
    w = start(api, None)
    clock.advance(hours=5)
    curl = exercise_id(api, "Barbell curl")  # the workout sheet opens the exercise list
    after = add(api, w["id"], curl, 60, 10)
    assert after["id"] == w["id"] and after["set_count"] == 1
    assert after["finished_at"] is None and after["auto_finished"] is False
    # The set is fresh activity: the next overview keeps the workout in progress.
    assert overview(api)["active"]["id"] == w["id"]


def test_set_on_a_long_idle_workout_extends_it(api, clock):
    w = start(api, None)
    curl = exercise_id(api, "Barbell curl")
    add(api, w["id"], curl, 60, 10)
    clock.advance(hours=5)
    for path in (f"/workouts/{w['id']}",):
        assert api.get(path).json()["finished_at"] is None  # a read by id leaves it alone
    after = add(api, w["id"], curl, 60, 8)
    assert after["finished_at"] is None and after["set_count"] == 2
    clock.advance(minutes=5)
    assert overview(api)["active"]["id"] == w["id"]
    # Counts to the new set plus the grace (5 h 15 min), under the 6 h cap.
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 5 * 60 + 5
    done = finish(api, w["id"])
    assert done["auto_finished"] is False and done["set_count"] == 2


def test_updates_to_an_idle_workout_do_not_finish_it(api, clock):
    w = start(api, None)
    clock.advance(hours=5)
    noted = api.patch(f"/workouts/{w['id']}", {"note": "back from a call"})
    assert noted.status_code == 200 and noted.json()["finished_at"] is None
    done = finish(api, w["id"])
    assert done["auto_finished"] is False


def test_reopen_clears_an_idle_workout_that_would_block_it(api, clock):
    first = start(api, None)
    add(api, first["id"], exercise_id(api, "Barbell curl"), 60, 10)
    finish(api, first["id"])
    clock.advance(minutes=5)
    start(api, None)  # left with no sets
    clock.advance(hours=5)
    reopened = api.patch(f"/workouts/{first['id']}", {"reopen": True})
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["finished_at"] is None


def test_a_failing_habit_check_off_never_fails_the_finish(api, monkeypatch, capsys):
    from app.services import fitness

    def broken(*args, **kwargs):
        raise RuntimeError("habits table locked")

    monkeypatch.setattr(fitness, "check_off_from_workout", broken)
    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    done = finish(api, w["id"])
    assert done["finished_at"] is not None
    assert api.get(f"/workouts/{w['id']}").json()["finished_at"] is not None
    assert events(capsys, "gym_habit_check_off_error")


# --- Finish by hand after idling, and last_set_at ------------------------------------------


def test_finish_within_the_grace_ends_now(api, clock):
    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    clock.advance(minutes=14)
    done = finish(api, w["id"])
    assert iso(done["finished_at"]) == clock() and done["minutes"] == 14


def test_finish_after_idling_ends_at_the_last_set(api, clock):
    """The app's "Still going?" prompt, or a finish the next morning."""
    w = start(api, None)
    curl = exercise_id(api, "Barbell curl")
    clock.advance(minutes=30)
    last = add(api, w["id"], curl, 60, 10)
    set_time = clock()
    assert iso(last["last_set_at"]) == set_time
    clock.advance(hours=3)  # under the 4 h auto-finish
    done = finish(api, w["id"])
    assert iso(done["finished_at"]) == set_time + timedelta(minutes=2)
    assert done["minutes"] == 32 and done["auto_finished"] is False
    assert iso(done["last_set_at"]) == set_time
    # Reopen and finish again at once: the earlier finish stands.
    api.patch(f"/workouts/{w['id']}", {"reopen": True})
    again = finish(api, w["id"])
    assert iso(again["finished_at"]) == set_time + timedelta(minutes=2)
    summary = overview(api)["recent"][0]
    assert iso(summary["last_set_at"]) == set_time


def test_finish_without_sets_after_idling_ends_at_the_start(api, clock):
    w = start(api, None)
    assert w["last_set_at"] is None
    clock.advance(hours=2)
    done = finish(api, w["id"])
    assert iso(done["finished_at"]) == iso(w["started_at"]) and done["minutes"] == 0
    assert done["last_set_at"] is None


def test_finish_right_after_a_set_ends_now_not_later(api, clock):
    w = start(api, None)
    clock.advance(hours=1)
    add(api, w["id"], exercise_id(api, "Barbell curl"), 60, 10)
    clock.advance(seconds=30)
    done = finish(api, w["id"])
    assert iso(done["finished_at"]) == clock()


def test_sets_queued_offline_keep_the_time_they_were_done(api, clock):
    """Sets done at +10 and +20 minutes reach the server at +60: they keep their own times,
    so a late finish ends at the last set plus the margin, not when the phone came back."""
    w = start(api, None)
    started = clock()
    curl = exercise_id(api, "Barbell curl")
    clock.advance(minutes=60)
    for minutes in (10, 20):
        body = {
            "exercise_id": curl,
            "weight": 50,
            "reps": 8,
            "idempotency_key": f"offline-{minutes}",
            "performed_at": (started + timedelta(minutes=minutes)).isoformat(),
        }
        assert api.post(f"/workouts/{w['id']}/sets", body).status_code == 201
    done = finish(api, w["id"])
    assert iso(done["finished_at"]) == started + timedelta(minutes=20) + gym.FINISH_MARGIN


@pytest.mark.parametrize(
    ("offset", "kept"),
    [(timedelta(hours=-1), "start"), (timedelta(hours=2), "now")],  # before the start; future
)
def test_a_set_time_outside_the_workout_is_kept_inside_it(api, clock, offset, kept):
    w = start(api, None)
    started = clock()
    clock.advance(minutes=30)
    body = {
        "exercise_id": exercise_id(api, "Barbell curl"),
        "weight": 50,
        "reps": 8,
        "idempotency_key": key_for(offset),
        "performed_at": (started + offset).isoformat(),
    }
    assert api.post(f"/workouts/{w['id']}/sets", body).status_code == 201
    with_set = finish(api, w["id"])
    expected = started + gym.FINISH_MARGIN if kept == "start" else clock()
    assert iso(with_set["finished_at"]) == expected


def key_for(offset: timedelta) -> str:
    return f"bounded-{int(offset.total_seconds())}"
