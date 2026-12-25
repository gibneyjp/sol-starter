from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.factory import create_app
from app.models import GymDayType, GymExercise, GymSet, GymWorkout
from app.services import gym

NY = ZoneInfo("America/New_York")
BASE = "/api/v1/gym"


def local(*args: int) -> datetime:
    return datetime(*args, tzinfo=NY).astimezone(UTC)


class Clock:
    def __init__(self) -> None:
        # Wednesday 18 November 2026, 6 p.m. in New York.
        self.value = local(2026, 11, 18, 18, 0)

    def __call__(self) -> datetime:
        return self.value

    def advance(self, **kwargs: float) -> None:
        self.value += timedelta(**kwargs)


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def client(settings, engine, session_factory, clock):
    app = create_app(settings=settings, engine=engine, session_factory=session_factory)
    app.state.clock = clock
    with TestClient(app) as value:
        yield value


@pytest.fixture
def api(client, auth_headers):
    class Api:
        def get(self, path: str, **kw):
            return client.get(BASE + path, headers=auth_headers, **kw)

        def post(self, path: str, body: dict):
            return client.post(BASE + path, headers=auth_headers, json=body)

        def put(self, path: str, body: dict):
            return client.put(BASE + path, headers=auth_headers, json=body)

        def patch(self, path: str, body: dict):
            return client.patch(BASE + path, headers=auth_headers, json=body)

        def delete(self, path: str):
            return client.delete(BASE + path, headers=auth_headers)

    return Api()


def key() -> str:
    return f"test-{uuid.uuid4()}"


def overview(api) -> dict:
    response = api.get("")
    assert response.status_code == 200, response.text
    return response.json()


def exercise_id(api, name: str) -> str:
    found = [e for e in api.get("/exercises", params={"q": name}).json() if e["name"] == name]
    assert found, name
    return found[0]["id"]


def start(api, day_type_id: str | None = None, **extra) -> dict:
    response = api.post(
        "/workouts", {"day_type_id": day_type_id, "idempotency_key": key(), **extra}
    )
    assert response.status_code == 201, response.text
    return response.json()


def add(api, workout_id: str, exercise: str, weight: float, reps: int) -> dict:
    response = api.post(
        f"/workouts/{workout_id}/sets",
        {"exercise_id": exercise, "weight": weight, "reps": reps, "idempotency_key": key()},
    )
    assert response.status_code == 201, response.text
    return response.json()


def finish(api, workout_id: str) -> dict:
    response = api.patch(f"/workouts/{workout_id}", {"finish": True})
    assert response.status_code == 200, response.text
    return response.json()


def day_ids(api) -> dict[str, str]:
    return {d["name"]: d["id"] for d in overview(api)["day_types"]}


# --- Catalog -------------------------------------------------------------------------------


def test_catalog_uses_only_the_fixed_vocabulary():
    entries = gym.catalog()
    assert len(entries) == 156
    keys = [e["key"] for e in entries]
    names = [e["name"].lower() for e in entries]
    assert len(keys) == len(set(keys)) and len(names) == len(set(names))
    for entry in entries:
        assert entry["primary"], entry["key"]
        assert set(entry["primary"]) <= set(gym.MUSCLES), entry["key"]
        assert set(entry["secondary"]) <= set(gym.MUSCLES), entry["key"]
        assert not set(entry["primary"]) & set(entry["secondary"]), entry["key"]
        assert len(entry["primary"]) <= 6 and len(entry["secondary"]) <= 8, entry["key"]
        assert len(set(entry["primary"])) == len(entry["primary"]), entry["key"]
        assert len(set(entry["secondary"])) == len(entry["secondary"]), entry["key"]
        assert entry["equipment"] in gym.EQUIPMENT, entry["key"]
        assert entry["key"] == entry["key"].lower() and " " not in entry["key"], entry["key"]
    # Every area in the plan offers several choices (a change to the file changes these counts).
    coverage = {
        area: sum(1 for e in entries if set(e["primary"]) & set(muscles))
        for area, muscles in gym.AREAS.items()
    }
    assert coverage == {
        "chest": 19,
        "shoulders": 18,
        "rear_delts": 6,
        "back": 23,
        "traps": 6,
        "biceps": 15,
        "triceps": 15,
        "forearms": 11,
        "core": 16,
        "quads": 18,
        "hamstrings": 16,
        "glutes": 28,
        "calves": 5,
        "adductors": 6,
        "abductors": 5,
    }
    by_key = {e["key"]: e for e in entries}
    assert by_key["barbell_bench_press"]["primary"] == ["chest"]
    assert set(by_key["barbell_bench_press"]["secondary"]) == {"front_delts", "triceps"}
    assert set(by_key["barbell_row"]["primary"]) == {"lats", "upper_back"}
    assert set(by_key["barbell_row"]["secondary"]) == {
        "biceps",
        "rear_delts",
        "lower_back",
    }


def test_catalog_cross_reference_corrections():
    """Muscle tags that are easy to get wrong."""
    by_key = {e["key"]: e for e in gym.catalog()}
    assert by_key["farmers_carry"]["secondary"] == ["abs", "obliques", "lower_back"]
    assert by_key["seated_leg_curl"]["secondary"] == ["calves"]
    assert by_key["nordic_curl"]["secondary"] == ["calves"]
    assert by_key["machine_curl"]["secondary"] == ["forearms"]
    assert by_key["machine_lateral_raise"]["secondary"] == ["traps"]
    assert by_key["sumo_deadlift"]["primary"] == ["glutes", "quads", "adductors", "hamstrings"]
    assert by_key["sumo_deadlift"]["secondary"] == ["lower_back", "traps", "forearms"]
    # Deliberately left as they were.
    assert by_key["face_pull"]["secondary"] == ["upper_back", "traps"]
    assert by_key["good_morning"]["primary"] == ["hamstrings", "lower_back"]
    assert by_key["reverse_curl"]["primary"] == ["forearms"]
    assert by_key["goblet_squat"]["secondary"] == ["adductors", "abs"]
    # Existing keys keep their names; the lifts that already existed are not duplicated.
    assert by_key["triceps_pushdown"]["name"] == "Triceps pushdown"
    assert by_key["rope_pushdown"]["name"] == "Rope pushdown"
    assert [k for k in by_key if "glute_kickback" in k] == ["cable_glute_kickback"]


def test_catalog_file_is_packaged():
    path = Path(gym.__file__).parent.parent / "gym_catalog.json"
    assert json.loads(path.read_text())


# --- Seeding -------------------------------------------------------------------------------


