"""The set log (``GET /gym/set-log``, ``sol_habits/gym_set_log``;).

Every set of the finished workouts for the app's gym analytics, with the records each workout
broke and each lift's all-time bests. Records and bests are the server's: they must equal what
``gym_workout``, ``gym_exercises`` and ``gym_reports`` already say for the same history.
"""

# ruff: noqa: F811 - the gym fixtures are imported from test_gym and used by name.

from __future__ import annotations

import random
import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select
from test_gym import (  # noqa: F401 - fixtures
    ROW,
    add,
    add_sides,
    api,
    client,
    clock,
    exercise_id,
    finish,
    local,
    overview,
    sets_of,
    start,
)
from test_gym_drop_sets import BENCH, CURL, PULLUP, RAISE, drop, log

from app.models import GymDayType, GymExercise
from app.services import gym

WORKOUT_KEYS = {
    "id",
    "day_type_id",
    "name",
    "habit_day",
    "started_at",
    "finished_at",
    "minutes",
    "auto_finished",
    "note",
    "sets",
    "records",
}
SET_KEYS = {
    "id",
    "exercise_id",
    "position",
    "weight",
    "reps",
    "reps_left",
    "reps_right",
    "drop_of",
    "created_at",
}


@pytest.fixture
def settings(settings):
    """The seeded history logs a few hundred sets inside one real minute."""
    return settings.model_copy(update={"mutations_per_minute": 10000})


def set_log(api, **params) -> dict:
    response = api.get("/set-log", params=params or None)
    assert response.status_code == 200, response.text
    return response.json()


def assert_matches_the_other_reads(api, data: dict) -> None:
    """Each workout as ``gym_workout`` shows it (same fields, same sets, same records), and
    ``best`` as ``gym_exercises`` gives it, ``heaviest`` as the all-time weight record."""
    for item in data["workouts"]:
        one = api.get(f"/workouts/{item['id']}").json()
        for name in WORKOUT_KEYS - {"sets", "records"}:
            assert item[name] == one[name], (name, item["id"])
        assert item["records"] == one["records"], item["id"]
        by_id = {s["id"]: s for s in sets_of(one)}
        # The set log adds when each set was logged (rest between sets); the rest is the same.
        assert all(s["created_at"] for s in item["sets"])
        bare = {s["id"]: {k: v for k, v in s.items() if k != "created_at"} for s in item["sets"]}
        assert bare == by_id
    lifts = {e["id"]: e for e in api.get("/exercises", params={"include_archived": True}).json()}
    for exercise, bests in data["bests"].items():
        assert bests["best"] == lifts[exercise]["best"], exercise
    report = api.get("/reports", params={"weeks": 52}).json()
    for record in report["records"]:
        if record["kind"] == "weight" and record["exercise"]["id"] in data["bests"]:
            heaviest = data["bests"][record["exercise"]["id"]]["heaviest"]
            assert heaviest == {k: record[k] for k in heaviest}, record["exercise"]["name"]


# --- Shape, order, range ------------------------------------------------------------------------


