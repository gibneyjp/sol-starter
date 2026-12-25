"""Drop sets.

A drop belongs to a main set: the two are one set wherever sets are counted, the main lift's
progress never comes from a drop, and volume and time still see every row.
"""

# ruff: noqa: F811 - the gym fixtures are imported from test_gym and used by name.

from __future__ import annotations

import json
import uuid
from datetime import datetime

import pytest
from sqlalchemy import func, inspect, select
from sqlalchemy.exc import IntegrityError
from test_gym import (  # noqa: F401 - fixtures
    BASE,
    add,
    add_sides,
    api,
    client,
    clock,
    day_ids,
    exercise_id,
    finish,
    key,
    local,
    overview,
    sets_of,
    start,
)

from app.models import GymSet
from app.services import gym

RAISE = "Dumbbell lateral raise"
BENCH = "Barbell bench press"
CURL = "Barbell curl"
PULLUP = "Pull-up"


def iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def log(api, workout_id: str, exercise: str, weight: float, reps: int, **extra) -> tuple[dict, str]:
    """Log one set; returns the workout and the set's idempotency key."""
    own = extra.pop("idempotency_key", None) or key()
    response = api.post(
        f"/workouts/{workout_id}/sets",
        {
            "exercise_id": exercise,
            "weight": weight,
            "reps": reps,
            "idempotency_key": own,
            **extra,
        },
    )
    assert response.status_code == 201, response.text
    return response.json(), own


def drop(api, workout_id: str, exercise: str, weight: float, reps: int, main_key: str) -> dict:
    return log(api, workout_id, exercise, weight, reps, drop_of_key=main_key)[0]


def brief(workout: dict) -> list[tuple]:
    """Each set as (weight, reps, is a drop), in the order the workout lists them."""
    return [(s["weight"], s["reps"], s["drop_of"] is not None) for s in sets_of(workout)]


def lift(api, exercise: str) -> dict:
    return next(e for e in api.get("/exercises").json() if e["id"] == exercise)


def no_dangling(workout: dict) -> bool:
    ids = {s["id"] for s in sets_of(workout)}
    return all(s["drop_of"] is None or s["drop_of"] in ids for s in sets_of(workout))


# --- A drop belongs to a main set, and the two count as one set ------------


def test_a_main_set_and_its_drops_are_one_set(api, clock):
    raise_ = exercise_id(api, RAISE)
    w = start(api, None)
    _, first = log(api, w["id"], raise_, 25, 6)
    clock.advance(seconds=5)
    one = drop(api, w["id"], raise_, 20, 7, first)
    main_id = sets_of(one)[0]["id"]
    assert sets_of(one)[1]["drop_of"] == main_id and sets_of(one)[0]["drop_of"] is None
    assert one["set_count"] == 1 and one["drop_count"] == 1

    # A double drop is two drops of the same main set; a drop never points at another drop.
    clock.advance(seconds=5)
    two = drop(api, w["id"], raise_, 15, 5, first)
    assert [s["drop_of"] for s in sets_of(two)] == [None, main_id, main_id]
    clock.advance(minutes=2)
    body, _ = log(api, w["id"], raise_, 25, 6)
    assert brief(body) == [(25, 6, False), (20, 7, True), (15, 5, True), (25, 6, False)]
    assert body["set_count"] == 2 and body["drop_count"] == 2
    # Volume counts every rep, drops included; muscle load counts the main sets.
    assert body["volume"] == 25 * 6 + 20 * 7 + 15 * 5 + 25 * 6
    assert body["muscle_load"]["side_delts"] == 2 and body["muscle_load"]["traps"] == 1

    done = finish(api, w["id"])
    assert done["set_count"] == 2 and done["drop_count"] == 2
    (listed,) = api.get("/workouts").json()
    assert listed["set_count"] == 2 and listed["drop_count"] == 2
    assert listed["exercise_count"] == 1 and listed["volume"] == body["volume"]
    assert listed["muscle_load"]["side_delts"] == 2
    recent = overview(api)["recent"][0]
    assert recent["set_count"] == 2 and recent["drop_count"] == 2