def test_first_open_seeds_the_rotation_and_suggests_push(api):
    data = overview(api)
    names = [d["name"] for d in data["day_types"]]
    assert names == ["Push", "Pull", "Legs", "Shoulders", "Chest and back", "Arms"]
    push = data["day_types"][0]
    assert push["focus"] == [
        {"area": "chest", "exercises": 2},
        {"area": "shoulders", "exercises": 2},
        {"area": "triceps", "exercises": 2},
    ]
    assert push["muscles"] == ["chest", "front_delts", "side_delts", "rear_delts", "triceps"]
    assert data["next_day_type_id"] == push["id"]
    assert data["active"] is None and data["recent"] == []
    assert data["areas"]["core"] == ["abs", "obliques"]
    assert set(data["areas"]) == set(gym.AREAS)


def resync(session_factory, clock) -> int:
    """What the API does once at startup (app.factory.sync_gym_catalog)."""
    with session_factory() as session:
        written = gym.ensure_seeded(session, "owner", now=clock())
        session.commit()
    return written


def test_seed_corrects_catalog_rows_and_leaves_custom_ones(api, session_factory, clock):
    overview(api)
    bench = exercise_id(api, "Barbell bench press")
    sumo = exercise_id(api, "Sumo deadlift")
    custom = api.post(
        "/exercises",
        {
            "name": "Landmine row",
            "primary": ["lats"],
            "secondary": ["biceps"],
            "equipment": "barbell",
        },
    )
    assert custom.status_code == 200, custom.text
    custom_id = uuid.UUID(custom.json()["id"])
    with session_factory() as session:
        # The database as an older release seeded it: stale tags, a stale name, an archived row.
        row = session.get(GymExercise, uuid.UUID(sumo))
        row.primary_muscles = ["glutes", "quads", "adductors"]
        row.secondary_muscles = ["hamstrings", "lower_back", "traps", "forearms"]
        row = session.get(GymExercise, uuid.UUID(bench))
        row.name = "Bench (old name)"
        row.equipment = "machine"
        carry = session.scalar(
            select(GymExercise).where(GymExercise.catalog_key == "farmers_carry")
        )
        carry.secondary_muscles = ["abs", "obliques"]
        carry.archived_at = datetime(2026, 11, 1, tzinfo=UTC)
        session.commit()
    # Requests no longer sync the catalog; the next start does.
    overview(api)
    with session_factory() as session:
        assert session.get(GymExercise, uuid.UUID(bench)).name == "Bench (old name)"
    resync(session_factory, clock)
    with session_factory() as session:
        count = session.scalar(select(func.count()).select_from(GymExercise))
        assert count == len(gym.catalog()) + 1
        row = session.get(GymExercise, uuid.UUID(sumo))
        assert row.primary_muscles == ["glutes", "quads", "adductors", "hamstrings"]
        assert row.secondary_muscles == ["lower_back", "traps", "forearms"]
        row = session.get(GymExercise, uuid.UUID(bench))
        assert (row.name, row.equipment) == ("Barbell bench press", "barbell")
        # Archived catalog rows get the correction but stay archived.
        carry = session.scalar(
            select(GymExercise).where(GymExercise.catalog_key == "farmers_carry")
        )
        assert carry.secondary_muscles == ["abs", "obliques", "lower_back"]
        assert carry.archived_at is not None
        mine = session.get(GymExercise, custom_id)
        assert (mine.name, mine.primary_muscles, mine.secondary_muscles, mine.custom) == (
            "Landmine row",
            ["lats"],
            ["biceps"],
            True,
        )
        assert session.scalar(select(func.count()).select_from(GymDayType)) == 6
        # A catalog entry deleted from the database (or added in a later release) is inserted.
        session.delete(session.get(GymExercise, uuid.UUID(bench)))
        session.commit()
    resync(session_factory, clock)
    names = [e["name"] for e in api.get("/exercises", params={"q": "barbell bench"}).json()]
    assert "Barbell bench press" in names


def test_catalog_sync_writes_nothing_when_in_line(session_factory, clock):
    with session_factory() as session:
        assert gym.sync_catalog(session, "owner", now=clock()) == len(gym.catalog())
        session.commit()
    with session_factory() as session:
        before = {
            row.id: row.updated_at
            for row in session.scalars(select(GymExercise).where(GymExercise.user_id == "owner"))
        }
    clock.advance(hours=1)
    with session_factory() as session:
        assert gym.sync_catalog(session, "owner", now=clock()) == 0
        assert not session.new and not session.dirty
        session.commit()
    with session_factory() as session:
        after = {
            row.id: row.updated_at
            for row in session.scalars(select(GymExercise).where(GymExercise.user_id == "owner"))
        }
    assert after == before


def test_catalog_sync_never_writes_or_shadows_custom_exercises(session_factory, clock):
    """A custom lift named like nothing in the catalog is untouched; one named like a catalog lift
    the user lacks keeps that lift from being inserted beside it."""
    with session_factory() as session:
        gym.sync_catalog(session, "owner", now=clock())
        session.execute(
            GymExercise.__table__.delete().where(GymExercise.catalog_key == "rope_pushdown")
        )
        for name, primary in (("Zercher carry", ["abs"]), ("rope pushdown", ["triceps"])):
            session.add(
                GymExercise(
                    user_id="owner",
                    name=name,
                    primary_muscles=primary,
                    secondary_muscles=["forearms"],
                    equipment="other",
                    custom=True,
                    created_at=clock(),
                    updated_at=clock(),
                )
            )
        session.commit()
    clock.advance(hours=1)
    with session_factory() as session:
        assert gym.sync_catalog(session, "owner", now=clock()) == 0
        session.commit()
        custom = list(session.scalars(select(GymExercise).where(GymExercise.custom.is_(True))))
        assert sorted((c.name, c.primary_muscles, c.equipment) for c in custom) == [
            ("Zercher carry", ["abs"], "other"),
            ("rope pushdown", ["triceps"], "other"),
        ]
        assert all(c.updated_at.replace(tzinfo=UTC) < clock() for c in custom)
        assert all(c.catalog_key is None for c in custom)
        assert (
            session.scalar(
                select(func.count())
                .select_from(GymExercise)
                .where(func.lower(GymExercise.name) == "rope pushdown")
            )
            == 1
        )


def test_removed_seed_days_do_not_come_back(api):
    saved = api.put("/day-types", {"day_types": []})
    assert saved.status_code == 200 and saved.json() == []
    data = overview(api)
    assert data["day_types"] == [] and data["next_day_type_id"] is None