def test_finished_workouts_newest_first_with_their_sets(api, clock):
    bench, curl = exercise_id(api, BENCH), exercise_id(api, CURL)
    assert set_log(api) == {"workouts": [], "exercises": {}, "bests": {}}

    clock.value = local(2026, 11, 16, 18, 0)
    older = start(api, None)
    add(api, older["id"], bench, 185, 5)
    finish(api, older["id"])
    clock.value = local(2026, 11, 17, 18, 0)
    newer = start(api, None, name="Upper")
    _, main_key = log(api, newer["id"], bench, 195, 3)
    add(api, newer["id"], curl, 60, 8)
    clock.advance(seconds=5)
    drop(api, newer["id"], bench, 155, 6, main_key)  # logged last, shown after its main set
    api.patch(f"/workouts/{newer['id']}", {"note": "Felt strong"})
    clock.advance(minutes=40)
    finish(api, newer["id"])
    clock.value = local(2026, 11, 18, 18, 0)
    running = start(api, None)  # in progress: never in the set log
    add(api, running["id"], curl, 70, 8)

    data = set_log(api)
    assert set(data) == {"workouts", "exercises", "bests"}
    assert [w["id"] for w in data["workouts"]] == [newer["id"], older["id"]]
    first = data["workouts"][0]
    assert set(first) == WORKOUT_KEYS and all(set(s) == SET_KEYS for s in first["sets"])
    # Finished 40 minutes after its last set: it ends 2 minutes after that set (finish_time).
    assert (first["name"], first["note"], first["minutes"]) == ("Upper", "Felt strong", 2)
    assert (first["habit_day"], first["auto_finished"]) == ("2026-11-17", False)
    # Each main set followed by its drops, then the next main set (``with_drops``).
    shown = [(s["weight"], s["reps"], s["drop_of"] is not None) for s in first["sets"]]
    assert shown == [(195, 3, False), (155, 6, True), (60, 8, False)]
    assert first["sets"][1]["drop_of"] == first["sets"][0]["id"]
    assert [s["position"] for s in first["sets"]] == [0, 2, 1]
    assert sorted(data["exercises"]) == sorted([bench, curl])
    assert data["exercises"][bench] == {
        "id": bench,
        "name": BENCH,
        "primary": ["chest"],
        "secondary": ["front_delts", "triceps"],
        "equipment": "barbell",
        "custom": False,
        "archived": False,
    }
    assert set(data["bests"]) == set(data["exercises"])
    # The 70 x 8 curl in progress is not a best yet.
    assert data["bests"][curl]["best"]["weight"] == 60
    assert data["bests"][bench]["heaviest"] == {
        "weight": 195,
        "reps": 3,
        "reps_left": None,
        "reps_right": None,
        "e1rm": 215,
        "date": "2026-11-17",
    }
    assert data["bests"][bench]["best"]["weight"] == 185  # e1rm 216 beats 195 x 3 (215)


def test_from_and_to_are_inclusive_sol_days(api, clock):
    bench = exercise_id(api, BENCH)
    ids = []
    for day in (10, 11, 12):
        clock.value = local(2026, 11, day, 18, 0)
        w = start(api, None)
        add(api, w["id"], bench, 100 + day, 5)
        finish(api, w["id"])
        ids.append(w["id"])
    # Friday 13 Nov at 1:30 a.m. is still Thursday 12 Nov's Sol day.
    clock.value = local(2026, 11, 13, 1, 30)
    late = start(api, None)
    add(api, late["id"], bench, 90, 5)
    finish(api, late["id"])

    window = set_log(api, **{"from": "2026-11-11", "to": "2026-11-12"})
    assert [w["id"] for w in window["workouts"]] == [late["id"], ids[2], ids[1]]
    assert [w["id"] for w in set_log(api, **{"from": "2026-11-12"})["workouts"]] == [
        late["id"],
        ids[2],
    ]
    assert [w["id"] for w in set_log(api, to="2026-11-10")["workouts"]] == [ids[0]]
    assert set_log(api, **{"from": "2026-11-20"}) == {"workouts": [], "exercises": {}, "bests": {}}
    # Bests are all time, also when the range leaves the best day out.
    assert window["bests"][bench]["best"]["weight"] == 112
    assert set_log(api, to="2026-11-10")["bests"][bench]["best"]["weight"] == 112

    for params in (
        {"from": "2026-11-12", "to": "2026-11-11"},
        {"from": "1999-12-31"},
        {"to": "1999-12-31"},
        {"from": "not-a-date"},
    ):
        assert api.get("/set-log", params=params).status_code == 422, params


def test_archived_lifts_are_still_named(api):
    curl = exercise_id(api, CURL)
    w = start(api, None)
    add(api, w["id"], curl, 60, 8)
    finish(api, w["id"])
    assert api.post(f"/exercises/{curl}/archive", {"archived": True}).status_code == 200
    data = set_log(api)
    assert data["exercises"][curl]["archived"] is True
    assert data["bests"][curl]["best"]["weight"] == 60


def test_an_idle_workout_is_finished_before_the_read(api, clock):
    curl = exercise_id(api, CURL)
    w = start(api, None)
    add(api, w["id"], curl, 60, 8)
    clock.advance(hours=5)
    (item,) = set_log(api)["workouts"]
    assert item["id"] == w["id"] and item["auto_finished"] is True


# --- Drops --------------------------------------------------------------------------------------