def test_the_drop_column_has_no_relationship_and_refuses_itself(api, session_factory):
    assert [r.key for r in inspect(GymSet).relationships] == ["workout"]
    w = start(api, None)
    body = add(api, w["id"], exercise_id(api, BENCH), 185, 5)
    with session_factory() as session:
        item = session.get(GymSet, uuid.UUID(sets_of(body)[0]["id"]))
        item.drop_of_set_id = item.id
        with pytest.raises(IntegrityError):
            session.flush()


# --- The app names the parent; a bad parent never loses the set -------------


def test_the_server_never_guesses_a_drop(api, clock):
    raise_ = exercise_id(api, RAISE)
    w = start(api, None)
    add(api, w["id"], raise_, 25, 6)
    clock.advance(seconds=4)
    body = add(api, w["id"], raise_, 20, 7)  # lighter, seconds later, but not named a drop
    assert brief(body) == [(25, 6, False), (20, 7, False)]
    assert body["set_count"] == 2 and body["drop_count"] == 0


def test_a_bad_parent_saves_an_ordinary_set(api):
    raise_, bench = exercise_id(api, RAISE), exercise_id(api, BENCH)
    w = start(api, None)
    _, main_key = log(api, w["id"], raise_, 25, 6)
    _, drop_key = log(api, w["id"], raise_, 20, 7, drop_of_key=main_key)
    _, bench_key = log(api, w["id"], bench, 185, 5)
    count = 2
    for weight, parent in (
        (19, f"test-{uuid.uuid4()}"),  # no set has this key
        (18, drop_key),  # the parent is itself a drop
        (17, bench_key),  # the parent is another lift
        (16, "short"),  # not even a valid key
        (15, ""),
    ):
        body, _ = log(api, w["id"], raise_, weight, 5, drop_of_key=parent)
        count += 1
        saved = next(s for s in sets_of(body) if s["weight"] == weight)
        assert saved["drop_of"] is None, parent
        assert body["set_count"] == count and body["drop_count"] == 1
    # A null parent is an ordinary set too.
    body, _ = log(api, w["id"], raise_, 14, 5, drop_of_key=None)
    assert body["set_count"] == count + 1

    # A set with its own key as its parent's is ordinary as well.
    own = key()
    body, _ = log(api, w["id"], raise_, 13, 5, idempotency_key=own, drop_of_key=own)
    assert next(s for s in sets_of(body) if s["weight"] == 13)["drop_of"] is None

    # A finished workout's set is not a parent for the next workout.
    finish(api, w["id"])
    other = start(api, None)
    body, _ = log(api, other["id"], raise_, 20, 7, drop_of_key=main_key)
    assert brief(body) == [(20, 7, False)]


def test_a_repeated_key_is_still_a_no_op(api, session_factory):
    raise_ = exercise_id(api, RAISE)
    w = start(api, None)
    _, main_key = log(api, w["id"], raise_, 25, 6)
    first, drop_key = log(api, w["id"], raise_, 20, 7, drop_of_key=main_key)
    # Sent again as it was, and again with other values: neither adds or changes anything.
    again, _ = log(api, w["id"], raise_, 20, 7, idempotency_key=drop_key, drop_of_key=main_key)
    changed, _ = log(api, w["id"], raise_, 10, 3, idempotency_key=drop_key)
    assert sets_of(again) == sets_of(first) == sets_of(changed)
    # The main set's key again, this time named as a drop of the drop: still the main set.
    same, _ = log(api, w["id"], raise_, 25, 6, idempotency_key=main_key, drop_of_key=drop_key)
    assert brief(same) == [(25, 6, False), (20, 7, True)]
    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(GymSet)) == 2


# --- Editing: drop_of by id -------------------------------------------------------------------