def test_seeding_is_per_owner(session_factory, clock):
    with session_factory() as session:
        gym.ensure_seeded(session, "owner", now=clock())
        gym.ensure_seeded(session, "someone-else", now=clock())
        gym.ensure_seeded(session, "owner", now=clock())
        session.commit()
        per_owner = dict(
            session.execute(
                select(GymDayType.user_id, func.count()).group_by(GymDayType.user_id)
            ).all()
        )
    assert per_owner == {"owner": 6, "someone-else": 6}


# --- Day types -----------------------------------------------------------------------------


def test_day_types_save_reorders_renames_adds_and_archives(api):
    current = overview(api)["day_types"]
    push, pull, legs = current[0], current[1], current[2]
    body = {
        "day_types": [
            {"id": legs["id"], "name": "  Leg day ", "in_rotation": True, "focus": legs["focus"]},
            {**push, "in_rotation": False},
            {
                "name": "Core",
                "in_rotation": True,
                "focus": [{"area": "core", "exercises": 3}],
            },
            {"id": pull["id"], "name": "Pull", "in_rotation": True, "focus": []},
        ]
    }
    saved = api.put("/day-types", body)
    assert saved.status_code == 200, saved.text
    rows = saved.json()
    assert [r["name"] for r in rows] == ["Leg day", "Push", "Core", "Pull"]
    assert [r["position"] for r in rows] == [0, 1, 2, 3]
    assert rows[1]["in_rotation"] is False
    assert rows[2]["muscles"] == ["abs", "obliques"]
    assert overview(api)["day_types"] == rows
    # An archived day comes back when its id is sent again.
    again = api.put("/day-types", {"day_types": [*body["day_types"], current[5]]})
    assert [r["name"] for r in again.json()][-1] == "Arms"


def test_day_types_validation(api):
    current = overview(api)["day_types"]
    bad = [
        {"day_types": [{"name": "", "focus": []}]},
        {"day_types": [{"name": "x" * 81, "focus": []}]},
        {"day_types": [{"name": "X", "focus": [{"area": "neck", "exercises": 1}]}]},
        {"day_types": [{"name": "X", "focus": [{"area": "chest", "exercises": 0}]}]},
        {"day_types": [{"name": "X", "focus": [{"area": "chest", "exercises": 1}] * 2}]},
    ]
    for body in bad:
        assert api.put("/day-types", body).status_code == 422, body
    twice = {"day_types": [current[0], current[0]]}
    assert api.put("/day-types", twice).status_code == 422
    unknown = {"day_types": [{**current[0], "id": str(uuid.uuid4())}]}
    assert api.put("/day-types", unknown).status_code == 404


# --- Rotation ------------------------------------------------------------------------------


def test_next_day_follows_the_last_finished_rotation_workout(api, clock):
    days = day_ids(api)
    assert overview(api)["next_day_type_id"] == days["Push"]

    w = start(api, days["Push"])
    # An unfinished workout doesn't move the rotation.
    assert overview(api)["next_day_type_id"] == days["Push"]
    finish(api, w["id"])
    assert overview(api)["next_day_type_id"] == days["Pull"]

    # Pull is skipped and Legs done: the rotation continues from Legs.
    clock.advance(days=1)
    finish(api, start(api, days["Legs"])["id"])
    assert overview(api)["next_day_type_id"] == days["Shoulders"]

    # A custom workout and a day outside the rotation don't move it.
    clock.advance(days=1)
    finish(api, start(api, None)["id"])
    assert overview(api)["next_day_type_id"] == days["Shoulders"]
    current = overview(api)["day_types"]
    current[0]["in_rotation"] = False  # Push out of the rotation
    api.put("/day-types", {"day_types": current})
    clock.advance(days=1)
    finish(api, start(api, days["Push"])["id"])
    assert overview(api)["next_day_type_id"] == days["Shoulders"]

    # After the last day it wraps to the first day in the rotation (Push is out).
    clock.advance(days=1)
    finish(api, start(api, days["Arms"])["id"])
    assert overview(api)["next_day_type_id"] == days["Pull"]


def test_next_day_skips_archived_days(api, clock):
    days = day_ids(api)
    finish(api, start(api, days["Arms"])["id"])
    current = overview(api)["day_types"]
    api.put("/day-types", {"day_types": [d for d in current if d["name"] != "Arms"]})
    # The last rotation workout's day is gone: the suggestion falls back to the first day.
    assert overview(api)["next_day_type_id"] == days["Push"]


# --- Exercises -----------------------------------------------------------------------------


def test_exercise_search_area_filter_and_last_set(api):
    overview(api)
    chest = api.get("/exercises", params={"area": "chest"}).json()
    assert chest and all("chest" in e["primary"] for e in chest)
    assert all(e["last"] is None for e in chest)
    assert api.get("/exercises", params={"area": "neck"}).status_code == 422
    curls = api.get("/exercises", params={"q": "CURL"}).json()
    assert curls and all("curl" in e["name"].lower() for e in curls)

    bench = exercise_id(api, "Barbell bench press")
    w = start(api, None)
    add(api, w["id"], bench, 185, 5)
    add(api, w["id"], bench, 195, 3)
    found = next(e for e in api.get("/exercises", params={"q": "bench"}).json() if e["id"] == bench)
    assert found["last"] == {
        "weight": 195,
        "reps": 3,
        "reps_left": None,
        "reps_right": None,
        "date": "2026-11-18",
    }


def test_custom_exercise_create_edit_and_rules(api):
    overview(api)
    body = {
        "name": "  Cable Y raise ",
        "primary": ["side_delts"],
        "secondary": ["traps"],
        "equipment": "cable",
    }
    created = api.post("/exercises", body)
    assert created.status_code == 200, created.text
    ex = created.json()
    assert ex["name"] == "Cable Y raise" and ex["custom"] is True
    edited = api.post("/exercises", {**body, "id": ex["id"], "name": "Y raise"})
    assert edited.json()["name"] == "Y raise" and edited.json()["id"] == ex["id"]
    # Duplicate names, catalog edits, and bad muscles are refused.
    assert api.post("/exercises", {**body, "name": "pull-up"}).status_code == 409
    bench = exercise_id(api, "Barbell bench press")
    assert api.post("/exercises", {**body, "id": bench}).status_code == 422
    assert api.post("/exercises", {**body, "primary": ["neck"]}).status_code == 422
    assert api.post("/exercises", {**body, "primary": []}).status_code == 422
    assert api.post("/exercises", {**body, "secondary": ["side_delts"]}).status_code == 422
    assert api.post("/exercises", {**body, "equipment": "kettle"}).status_code == 422
    assert api.post("/exercises", {**body, "name": "   "}).status_code == 422