def test_drops_are_carried_but_never_a_record_or_a_best(api, clock):
    bench = exercise_id(api, BENCH)
    first = start(api, None)
    add(api, first["id"], bench, 100, 5)  # e1rm 117
    finish(api, first["id"])
    clock.advance(days=2)
    second = start(api, None)
    _, main_key = log(api, second["id"], bench, 95, 5)
    drop(api, second["id"], bench, 80, 20, main_key)  # e1rm 133 and 20 reps at 80: never counted
    finish(api, second["id"])

    data = set_log(api)
    newest = data["workouts"][0]
    assert [s["drop_of"] is not None for s in newest["sets"]] == [False, True]
    assert newest["records"] == []
    bests = data["bests"][bench]
    assert (bests["best"]["weight"], bests["best"]["e1rm"]) == (100, 117)
    assert (bests["heaviest"]["weight"], bests["heaviest"]["reps"]) == (100, 5)
    assert_matches_the_other_reads(api, data)


# --- Parity with the existing reads -------------------------------------------------------------


def test_records_and_bests_equal_the_other_reads_over_a_seeded_history(api, clock):
    """Records equal ``gym_workout``'s for every workout, also while an older workout is
    reopened (its sets count as earlier for the workouts after it, finished or not) and for two
    workouts that started at the same instant (neither is earlier than the other)."""
    lifts = [exercise_id(api, name) for name in (BENCH, CURL, PULLUP, RAISE)]
    row = exercise_id(api, ROW)
    rng = random.Random(20261204)
    clock.value = local(2026, 9, 1, 18, 0)
    workouts = []
    for n in range(24):
        w = start(api, None)
        workouts.append(w["id"])
        for exercise in rng.sample(lifts, 3):
            base = 0 if exercise == lifts[2] else rng.choice([20, 40, 60, 95, 135, 185])
            for _ in range(rng.randint(1, 4)):
                weight = base + rng.choice([0, 0, 5, 10, -5]) if base else 0
                _, main_key = log(api, w["id"], exercise, max(weight, 0), rng.randint(3, 14))
                if rng.random() < 0.3:
                    drop(api, w["id"], exercise, max(weight - 20, 0), rng.randint(6, 20), main_key)
        if n % 4 == 0:
            add_sides(api, w["id"], row, rng.choice([40, 50, 60]), rng.randint(6, 12), 9)
        if n == 10:
            # Finished at once, and the next one starts at the same instant as this one.
            finish(api, w["id"])
            continue
        clock.advance(minutes=50)
        finish(api, w["id"])
        clock.advance(days=rng.choice([1, 2, 3]))

    data = set_log(api)
    assert len(data["workouts"]) == 24
    same = [w for w in data["workouts"] if w["id"] in workouts[10:12]]
    assert len({w["started_at"] for w in same}) == 1
    assert sum(len(w["records"]) for w in data["workouts"]) > 10
    assert_matches_the_other_reads(api, data)
    history = api.get("/workouts", params={"limit": 200}).json()
    logged = sum(len(w["sets"]) for w in data["workouts"])
    assert logged == sum(h["set_count"] + h["drop_count"] for h in history)

    # Reopen an older workout and make it the heaviest ever: the later workouts lose records
    # in gym_workout at once, and so in the set log, although the reopened one is not listed.
    reopened = workouts[5]
    assert api.patch(f"/workouts/{reopened}", {"reopen": True}).status_code == 200
    for exercise in lifts:
        add(api, reopened, exercise, 500, 20)
    while_open = set_log(api)
    assert reopened not in {w["id"] for w in while_open["workouts"]}
    assert sum(len(w["records"]) for w in while_open["workouts"]) < sum(
        len(w["records"]) for w in data["workouts"]
    )
    assert_matches_the_other_reads(api, {**while_open, "bests": {}})  # bests: see below
    # Bests are finished workouts only: the reopened workout's sets are not a best yet.
    assert all(b["best"]["weight"] < 500 for b in while_open["bests"].values())
    finish(api, reopened)
    closed = set_log(api)
    assert reopened in {w["id"] for w in closed["workouts"]}
    assert all(closed["bests"][e]["heaviest"]["weight"] == 500 for e in lifts if e != lifts[2])
    assert_matches_the_other_reads(api, closed)

    # A range leaves the records of the workouts in it measured against everything before it.
    days = sorted({w["habit_day"] for w in closed["workouts"]})
    middle = set_log(api, **{"from": days[10], "to": days[14]})
    assert middle["workouts"] and all(
        days[10] <= w["habit_day"] <= days[14] for w in middle["workouts"]
    )
    full = {w["id"]: w for w in closed["workouts"]}
    assert all(w["records"] == full[w["id"]]["records"] for w in middle["workouts"])
    assert_matches_the_other_reads(api, middle)