def test_an_edit_makes_a_set_a_drop_and_back(api, clock):
    bench, curl = exercise_id(api, BENCH), exercise_id(api, CURL)
    earlier = start(api, None)
    elsewhere = sets_of(add(api, earlier["id"], bench, 100, 5))[0]["id"]
    finish(api, earlier["id"])
    clock.advance(days=1)

    w = start(api, None)
    add(api, w["id"], bench, 100, 5)
    add(api, w["id"], bench, 80, 8)
    _, m2_key = log(api, w["id"], bench, 100, 4)
    drop(api, w["id"], bench, 70, 9, m2_key)
    body = add(api, w["id"], curl, 50, 8)
    m1, x, m2, d = (s["id"] for s in sets_of(body)[:4])
    c = sets_of(body)[4]["id"]
    assert body["set_count"] == 4 and body["drop_count"] == 1

    made = api.patch(f"/sets/{x}", {"drop_of": m1})
    assert made.status_code == 200, made.text
    body = made.json()
    assert brief(body)[:4] == [(100, 5, False), (80, 8, True), (100, 4, False), (70, 9, True)]
    assert next(s for s in sets_of(body) if s["id"] == x)["drop_of"] == m1
    assert body["set_count"] == 3 and body["drop_count"] == 2

    # Left out, the link stays: a weight edit from an app that knows nothing of drops.
    kept = api.patch(f"/sets/{x}", {"weight": 82.5, "reps": 8}).json()
    assert next(s for s in sets_of(kept) if s["id"] == x)["drop_of"] == m1
    assert kept["drop_count"] == 2

    # A drop can be moved to another main set.
    moved = api.patch(f"/sets/{d}", {"drop_of": m1}).json()
    assert [s["id"] for s in sets_of(moved)[:4]] == [m1, x, d, m2]
    assert api.patch(f"/sets/{d}", {"drop_of": m2}).status_code == 200

    # null makes it an ordinary set again.
    plain = api.patch(f"/sets/{x}", {"drop_of": None}).json()
    assert next(s for s in sets_of(plain) if s["id"] == x)["drop_of"] is None
    assert plain["set_count"] == 4 and plain["drop_count"] == 1
    before = api.get(f"/workouts/{w['id']}").json()

    for target, parent, why in (
        (x, str(uuid.uuid4()), "no such set"),
        (x, elsewhere, "a set of another workout"),
        (x, c, "another lift"),
        (x, d, "the parent is a drop"),
        (x, x, "itself"),
        (m2, m1, "it has drops of its own"),
    ):
        refused = api.patch(f"/sets/{target}", {"drop_of": parent, "weight": 999})
        assert refused.status_code == 422, (why, refused.text)
    assert api.patch(f"/sets/{x}", {"drop_of": "not-an-id"}).status_code == 422
    # A refused edit changes nothing, the weight sent with it included.
    assert api.get(f"/workouts/{w['id']}").json() == before


# --- Deleting ---------------------------------------------------------------------


def test_deleting_a_main_set_deletes_its_drops(api, session_factory):
    bench = exercise_id(api, BENCH)
    w = start(api, None)
    _, m1 = log(api, w["id"], bench, 100, 5)
    drop(api, w["id"], bench, 80, 6, m1)
    drop(api, w["id"], bench, 60, 7, m1)
    _, m2 = log(api, w["id"], bench, 100, 4)
    body = drop(api, w["id"], bench, 70, 8, m2)
    ids = [s["id"] for s in sets_of(body)]

    # Deleting a drop leaves its main set alone.
    after = api.delete(f"/sets/{ids[1]}").json()
    assert brief(after) == [(100, 5, False), (60, 7, True), (100, 4, False), (70, 8, True)]
    assert after["set_count"] == 2 and after["drop_count"] == 2

    # Deleting the main set takes its remaining drop with it; nothing dangles in the answer.
    after = api.delete(f"/sets/{ids[0]}").json()
    assert brief(after) == [(100, 4, False), (70, 8, True)]
    assert after["set_count"] == 1 and after["drop_count"] == 1 and no_dangling(after)
    assert after["volume"] == 100 * 4 + 70 * 8
    with session_factory() as session:
        left = session.scalars(select(GymSet.id)).all()
    assert {str(value) for value in left} == {ids[3], ids[4]}
    assert api.delete(f"/sets/{ids[2]}").status_code == 404  # the drop went with it

    assert api.delete(f"/workouts/{w['id']}").status_code == 204
    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(GymSet)) == 0


def test_sets_are_ordered_by_grouping_not_position(api):
    """Undo re-adds a deleted main set at the end and then its drops, each naming the new key."""
    bench = exercise_id(api, BENCH)
    w = start(api, None)
    _, a = log(api, w["id"], bench, 100, 5)
    drop(api, w["id"], bench, 80, 6, a)
    _, b = log(api, w["id"], bench, 105, 4)
    body, _ = log(api, w["id"], bench, 110, 3)
    first_main = sets_of(body)[0]["id"]

    api.delete(f"/sets/{first_main}")
    _, again = log(api, w["id"], bench, 100, 5)  # the Undo: the main set, then its drop
    body = drop(api, w["id"], bench, 80, 6, again)
    assert brief(body) == [(105, 4, False), (110, 3, False), (100, 5, False), (80, 6, True)]
    # A late drop of an earlier main set still sits right after it, whatever its position.
    body = drop(api, w["id"], bench, 85, 7, b)
    assert brief(body) == [
        (105, 4, False),
        (85, 7, True),
        (110, 3, False),
        (100, 5, False),
        (80, 6, True),
    ]
    positions = [s["position"] for s in sets_of(body)]
    assert positions != sorted(positions) and no_dangling(body)