def test_abductors_are_their_own_muscle(api, session_factory, clock):
    """The hip abduction machine works the abductors, not mainly the glutes."""
    by_key = {e["key"]: e for e in gym.catalog()}
    assert "abductors" in gym.MUSCLES and gym.AREAS["abductors"] == ["abductors"]
    assert by_key["hip_abduction_machine"]["primary"] == ["abductors"]
    assert by_key["hip_abduction_machine"]["secondary"] == ["glutes"]
    for k in (
        "cable_hip_abduction",
        "banded_lateral_walk",
        "side_lying_hip_abduction",
        "clamshell",
    ):
        assert by_key[k]["primary"] == ["abductors"], k
    # Squats and lunges do not list them; single-leg work does, as a secondary.
    assert "abductors" not in by_key["back_squat"]["primary"] + by_key["back_squat"]["secondary"]
    # Single-leg lifts use the abductors to steady the hip, not to move the load: left out.
    assert "abductors" not in by_key["single_leg_romanian_deadlift"]["secondary"]

    overview(api)
    machine = exercise_id(api, "Hip abduction machine")
    # A database seeded before the change has the machine as glutes; the next start corrects it.
    with session_factory() as session:
        row = session.get(GymExercise, uuid.UUID(machine))
        row.primary_muscles, row.secondary_muscles = ["glutes"], []
        session.commit()
    resync(session_factory, clock)
    with session_factory() as session:
        row = session.get(GymExercise, uuid.UUID(machine))
        assert (row.primary_muscles, row.secondary_muscles) == (["abductors"], ["glutes"])
    found = api.get("/exercises", params={"area": "abductors"}).json()
    assert machine in [e["id"] for e in found]
    assert all("abductors" in e["primary"] for e in found)

    # A custom lift may name them, as primary or secondary.
    body = {
        "name": "Banded clamshell",
        "primary": ["abductors"],
        "secondary": [],
        "equipment": "other",
    }
    assert api.post("/exercises", body).status_code == 200
    body = {
        "name": "Skater squat",
        "primary": ["quads"],
        "secondary": ["abductors"],
        "equipment": "bodyweight",
    }
    assert api.post("/exercises", body).status_code == 200

    # A workout's load and the heat map count them (past sets read the lift's current muscles).
    w = start(api, None)
    after = add(api, w["id"], machine, 120, 12)
    assert after["muscle_load"]["abductors"] == 1 and after["muscle_load"]["glutes"] == 0.5
    finish(api, w["id"])
    heat = api.get("/heatmap", params={"from": "2026-11-16", "to": "2026-11-22"}).json()
    assert heat["muscle_load"]["abductors"] == 1 and heat["muscle_load"]["glutes"] == 0.5


# --- Workouts and sets ---------------------------------------------------------------------


def test_workout_lifecycle_totals_and_muscle_load(api, clock):
    days = day_ids(api)
    w = start(api, days["Push"])
    assert w["name"] == "Push" and w["day_type_id"] == days["Push"]
    assert w["habit_day"] == "2026-11-18" and w["finished_at"] is None
    assert w["exercises"] == [] and w["volume"] == 0 and w["set_count"] == 0
    assert set(w["muscle_load"]) == set(gym.MUSCLES)

    bench = exercise_id(api, "Barbell bench press")
    curl = exercise_id(api, "Barbell curl")
    add(api, w["id"], bench, 185, 5)
    add(api, w["id"], curl, 70, 10)
    after = add(api, w["id"], bench, 185, 4)
    assert [g["exercise"]["name"] for g in after["exercises"]] == [
        "Barbell bench press",
        "Barbell curl",
    ]
    assert [s["position"] for s in after["exercises"][0]["sets"]] == [0, 2]
    assert after["set_count"] == 3
    assert after["volume"] == 185 * 5 + 70 * 10 + 185 * 4
    load = after["muscle_load"]
    # Two bench sets: chest 1 each; front delts and triceps 0.5 each. One curl: biceps 1,
    # forearms 0.5.
    assert load["chest"] == 2 and load["front_delts"] == 1 and load["triceps"] == 1
    assert load["biceps"] == 1 and load["forearms"] == 0.5 and load["quads"] == 0

    clock.advance(minutes=10, seconds=30)
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 10
    clock.advance(minutes=37)
    running = api.get(f"/workouts/{w['id']}").json()
    # While in progress, time stops counting 15 minutes after the last set.
    assert running["minutes"] == 15
    assert overview(api)["active"]["id"] == w["id"]

    set_id = after["exercises"][1]["sets"][0]["id"]
    updated = api.patch(f"/sets/{set_id}", {"weight": 72.5, "reps": 8})
    assert updated.status_code == 200, updated.text
    assert updated.json()["volume"] == 185 * 5 + 72.5 * 8 + 185 * 4
    removed = api.delete(f"/sets/{set_id}")
    assert removed.status_code == 200
    body = removed.json()
    assert body["set_count"] == 2 and body["muscle_load"]["biceps"] == 0
    assert [g["exercise"]["name"] for g in body["exercises"]] == ["Barbell bench press"]

    patched = api.patch(f"/workouts/{w['id']}", {"note": "  felt strong ", "name": "Push A"})
    assert patched.json()["note"] == "felt strong" and patched.json()["name"] == "Push A"
    done = finish(api, w["id"])
    # Finished 47 minutes after the last set (past the 15-minute grace): it ends at the last set
    # plus the 2-minute margin, not now.
    assert done["finished_at"] is not None and done["minutes"] == 2
    assert done["auto_finished"] is False
    clock.advance(hours=2)
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 2
    # Finishing twice keeps the first finish time.
    assert finish(api, w["id"])["finished_at"] == done["finished_at"]

    data = overview(api)
    assert data["active"] is None
    summary = data["recent"][0]
    assert summary["id"] == w["id"] and summary["exercise_count"] == 1
    assert "exercises" not in summary and summary["set_count"] == 2


def test_day_change_renames_a_default_name_only(api):
    days = day_ids(api)
    w = start(api, days["Push"])
    moved = api.patch(f"/workouts/{w['id']}", {"day_type_id": days["Pull"]}).json()
    assert moved["day_type_id"] == days["Pull"] and moved["name"] == "Pull"
    custom = api.patch(f"/workouts/{w['id']}", {"day_type_id": None}).json()
    assert custom["day_type_id"] is None and custom["name"] == "Custom workout"
    api.patch(f"/workouts/{w['id']}", {"name": "Hotel gym"})
    kept = api.patch(f"/workouts/{w['id']}", {"day_type_id": days["Legs"]}).json()
    assert kept["name"] == "Hotel gym"
    bad = api.patch(f"/workouts/{w['id']}", {"day_type_id": str(uuid.uuid4())})
    assert bad.status_code == 404
    both = api.patch(f"/workouts/{w['id']}", {"finish": True, "reopen": True})
    assert both.status_code == 422


