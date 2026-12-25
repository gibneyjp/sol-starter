"""The Sol app's Gym contract, recorded from the real API.

Runs one full session against the Habit API in-process (SQLite) and records the *shape* of every
answer (keys and value kinds, see ``shape``) in ``tests/sol-app/gym-contract.json``. The app's
preview fake (``tests/sol-app/preview/gym-fake.js``) is checked against the same file by
``tests/sol-app/gym-contract.test.mjs``, so the fake can't drift from the backend unnoticed.

``gym_summary`` is ``GET /gym/summary``: no command of its own; the integration's dashboard
returns it as ``data.gym`` (null when the API lacks it or the read fails).

The WebSocket commands forward these bodies unchanged (``api_client.py``), except
``gym_workout_delete`` (``{deleted: true}``), the 409s (error code ``gym_workout_active``, the
workout id as the message) and ``gym``, which gains ``features`` (the API's ``api_features`` the
integration can forward, ``websocket.py`` ``_gym_features``); those are recorded as the
integration sends them.

An object keyed by ids (the set log's ``exercises`` and ``bests``) is recorded as one key,
``"<id>"``, holding the union of its values' shapes, so the record doesn't depend on which ids a
run made; ``tests/sol-app/gym-contract.test.mjs`` folds them the same way.

After a deliberate contract change: ``UPDATE_GYM_CONTRACT=1 pytest tests/test_gym_contract.py``.
"""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app.factory import create_app

BASE = "/api/v1/gym"
CONTRACT = Path(__file__).resolve().parents[3] / "tests" / "sol-app" / "gym-contract.json"
NY = ZoneInfo("America/New_York")
# homeassistant/custom_components/sol_habits/websocket.py GYM_FEATURES (tests/test-sol-habits.sh
# checks that value); the app reads `features`, never `api_features`.
INTEGRATION_FEATURES = ("drop_sets", "set_log", "set_time")

UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DATETIME = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$")
ID_KEY = "<id>"


def kind(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, int | float):
        return "number"
    if isinstance(value, str):
        if UUID.match(value):
            return "uuid"
        if DATE.match(value):
            return "date"
        if DATETIME.match(value):
            return "datetime"
        return "str"
    if isinstance(value, list):
        return "list"
    return "obj"


def merge(a: dict | None, b: dict | None) -> dict:
    """Two shapes as one: the union of kinds, keys (a key one side lacks is "absent") and items."""
    if a is None:
        return b or {"t": []}
    if b is None:
        return a
    out: dict[str, Any] = {"t": sorted(set(a["t"]) | set(b["t"]))}
    if "k" in a or "k" in b:
        ka, kb = a.get("k"), b.get("k")
        keys: dict[str, Any] = {}
        for name in set(ka or {}) | set(kb or {}):
            x = (ka or {}).get(name) if ka is not None else None
            y = (kb or {}).get(name) if kb is not None else None
            if ka is not None and name not in ka:
                x = {"t": ["absent"]}
            if kb is not None and name not in kb:
                y = {"t": ["absent"]}
            keys[name] = merge(x, y)
        out["k"] = keys
    if "e" in a or "e" in b:
        out["e"] = merge(a.get("e"), b.get("e"))
    return out


def shape(value: Any) -> dict:
    t = kind(value)
    out: dict[str, Any] = {"t": [t]}
    if t == "obj":
        keys: dict[str, Any] = {}
        for name, item in value.items():
            if UUID.match(name):
                keys[ID_KEY] = merge(keys.get(ID_KEY), shape(item))
            else:
                keys[name] = shape(item)
        out["k"] = keys
    elif t == "list":
        element = None
        for item in value:
            element = merge(element, shape(item))
        if element is not None:
            out["e"] = element
    return out


def local(*args: int) -> datetime:
    return datetime(*args, tzinfo=NY).astimezone(UTC)


class Clock:
    def __init__(self) -> None:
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