# --- Main-lift progress ignores drops ---------------------------------------------


def test_last_time_and_best_come_from_main_sets(api, clock):
    raise_ = exercise_id(api, RAISE)
    w = start(api, None)
    _, first = log(api, w["id"], raise_, 25, 6)
    clock.advance(seconds=5)
    drop(api, w["id"], raise_, 20, 20, first)  # e1rm 33: better than any main set
    clock.advance(minutes=2)
    _, second = log(api, w["id"], raise_, 25, 5)
    clock.advance(seconds=4)
    drop(api, w["id"], raise_, 20, 8, second)

    # The newest row is a drop; `last` is still the newest main set.
    item = lift(api, raise_)
    assert (item["last"]["weight"], item["last"]["reps"]) == (25, 5)
    assert item["last_sets"] == []  # nothing finished yet
    assert (item["best"]["weight"], item["best"]["reps"], item["best"]["e1rm"]) == (25, 6, 30)

    finish(api, w["id"])
    item = lift(api, raise_)
    plain = {"reps_left": None, "reps_right": None}
    assert item["last_sets"] == [
        {"weight": 25, "reps": 6, **plain, "drop": False},
        {"weight": 20, "reps": 20, **plain, "drop": True},
        {"weight": 25, "reps": 5, **plain, "drop": False},
        {"weight": 20, "reps": 8, **plain, "drop": True},
    ]
    assert (item["last"]["weight"], item["last"]["reps"]) == (25, 5)
    assert (item["best"]["weight"], item["best"]["reps"]) == (25, 6)


def test_last_sets_follow_the_grouping_after_a_delete_and_re_add(api, clock):
    raise_ = exercise_id(api, RAISE)
    w = start(api, None)
    _, a = log(api, w["id"], raise_, 25, 6)
    drop(api, w["id"], raise_, 20, 7, a)
    _, b = log(api, w["id"], raise_, 25, 5)
    body = drop(api, w["id"], raise_, 17.5, 6, b)
    api.delete(f"/sets/{sets_of(body)[0]['id']}")
    _, again = log(api, w["id"], raise_, 25, 6)
    drop(api, w["id"], raise_, 20, 7, again)
    finish(api, w["id"])
    shown = [(s["weight"], s["reps"], s["drop"]) for s in lift(api, raise_)["last_sets"]]
    assert shown == [(25, 5, False), (17.5, 6, True), (25, 6, False), (20, 7, True)]


def test_last_sets_cap_on_main_sets(api):
    curl = exercise_id(api, CURL)
    w = start(api, None)
    for n in range(1, 14):
        _, main_key = log(api, w["id"], curl, 50, n)
        drop(api, w["id"], curl, 30, 20 + n, main_key)
        drop(api, w["id"], curl, 20, 40 + n, main_key)
    finish(api, w["id"])
    shown = lift(api, curl)["last_sets"]
    # Twelve main sets, each with both of its drops: no main set without them, no stray drop.
    assert gym.LAST_SETS_MAX == 12 and len(shown) == 36
    assert [s["drop"] for s in shown] == [False, True, True] * 12
    assert [s["reps"] for s in shown if not s["drop"]] == list(range(1, 13))
    assert [s["reps"] for s in shown[:3]] == [1, 21, 41]


