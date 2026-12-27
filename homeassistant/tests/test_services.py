"""The services automations call, and the travel sensor they read."""

from __future__ import annotations

import types

import pytest
import voluptuous as vol
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from sol_habits import CONFIG_SCHEMA, _register_services
from sol_habits.api_client import SolHabitsApiError
from sol_habits.binary_sensor import SolTravelModeSensor

ROUTINE = {"id": "r1", "name": "Wake up", "steps": [{"id": "s1", "name": "Drink water"}]}


@pytest.fixture
def services(hass):
    _register_services(hass)
    return hass


# --- Who may call -----------------------------------------------------------------------------


async def test_an_automation_or_an_administrator_may_call(services, client):
    client.answers["school_check"] = {"configured": True, "reminders": [{"task_id": 1}]}
    services.users["admin"] = types.SimpleNamespace(is_admin=True)
    for user_id in (None, "admin"):
        assert (await services.call("school_check", user_id=user_id))["reminders"] == [{"task_id": 1}]


async def test_anyone_else_is_refused_before_the_api_is_called(services, client):
    services.users["guest"] = types.SimpleNamespace(is_admin=False)
    for user_id in ("guest", "unknown"):
        with pytest.raises(Unauthorized):
            await services.call("school_check", user_id=user_id)
    assert client.calls == []


# --- Routines ---------------------------------------------------------------------------------


async def test_advance_marks_the_first_step_that_is_still_open(services, client):
    client.answers["routines"] = [ROUTINE]
    client.answers["routine_day"] = {
        "routines": [
            {
                "routine_id": "r1",
                "status": "in_progress",
                "steps": [
                    {"step_id": "s1", "name": "Drink water", "done": True},
                    {"step_id": "s2", "name": "Make the bed", "done": False, "skipped": True},
                    {"step_id": "s3", "name": "Get dressed", "done": False},
                ],
            }
        ]
    }
    client.answers["routine_action"] = {"status": "completed"}
    result = await services.call("advance_routine", {"routine": "wake up", "action": "done"})
    assert result == {"step": "Get dressed", "action": "done", "status": "completed"}
    assert client.calls[-1][2]["step_id"] == "s3"


async def test_an_unknown_routine_is_a_clear_error(services, client):
    client.answers["routines"] = [ROUTINE]
    with pytest.raises(HomeAssistantError, match="No active Sol routine named 'Evening'"):
        await services.call("start_routine", {"routine": "Evening"})


# --- Alarm and deep work ----------------------------------------------------------------------


@pytest.mark.parametrize(("action", "refreshes"), [("set", 1), ("cleared", 1), ("kept", 0)])
async def test_the_wake_sensor_refreshes_only_when_the_alarm_moved(services, client, action, refreshes):
    client.answers["wake_from_calendar"] = {"action": action}
    events = [{"title": "Exam", "start": "2026-12-10T09:00:00-05:00"}, {"title": "No start"}]
    await services.call("wake_from_calendar", {"wake_date": "2026-12-10", "events": events})
    assert client.calls[-1][1] == ("2026-12-10", events[:1], 60)
    assert len(services.signals) == refreshes


async def test_stopping_deep_work_says_whether_it_counted(services, client):
    client.answers["deep_work_stop"] = {
        "changed": True,
        "session": {"minutes": 10},
        "minimum_session_minutes": 15,
    }
    result = await services.call("stop_deep_work")
    assert (result["changed"], result["minutes"], result["counts"]) == (True, 10, False)


# --- Configuration ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        "https://127.0.0.1:3005/api/v1",
        "http://192.0.2.10:3005/api/v1",
        "http://user:pass@127.0.0.1:3005/api/v1",
        "http://127.0.0.1:3005/",
    ],
)
def test_the_api_must_be_on_this_computer(url):
    with pytest.raises(vol.Invalid):
        CONFIG_SCHEMA({"sol_habits": {"api_url": url, "api_token": "t"}})


# --- The travel sensor ------------------------------------------------------------------------

TRAVELLING = {"active": True, "start_day": "2026-12-18", "habit_ids": ["a"]}


async def test_travel_mode_survives_an_unreachable_api(client, hass):
    client.answers["travel"] = TRAVELLING
    sensor = SolTravelModeSensor(client)
    sensor.hass = hass
    assert sensor.available is False
    await sensor.async_update()
    await sensor.async_added_to_hass()
    client.answers["travel"] = SolHabitsApiError(503, "down")
    await sensor.async_update()
    assert (sensor.available, sensor._attr_is_on) == (True, True)
    assert sensor.extra_state_attributes["stale"] is True

    client.answers["travel"] = {"active": False, "start_day": None, "habit_ids": []}
    [refresh] = hass.listeners["sol_habits_travel_updated"]
    await refresh()
    assert (sensor._attr_is_on, sensor.writes) == (False, 1)


async def test_travel_mode_survives_a_restart_while_the_api_is_down(client, hass):
    client.answers["travel"] = SolHabitsApiError(503, "down")
    restored, unknown = SolTravelModeSensor(client), SolTravelModeSensor(client)
    restored.last_state = types.SimpleNamespace(
        state="on", attributes={"start_day": "2026-12-18", "habit_ids": ["a"]}
    )
    for sensor in (restored, unknown):
        sensor.hass = hass
        await sensor.async_update()
        await sensor.async_added_to_hass()
    assert (restored.available, restored._attr_is_on) == (True, True)
    # Never known is unavailable, which is not the same as off.
    assert unknown.available is False