def test_one_workout_at_a_time_and_409_names_it(api):
    days = day_ids(api)
    first = start(api, days["Push"])
    second = api.post("/workouts", {"day_type_id": days["Pull"], "idempotency_key": key()})
    assert second.status_code == 409
    body = second.json()
    assert body["active_workout_id"] == first["id"]
    assert body["active"]["id"] == first["id"] and "detail" in body

    finish(api, first["id"])
    other = start(api, days["Pull"])
    # Reopening the first while another is running is refused the same way.
    reopen = api.patch(f"/workouts/{first['id']}", {"reopen": True})
    assert reopen.status_code == 409 and reopen.json()["active_workout_id"] == other["id"]
    finish(api, other["id"])
    reopened = api.patch(f"/workouts/{first['id']}", {"reopen": True})
    assert reopened.status_code == 200 and reopened.json()["finished_at"] is None


def test_start_and_set_add_are_idempotent(api, session_factory):
    days = day_ids(api)
    body = {"day_type_id": days["Legs"], "idempotency_key": "start-key-123"}
    first = api.post("/workouts", body)
    again = api.post("/workouts", body)
    assert first.status_code == again.status_code == 201
    assert first.json()["id"] == again.json()["id"]
    # Even after it finished, the same key returns it instead of starting another.
    finish(api, first.json()["id"])
    assert api.post("/workouts", body).json()["id"] == first.json()["id"]
    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(GymWorkout)) == 1

    squat = exercise_id(api, "Back squat")
    set_body = {
        "exercise_id": squat,
        "weight": 225,
        "reps": 5,
        "idempotency_key": "set-key-1234",
    }
    path = f"/workouts/{first.json()['id']}/sets"
    assert api.post(path, set_body).json()["set_count"] == 1
    assert api.post(path, set_body).json()["set_count"] == 1
    assert api.post(path, {**set_body, "idempotency_key": "set-key-5678"}).json()["set_count"] == 2


def test_set_validation(api):
    w = start(api, None)
    bench = exercise_id(api, "Barbell bench press")
    path = f"/workouts/{w['id']}/sets"
    ok = {"exercise_id": bench, "weight": 0, "reps": 1, "idempotency_key": key()}
    assert api.post(path, ok).status_code == 201
    for change in (
        {"weight": -1},
        {"weight": 2000.5},
        {"reps": 0},
        {"reps": 201},
        {"idempotency_key": "short"},
        {"exercise_id": str(uuid.uuid4())},
    ):
        response = api.post(path, {**ok, "idempotency_key": key(), **change})
        assert response.status_code in (404, 422), change
    assert api.post(path, {**ok, "idempotency_key": key(), "weight": 2000}).status_code == 201
    set_id = api.get(f"/workouts/{w['id']}").json()["exercises"][0]["sets"][0]["id"]
    assert api.patch(f"/sets/{set_id}", {"reps": 0}).status_code == 422
    assert api.patch(f"/sets/{uuid.uuid4()}", {"reps": 3}).status_code == 404
    rounded = api.post(path, {**ok, "idempotency_key": key(), "weight": 22.555})
    assert rounded.json()["exercises"][0]["sets"][-1]["weight"] == 22.56


def test_start_validation(api):
    overview(api)
    assert api.post("/workouts", {"day_type_id": None}).status_code == 422
    unknown = {"day_type_id": str(uuid.uuid4()), "idempotency_key": key()}
    assert api.post("/workouts", unknown).status_code == 404
    named = start(api, None, name="  Hotel gym  ")
    assert named["name"] == "Hotel gym"


def test_delete_workout_removes_its_sets(api, session_factory):
    w = start(api, None)
    add(api, w["id"], exercise_id(api, "Plank"), 0, 60)
    deleted = api.delete(f"/workouts/{w['id']}")
    assert deleted.status_code == 204
    assert api.get(f"/workouts/{w['id']}").status_code == 404
    with session_factory() as session:
        from app.models import GymSet

        assert session.scalar(select(func.count()).select_from(GymSet)) == 0
    # The slot is free again.
    start(api, None)


def test_owner_scoping(api, session_factory, clock):
    overview(api)
    with session_factory() as session:
        gym.ensure_seeded(session, "intruder", now=clock())
        theirs_day = session.scalar(select(GymDayType).where(GymDayType.user_id == "intruder"))
        theirs_ex = session.scalar(select(GymExercise).where(GymExercise.user_id == "intruder"))
        workout = gym.start_workout(
            session,
            "intruder",
            day_type_id=theirs_day.id,
            name=None,
            idempotency_key="their-key-123",
            now=clock(),
            habit_day=date(2026, 11, 18),
        )
        gym.add_set(
            session,
            "intruder",
            workout,
            exercise_id=theirs_ex.id,
            weight=100,
            reps=5,
            idempotency_key="their-set-123",
            now=clock(),
        )
        session.commit()
        their_workout, their_set = str(workout.id), str(workout.sets[0].id)
        their_day, their_ex = str(theirs_day.id), str(theirs_ex.id)

    assert api.get(f"/workouts/{their_workout}").status_code == 404
    assert api.patch(f"/workouts/{their_workout}", {"finish": True}).status_code == 404
    assert api.delete(f"/workouts/{their_workout}").status_code == 404
    assert api.patch(f"/sets/{their_set}", {"reps": 1}).status_code == 404
    assert api.delete(f"/sets/{their_set}").status_code == 404
    # Their active workout doesn't block the user, and their ids can't be used.
    assert overview(api)["active"] is None
    unknown_day = {"day_type_id": their_day, "idempotency_key": key()}
    assert api.post("/workouts", unknown_day).status_code == 404
    mine = start(api, None)
    path = f"/workouts/{mine['id']}/sets"
    assert (
        api.post(
            path, {"exercise_id": their_ex, "weight": 1, "reps": 1, "idempotency_key": key()}
        ).status_code
        == 404
    )
    assert all(e["id"] != their_ex for e in api.get("/exercises").json())
    assert api.put("/day-types", {"day_types": [{"id": their_day, "name": "X"}]}).status_code == 404
    # The same idempotency key used by another owner starts a separate workout.
    finish(api, mine["id"])
    reused = api.post("/workouts", {"day_type_id": None, "idempotency_key": "their-key-123"})
    assert reused.status_code == 201 and reused.json()["id"] != their_workout