def test_records_ignore_drops(api, clock):
    bench, pullup = exercise_id(api, BENCH), exercise_id(api, PULLUP)
    first = start(api, None)
    _, main_key = log(api, first["id"], bench, 100, 5)  # e1rm 117
    drop(api, first["id"], bench, 80, 15, main_key)  # e1rm 120, and 15 reps at 80
    _, hang = log(api, first["id"], pullup, 0, 10)
    drop(api, first["id"], pullup, 0, 25, hang)
    assert finish(api, first["id"])["records"] == []

    clock.advance(days=2)
    second = start(api, None)
    log(api, second["id"], bench, 100, 6)  # e1rm 120: a record only because the drop is ignored
    # Ten reps at 80 is a reps record although the earlier drop did fifteen there (intended).
    _, light = log(api, second["id"], bench, 80, 10)
    body = drop(api, second["id"], bench, 70, 30, light)  # e1rm 140: never a record
    mains = {s["id"] for s in sets_of(body) if s["drop_of"] is None}
    records = {r["kind"]: r for r in body["records"]}
    assert set(records) == {"e1rm", "reps"}
    assert all(r["set_id"] in mains for r in body["records"])
    assert (records["e1rm"]["weight"], records["e1rm"]["reps"], records["e1rm"]["e1rm"]) == (
        100,
        6,
        120,
    )
    assert (records["reps"]["weight"], records["reps"]["reps"]) == (100, 6)
    # With only the lighter main set, its ten reps are the reps record.
    only = api.delete(f"/sets/{sets_of(body)[0]['id']}").json()
    assert [(r["kind"], r["weight"], r["reps"]) for r in only["records"]] == [("reps", 80, 10)]
    log(api, second["id"], bench, 100, 6)
    finish(api, second["id"])

    # All-time records: the same sets, never a drop.
    report = api.get("/reports", params={"weeks": 4}).json()
    best = {(r["exercise"]["name"], r["kind"]): r for r in report["records"]}
    assert best[(BENCH, "weight")]["weight"] == 100
    assert (best[(BENCH, "e1rm")]["reps"], best[(BENCH, "e1rm")]["e1rm"]) == (6, 120)
    assert best[(PULLUP, "reps")]["reps"] == 10
    assert lift(api, bench)["best"]["e1rm"] == 120


# --- Reports, heat map, summary ---------------------------------------------------------------


def test_reports_count_main_sets_and_give_drop_points(api, clock):
    days = day_ids(api)
    bench, pullup, row = (
        exercise_id(api, BENCH),
        exercise_id(api, PULLUP),
        exercise_id(api, "One-arm dumbbell row"),
    )
    clock.value = local(2026, 11, 10, 18, 0)
    w1 = start(api, days["Push"])
    _, top = log(api, w1["id"], bench, 185, 5)  # the day's best main set (e1rm 216)
    clock.advance(seconds=5)
    drop(api, w1["id"], bench, 155, 6, top)  # its first drop: the day's drop point
    clock.advance(seconds=5)
    drop(api, w1["id"], bench, 135, 8, top)
    clock.advance(minutes=3)
    _, back = log(api, w1["id"], bench, 135, 12)
    drop(api, w1["id"], bench, 115, 9, back)  # a drop of a set that is not the day's best
    side = add_sides(api, w1["id"], row, 35, 4, 5).json()
    side_main = next(s for s in sets_of(side) if s["reps_left"] == 4)["id"]
    dropped = add_sides(api, w1["id"], row, 25, 5, 6).json()
    side_drop = next(s for s in sets_of(dropped) if s["weight"] == 25)["id"]
    assert api.patch(f"/sets/{side_drop}", {"drop_of": side_main}).status_code == 200
    clock.advance(minutes=50)
    finish(api, w1["id"])

    clock.value = local(2026, 11, 17, 18, 0)
    w2 = start(api, days["Pull"])
    log(api, w2["id"], bench, 190, 5)  # the day's best main set has no drop of its own
    _, lighter = log(api, w2["id"], bench, 185, 3)
    drop(api, w2["id"], bench, 150, 6, lighter)
    for reps in (10, 9, 8):
        add(api, w2["id"], pullup, 0, reps)
    clock.advance(minutes=30)
    finish(api, w2["id"])

    report = api.get("/reports", params={"weeks": 2}).json()
    assert [(w["week_start"], w["sets"]) for w in report["weeks"]] == [
        ("2026-11-09", 3),
        ("2026-11-16", 5),
    ]
    # Volume still counts every rep.
    assert report["weeks"][0]["volume"] == (
        185 * 5 + 155 * 6 + 135 * 8 + 135 * 12 + 115 * 9 + 35 * 9 + 25 * 11
    )
    # Bench has 4 main sets (8 rows), pull-ups 3: main sets decide the order and the balance.
    lifts = {item["exercise"]["name"]: item for item in report["lifts"]}
    assert list(lifts) == [BENCH, PULLUP, "One-arm dumbbell row"]
    assert report["balance"]["chest"] == 4 and report["balance"]["back"] == 4

    assert [(p["date"], p["weight"], p["reps"]) for p in lifts[BENCH]["points"]] == [
        ("2026-11-10", 185, 5),
        ("2026-11-17", 190, 5),
    ]
    assert lifts[BENCH]["drop_points"] == [
        {
            "date": "2026-11-10",
            "weight": 155,
            "reps": 6,
            "reps_left": None,
            "reps_right": None,
            "from_weight": 185,
            "from_reps": 5,
        },
        # The drop came after a lighter set than the day's point: it is that day's drop point.
        {
            "date": "2026-11-17",
            "weight": 150,
            "reps": 6,
            "reps_left": None,
            "reps_right": None,
            "from_weight": 185,
            "from_reps": 3,
        },
    ]
    assert lifts[PULLUP]["drop_points"] == []
    # One side at a time: the drop keeps its sides, and `from_reps` is the main set's weaker one.
    assert lifts["One-arm dumbbell row"]["drop_points"] == [
        {
            "date": "2026-11-10",
            "weight": 25,
            "reps": 5,
            "reps_left": 5,
            "reps_right": 6,
            "from_weight": 35,
            "from_reps": 4,
        }
    ]


