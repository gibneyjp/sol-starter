"""The commands the app sends through Home Assistant's WebSocket connection."""

from __future__ import annotations

import asyncio

import pytest
import voluptuous as vol
from sol_habits import websocket
from sol_habits.api_client import SolHabitsApiError

WORKOUT = "55555555-5555-4555-8555-555555555555"
SET = "66666666-6666-4666-8666-666666666666"


def test_every_command_is_for_administrators_only(hass):
    websocket.async_register_commands(hass)
    assert hass.commands
    assert [c.__name__ for c in hass.commands if not getattr(c, "admin_only", False)] == []


def test_every_command_is_registered_once(hass):
    websocket.async_register_commands(hass)
    defined = {name for name in vars(websocket) if name.startswith("websocket_") and name != "websocket_api"}
    assert sorted(command.__name__ for command in hass.commands) == sorted(defined)


async def test_an_api_error_reaches_the_app_as_an_error(send, client, connection):
    client.answers["travel"] = SolHabitsApiError(503, "Habit service is temporarily unavailable")
    await send("travel")
    assert connection.errors == [("sol_habits_api_error", "Habit service is temporarily unavailable")]


# --- Duplicate protection for creates ---------------------------------------------------------


async def test_a_retry_shares_the_first_call():
    calls = []

    async def create():
        calls.append(1)
        await asyncio.sleep(0)
        return {"id": len(calls)}

    first, second = await asyncio.gather(
        websocket._run_once("task", "shared-key-1", create),
        websocket._run_once("task", "shared-key-1", create),
    )
    assert first == second == {"id": 1}
    assert await websocket._run_once("task", "shared-key-1", create) == {"id": 1}
    # Another scope is independent, and no key means no protection.
    await websocket._run_once("voice", "shared-key-1", create)
    await websocket._run_once("task", None, create)
    assert len(calls) == 3


async def test_a_failed_create_can_be_tried_again():
    calls = []

    async def create():
        calls.append(1)
        raise RuntimeError("down")

    for _ in range(2):
        with pytest.raises(RuntimeError):
            await websocket._run_once("task", "failing-key-1", create)
    assert len(calls) == 2


# --- Gym --------------------------------------------------------------------------------------


async def test_a_workout_in_progress_is_its_own_error(send, client, connection):
    """The app opens the running workout from the id, so it is not a plain message."""
    client.answers["gym_workout_start"] = SolHabitsApiError(
        409, "a workout is already in progress", {"active_workout_id": WORKOUT}
    )
    await send("gym_workout_start", day_type_id=None, idempotency_key="gym-start-1")
    assert connection.errors == [("gym_workout_active", WORKOUT)]


@pytest.mark.parametrize(
    ("announced", "offered"),
    [
        (["drop_sets", "something_newer"], ["drop_sets"]),
        (["drop_sets", "set_log"], ["drop_sets", "set_log"]),
        (None, []),
        ("drop_sets", []),
    ],
)
async def test_only_features_both_sides_know_are_offered(send, client, announced, offered):
    client.answers["gym"] = {"day_types": [], "api_features": announced}
    assert (await send("gym"))["features"] == offered


async def test_a_drop_set_names_its_main_set(send, client):
    entry = {
        "workout_id": WORKOUT,
        "exercise_id": SET,
        "weight": 20.0,
        "reps": 7,
        "idempotency_key": "gym-set-drop-1",
    }
    await send("gym_set_add", **entry)
    assert "drop_of" not in client.calls[-1][1][1]
    await send("gym_set_add", **entry, drop_of_key="gym-set-main-1")
    assert client.calls[-1][1][1]["drop_of_key"] == "gym-set-main-1"


async def test_null_makes_a_drop_set_ordinary_again(send, client):
    await send("gym_set_update", set_id=SET, weight=20.0)
    assert client.calls[-1][1] == (SET, {"weight": 20.0})
    await send("gym_set_update", set_id=SET, drop_of=None)
    assert client.calls[-1][1] == (SET, {"drop_of": None})


# --- Backdating -------------------------------------------------------------------------------


@pytest.mark.parametrize("value", ["2026-12-10T08:00:00-05:00", "2026-12-10T13:00:00Z"])
def test_a_time_with_an_offset_is_accepted(value):
    assert vol.Schema(websocket.OCCURRED_AT)(value) == value


@pytest.mark.parametrize("value", ["2026-12-10T08:00:00", "08:00", "not a time at all here", 5])
def test_a_time_without_an_offset_is_refused(value):
    with pytest.raises(vol.Invalid):
        vol.Schema(websocket.OCCURRED_AT)(value)


# --- The dashboard's "unchanged" answer -------------------------------------------------------


@pytest.fixture
def dashboard(client):
    answer = {
        "today": [],
        "habit_day": {"day": "2026-12-10", "api_features": ["backdate", "something_newer"]},
        "deep_work": {"minutes": 0},
    }

    async def read(*, day=None, lean=False):
        return {key: (dict(v) if isinstance(v, dict) else list(v)) for key, v in answer.items()}

    client.dashboard = read
    return answer


async def test_the_same_day_is_answered_unchanged(send, dashboard):
    first = await send("dashboard", lean=True)
    assert first["habit_day"]["features"] == ["backdate"]
    again = await send("dashboard", lean=True, known=first["version"])
    assert again == {"unchanged": True, "version": first["version"]}


async def test_only_deep_work_moving_sends_only_deep_work(send, dashboard):
    first = await send("dashboard", lean=True)
    dashboard["deep_work"] = {"minutes": 7}
    moved = await send("dashboard", lean=True, known=first["version"])
    assert set(moved) == {"unchanged", "version", "deep_work"}
    assert moved["deep_work"]["minutes"] == 7


async def test_a_changed_day_is_sent_whole(send, dashboard):
    first = await send("dashboard", lean=True)
    dashboard["today"] = [{"habit": {"id": "h"}}]
    changed = await send("dashboard", lean=True, known=first["version"])
    assert "unchanged" not in changed
    assert changed["today"]


async def test_a_version_never_matches_a_different_question(send, dashboard):
    first = await send("dashboard", lean=True)
    other_day = await send("dashboard", lean=True, day="2026-12-09", known=first["version"])
    assert "unchanged" not in other_day


# --- Travel mode ------------------------------------------------------------------------------


async def test_changing_travel_mode_refreshes_both_sensors(send, client, hass):
    await send("travel")
    assert hass.signals == []
    await send("travel_set", habit_ids=[SET])
    await send("travel_clear")
    assert [name for name, *_ in client.calls] == ["travel", "travel_set", "travel_clear"]
    assert hass.signals == ["sol_habits_travel_updated", "sol_habits_wake_updated"] * 2


async def test_a_refused_travel_change_refreshes_nothing(send, client, hass, connection):
    client.answers["travel_set"] = SolHabitsApiError(422, "not your habit")
    await send("travel_set", habit_ids=[SET])
    assert connection.errors == [("sol_habits_api_error", "not your habit")]
    assert hass.signals == []
