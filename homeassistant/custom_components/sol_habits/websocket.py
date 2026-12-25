"""Authenticated Home Assistant WebSocket commands for Sol Habits."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from datetime import date, datetime
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant
from homeassistant.helpers.dispatcher import async_dispatcher_send

from .api_client import SolHabitsApiError, SolHabitsClient, answer_version
from .const import (
    DOMAIN,
    SIGNAL_DEEP_WORK_UPDATED,
    SIGNAL_TRAVEL_UPDATED,
    SIGNAL_WAKE_UPDATED,
)

HABIT_ID = vol.All(str, vol.Length(min=36, max=36))
OCCURRENCE_ID = vol.All(str, vol.Length(min=36, max=36))
HABIT_DAY = vol.All(
    str,
    vol.Length(min=10, max=10),
    lambda value: date.fromisoformat(value).isoformat(),
)
# Home Assistant closes the whole WebSocket connection for any message over 4 MiB, so a note is
# capped below that: 2.8 MB of audio is about 3.73 million base64 characters.
AUDIO_BASE64 = vol.All(str, vol.Length(min=1, max=3_800_000))
AUDIO_CONTENT_TYPE = vol.All(str, vol.Length(min=5, max=100))
ROUTINE_ID = vol.All(str, vol.Length(min=36, max=36))
WAKE_TIME = vol.Any(
    None,
    vol.All(str, vol.Match(r"^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$")),
)



def _aware_datetime(value: str) -> str:
    """An ISO datetime with a UTC offset, passed on unchanged."""
    if datetime.fromisoformat(value).tzinfo is None:
        raise vol.Invalid("needs a UTC offset")
    return value


OCCURRED_AT = vol.All(str, vol.Length(min=19, max=40), _aware_datetime)
# What the habit commands can forward beyond the first habit contract. The app offers a feature
# only when the Habit API announces it (`habit_day.api_features`) and it is listed here, as for
# the gym (GYM_FEATURES): "backdate" is `occurred_at` on `sol_habits/action`,
# "travel" is the `sol_habits/travel` commands.
HABIT_FEATURES = ("backdate", "travel")


def _habit_features(habit_day: Any) -> list[str]:
    """The API's habit `api_features` this integration supports; none from an older API."""
    announced = habit_day.get("api_features") if isinstance(habit_day, dict) else None
    if not isinstance(announced, list):
        return []
    return [feature for feature in announced if feature in HABIT_FEATURES]


def _client(hass: HomeAssistant) -> SolHabitsClient:
    return hass.data[DOMAIN]


# Duplicate protection for creates the Habit API can't deduplicate itself (voice captures and
# Vikunja tasks). The app sends one key per recording or task draft and reuses it on Retry. A
# repeat while the first call is still running waits for it; a repeat within the window gets
# the same result. Failures are forgotten so a real retry goes through. Kept in memory only,
# so it lasts until Home Assistant restarts.
IDEMPOTENCY_KEY = vol.All(str, vol.Length(min=8, max=200))
_ONCE_TTL_SECONDS = 15 * 60
_once: dict[str, tuple[float, asyncio.Future]] = {}


async def _run_once(scope: str, key: str | None, call: Callable[[], Awaitable[Any]]) -> Any:
    if not key:
        return await call()
    now = time.monotonic()
    for stale in [k for k, (at, _) in _once.items() if now - at > _ONCE_TTL_SECONDS]:
        del _once[stale]
    slot = f"{scope}:{key}"
    if slot in _once:
        return await asyncio.shield(_once[slot][1])
    future: asyncio.Future = asyncio.get_running_loop().create_future()
    _once[slot] = (now, future)
    try:
        result = await call()
    except BaseException as err:
        _once.pop(slot, None)
        future.set_exception(err)
        future.exception()  # mark retrieved; waiters re-raise it themselves
        raise
    future.set_result(result)
    return result