def test_heatmap_counts_a_main_set_and_its_drops_once(api, clock):
    bench = exercise_id(api, BENCH)
    w = start(api, None)
    _, main_key = log(api, w["id"], bench, 185, 5)
    drop(api, w["id"], bench, 155, 6, main_key)
    drop(api, w["id"], bench, 135, 8, main_key)
    finish(api, w["id"])
    data = api.get("/heatmap", params={"from": "2026-11-16", "to": "2026-11-22"}).json()
    assert data["muscle_load"]["chest"] == 1 and data["muscle_load"]["triceps"] == 0.5
    assert data["by_week"][0]["muscle_load"]["chest"] == 1


def test_summary_counts_main_sets(api, clock):
    bench = exercise_id(api, BENCH)
    done = start(api, None)
    _, main_key = log(api, done["id"], bench, 185, 5)
    drop(api, done["id"], bench, 155, 6, main_key)
    add(api, done["id"], bench, 185, 4)
    finish(api, done["id"])
    running = start(api, None)
    _, main_key = log(api, running["id"], bench, 185, 5)
    clock.advance(seconds=6)
    drop(api, running["id"], bench, 155, 6, main_key)
    dropped_at = clock()

    data = api.get("/summary").json()
    assert data["active"]["set_count"] == 1
    assert data["week"]["sets"] == 2 and data["week"]["workouts"] == 1
    # Time still sees the drop.
    assert iso(data["active"]["last_set_at"]) == dropped_at


# --- Time still sees every row ----------------------------------------------------------------


def test_last_set_and_finish_time_see_the_drop(api, clock):
    bench = exercise_id(api, BENCH)
    w = start(api, None)
    _, main_key = log(api, w["id"], bench, 185, 5)
    clock.advance(minutes=20)
    body = drop(api, w["id"], bench, 155, 6, main_key)
    dropped_at = clock()
    assert iso(body["last_set_at"]) == dropped_at
    # Still in progress half an hour later: the time counts to the drop plus the grace.
    clock.advance(minutes=30)
    assert api.get(f"/workouts/{w['id']}").json()["minutes"] == 35
    # Finished after idling: it ends at the last row (the drop) plus the margin.
    done = finish(api, w["id"])
    assert iso(done["finished_at"]) == dropped_at + gym.FINISH_MARGIN
    assert done["minutes"] == 22


def test_auto_finish_ends_at_the_drop_and_logs_main_sets(api, clock, capsys):
    bench = exercise_id(api, BENCH)
    w = start(api, None)
    _, main_key = log(api, w["id"], bench, 185, 5)
    clock.advance(minutes=20)
    drop(api, w["id"], bench, 155, 6, main_key)
    dropped_at = clock()
    # Idle is measured from the drop: four hours after the main set is not yet four after it.
    clock.advance(hours=3, minutes=50)
    assert overview(api)["active"]["id"] == w["id"]
    clock.advance(minutes=15)
    capsys.readouterr()
    data = overview(api)
    assert data["active"] is None
    assert iso(data["recent"][0]["finished_at"]) == dropped_at
    logged = [
        json.loads(line)
        for line in capsys.readouterr().out.splitlines()
        if line.startswith("{") and "gym_workout_auto_finished" in line
    ]
    assert [event["set_count"] for event in logged] == [1]