# --- History, heat map, records, reports ---------------------------------------------------


def test_habit_day_follows_the_4am_rollover(api, clock):
    clock.value = local(2026, 11, 19, 1, 30)  # Thursday 1:30 a.m. is still Wednesday's Sol day.
    w = start(api, None)
    assert w["habit_day"] == "2026-11-18"


def test_history_is_finished_workouts_newest_first(api, clock):
    ids = []
    for offset in range(3):
        clock.value = local(2026, 11, 10 + offset, 18, 0)
        w = start(api, None)
        finish(api, w["id"])
        ids.append(w["id"])
    start(api, None)  # in progress: not history
    history = api.get("/workouts").json()
    assert [h["id"] for h in history] == ids[::-1]
    window = api.get("/workouts", params={"from": "2026-11-11", "to": "2026-11-11"}).json()
    assert [h["id"] for h in window] == [ids[1]]
    assert len(api.get("/workouts", params={"limit": 1}).json()) == 1
    assert api.get("/workouts", params={"limit": 0}).status_code == 422


def test_heatmap_by_week_across_the_rollover(api, clock):
    overview(api)
    squat = exercise_id(api, "Back squat")
    bench = exercise_id(api, "Barbell bench press")
    # Monday 16 Nov, 1 a.m.: still Sunday 15 Nov's Sol day, so the week of Monday 9 Nov.
    clock.value = local(2026, 11, 16, 1, 0)
    early = start(api, None)
    add(api, early["id"], squat, 225, 5)
    finish(api, early["id"])
    assert early["habit_day"] == "2026-11-15"
    # Monday 16 Nov, 6 p.m.: the week of Monday 16 Nov.
    clock.value = local(2026, 11, 16, 18, 0)
    later = start(api, None)
    add(api, later["id"], bench, 185, 5)
    add(api, later["id"], bench, 185, 5)
    finish(api, later["id"])
    # In progress: not counted.
    clock.value = local(2026, 11, 18, 18, 0)
    running = start(api, None)
    add(api, running["id"], squat, 135, 5)

    heat = api.get("/heatmap", params={"from": "2026-11-09", "to": "2026-11-22"}).json()
    assert heat["from"] == "2026-11-09" and heat["to"] == "2026-11-22"
    assert heat["workouts"] == 2
    assert heat["muscle_load"]["quads"] == 1 and heat["muscle_load"]["chest"] == 2
    assert heat["muscle_load"]["adductors"] == 0.5 and heat["muscle_load"]["triceps"] == 1
    weeks = {w["week_start"]: w for w in heat["by_week"]}
    assert list(weeks) == ["2026-11-09", "2026-11-16"]
    assert weeks["2026-11-09"]["muscle_load"]["quads"] == 1
    assert weeks["2026-11-09"]["muscle_load"]["chest"] == 0
    assert weeks["2026-11-16"]["muscle_load"]["chest"] == 2
    assert weeks["2026-11-16"]["workouts"] == 1

    # Without "from": everything since the first finished workout, empty weeks included.
    # "to" is clamped to today plus a week (Wednesday 25 Nov).
    everything = api.get("/heatmap", params={"to": "2026-11-30"}).json()
    assert everything["from"] == "2026-11-15" and everything["to"] == "2026-11-25"
    assert [w["week_start"] for w in everything["by_week"]] == [
        "2026-11-09",
        "2026-11-16",
        "2026-11-23",
    ]
    assert everything["by_week"][2]["workouts"] == 0
    bad = api.get("/heatmap", params={"from": "2026-11-20", "to": "2026-11-10"})
    assert bad.status_code == 422


def test_epley_matches_the_app():
    assert gym.e1rm(200, 1) == 200
    assert gym.e1rm(185, 5) == 216  # 185 * (1 + 5/30) = 215.83
    assert gym.e1rm(100, 15) == 150
    assert gym.e1rm(0, 10) == 0


def test_records_broken_in_a_workout(api, clock):
    overview(api)
    bench = exercise_id(api, "Barbell bench press")
    first = start(api, None)
    add(api, first["id"], bench, 185, 5)
    add(api, first["id"], bench, 135, 10)
    done = finish(api, first["id"])
    assert done["records"] == []  # nothing to break the first time

    clock.advance(days=2)
    second = start(api, None)
    add(api, second["id"], bench, 190, 2)  # heavier, lower e1rm (203 < 216)
    after = add(api, second["id"], bench, 135, 12)  # more reps at 135
    kinds = {r["kind"]: r for r in after["records"]}
    assert set(kinds) == {"weight", "reps"}
    assert kinds["weight"]["weight"] == 190 and kinds["weight"]["reps"] == 2
    assert kinds["reps"]["weight"] == 135 and kinds["reps"]["reps"] == 12
    after = add(api, second["id"], bench, 185, 7)  # 185 * (1 + 7/30) = 228
    kinds = {r["kind"]: r for r in after["records"]}
    assert kinds["e1rm"]["e1rm"] == 228
    assert kinds["reps"]["weight"] == 185 and kinds["reps"]["reps"] == 7


