"""Sol Habits Home Assistant integration."""

from __future__ import annotations

from urllib.parse import urlparse

import voluptuous as vol

from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.discovery import async_load_platform
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.typing import ConfigType

from .api_client import SolHabitsApiError, SolHabitsClient
from .const import (
    CONF_API_TOKEN,
    CONF_API_URL,
    DEFAULT_API_URL,
    DOMAIN,
    SIGNAL_DEEP_WORK_UPDATED,
    SIGNAL_WAKE_UPDATED,
)
from .websocket import OCCURRED_AT, async_register_commands


def _loopback_api_url(value: str) -> str:
    """Limit the integration to the intended local API boundary."""
    parsed = urlparse(value)
    if (
        parsed.scheme != "http"
        or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}
        or parsed.path.rstrip("/") != "/api/v1"
        or parsed.username is not None
        or parsed.password is not None
    ):
        raise vol.Invalid("api_url must be the loopback Sol Habit API /api/v1 URL")
    return value.rstrip("/")


CONFIG_SCHEMA = vol.Schema(
    {
        vol.Required(DOMAIN): vol.Schema(
            {
                vol.Optional(CONF_API_URL, default=DEFAULT_API_URL): _loopback_api_url,
                vol.Required(CONF_API_TOKEN): cv.string,
            }
        )
    },
    extra=vol.ALLOW_EXTRA,
)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Set up the Home Assistant-authenticated habit API bridge."""
    settings = config[DOMAIN]
    hass.data[DOMAIN] = SolHabitsClient(
        async_get_clientsession(hass),
        settings[CONF_API_URL],
        settings[CONF_API_TOKEN],
    )
    async_register_commands(hass)
    _register_services(hass)
    for platform in (Platform.SENSOR, Platform.BINARY_SENSOR):
        hass.async_create_task(async_load_platform(hass, platform, DOMAIN, {}, config))
    return True


START_ROUTINE_SCHEMA = vol.Schema(
    {
        vol.Required("routine"): cv.string,
        vol.Optional("started_by", default="manual"): vol.In(["alarm", "button", "manual"]),
    }
)
MARK_STEP_SCHEMA = vol.Schema(
    {
        vol.Required("routine"): cv.string,
        vol.Required("step"): cv.string,
        vol.Optional("completion", default="full"): vol.In(["full", "minimum"]),
        vol.Optional("source", default="home_assistant"): vol.In(["home_assistant", "button"]),
        vol.Optional("occurred_at"): OCCURRED_AT,
    }
)

ADVANCE_ROUTINE_SCHEMA = vol.Schema(
    {
        vol.Required("routine"): cv.string,
        vol.Required("action"): vol.In(["done", "skip"]),
        vol.Optional("source", default="home_assistant"): vol.In(["home_assistant", "button"]),
    }
)


async def _require_admin_or_automation(hass: HomeAssistant, call: ServiceCall) -> None:
    """Automations run without a user; people calling these services must be admins."""
    user_id = call.context.user_id
    if user_id is None:
        return
    user = await hass.auth.async_get_user(user_id)
    if user is None or not user.is_admin:
        raise Unauthorized(context=call.context)


async def _find_routine(client: SolHabitsClient, name_or_id: str) -> dict:
    wanted = name_or_id.strip().casefold()
    try:
        routines = await client.routines()
    except SolHabitsApiError as err:
        raise HomeAssistantError(f"Sol Habits is unavailable: {err.detail}") from err
    for routine in routines:
        if routine["id"] == name_or_id.strip() or routine["name"].casefold() == wanted:
            return routine
    raise HomeAssistantError(f"No active Sol routine named '{name_or_id}'")


def _register_services(hass: HomeAssistant) -> None:
    client: SolHabitsClient = hass.data[DOMAIN]

    async def start_routine(call: ServiceCall) -> None:
        await _require_admin_or_automation(hass, call)
        routine = await _find_routine(client, call.data["routine"])
        try:
            await client.routine_action(
                routine["id"],
                "start",
                source="button" if call.data["started_by"] == "button" else "home_assistant",
                started_by=call.data["started_by"],
            )
        except SolHabitsApiError as err:
            raise HomeAssistantError(f"Sol Habits: {err.detail}") from err

    async def mark_routine_step(call: ServiceCall) -> ServiceResponse:
        """Mark one step done. The optional response lets a script confirm the mark was kept."""
        await _require_admin_or_automation(hass, call)
        routine = await _find_routine(client, call.data["routine"])
        wanted = call.data["step"].strip().casefold()
        step = next(
            (
                item
                for item in routine["steps"]
                if item["id"] == call.data["step"].strip() or item["name"].casefold() == wanted
            ),
            None,
        )
        if step is None:
            raise HomeAssistantError(
                f"Routine '{routine['name']}' has no step named '{call.data['step']}'"
            )
        try:
            result = await client.routine_action(
                routine["id"],
                "done",
                source=call.data["source"],
                step_id=step["id"],
                completion=call.data["completion"],
                occurred_at=call.data.get("occurred_at"),
            )
        except SolHabitsApiError as err:
            raise HomeAssistantError(f"Sol Habits: {err.detail}") from err
        run = result if isinstance(result, dict) else {}
        state = next(
            (s for s in run.get("steps", []) if str(s.get("step_id")) == str(step["id"])), {}
        )
        return {"recorded": bool(state.get("done")), "step": step["name"], "day": run.get("day")}

    async def advance_routine(call: ServiceCall) -> ServiceResponse:
        """Mark done or skip today's next open step: the first neither done nor skipped."""
        await _require_admin_or_automation(hass, call)
        routine = await _find_routine(client, call.data["routine"])
        try:
            day = await client.routine_day()
            run = next((r for r in day["routines"] if r["routine_id"] == routine["id"]), None)
            if run is None:
                raise HomeAssistantError(f"Routine '{routine['name']}' is not scheduled today")
            step = next((s for s in run["steps"] if not s["done"] and not s.get("skipped")), None)
            if step is None:
                return {"step": None, "action": None, "status": run["status"]}
            result = await client.routine_action(
                routine["id"],
                call.data["action"],
                source=call.data["source"],
                idempotency_key=f"ha-advance-{call.context.id}",
                step_id=step["step_id"],
            )
        except SolHabitsApiError as err:
            raise HomeAssistantError(f"Sol Habits: {err.detail}") from err
        return {"step": step["name"], "action": call.data["action"], "status": result["status"]}

    async def school_check(call: ServiceCall) -> ServiceResponse:
        """Hand back the school reminders due now; each is marked sent once returned."""
        await _require_admin_or_automation(hass, call)
        try:
            result = await client.school_check(force=call.data["force"])
        except SolHabitsApiError as err:
            raise HomeAssistantError(f"Sol Habits: {err.detail}") from err
        return {
            "configured": result.get("configured", False),
            "error": result.get("error"),
            "reminders": result.get("reminders") or [],
            "upcoming": result.get("upcoming") or [],
        }

    async def wake_from_calendar(call: ServiceCall) -> ServiceResponse:
        """Move a morning's alarm earlier for an early calendar event; hand-set mornings win."""
        await _require_admin_or_automation(hass, call)
        events = [
            {"title": str(item.get("title") or ""), "start": str(item["start"])}
            for item in call.data["events"]
            if isinstance(item, dict) and item.get("start")
        ]
        try:
            result = await client.wake_from_calendar(
                str(call.data["wake_date"]), events, call.data["lead_minutes"]
            )
        except SolHabitsApiError as err:
            raise HomeAssistantError(f"Sol Habits: {err.detail}") from err
        if result.get("action") in ("set", "cleared"):
            async_dispatcher_send(hass, SIGNAL_WAKE_UPDATED)
        return result

    hass.services.async_register(
        DOMAIN,
        "wake_from_calendar",
        wake_from_calendar,
        vol.Schema(
            {
                vol.Required("wake_date"): cv.date,
                vol.Optional("events", default=[]): vol.All(cv.ensure_list, [dict]),
                vol.Optional("lead_minutes", default=60): vol.All(
                    vol.Coerce(int), vol.Range(min=15, max=240)
                ),
            }
        ),
        supports_response=SupportsResponse.OPTIONAL,
    )
    async def start_deep_work(call: ServiceCall) -> ServiceResponse:
        """Start a deep work session; a session already running is returned unchanged."""
        await _require_admin_or_automation(hass, call)
        try:
            result = await client.deep_work_start(
                intention=call.data.get("intention"), source=call.data["source"]
            )
        except SolHabitsApiError as err:
            raise HomeAssistantError(f"Sol Habits: {err.detail}") from err
        async_dispatcher_send(hass, SIGNAL_DEEP_WORK_UPDATED)
        return {"changed": bool(result.get("changed")), "session": result.get("session")}

    async def stop_deep_work(call: ServiceCall) -> ServiceResponse:
        """Stop the running session. The response says whether one stopped, for a reflection
        reminder; nothing running is not an error."""
        await _require_admin_or_automation(hass, call)
        try:
            result = await client.deep_work_stop(source=call.data["source"])
        except SolHabitsApiError as err:
            raise HomeAssistantError(f"Sol Habits: {err.detail}") from err
        async_dispatcher_send(hass, SIGNAL_DEEP_WORK_UPDATED)
        session = result.get("session") or {}
        return {
            "changed": bool(result.get("changed")),
            "session": result.get("session"),
            "minutes": session.get("minutes", 0),
            "counts": session.get("minutes", 0) >= result.get("minimum_session_minutes", 15),
        }

    deep_work_source = vol.In(["knob", "home_assistant", "voice"])
    hass.services.async_register(
        DOMAIN,
        "start_deep_work",
        start_deep_work,
        vol.Schema(
            {
                vol.Optional("intention"): vol.All(cv.string, vol.Length(max=300)),
                vol.Optional("source", default="home_assistant"): deep_work_source,
            }
        ),
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        "stop_deep_work",
        stop_deep_work,
        vol.Schema({vol.Optional("source", default="home_assistant"): deep_work_source}),
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(DOMAIN, "start_routine", start_routine, START_ROUTINE_SCHEMA)
    hass.services.async_register(
        DOMAIN,
        "school_check",
        school_check,
        vol.Schema({vol.Optional("force", default=False): cv.boolean}),
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN,
        "mark_routine_step",
        mark_routine_step,
        MARK_STEP_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        "advance_routine",
        advance_routine,
        ADVANCE_ROUTINE_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