# --- Export, features, older clients ----------------------------------------------------------


def test_export_carries_drop_of(api, client, auth_headers):
    bench = exercise_id(api, BENCH)
    w = start(api, None)
    _, main_key = log(api, w["id"], bench, 185, 5)
    body = drop(api, w["id"], bench, 155, 6, main_key)
    finish(api, w["id"])
    data = client.get("/api/v1/export", headers=auth_headers).json()
    (workout,) = data["gym"]["workouts"]
    main_id = sets_of(body)[0]["id"]
    assert [(s["id"] == main_id, s["drop_of"]) for s in workout["sets"]] == [
        (True, None),
        (False, main_id),
    ]


def test_the_overview_announces_drop_sets(api):
    data = overview(api)
    assert data["api_features"] == ["drop_sets", "set_log", "set_time"] == list(gym.API_FEATURES)
    assert "api_features" not in api.get("/summary").json()


def test_an_older_client_sees_what_it_did_before(api, clock):
    """No drop field sent: every set is a set, and the old fields mean what they meant."""
    bench = exercise_id(api, BENCH)
    w = start(api, None)
    add(api, w["id"], bench, 185, 5)
    clock.advance(seconds=3)
    add(api, w["id"], bench, 155, 6)
    body = add(api, w["id"], bench, 135, 8)
    assert [s["position"] for s in sets_of(body)] == [0, 1, 2]
    assert all(s["drop_of"] is None for s in sets_of(body))
    assert body["set_count"] == 3 and body["drop_count"] == 0
    assert body["muscle_load"]["chest"] == 3
    edited = api.patch(f"/sets/{sets_of(body)[1]['id']}", {"weight": 160, "reps": 6}).json()
    assert brief(edited) == [(185, 5, False), (160, 6, False), (135, 8, False)]
    removed = api.delete(f"/sets/{sets_of(body)[0]['id']}").json()
    assert brief(removed) == [(160, 6, False), (135, 8, False)]
    done = finish(api, w["id"])
    assert done["set_count"] == 2 and done["volume"] == 160 * 6 + 135 * 8

    item = lift(api, bench)
    assert [(s["weight"], s["reps"], s["drop"]) for s in item["last_sets"]] == [
        (160, 6, False),
        (135, 8, False),
    ]
    assert item["best"]["weight"] == 160
    assert api.get("/summary").json()["week"]["sets"] == 2
    report = api.get("/reports", params={"weeks": 1}).json()
    assert report["weeks"][0]["sets"] == 2 and report["lifts"][0]["drop_points"] == []
    assert report["balance"]["chest"] == 2


# --- Drop points by the day's best first drop, and adding a drop by id --------------------------


def drop_points(api, name: str, weeks: int = 2) -> list[tuple]:
    report = api.get("/reports", params={"weeks": weeks}).json()
    found = next(item for item in report["lifts"] if item["exercise"]["name"] == name)
    return [
        (p["date"], p["weight"], p["reps"], p["from_weight"], p["from_reps"])
        for p in found["drop_points"]
    ]


def test_a_drop_after_the_last_set_is_the_days_drop_point(api, clock):
    """Three sets that fade (110 x 10, x 8, x 7), then the drop. The day's point is 110 x 10."""
    pulldown = exercise_id(api, "Lat pulldown")
    w = start(api, None)
    for reps in (10, 8):
        add(api, w["id"], pulldown, 110, reps)
        clock.advance(minutes=3)
    _, last = log(api, w["id"], pulldown, 110, 7)
    clock.advance(seconds=6)
    drop(api, w["id"], pulldown, 80, 6, last)
    finish(api, w["id"])
    report = api.get("/reports", params={"weeks": 1}).json()
    (found,) = report["lifts"]
    assert [(p["weight"], p["reps"]) for p in found["points"]] == [(110, 10)]
    assert drop_points(api, "Lat pulldown", 1) == [("2026-11-18", 80, 6, 110, 7)]