def test_reports(api, clock):
    days = day_ids(api)
    bench = exercise_id(api, "Barbell bench press")
    pullup = exercise_id(api, "Pull-up")
    # Week of 9 Nov: Push with bench. Week of 16 Nov: Pull with pull-ups, and a custom one.
    clock.value = local(2026, 11, 10, 18, 0)
    w1 = start(api, days["Push"])
    add(api, w1["id"], bench, 185, 5)
    clock.advance(minutes=50)
    add(api, w1["id"], bench, 195, 3)
    clock.advance(minutes=10)
    finish(api, w1["id"])
    clock.value = local(2026, 11, 17, 18, 0)
    w2 = start(api, days["Pull"])
    add(api, w2["id"], pullup, 0, 10)
    add(api, w2["id"], pullup, 0, 12)
    add(api, w2["id"], bench, 200, 1)
    clock.advance(minutes=30)
    finish(api, w2["id"])
    clock.value = local(2026, 11, 18, 18, 0)
    finish(api, start(api, None)["id"])

    report = api.get("/reports", params={"weeks": 2}).json()
    assert [w["week_start"] for w in report["weeks"]] == ["2026-11-09", "2026-11-16"]
    assert report["weeks"][0] == {
        "week_start": "2026-11-09",
        "workouts": 1,
        "volume": 185 * 5 + 195 * 3,
        "minutes": 60,
        "sets": 2,
    }
    assert report["weeks"][1]["workouts"] == 2 and report["weeks"][1]["sets"] == 3

    lifts = {lift["exercise"]["name"]: lift for lift in report["lifts"]}
    assert list(lifts) == ["Barbell bench press", "Pull-up"]  # most-logged first
    assert lifts["Barbell bench press"]["points"] == [
        {
            "date": "2026-11-10",
            "weight": 185,
            "reps": 5,
            "reps_left": None,
            "reps_right": None,
            "e1rm": 216,
        },
        {
            "date": "2026-11-17",
            "weight": 200,
            "reps": 1,
            "reps_left": None,
            "reps_right": None,
            "e1rm": 200,
        },
    ]

    records = {(r["exercise"]["name"], r["kind"]): r for r in report["records"]}
    assert records[("Barbell bench press", "weight")]["weight"] == 200
    assert records[("Barbell bench press", "e1rm")]["e1rm"] == 216
    assert records[("Barbell bench press", "e1rm")]["date"] == "2026-11-10"
    assert records[("Pull-up", "reps")]["reps"] == 12
    assert ("Pull-up", "weight") not in records and ("Barbell bench press", "reps") not in records

    assert report["balance"]["chest"] == 3 and report["balance"]["back"] == 2
    assert report["balance"]["biceps"] == 0 and set(report["balance"]) == set(gym.AREAS)

    rotation = {r["name"]: r for r in report["rotation"]}
    assert rotation["Push"] == {
        "day_type_id": days["Push"],
        "name": "Push",
        "count": 1,
        "last_date": "2026-11-10",
    }
    assert rotation["Legs"]["count"] == 0 and rotation["Legs"]["last_date"] is None
    assert rotation["Custom workout"]["day_type_id"] is None
    assert rotation["Custom workout"]["count"] == 1

    assert api.get("/reports", params={"weeks": 0}).status_code == 422
    assert api.get("/reports", params={"weeks": 53}).status_code == 422


def test_gym_routes_require_the_owner_token(client):
    assert client.get(BASE).status_code == 401


# --- Database guarantees and cost ---------------------------------------------------------


def test_database_allows_one_workout_in_progress_per_owner(session_factory, clock):
    """The partial unique index itself, not only the service's check (SQLite and Postgres)."""
    from sqlalchemy.exc import IntegrityError

    def workout(user: str, finished: bool) -> GymWorkout:
        return GymWorkout(
            user_id=user,
            name="Push",
            habit_day=date(2026, 11, 18),
            started_at=clock(),
            finished_at=clock() if finished else None,
            created_at=clock(),
            updated_at=clock(),
        )

    with session_factory() as session:
        session.add_all([workout("owner", False), workout("owner", True), workout("owner", True)])
        session.add(workout("someone-else", False))
        session.commit()
        session.add(workout("owner", False))
        with pytest.raises(IntegrityError):
            session.commit()