def test_a_workout_started_at_the_same_instant_is_not_earlier(api, clock):
    curl = exercise_id(api, CURL)
    first = start(api, None)
    add(api, first["id"], curl, 50, 8)
    finish(api, first["id"])  # no time passes: the next start is the same instant
    second = start(api, None)
    assert second["started_at"] == first["started_at"]
    add(api, second["id"], curl, 60, 8)
    finish(api, second["id"])
    data = set_log(api)
    assert [w["records"] for w in data["workouts"]] == [[], []]
    assert_matches_the_other_reads(api, data)


def test_bests_equal_the_exercise_list_with_one_side_sets(api, clock):
    row = exercise_id(api, ROW)
    first = start(api, None)
    add_sides(api, first["id"], row, 50, 8, 10)
    add_sides(api, first["id"], row, 50, 10, 8)  # the same score: the earlier set stays
    finish(api, first["id"])
    clock.advance(days=1)
    second = start(api, None)
    add_sides(api, second["id"], row, 55, 3, 4)  # heavier, e1rm 61 < 63
    finish(api, second["id"])
    data = set_log(api)
    assert data["bests"][row]["best"] == {
        "weight": 50,
        "reps": 8,
        "reps_left": 8,
        "reps_right": 10,
        "e1rm": 63,
        "date": data["workouts"][1]["habit_day"],
    }
    assert (data["bests"][row]["heaviest"]["weight"], data["bests"][row]["heaviest"]["reps"]) == (
        55,
        3,
    )
    assert_matches_the_other_reads(api, data)


def test_the_pure_records_rule_is_what_workout_records_uses(api, clock, session_factory):
    """``records_against`` on hand-made history: the kinds, a first session, and drops kept out
    by the caller (it only ever gets main sets)."""
    bench = exercise_id(api, BENCH)
    first = start(api, None)
    add(api, first["id"], bench, 100, 5)
    finish(api, first["id"])
    clock.advance(days=1)
    second = start(api, None)
    add(api, second["id"], bench, 105, 3)
    add(api, second["id"], bench, 100, 6)
    with session_factory() as session:
        workout = gym.load_workout(session, "owner", uuid.UUID(second["id"]))
        group = sorted(workout.sets, key=lambda s: s.position)
        groups = {group[0].exercise_id: group}
        assert gym.records_against(groups, {}) == []  # nothing to break
        made = gym.records_against(groups, {group[0].exercise_id: [(100.0, 5)]})
        assert [(r["kind"], r["weight"], r["reps"]) for r in made] == [
            ("weight", 105, 3),
            ("e1rm", 100, 6),
            ("reps", 100, 6),
        ]
        assert made == gym.workout_records(session, workout, groups)


# --- Owner scoping ------------------------------------------------------------------------------


def test_owner_scoping(api, session_factory, clock):
    bench = exercise_id(api, BENCH)
    mine = start(api, None)
    add(api, mine["id"], bench, 100, 5)
    finish(api, mine["id"])
    with session_factory() as session:
        gym.ensure_seeded(session, "intruder", now=clock())
        their_day = session.scalar(select(GymDayType).where(GymDayType.user_id == "intruder"))
        their_bench = session.scalar(
            select(GymExercise).where(GymExercise.user_id == "intruder", GymExercise.name == BENCH)
        )
        theirs = gym.start_workout(
            session,
            "intruder",
            day_type_id=their_day.id,
            name=None,
            idempotency_key="their-key-123",
            now=clock() - timedelta(days=3),
            habit_day=date(2026, 11, 15),
        )
        gym.add_set(
            session,
            "intruder",
            theirs,
            exercise_id=their_bench.id,
            weight=400,
            reps=5,
            idempotency_key="their-set-123",
            now=clock() - timedelta(days=3),
        )
        theirs.finished_at = clock() - timedelta(days=3)
        session.commit()
        their_ids = {str(theirs.id), str(their_bench.id)}

    data = set_log(api)
    assert [w["id"] for w in data["workouts"]] == [mine["id"]]
    assert set(data["exercises"]) == set(data["bests"]) == {bench}
    assert not their_ids & ({w["id"] for w in data["workouts"]} | set(data["exercises"]))
    assert data["bests"][bench]["heaviest"]["weight"] == 100
    assert data["workouts"][0]["records"] == []
    assert overview(api)["api_features"] == list(gym.API_FEATURES)