def test_drop_points_take_the_best_first_drop_of_the_day(api, clock):
    curl = exercise_id(api, CURL)
    # Two main sets, each with a drop; the second drop of a main set never counts.
    clock.value = local(2026, 11, 10, 18, 0)
    w = start(api, None)
    _, a = log(api, w["id"], curl, 60, 8)
    drop(api, w["id"], curl, 40, 6, a)  # e1rm 48
    drop(api, w["id"], curl, 40, 12, a)  # e1rm 56, but a second drop
    _, b = log(api, w["id"], curl, 55, 8)
    drop(api, w["id"], curl, 45, 5, b)  # e1rm 53: the day's best first drop
    finish(api, w["id"])
    # The same estimate (40 x 15 and 50 x 6 are both 60): the heavier one.
    clock.value = local(2026, 11, 11, 18, 0)
    w = start(api, None)
    _, a = log(api, w["id"], curl, 60, 8)
    drop(api, w["id"], curl, 40, 15, a)
    _, b = log(api, w["id"], curl, 60, 7)
    drop(api, w["id"], curl, 50, 6, b)
    finish(api, w["id"])
    # The same drop twice, across two workouts of one day: the earlier one.
    clock.value = local(2026, 11, 12, 18, 0)
    for reps in (8, 7):
        w = start(api, None)
        _, a = log(api, w["id"], curl, 60, reps)
        drop(api, w["id"], curl, 40, 6, a)
        finish(api, w["id"])
        clock.advance(hours=1)
    # A day without a drop has no drop point.
    clock.value = local(2026, 11, 13, 18, 0)
    w = start(api, None)
    add(api, w["id"], curl, 60, 8)
    finish(api, w["id"])

    assert drop_points(api, CURL, 1) == [
        ("2026-11-10", 45, 5, 55, 8),
        ("2026-11-11", 50, 6, 60, 7),
        ("2026-11-12", 40, 6, 60, 8),
    ]


def test_a_new_set_can_name_its_main_set_by_id(api, clock):
    raise_, bench = exercise_id(api, RAISE), exercise_id(api, BENCH)
    earlier = start(api, None)
    elsewhere = sets_of(add(api, earlier["id"], raise_, 25, 6))[0]["id"]
    finish(api, earlier["id"])
    clock.advance(days=1)

    w = start(api, None)
    _, a_key = log(api, w["id"], raise_, 25, 7)
    body, _ = log(api, w["id"], raise_, 25, 6)
    a, b = (s["id"] for s in sets_of(body))
    body, _ = log(api, w["id"], raise_, 20, 7, drop_of=b)
    assert brief(body) == [(25, 7, False), (25, 6, False), (20, 7, True)]
    assert sets_of(body)[2]["drop_of"] == b and body["drop_count"] == 1
    # The id as a phone might send it back, in capitals.
    body, _ = log(api, w["id"], raise_, 15, 5, drop_of=b.upper())
    assert next(s for s in sets_of(body) if s["weight"] == 15)["drop_of"] == b

    # The key wins when both are sent, even when only the id names a usable main set.
    body, _ = log(api, w["id"], raise_, 19, 5, drop_of_key=a_key, drop_of=b)
    assert next(s for s in sets_of(body) if s["weight"] == 19)["drop_of"] == a
    body, _ = log(api, w["id"], raise_, 18, 5, drop_of_key=f"test-{uuid.uuid4()}", drop_of=b)
    assert next(s for s in sets_of(body) if s["weight"] == 18)["drop_of"] is None

    drop_id = next(s for s in sets_of(body) if s["weight"] == 20)["id"]
    bench_id = sets_of(add(api, w["id"], bench, 185, 5))[-1]["id"]
    count = body["set_count"] + 1
    for weight, parent in (
        (14, str(uuid.uuid4())),  # no such set
        (13, drop_id),  # the parent is itself a drop
        (12, bench_id),  # another lift
        (11, elsewhere),  # a set of another workout
        (10, "not-an-id"),
        (9, ""),
        (8, None),
    ):
        body, _ = log(api, w["id"], raise_, weight, 5, drop_of=parent)
        count += 1
        assert next(s for s in sets_of(body) if s["weight"] == weight)["drop_of"] is None, parent
        assert body["set_count"] == count