def test_a_year_of_workouts_reads_in_a_fixed_number_of_queries(api, client, session_factory, clock):
    """History, set log, heat map, reports and the overview load sets and exercises in bulk
    (no N+1).

    Every workout has drop sets too (a drop and a double drop): grouping them under their main
    sets and leaving them out of the counts costs no query."""
    from sqlalchemy import event

    from app.models import GymSet

    overview(api)
    with session_factory() as session:
        exercises = list(
            session.scalars(select(GymExercise).where(GymExercise.user_id == "owner").limit(12))
        )
        days = list(session.scalars(select(GymDayType).where(GymDayType.user_id == "owner")))
        start = clock() - timedelta(days=364)
        for n in range(156):  # three a week for a year, 15 sets and 3 drops each
            at = start + timedelta(days=n * 7 // 3)
            row = GymWorkout(
                user_id="owner",
                day_type_id=days[n % len(days)].id,
                name=days[n % len(days)].name,
                habit_day=at.astimezone(NY).date(),
                started_at=at,
                finished_at=at + timedelta(minutes=55),
                created_at=at,
                updated_at=at,
            )
            row.sets = [
                GymSet(
                    id=uuid.uuid4(),
                    exercise_id=exercises[(n + i) % len(exercises)].id,
                    position=i,
                    weight=100 + i,
                    reps=8,
                    created_at=at + timedelta(minutes=2 * i),
                )
                for i in range(15)
            ]
            row.sets += [
                GymSet(
                    id=uuid.uuid4(),
                    exercise_id=row.sets[main].exercise_id,
                    position=15 + i,
                    weight=80 - 10 * i,
                    reps=10,
                    drop_of_set_id=row.sets[main].id,
                    created_at=row.sets[main].created_at + timedelta(seconds=5 + i),
                )
                for i, main in enumerate((3, 9, 9))
            ]
            session.add(row)
        session.commit()

    engine = session_factory.kw["bind"]
    counts: list[int] = []

    def count(*_args) -> None:
        counts[-1] += 1

    event.listen(engine, "before_cursor_execute", count)
    try:
        for path, params in (
            ("", None),
            ("/workouts", {"limit": 200}),
            ("/set-log", None),
            ("/heatmap", None),
            ("/reports", {"weeks": 52}),
            ("/exercises", None),
        ):
            counts.append(0)
            response = api.get(path, params=params)
            assert response.status_code == 200, (path, response.text)
            assert counts[-1] <= 15, (path, counts[-1])
    finally:
        event.remove(engine, "before_cursor_execute", count)
    reports = api.get("/reports", params={"weeks": 52}).json()
    assert sum(w["workouts"] for w in reports["weeks"]) >= 150
    # The drops are there, and counted with their main sets.
    weeks = [w for w in reports["weeks"] if w["workouts"]]
    assert all(w["sets"] == 15 * w["workouts"] for w in weeks)
    assert any(lift["drop_points"] for lift in reports["lifts"])
    newest = api.get("/workouts", params={"limit": 1}).json()[0]
    assert newest["set_count"] == 15 and newest["drop_count"] == 3
    log = api.get("/set-log").json()
    assert len(log["workouts"]) == 156 and all(len(w["sets"]) == 18 for w in log["workouts"])
    assert len(log["exercises"]) == len(log["bests"]) == 12


# --- One arm or one leg at a time ---------------------------------

ROW = "One-arm dumbbell row"


def add_sides(api, workout_id: str, exercise: str, weight: float, left: int, right: int):
    return api.post(
        f"/workouts/{workout_id}/sets",
        {
            "exercise_id": exercise,
            "weight": weight,
            "reps_left": left,
            "reps_right": right,
            "idempotency_key": key(),
        },
    )


def sets_of(workout: dict) -> list[dict]:
    return [s for group in workout["exercises"] for s in group["sets"]]


def test_one_side_at_a_time_is_one_set_with_both_sides_in_the_volume(api):
    w = start(api, None)
    row = exercise_id(api, ROW)
    response = add_sides(api, w["id"], row, 50, 8, 10)
    assert response.status_code == 201, response.text
    body = response.json()
    (item,) = sets_of(body)
    # The weaker side is the set's reps, so records never come from one strong side.
    assert item["reps"] == 8 and item["reps_left"] == 8 and item["reps_right"] == 10
    assert body["set_count"] == 1
    assert body["volume"] == 50 * (8 + 10)
    # Muscle load counts it once, like any other set.
    assert body["muscle_load"]["lats"] == 1

    ordinary = api.post(
        f"/workouts/{w['id']}/sets",
        {"exercise_id": row, "weight": 50, "reps": 9, "idempotency_key": key()},
    ).json()
    plain = sets_of(ordinary)[1]
    assert plain["reps"] == 9 and plain["reps_left"] is None and plain["reps_right"] is None
    assert ordinary["set_count"] == 2 and ordinary["volume"] == 50 * 18 + 50 * 9


def test_side_validation(api):
    w = start(api, None)
    row = exercise_id(api, ROW)
    path = f"/workouts/{w['id']}/sets"
    base = {"exercise_id": row, "weight": 30}
    for body in (
        {"reps_left": 8},
        {"reps_right": 8},
        {},
        {"reps_left": 0, "reps_right": 5},
        {"reps_left": 5, "reps_right": 201},
        {"reps_left": None, "reps_right": 5, "reps": 5},
    ):
        response = api.post(path, {**base, **body, "idempotency_key": key()})
        assert response.status_code == 422, body
    # Sides win over a stray reps value: reps is always the weaker side.
    both = api.post(
        path, {**base, "reps": 12, "reps_left": 6, "reps_right": 7, "idempotency_key": key()}
    )
    assert both.status_code == 201, both.text
    assert sets_of(both.json())[0]["reps"] == 6


def test_the_same_key_adds_a_side_set_once(api):
    w = start(api, None)
    row = exercise_id(api, ROW)
    body = {
        "exercise_id": row,
        "weight": 40,
        "reps_left": 10,
        "reps_right": 10,
        "idempotency_key": key(),
    }
    first = api.post(f"/workouts/{w['id']}/sets", body)
    again = api.post(f"/workouts/{w['id']}/sets", body)
    assert first.status_code == again.status_code == 201
    assert again.json()["set_count"] == 1


def test_editing_switches_between_sides_and_plain(api):
    w = start(api, None)
    row = exercise_id(api, ROW)
    set_id = sets_of(add_sides(api, w["id"], row, 50, 8, 10).json())[0]["id"]

    # Weight alone keeps the sides.
    heavier = api.patch(f"/sets/{set_id}", {"weight": 55})
    assert heavier.status_code == 200, heavier.text
    item = sets_of(heavier.json())[0]
    assert (item["weight"], item["reps"], item["reps_left"], item["reps_right"]) == (55, 8, 8, 10)

    sides = api.patch(f"/sets/{set_id}", {"reps_left": 12, "reps_right": 11})
    item = sets_of(sides.json())[0]
    assert (item["reps"], item["reps_left"], item["reps_right"]) == (11, 12, 11)
    assert sides.json()["volume"] == 55 * 23

    # An app that knows nothing of sides sends the same reps with a new weight: the sides stay.
    old_app = api.patch(f"/sets/{set_id}", {"weight": 58, "reps": 11})
    item = sets_of(old_app.json())[0]
    assert (item["weight"], item["reps"], item["reps_left"], item["reps_right"]) == (58, 11, 12, 11)
    # Null sides make it an ordinary set, even with the same reps.
    nulls = api.patch(f"/sets/{set_id}", {"reps": 11, "reps_left": None, "reps_right": None})
    item = sets_of(nulls.json())[0]
    assert item["reps"] == 11 and item["reps_left"] is None
    api.patch(f"/sets/{set_id}", {"weight": 55, "reps_left": 12, "reps_right": 11})
    # Different reps alone make it an ordinary set again.
    plain = api.patch(f"/sets/{set_id}", {"reps": 9})
    item = sets_of(plain.json())[0]
    assert item["reps"] == 9 and item["reps_left"] is None and item["reps_right"] is None
    assert plain.json()["volume"] == 55 * 9

    back = api.patch(f"/sets/{set_id}", {"weight": 60, "reps_left": 7, "reps_right": 9})
    item = sets_of(back.json())[0]
    assert (item["weight"], item["reps"], item["reps_left"], item["reps_right"]) == (60, 7, 7, 9)

    assert api.patch(f"/sets/{set_id}", {"reps_left": 7}).status_code == 422
    assert api.patch(f"/sets/{set_id}", {"reps_left": 0, "reps_right": 3}).status_code == 422


def test_last_time_best_records_and_export_carry_the_sides(api, client, auth_headers, clock):
    row = exercise_id(api, ROW)
    first = start(api, None)
    add_sides(api, first["id"], row, 50, 8, 10)
    finish(api, first["id"])

    listed = next(
        e for e in api.get("/exercises", params={"q": "one-arm"}).json() if e["id"] == row
    )
    assert listed["last"]["reps_left"] == 8 and listed["last"]["reps_right"] == 10
    assert listed["last_sets"] == [
        {"weight": 50, "reps": 8, "reps_left": 8, "reps_right": 10, "drop": False}
    ]
    assert listed["best"]["reps"] == 8 and listed["best"]["reps_right"] == 10

    clock.advance(days=1)
    second = start(api, None)
    done = add_sides(api, second["id"], row, 60, 9, 8).json()
    records = {r["kind"]: r for r in done["records"]}
    assert records["weight"]["reps_left"] == 9 and records["weight"]["reps"] == 8
    finish(api, second["id"])

    data = client.get("/api/v1/export", headers=auth_headers).json()
    exported = [s for w in data["gym"]["workouts"] for s in w["sets"]]
    assert [(s["reps"], s["reps_left"], s["reps_right"]) for s in exported] == [
        (8, 8, 10),
        (8, 9, 8),
    ]


def test_database_refuses_a_set_whose_reps_are_not_the_weaker_side(session_factory, api):
    w = start(api, None)
    row = exercise_id(api, ROW)
    set_id = sets_of(add_sides(api, w["id"], row, 50, 8, 10).json())[0]["id"]
    with session_factory() as session:
        item = session.get(GymSet, uuid.UUID(set_id))
        item.reps = 10
        with pytest.raises(IntegrityError):
            session.flush()