def _send_error(
    connection: websocket_api.ActiveConnection,
    message_id: int,
    err: SolHabitsApiError,
) -> None:
    connection.send_error(message_id, "sol_habits_api_error", err.detail)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/dashboard",
        vol.Optional("day"): HABIT_DAY,
        vol.Optional("lean"): bool,
        vol.Optional("known"): vol.All(str, vol.Length(min=1, max=80)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_dashboard(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return the bounded Sol Habits dashboard payload.

    `habit_day.features` says what the Habit API and this integration can both do
    (`_habit_features`); the API's own list is not passed on.

    A message with neither `lean` nor `known` gets the whole answer without a version. `lean`
    asks for the smaller answer (`SolHabitsClient.dashboard`) and a `version`. `known` is the version the app already holds: when the new answer has the same
    one, only `{"unchanged": true, "version": ...}` goes back. Deep work has its own half of the
    version (a running session's minutes change every minute), so a day that is otherwise
    unchanged is answered with `unchanged` and the new `deep_work` alone.
    """
    try:
        lean = bool(msg.get("lean"))
        result = await _client(hass).dashboard(day=msg.get("day"), lean=lean)
        habit_day = result.get("habit_day") if isinstance(result, dict) else None
        if isinstance(habit_day, dict):
            day = {k: v for k, v in habit_day.items() if k != "api_features"}
            result = {**result, "habit_day": {**day, "features": _habit_features(habit_day)}}
        if lean or msg.get("known"):
            deep_work = result.get("deep_work")
            rest = {k: v for k, v in result.items() if k != "deep_work"}
            shape = {"lean": lean, "day": msg.get("day")}
            main = answer_version([shape, rest])
            version = f"{main}.{answer_version(deep_work)}"
            known = msg.get("known") or ""
            if known == version:
                result = {"unchanged": True, "version": version}
            elif known.partition(".")[0] == main:
                result = {"unchanged": True, "version": version, "deep_work": deep_work}
            else:
                result = {**result, "version": version}
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/create",
        vol.Required("habit"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_create(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Create one habit."""
    try:
        connection.send_result(msg["id"], await _client(hass).create_habit(msg["habit"]))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/update",
        vol.Required("habit_id"): HABIT_ID,
        vol.Required("changes"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_update(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Update one habit."""
    try:
        result = await _client(hass).update_habit(msg["habit_id"], msg["changes"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/delete",
        vol.Required("habit_id"): HABIT_ID,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_delete(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Permanently delete one habit."""
    try:
        await _client(hass).delete_habit(msg["habit_id"])
        connection.send_result(msg["id"], {"deleted": True})
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/action",
        vol.Required("habit_id"): HABIT_ID,
        vol.Required("occurrence_id"): OCCURRENCE_ID,
        vol.Required("action"): vol.In(["complete", "minimum", "skip", "snooze"]),
        vol.Required("idempotency_key"): vol.All(str, vol.Length(min=8, max=200)),
        vol.Optional("minutes", default=30): vol.All(int, vol.Range(min=5, max=1440)),
        vol.Optional("reason"): vol.Any(None, vol.All(str, vol.Length(max=500))),
        # "backdate" (HABIT_FEATURES): when it was really done, inside that habit day.
        vol.Optional("occurred_at"): OCCURRED_AT,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_action(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Apply one idempotent occurrence action."""
    try:
        result = await _client(hass).act(
            msg["habit_id"],
            msg["occurrence_id"],
            msg["action"],
            idempotency_key=msg["idempotency_key"],
            minutes=msg["minutes"],
            reason=msg.get("reason"),
            occurred_at=msg.get("occurred_at"),
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/capture_text",
        vol.Required("text"): vol.All(str, vol.Length(min=1, max=4000)),
        vol.Optional("captured_at"): vol.All(str, vol.Length(min=20, max=40)),
        vol.Optional("idempotency_key"): IDEMPOTENCY_KEY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_capture_text(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Queue a typed message (the Sol app's chat) for the PC to route."""
    payload: dict[str, Any] = {"text": msg["text"]}
    if msg.get("captured_at"):
        payload["captured_at"] = msg["captured_at"]
    # The Habit API also deduplicates by this key, so a resend after a restart stays one entry.
    if msg.get("idempotency_key"):
        payload["idempotency_key"] = msg["idempotency_key"]
    try:
        result = await _run_once(
            "text", msg.get("idempotency_key"), lambda: _client(hass).capture_text(payload)
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/capture_voice",
        vol.Required("content_type"): AUDIO_CONTENT_TYPE,
        vol.Required("audio_base64"): AUDIO_BASE64,
        vol.Required("captured_at"): vol.All(str, vol.Length(min=20, max=40)),
        vol.Optional("duration_ms"): vol.All(int, vol.Range(min=0, max=30 * 60 * 1000)),
        vol.Optional("idempotency_key"): IDEMPOTENCY_KEY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_capture_voice(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Queue a private microphone capture in the local voice inbox."""
    try:
        payload = {
            "content_type": msg["content_type"],
            "audio_base64": msg["audio_base64"],
            "captured_at": msg["captured_at"],
            "duration_ms": msg.get("duration_ms"),
        }
        result = await _run_once(
            "voice", msg.get("idempotency_key"), lambda: _client(hass).capture_voice(payload)
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/routine_action",
        vol.Required("routine_id"): ROUTINE_ID,
        vol.Required("action"): vol.In(["start", "done", "undo", "skip", "complete"]),
        vol.Required("idempotency_key"): vol.All(str, vol.Length(min=8, max=150)),
        vol.Optional("step_id"): ROUTINE_ID,
        vol.Optional("completion", default="full"): vol.In(["full", "minimum"]),
        vol.Optional("except_step_ids", default=list): vol.All(
            [ROUTINE_ID], vol.Length(max=30)
        ),
        vol.Optional("day"): HABIT_DAY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_routine_action(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Mark, skip, undo, or complete routine steps for the current or a past habit day."""
    try:
        result = await _client(hass).routine_action(
            msg["routine_id"],
            msg["action"],
            source="dashboard",
            idempotency_key=msg["idempotency_key"],
            step_id=msg.get("step_id"),
            completion=msg["completion"],
            except_step_ids=msg["except_step_ids"],
            day=msg.get("day"),
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wake_schedule",
        vol.Required("days"): vol.All(
            [
                vol.Schema(
                    {
                        vol.Required("weekday"): vol.All(int, vol.Range(min=0, max=6)),
                        vol.Required("wake_time"): WAKE_TIME,
                    }
                )
            ],
            vol.Length(min=1, max=7),
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_wake_schedule(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save the weekly wake skeleton."""
    try:
        result = await _client(hass).set_wake_schedule(msg["days"])
        async_dispatcher_send(hass, SIGNAL_WAKE_UPDATED)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/wake_override",
        vol.Required("wake_date"): HABIT_DAY,
        vol.Optional("wake_time"): WAKE_TIME,
        vol.Optional("clear", default=False): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_wake_override(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Change, silence, or reset one morning."""
    client = _client(hass)
    try:
        if msg["clear"]:
            await client.clear_wake_override(msg["wake_date"])
            result: Any = {"cleared": True}
        else:
            result = await client.set_wake_override(msg["wake_date"], msg.get("wake_time"))
        async_dispatcher_send(hass, SIGNAL_WAKE_UPDATED)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/weekly_review",
        vol.Optional("day"): HABIT_DAY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_weekly_review(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return the gentle weekly review."""
    try:
        connection.send_result(msg["id"], await _client(hass).weekly_review(day=msg.get("day")))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/inbox_day",
        vol.Optional("day"): HABIT_DAY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_inbox_day(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return one Sol day of the chat plus the list of days that have messages."""
    try:
        connection.send_result(msg["id"], await _client(hass).inbox_day(day=msg.get("day")))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/month_grades",
        vol.Optional("day"): HABIT_DAY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_month_grades(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return each day's grade for the calendar month containing ``day``."""
    try:
        connection.send_result(msg["id"], await _client(hass).month_grades(day=msg.get("day")))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/voice_proposal",
        vol.Required("entry_id"): vol.All(str, vol.Length(min=36, max=36)),
        vol.Required("index"): vol.All(int, vol.Range(min=0, max=49)),
        vol.Required("action"): vol.In(["apply", "undo", "dismiss"]),
        vol.Optional("quantity"): vol.All(vol.Coerce(float), vol.Range(min=0.01, max=100_000)),
        vol.Optional("unit"): vol.All(str, vol.Length(min=1, max=60)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_voice_proposal(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Apply, undo, or dismiss one Voice Inbox proposal and return the updated entry."""
    try:
        result = await _client(hass).voice_proposal(
            msg["entry_id"],
            msg["index"],
            msg["action"],
            quantity=msg.get("quantity"),
            unit=msg.get("unit"),
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/food_label",
        vol.Required("entry_id"): vol.All(str, vol.Length(min=36, max=36)),
        vol.Required("index"): vol.All(int, vol.Range(min=0, max=49)),
        vol.Required("text"): vol.All(str, vol.Length(min=3, max=4000)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_food_label(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Queue pasted nutrition text for the PC to read and log."""
    try:
        result = await _client(hass).food_label(msg["entry_id"], msg["index"], msg["text"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/voice_retry",
        vol.Required("entry_id"): vol.All(str, vol.Length(min=36, max=36)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_voice_retry(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send a recording back through the PC; already-logged items are kept, not repeated."""
    try:
        connection.send_result(msg["id"], await _client(hass).voice_retry(msg["entry_id"]))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/task_create",
        vol.Required("title"): vol.All(str, vol.Length(min=1, max=250)),
        vol.Optional("due_date"): vol.Any(None, HABIT_DAY),
        vol.Optional("project_id"): vol.Any(None, vol.All(int, vol.Range(min=1))),
        vol.Optional("idempotency_key"): IDEMPOTENCY_KEY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_task_create(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Add one task to Vikunja."""
    task = {
        key: msg[key]
        for key in ("title", "due_date", "project_id")
        if msg.get(key) is not None
    }
    try:
        result = await _run_once(
            "task", msg.get("idempotency_key"), lambda: _client(hass).create_task(task)
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/task_action",
        vol.Required("task_id"): vol.All(int, vol.Range(min=1)),
        vol.Required("action"): vol.In(["complete", "reopen", "focus", "unfocus"]),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_task_action(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Complete, reopen, focus, or unfocus one task."""
    try:
        result = await _client(hass).task_action(msg["task_id"], msg["action"])
        connection.send_result(msg["id"], result or {"ok": True})
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/tasks_completed",
        vol.Optional("page", default=1): vol.All(int, vol.Range(min=1, max=200)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_tasks_completed(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return one page of finished tasks for the app's Completed history."""
    try:
        connection.send_result(msg["id"], await _client(hass).tasks_completed(msg["page"]))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/task_reschedule",
        vol.Required("task_id"): vol.All(int, vol.Range(min=1)),
        vol.Required("due_date"): vol.Any(None, HABIT_DAY),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_task_reschedule(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Move one task to another day, or take its date away."""
    try:
        result = await _client(hass).task_reschedule(msg["task_id"], msg["due_date"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/rest_day",
        vol.Required("day"): HABIT_DAY,
        vol.Required("rest"): bool,
        vol.Optional("reason"): vol.Any(None, vol.All(str, vol.Length(max=200))),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_rest_day(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Mark a habit day as rest (its open habits skipped, left out of grades), or undo it."""
    try:
        result = await _client(hass).rest_day(msg["day"], msg["rest"], msg.get("reason"))
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


def _travel_changed(hass: HomeAssistant) -> None:
    """Re-read the travel sensor and the next alarm (there is none while away) at once."""
    async_dispatcher_send(hass, SIGNAL_TRAVEL_UPDATED)
    async_dispatcher_send(hass, SIGNAL_WAKE_UPDATED)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/travel"})
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_travel(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Whether travel mode is on, the habits it keeps, and the last trips."""
    try:
        connection.send_result(msg["id"], await _client(hass).travel())
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/travel_set",
        vol.Required("habit_ids"): vol.All([HABIT_ID], vol.Length(max=200)),
        vol.Optional("start_day"): HABIT_DAY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_travel_set(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Turn travel mode on, or change the kept habits (and the start) while it is on."""
    try:
        result = await _client(hass).travel_set(msg["habit_ids"], msg.get("start_day"))
        _travel_changed(hass)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/travel_clear"})
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_travel_clear(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Turn travel mode off; today is a normal day again."""
    try:
        result = await _client(hass).travel_clear()
        _travel_changed(hass)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


ROUTINE_STEP = vol.Schema(
    {
        vol.Optional("id"): ROUTINE_ID,
        vol.Required("name"): vol.All(str, vol.Length(min=1, max=160)),
        vol.Optional("minimum_name"): vol.Any(None, vol.All(str, vol.Length(min=1, max=160))),
        vol.Optional("habit_id"): vol.Any(None, HABIT_ID),
    }
)
CORRECTABLE = ["pending", "completed", "minimum_completed", "skipped", "missed"]


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/correct",
        vol.Required("occurrence_id"): OCCURRENCE_ID,
        vol.Required("status"): vol.In(CORRECTABLE),
        vol.Required("idempotency_key"): vol.All(str, vol.Length(min=8, max=200)),
        vol.Optional("reason", default="Corrected in the Sol app"): vol.All(
            str, vol.Length(min=1, max=500)
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_correct(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Correct one occurrence, for example to undo an accidental completion."""
    try:
        result = await _client(hass).correct_occurrence(
            msg["occurrence_id"],
            msg["status"],
            msg["reason"],
            idempotency_key=msg["idempotency_key"],
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/habit_history",
        vol.Exclusive("habit_id", "which"): HABIT_ID,
        vol.Exclusive("habit_ids", "which"): vol.All([HABIT_ID], vol.Length(min=1, max=100)),
        vol.Optional("limit", default=120): vol.All(int, vol.Range(min=1, max=500)),
        vol.Optional("until"): HABIT_DAY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_habit_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return one habit's recent occurrences and events, or several habits' at once.

    `habit_id` answers that habit's history, as always. `habit_ids` (the Sol app's streaks, one
    command for every habit of the day) answers `{"histories": {habit_id: history or null}}`.
    """
    try:
        client = _client(hass)
        if "habit_ids" in msg:
            histories = await client.habit_histories(
                msg["habit_ids"], limit=msg["limit"], until=msg.get("until")
            )
            connection.send_result(msg["id"], {"histories": histories})
            return
        if "habit_id" not in msg:
            connection.send_error(msg["id"], "invalid_format", "habit_id or habit_ids is required")
            return
        result = await client.habit_history(
            msg["habit_id"], limit=msg["limit"], until=msg.get("until")
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/routines",
        vol.Optional("include_inactive", default=True): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_routines(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """List routines with their steps, for editing."""
    try:
        result = await _client(hass).routines(include_inactive=msg["include_inactive"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/routine_create",
        vol.Required("routine"): vol.Schema(
            {
                vol.Required("name"): vol.All(str, vol.Length(min=1, max=160)),
                vol.Optional("description"): vol.Any(None, vol.All(str, vol.Length(max=2000))),
                vol.Optional("days_of_week"): [vol.All(int, vol.Range(min=0, max=6))],
                vol.Optional("timezone"): vol.All(str, vol.Length(min=1, max=64)),
                vol.Optional("active"): bool,
                vol.Required("steps"): vol.All([ROUTINE_STEP], vol.Length(min=1, max=30)),
            }
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_routine_create(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Create one routine."""
    try:
        connection.send_result(msg["id"], await _client(hass).create_routine(msg["routine"]))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/routine_update",
        vol.Required("routine_id"): ROUTINE_ID,
        vol.Required("changes"): vol.Schema(
            {
                vol.Optional("name"): vol.All(str, vol.Length(min=1, max=160)),
                vol.Optional("description"): vol.Any(None, vol.All(str, vol.Length(max=2000))),
                vol.Optional("days_of_week"): [vol.All(int, vol.Range(min=0, max=6))],
                vol.Optional("active"): bool,
            }
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_routine_update(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Rename, reschedule, pause, or resume one routine."""
    try:
        result = await _client(hass).update_routine(msg["routine_id"], msg["changes"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/routine_steps",
        vol.Required("routine_id"): ROUTINE_ID,
        vol.Required("steps"): vol.All([ROUTINE_STEP], vol.Length(min=1, max=30)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_routine_steps(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Replace one routine's ordered steps."""
    try:
        result = await _client(hass).replace_routine_steps(msg["routine_id"], msg["steps"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


# --- Sol Gym ---------------------------------------------------------------------------------
# Each command mirrors one /api/v1/gym route; the Habit API does the full validation and
# deduplicates workout starts and set adds on their idempotency keys, so these schemas only bound
# sizes and types.

GYM_ID = vol.All(str, vol.Length(min=36, max=36))
GYM_NAME = vol.All(str, vol.Length(min=1, max=200))
GYM_WORD = vol.All(str, vol.Length(min=1, max=40))
GYM_WEIGHT = vol.All(vol.Coerce(float), vol.Range(min=0, max=2000))
GYM_REPS = vol.All(int, vol.Range(min=1, max=200))
GYM_DAY_TYPE = vol.Schema(
    {
        vol.Optional("id"): vol.Any(None, GYM_ID),
        vol.Required("name"): GYM_NAME,
        vol.Optional("in_rotation"): bool,
        vol.Required("focus"): vol.All(
            [
                vol.Schema(
                    {
                        vol.Required("area"): GYM_WORD,
                        vol.Required("exercises"): vol.All(int, vol.Range(min=1, max=10)),
                    },
                    extra=vol.REMOVE_EXTRA,
                )
            ],
            vol.Length(max=14),
        ),
    },
    # The app may send back whole DayType objects; position and muscles are derived server-side.
    extra=vol.REMOVE_EXTRA,
)

# A start or reopen refused because another workout is in progress: the error code says so and
# the message is that workout's id, so the app can offer to continue it.
GYM_ACTIVE_ERROR = "gym_workout_active"
# What the gym commands below can forward beyond the first Gym contract. The app offers a
# feature only when the Habit API announces it (`api_features`) and it is listed here, so a
# newer API behind an integration that has not been restarted yet never gets fields these
# strict schemas would refuse. set_time: `performed_at` on gym_set_add.
GYM_FEATURES = ("drop_sets", "set_log", "set_time")


def _gym_features(overview: Any) -> list[str]:
    """The API's `api_features` this integration supports; none from an API that sends none."""
    announced = overview.get("api_features") if isinstance(overview, dict) else None
    if not isinstance(announced, list):
        return []
    return [feature for feature in announced if feature in GYM_FEATURES]


def _send_gym_error(
    connection: websocket_api.ActiveConnection,
    message_id: int,
    err: SolHabitsApiError,
) -> None:
    active_id = (err.body or {}).get("active_workout_id") if err.status == 409 else None
    if isinstance(active_id, str) and active_id:
        connection.send_error(message_id, GYM_ACTIVE_ERROR, active_id)
    else:
        _send_error(connection, message_id, err)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/gym"})
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Day types, the suggested next day, the workout in progress, and recent workouts.

    Adds `features`: what the Habit API and this integration can both do (`_gym_features`).
    """
    try:
        result = await _client(hass).gym()
        if isinstance(result, dict):
            result = {**result, "features": _gym_features(result)}
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_day_types_save",
        vol.Required("day_types"): vol.All([GYM_DAY_TYPE], vol.Length(max=20)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_day_types_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Replace the rotation's day types in the order given."""
    try:
        result = await _client(hass).gym_day_types_save(msg["day_types"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_exercises",
        vol.Optional("q"): vol.Any(None, vol.All(str, vol.Length(max=80))),
        vol.Optional("area"): vol.Any(None, GYM_WORD),
        vol.Optional("include_archived", default=False): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_exercises(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Exercises, optionally searched or limited to one area, with the last set of each."""
    try:
        result = await _client(hass).gym_exercises(
            q=msg.get("q"), area=msg.get("area"), include_archived=msg["include_archived"]
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_exercise_archive",
        vol.Required("exercise_id"): GYM_ID,
        vol.Required("archived"): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_exercise_archive(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Hide a catalog or custom lift from the list, or bring it back; returns the exercise."""
    try:
        result = await _client(hass).gym_exercise_archive(msg["exercise_id"], msg["archived"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_exercise_save",
        vol.Optional("exercise_id"): vol.Any(None, GYM_ID),
        vol.Required("name"): GYM_NAME,
        vol.Required("primary"): vol.All([GYM_WORD], vol.Length(min=1, max=6)),
        vol.Optional("secondary", default=list): vol.All([GYM_WORD], vol.Length(max=8)),
        vol.Optional("equipment"): GYM_WORD,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_exercise_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Create a custom exercise, or edit one of the user's own with ``exercise_id``."""
    exercise = {key: msg[key] for key in ("name", "primary", "secondary", "equipment") if key in msg}
    if msg.get("exercise_id"):
        exercise["id"] = msg["exercise_id"]
    try:
        connection.send_result(msg["id"], await _client(hass).gym_exercise_save(exercise))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_workout_start",
        vol.Optional("day_type_id"): vol.Any(None, GYM_ID),
        vol.Optional("name"): vol.Any(None, GYM_NAME),
        vol.Required("idempotency_key"): IDEMPOTENCY_KEY,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_workout_start(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Start a workout; a repeat with the same key returns the same workout."""
    start = {
        "day_type_id": msg.get("day_type_id"),
        "idempotency_key": msg["idempotency_key"],
    }
    if msg.get("name"):
        start["name"] = msg["name"]
    try:
        connection.send_result(msg["id"], await _client(hass).gym_workout_start(start))
    except SolHabitsApiError as err:
        _send_gym_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_workout",
        vol.Required("workout_id"): GYM_ID,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_workout(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """One workout with its sets grouped by exercise."""
    try:
        connection.send_result(msg["id"], await _client(hass).gym_workout(msg["workout_id"]))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_workout_update",
        vol.Required("workout_id"): GYM_ID,
        vol.Optional("name"): GYM_NAME,
        vol.Optional("note"): vol.Any(None, vol.All(str, vol.Length(max=2000))),
        vol.Optional("day_type_id"): vol.Any(None, GYM_ID),
        vol.Optional("finish"): bool,
        vol.Optional("reopen"): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_workout_update(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Rename, note, change the day, finish, or reopen one workout (only the fields sent)."""
    changes = {
        key: msg[key]
        for key in ("name", "note", "day_type_id", "finish", "reopen")
        if key in msg
    }
    try:
        result = await _client(hass).gym_workout_update(msg["workout_id"], changes)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_gym_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_workout_delete",
        vol.Required("workout_id"): GYM_ID,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_workout_delete(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Delete one workout and its sets."""
    try:
        await _client(hass).gym_workout_delete(msg["workout_id"])
        connection.send_result(msg["id"], {"deleted": True})
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_set_add",
        vol.Required("workout_id"): GYM_ID,
        vol.Required("exercise_id"): GYM_ID,
        vol.Required("weight"): GYM_WEIGHT,
        # `reps`, or both sides for one arm or one leg at a time; the Habit API checks which.
        vol.Optional("reps"): GYM_REPS,
        vol.Optional("reps_left"): GYM_REPS,
        vol.Optional("reps_right"): GYM_REPS,
        vol.Required("idempotency_key"): IDEMPOTENCY_KEY,
        # A drop set (feature drop_sets): its main set in this workout, named by that set's
        # idempotency key, or by its id when the phone no longer knows the key.
        vol.Optional("drop_of_key"): IDEMPOTENCY_KEY,
        vol.Optional("drop_of"): GYM_ID,
        # When a set queued offline was done; the Habit API keeps it inside the workout.
        vol.Optional("performed_at"): OCCURRED_AT,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_set_add(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Log one set; a repeat with the same key adds it only once."""
    entry = {
        key: msg[key]
        for key in (
            "exercise_id",
            "weight",
            "reps",
            "reps_left",
            "reps_right",
            "idempotency_key",
            "drop_of_key",
            "drop_of",
            "performed_at",
        )
        if key in msg
    }
    try:
        result = await _client(hass).gym_set_add(msg["workout_id"], entry)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_set_update",
        vol.Required("set_id"): GYM_ID,
        vol.Optional("weight"): GYM_WEIGHT,
        vol.Optional("reps"): GYM_REPS,
        # Both sides make the set one side at a time; both null make it an ordinary set.
        vol.Optional("reps_left"): vol.Any(None, GYM_REPS),
        vol.Optional("reps_right"): vol.Any(None, GYM_REPS),
        # The main set this one becomes a drop of; null makes it an ordinary set again.
        vol.Optional("drop_of"): vol.Any(None, GYM_ID),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_set_update(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Change one set's weight or reps, or whether it is a drop; returns its workout."""
    changes = {
        key: msg[key]
        for key in ("weight", "reps", "reps_left", "reps_right", "drop_of")
        if key in msg
    }
    try:
        result = await _client(hass).gym_set_update(msg["set_id"], changes)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_set_delete",
        vol.Required("set_id"): GYM_ID,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_set_delete(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Delete one set; returns its workout."""
    try:
        connection.send_result(msg["id"], await _client(hass).gym_set_delete(msg["set_id"]))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_history",
        vol.Optional("from"): vol.Any(None, HABIT_DAY),
        vol.Optional("to"): vol.Any(None, HABIT_DAY),
        vol.Optional("limit"): vol.All(int, vol.Range(min=1, max=200)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Finished workouts, newest first."""
    try:
        result = await _client(hass).gym_history(
            start=msg.get("from"), end=msg.get("to"), limit=msg.get("limit")
        )
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_set_log",
        vol.Optional("from"): vol.Any(None, HABIT_DAY),
        vol.Optional("to"): vol.Any(None, HABIT_DAY),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_set_log(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Every set of the finished workouts, newest first, with records and all-time bests."""
    try:
        result = await _client(hass).gym_set_log(start=msg.get("from"), end=msg.get("to"))
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_heatmap",
        vol.Optional("from"): vol.Any(None, HABIT_DAY),
        vol.Optional("to"): vol.Any(None, HABIT_DAY),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_heatmap(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Muscle load over a range of Sol days, in total and week by week."""
    try:
        result = await _client(hass).gym_heatmap(start=msg.get("from"), end=msg.get("to"))
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/gym_reports",
        vol.Optional("weeks"): vol.All(int, vol.Range(min=1, max=52)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_gym_reports(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Weekly totals, lift progress, records, balance, and rotation counts."""
    try:
        connection.send_result(msg["id"], await _client(hass).gym_reports(weeks=msg.get("weeks")))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


# --- Deep work ----------------------------------------------------------------------------

DEEP_WORK_ID = vol.All(str, vol.Length(min=36, max=36))
DEEP_WORK_INTENTION = vol.Any(None, vol.All(str, vol.Length(max=300)))
DEEP_WORK_TIME = vol.All(str, vol.Length(min=16, max=40))
DEEP_WORK_RATING = vol.All(int, vol.Range(min=1, max=5))
# Checklists: the Habit API checks texts and limits again and has the final word.
DEEP_WORK_ITEM = vol.Schema(
    {
        vol.Optional("id"): vol.Any(None, DEEP_WORK_ID),
        vol.Required("text"): vol.All(str, vol.Length(min=1, max=120)),
        vol.Optional("source_task_id"): vol.Any(None, vol.All(int, vol.Range(min=1))),
        vol.Optional("done"): vol.Any(None, bool),
    }
)
DEEP_WORK_ITEMS = vol.All([DEEP_WORK_ITEM], vol.Length(max=10))


def _deep_work_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Forward only the item keys that were sent, so an omitted ``done`` stays unchanged."""
    return [{key: value for key, value in item.items() if value is not None} for item in items]


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/food_week",
        vol.Optional("day"): vol.Any(None, HABIT_DAY),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_food_week(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """A week of food against the SparkyFitness goals (read-only, Week in review)."""
    try:
        connection.send_result(msg["id"], await _client(hass).food_week(day=msg.get("day")))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/deep_work",
        vol.Optional("day"): vol.Any(None, HABIT_DAY),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """One habit day's deep work: sessions, score so far, and reflections still owed."""
    try:
        connection.send_result(msg["id"], await _client(hass).deep_work(day=msg.get("day")))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/deep_work_range",
        vol.Optional("start"): vol.Any(None, HABIT_DAY),
        vol.Optional("end"): vol.Any(None, HABIT_DAY),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work_range(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Deep work over a span of habit days, one read instead of one per day (trends)."""
    try:
        connection.send_result(
            msg["id"],
            await _client(hass).deep_work_range(start=msg.get("start"), end=msg.get("end")),
        )
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/deep_work_action",
        vol.Required("action"): vol.In(["start", "stop"]),
        vol.Optional("intention"): DEEP_WORK_INTENTION,
        vol.Optional("items"): vol.Any(None, DEEP_WORK_ITEMS),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work_action(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Start or stop a session from the app; both are safe to repeat."""
    client = _client(hass)
    try:
        if msg["action"] == "start":
            items = msg.get("items")
            result = await client.deep_work_start(
                intention=msg.get("intention"),
                source="app",
                items=_deep_work_items(items) if items else None,
            )
        else:
            result = await client.deep_work_stop(source="app")
        async_dispatcher_send(hass, SIGNAL_DEEP_WORK_UPDATED)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/deep_work_reflect",
        vol.Required("session_id"): DEEP_WORK_ID,
        vol.Required("focus_rating"): DEEP_WORK_RATING,
        vol.Required("productivity_rating"): DEEP_WORK_RATING,
        # Required by the Habit API only for a session without a checklist.
        vol.Optional("intention_met"): vol.Any(None, vol.In(["yes", "partly", "no"])),
        vol.Optional("checked"): vol.Any(None, vol.All([DEEP_WORK_ID], vol.Length(max=10))),
        vol.Optional("accomplished"): vol.Any(None, vol.All(str, vol.Length(max=2000))),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work_reflect(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save, or replace, the reflection on a finished session."""
    reflection = {
        key: msg[key]
        for key in (
            "focus_rating",
            "productivity_rating",
            "intention_met",
            "checked",
            "accomplished",
        )
        if msg.get(key) is not None
    }
    try:
        result = await _client(hass).deep_work_reflect(msg["session_id"], reflection)
        # Ticks change what a wall display lists.
        async_dispatcher_send(hass, SIGNAL_DEEP_WORK_UPDATED)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/deep_work_session",
        vol.Optional("session_id"): DEEP_WORK_ID,
        vol.Optional("started_at"): DEEP_WORK_TIME,
        vol.Optional("ended_at"): DEEP_WORK_TIME,
        vol.Optional("intention"): DEEP_WORK_INTENTION,
        vol.Optional("items"): vol.Any(None, DEEP_WORK_ITEMS),
        vol.Optional("delete"): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work_session(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Log a past block (no id), correct one (id plus the fields sent), or delete one."""
    client = _client(hass)
    fields = {key: msg[key] for key in ("started_at", "ended_at", "intention") if key in msg}
    if msg.get("items") is not None:
        fields["items"] = _deep_work_items(msg["items"])
    try:
        if "session_id" not in msg:
            if "started_at" not in fields or "ended_at" not in fields:
                connection.send_error(
                    msg["id"], "invalid_format", "a logged session needs a start and an end"
                )
                return
            result = await client.deep_work_log({**fields, "source": "manual"})
        elif msg.get("delete"):
            await client.deep_work_delete(msg["session_id"])
            result = {"deleted": msg["session_id"]}
        else:
            result = await client.deep_work_update(msg["session_id"], fields)
        # A correction can change the running session's intention or stop it, and a logged or
        # deleted block changes today's minutes: a wall display re-reads either way.
        async_dispatcher_send(hass, SIGNAL_DEEP_WORK_UPDATED)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/deep_work_items",
        vol.Required("session_id"): DEEP_WORK_ID,
        vol.Required("items"): DEEP_WORK_ITEMS,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work_items(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Replace a session's checklist: add, edit, reorder, remove or tick items."""
    try:
        result = await _client(hass).deep_work_items(
            msg["session_id"], _deep_work_items(msg["items"])
        )
        async_dispatcher_send(hass, SIGNAL_DEEP_WORK_UPDATED)
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/deep_work_tasks_retry",
        vol.Required("session_id"): DEEP_WORK_ID,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work_tasks_retry(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Try again to add a session's unchecked items to Vikunja after they failed."""
    try:
        connection.send_result(
            msg["id"], await _client(hass).deep_work_tasks_retry(msg["session_id"])
        )
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/deep_work_suggestions"})
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_deep_work_suggestions(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Unfinished items from recent sessions to offer at the next start (read-only)."""
    try:
        connection.send_result(msg["id"], await _client(hass).deep_work_suggestions())
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


# --- Finance ---------------------------------------------------------------------------------


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/finance", vol.Optional("refresh", default=False): bool}
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_finance(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Money's real numbers from Sure: read-only, a Sure problem is part of the answer."""
    try:
        connection.send_result(msg["id"], await _client(hass).finance(refresh=msg["refresh"]))
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/finance_analytics",
        vol.Optional("months", default=6): vol.All(int, vol.Range(min=1, max=24)),
        vol.Optional("refresh", default=False): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def websocket_finance_analytics(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Money analytics from Sure: read-only, a Sure problem is part of the answer."""
    try:
        result = await _client(hass).finance_analytics(months=msg["months"], refresh=msg["refresh"])
        connection.send_result(msg["id"], result)
    except SolHabitsApiError as err:
        _send_error(connection, msg["id"], err)


def async_register_commands(hass: HomeAssistant) -> None:
    """Register Sol Habits commands once during integration setup."""
    websocket_api.async_register_command(hass, websocket_dashboard)
    websocket_api.async_register_command(hass, websocket_create)
    websocket_api.async_register_command(hass, websocket_update)
    websocket_api.async_register_command(hass, websocket_delete)
    websocket_api.async_register_command(hass, websocket_action)
    websocket_api.async_register_command(hass, websocket_capture_voice)
    websocket_api.async_register_command(hass, websocket_capture_text)
    websocket_api.async_register_command(hass, websocket_inbox_day)
    websocket_api.async_register_command(hass, websocket_routine_action)
    websocket_api.async_register_command(hass, websocket_wake_schedule)
    websocket_api.async_register_command(hass, websocket_wake_override)
    websocket_api.async_register_command(hass, websocket_weekly_review)
    websocket_api.async_register_command(hass, websocket_month_grades)
    websocket_api.async_register_command(hass, websocket_voice_proposal)
    websocket_api.async_register_command(hass, websocket_food_label)
    websocket_api.async_register_command(hass, websocket_voice_retry)
    websocket_api.async_register_command(hass, websocket_task_create)
    websocket_api.async_register_command(hass, websocket_task_action)
    websocket_api.async_register_command(hass, websocket_task_reschedule)
    websocket_api.async_register_command(hass, websocket_tasks_completed)
    websocket_api.async_register_command(hass, websocket_rest_day)
    websocket_api.async_register_command(hass, websocket_travel)
    websocket_api.async_register_command(hass, websocket_travel_set)
    websocket_api.async_register_command(hass, websocket_travel_clear)
    websocket_api.async_register_command(hass, websocket_correct)
    websocket_api.async_register_command(hass, websocket_habit_history)
    websocket_api.async_register_command(hass, websocket_routines)
    websocket_api.async_register_command(hass, websocket_routine_create)
    websocket_api.async_register_command(hass, websocket_routine_update)
    websocket_api.async_register_command(hass, websocket_routine_steps)
    websocket_api.async_register_command(hass, websocket_gym)
    websocket_api.async_register_command(hass, websocket_gym_day_types_save)
    websocket_api.async_register_command(hass, websocket_gym_exercises)
    websocket_api.async_register_command(hass, websocket_gym_exercise_save)
    websocket_api.async_register_command(hass, websocket_gym_exercise_archive)
    websocket_api.async_register_command(hass, websocket_gym_workout_start)
    websocket_api.async_register_command(hass, websocket_gym_workout)
    websocket_api.async_register_command(hass, websocket_gym_workout_update)
    websocket_api.async_register_command(hass, websocket_gym_workout_delete)
    websocket_api.async_register_command(hass, websocket_gym_set_add)
    websocket_api.async_register_command(hass, websocket_gym_set_update)
    websocket_api.async_register_command(hass, websocket_gym_set_delete)
    websocket_api.async_register_command(hass, websocket_gym_history)
    websocket_api.async_register_command(hass, websocket_gym_set_log)
    websocket_api.async_register_command(hass, websocket_gym_heatmap)
    websocket_api.async_register_command(hass, websocket_gym_reports)
    websocket_api.async_register_command(hass, websocket_deep_work)
    websocket_api.async_register_command(hass, websocket_deep_work_range)
    websocket_api.async_register_command(hass, websocket_food_week)
    websocket_api.async_register_command(hass, websocket_deep_work_action)
    websocket_api.async_register_command(hass, websocket_deep_work_reflect)
    websocket_api.async_register_command(hass, websocket_deep_work_session)
    websocket_api.async_register_command(hass, websocket_deep_work_items)
    websocket_api.async_register_command(hass, websocket_deep_work_tasks_retry)
    websocket_api.async_register_command(hass, websocket_deep_work_suggestions)
    websocket_api.async_register_command(hass, websocket_finance)
    websocket_api.async_register_command(hass, websocket_finance_analytics)