def test_gym_contract_matches_the_recorded_shapes(client, auth_headers, clock):
    record: dict[str, Any] = {}

    def call(name: str | None, method: str, path: str, body: dict | None = None, **kw) -> Any:
        response = client.request(method, BASE + path, headers=auth_headers, json=body, **kw)
        assert response.status_code < 300, (name, response.status_code, response.text)
        data = response.json() if response.content else None
        if name == "gym":
            announced = data.get("api_features", [])
            data = {**data, "features": [f for f in announced if f in INTEGRATION_FEATURES]}
        if name:
            record[name] = merge(record.get(name), shape(data))
        return data

    def key() -> str:
        return f"app-gym-{uuid.uuid4()}"

    empty = call("gym", "GET", "")
    assert call("gym_set_log", "GET", "/set-log") == {"workouts": [], "exercises": {}, "bests": {}}
    call("gym_summary", "GET", "/summary")
    days = {d["name"]: d["id"] for d in empty["day_types"]}
    catalog = call("gym_exercises", "GET", "/exercises")
    call("gym_exercises", "GET", "/exercises", params={"area": "chest", "q": "press"})
    by_name = {e["name"]: e["id"] for e in catalog}
    bench, curl = by_name["Barbell bench press"], by_name["Barbell curl"]
    pullup = by_name["Pull-up"]
    custom = call(
        "gym_exercise_save",
        "POST",
        "/exercises",
        {
            "name": "Cable Y raise",
            "primary": ["chest", "front_delts"],
            "secondary": ["triceps"],
            "equipment": "barbell",
        },
    )
    call(
        "gym_exercise_save",
        "POST",
        "/exercises",
        {"id": custom["id"], "name": "Cable Y raise", "primary": ["front_delts"], "secondary": []},
    )

    # A first workout, logged, edited, noted and finished.
    w = call(
        "gym_workout_start",
        "POST",
        "/workouts",
        {"day_type_id": days["Push"], "idempotency_key": key()},
    )
    sets = []
    for exercise, weight, reps in (
        (bench, 185, 5),
        (bench, 187.5, 4),
        (custom["id"], 22.5, 10),
        (pullup, 0, 8),
    ):
        w = call(
            "gym_set_add",
            "POST",
            f"/workouts/{w['id']}/sets",
            {"exercise_id": exercise, "weight": weight, "reps": reps, "idempotency_key": key()},
        )
        sets.append(w["exercises"][-1]["sets"][-1]["id"])
    call("gym_set_update", "PATCH", f"/sets/{sets[1]}", {"weight": 190, "reps": 3})
    # One arm or one leg at a time : one set with both sides; editing keeps them.
    side = call(
        "gym_set_add",
        "POST",
        f"/workouts/{w['id']}/sets",
        {
            "exercise_id": curl,
            "weight": 30,
            "reps_left": 10,
            "reps_right": 9,
            "idempotency_key": key(),
        },
    )
    call(
        "gym_set_update",
        "PATCH",
        f"/sets/{side['exercises'][-1]['sets'][-1]['id']}",
        {"reps_left": 10, "reps_right": 10},
    )
    # Drop sets: a drop names its main set by that set's key. A double drop is two drops of the
    # same main set; an edit names the main set by id, or null for an ordinary set.
    main_key, curl_key = key(), key()
    for exercise, weight, reps, own_key, drop_of_key in (
        (bench, 195, 5, main_key, None),
        (bench, 155, 6, key(), main_key),
        (bench, 135, 8, key(), main_key),
        (curl, 60, 8, curl_key, None),
        (curl, 40, 6, key(), curl_key),
    ):
        body = {"exercise_id": exercise, "weight": weight, "reps": reps, "idempotency_key": own_key}
        if drop_of_key:
            body["drop_of_key"] = drop_of_key
        dropped = call("gym_set_add", "POST", f"/workouts/{w['id']}/sets", body)
    bench_sets = next(g["sets"] for g in dropped["exercises"] if g["exercise"]["id"] == bench)
    assert [s["drop_of"] is not None for s in bench_sets[-3:]] == [False, True, True]
    assert dropped["drop_count"] == 3
    last_drop, its_main = bench_sets[-1]["id"], bench_sets[-1]["drop_of"]
    call("gym_set_update", "PATCH", f"/sets/{last_drop}", {"drop_of": None})
    call("gym_set_update", "PATCH", f"/sets/{last_drop}", {"drop_of": its_main})
    call("gym_set_delete", "DELETE", f"/sets/{sets[0]}")
    call("gym", "GET", "")
    call("gym_workout_update", "PATCH", f"/workouts/{w['id']}", {"note": "Felt strong"})
    clock.advance(minutes=50)
    call("gym_workout_update", "PATCH", f"/workouts/{w['id']}", {"finish": True})
    first = w["id"]

    # A second, heavier one the next day (records), and a custom one.
    clock.advance(days=1)
    w = call(
        "gym_workout_start",
        "POST",
        "/workouts",
        {"day_type_id": days["Pull"], "idempotency_key": key()},
    )
    for exercise, weight, reps in ((bench, 200, 5), (curl, 65, 10), (pullup, 0, 10)):
        w = call(
            "gym_set_add",
            "POST",
            f"/workouts/{w['id']}/sets",
            {"exercise_id": exercise, "weight": weight, "reps": reps, "idempotency_key": key()},
        )
    clock.advance(minutes=40)
    call("gym_workout_update", "PATCH", f"/workouts/{w['id']}", {"finish": True})
    call("gym_workout", "GET", f"/workouts/{w['id']}")
    clock.advance(days=1)
    w = call(
        "gym_workout_start",
        "POST",
        "/workouts",
        {"day_type_id": None, "name": "Custom workout", "idempotency_key": key()},
    )
    call("gym_workout_update", "PATCH", f"/workouts/{w['id']}", {"day_type_id": days["Legs"]})
    call("gym_summary", "GET", "/summary")
    call("gym_workout_update", "PATCH", f"/workouts/{w['id']}", {"day_type_id": None})

    # One in progress: a second start and a reopen are refused with the active id.
    conflict = client.post(
        BASE + "/workouts",
        headers=auth_headers,
        json={"day_type_id": None, "idempotency_key": key()},
    )
    assert conflict.status_code == 409 and conflict.json()["active_workout_id"] == w["id"]
    reopen = client.patch(f"{BASE}/workouts/{first}", headers=auth_headers, json={"reopen": True})
    assert reopen.status_code == 409 and reopen.json()["active_workout_id"] == w["id"]
    # What the integration sends for both (websocket.py _send_gym_error).
    record["error:gym_workout_active"] = shape({"code": "gym_workout_active", "message": w["id"]})
    call("gym", "GET", "")
    call("gym_summary", "GET", "/summary")
    call(
        "gym_set_add",
        "POST",
        f"/workouts/{w['id']}/sets",
        {"exercise_id": curl, "weight": 50, "reps": 8, "idempotency_key": key()},
    )
    call("gym_summary", "GET", "/summary")
    call(None, "DELETE", f"/workouts/{w['id']}")
    record["gym_workout_delete"] = shape({"deleted": True})

    # Reopened and finished again; then the reads.
    call("gym_workout_update", "PATCH", f"/workouts/{first}", {"reopen": True})
    call("gym_workout_update", "PATCH", f"/workouts/{first}", {"finish": True})
    call("gym_history", "GET", "/workouts", params={"limit": 10})
    call("gym_heatmap", "GET", "/heatmap", params={"from": "2026-11-12", "to": "2026-11-20"})
    call("gym_heatmap", "GET", "/heatmap")
    call("gym_reports", "GET", "/reports", params={"weeks": 12})
    log = call("gym_set_log", "GET", "/set-log")
    assert any(s["drop_of"] for w in log["workouts"] for s in w["sets"])
    assert any(w["records"] for w in log["workouts"])
    call("gym_set_log", "GET", "/set-log", params={"from": "2026-11-19", "to": "2026-11-30"})
    overview = call("gym", "GET", "")
    call("gym_exercises", "GET", "/exercises")
    call("gym_summary", "GET", "/summary")

    # Archive a catalog lift and a custom one, list with archived ones, restore one.
    call("gym_exercise_archive", "POST", f"/exercises/{curl}/archive", {"archived": True})
    call("gym_exercise_archive", "POST", f"/exercises/{custom['id']}/archive", {"archived": True})
    call("gym_exercises", "GET", "/exercises", params={"include_archived": "true"})
    archived = call("gym_set_log", "GET", "/set-log")["exercises"]
    assert archived[custom["id"]]["archived"] is True
    call("gym_exercise_archive", "POST", f"/exercises/{curl}/archive", {"archived": False})

    # Left in progress with no sets past the idle limit: removed on the next read.
    stale = call(
        "gym_workout_start", "POST", "/workouts", {"day_type_id": None, "idempotency_key": key()}
    )
    clock.advance(hours=5)
    assert call("gym", "GET", "")["active"] is None
    assert client.get(f"{BASE}/workouts/{stale['id']}", headers=auth_headers).status_code == 404

    # Edit days: whole DayType objects sent back, one renamed, one removed, one added.
    sent = [dict(d) for d in overview["day_types"][:-1]]
    sent[0]["name"] = "Push day"
    sent.append({"name": "Core", "in_rotation": False, "focus": [{"area": "core", "exercises": 2}]})
    saved = call("gym_day_types_save", "PUT", "/day-types", {"day_types": sent})
    assert [d["name"] for d in saved][-1] == "Core"

    # The set log with what the session above leaves out of it: custom workouts (no day type)
    # and one-side sets as a record and as a best. Only the set log is recorded here.
    row = by_name["One-arm dumbbell row"]
    for weight, left, right in ((50, 8, 10), (60, 9, 8)):
        clock.advance(days=1)
        w = call(None, "POST", "/workouts", {"day_type_id": None, "idempotency_key": key()})
        side_set = {"exercise_id": row, "weight": weight, "reps_left": left, "reps_right": right}
        call(None, "POST", f"/workouts/{w['id']}/sets", {**side_set, "idempotency_key": key()})
        call(None, "PATCH", f"/workouts/{w['id']}", {"finish": True})
    log = call("gym_set_log", "GET", "/set-log")
    assert log["workouts"][0]["day_type_id"] is None
    assert log["workouts"][0]["records"][0]["reps_left"] == 9
    assert log["bests"][row]["heaviest"]["reps_right"] == 8

    actual = {name: record[name] for name in sorted(record)}
    if os.environ.get("UPDATE_GYM_CONTRACT"):
        CONTRACT.write_text(json.dumps(actual, indent=1, sort_keys=True) + "\n", newline="\n")
    expected = json.loads(CONTRACT.read_text())
    assert actual == expected, (
        "The Gym API's answers changed shape. If that is deliberate, run with "
        "UPDATE_GYM_CONTRACT=1, then make tests/sol-app/preview/gym-fake.js and the app agree."
    )
