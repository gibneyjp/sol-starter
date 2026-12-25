"""Sol Habits sensors: the next Sol Wake alarm, and read-only day summaries.

The day summaries exist so a wall display signed in with a non-admin account can show today's
habits, routine steps, calories, open tasks, school work, the day's grade and a running deep
work session. Every Sol Habits WebSocket command is admin-only; these sensors expose only names,
times, done states, totals and scores, plus the running session's purpose, and offer no way to
change anything.
"""

from __future__ import annotations

import logging
import time
from datetime import date, timedelta
from typing import Any

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.typing import ConfigType, DiscoveryInfoType
from homeassistant.util import dt as dt_util

from .api_client import SolHabitsApiError, SolHabitsClient
from .const import DOMAIN, SIGNAL_DEEP_WORK_UPDATED, SIGNAL_WAKE_UPDATED

_LOGGER = logging.getLogger(__name__)
SCAN_INTERVAL = timedelta(seconds=60)


async def async_setup_platform(
    hass: HomeAssistant,
    config: ConfigType,
    async_add_entities: AddEntitiesCallback,
    discovery_info: DiscoveryInfoType | None = None,
) -> None:
    """Create the sensor when the integration loads it; it has no YAML of its own."""
    if discovery_info is None:
        return
    client = hass.data[DOMAIN]
    async_add_entities(
        [
            SolNextWakeSensor(client),
            SolTodaySensor(client),
            SolCaloriesTodaySensor(client),
            SolTasksOpenSensor(client),
            SolGradeTodaySensor(client),
            SolDeepWorkNowSensor(client),
        ],
        update_before_add=True,
    )


class SolNextWakeSensor(SensorEntity):
    """The next planned wake time from the Habit API.

    If the API is briefly unavailable the last known time is kept and marked stale, so a
    down API cannot silently cancel the alarm.
    """

    _attr_name = "Sol Next Wake"
    _attr_unique_id = "sol_habits_next_wake"
    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_icon = "mdi:alarm"

    def __init__(self, client: SolHabitsClient) -> None:
        self._client = client
        self._attributes: dict[str, Any] = {"stale": False}
        self._loaded = False
        self._warned = False

    @property
    def available(self) -> bool:
        return self._loaded

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._attributes

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(
            async_dispatcher_connect(self.hass, SIGNAL_WAKE_UPDATED, self._refresh_now)
        )

    async def _refresh_now(self) -> None:
        await self.async_update()
        self.async_write_ha_state()

    async def async_update(self) -> None:
        try:
            plan = await self._client.next_wake()
        except SolHabitsApiError as err:
            self._attributes = {**self._attributes, "stale": True}
            if not self._warned:
                _LOGGER.warning("Sol Next Wake is keeping its last value: %s", err.detail)
                self._warned = True
            return
        self._warned = False
        self._loaded = True
        upcoming = plan.get("next")
        self._attr_native_value = (
            dt_util.parse_datetime(upcoming["wake_at"]) if upcoming else None
        )
        self._attributes = {
            "stale": False,
            "wake_date": upcoming["wake_date"] if upcoming else None,
            "source": upcoming["source"] if upcoming else None,
            "note": upcoming.get("note") if upcoming else None,
            "timezone": plan.get("timezone"),
            "upcoming": [
                {
                    "wake_date": item["wake_date"],
                    "wake_time": item["wake_time"],
                    "source": item["source"],
                }
                for item in plan.get("upcoming", [])
            ],
        }


# Occurrence statuses that need nothing more today.
CLOSED_HABIT_STATUSES = {"completed", "minimum_completed", "skipped", "canceled"}


class SolTodaySensor(SensorEntity):
    """How many of today's habits and routine steps are still open, with the lists.

    On an API failure the last lists are kept and marked stale rather than going blank.
    """

    _attr_name = "Sol Today Open"
    _attr_unique_id = "sol_habits_today_open"
    _attr_icon = "mdi:format-list-checks"
    _attr_native_unit_of_measurement = "open"

    def __init__(self, client: SolHabitsClient) -> None:
        self._client = client
        self._attributes: dict[str, Any] = {"stale": False}
        self._loaded = False
        self._warned = False

    @property
    def available(self) -> bool:
        return self._loaded

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._attributes

    async def async_update(self) -> None:
        try:
            habit_day = await self._client.request("GET", "habits/day")
            routine_day = await self._client.request("GET", "routines/day")
        except SolHabitsApiError as err:
            self._attributes = {**self._attributes, "stale": True}
            if not self._warned:
                _LOGGER.warning("Sol Today Open is keeping its last value: %s", err.detail)
                self._warned = True
            return
        self._warned = False
        self._loaded = True
        habits = [
            {
                "name": item["habit"]["name"],
                "status": item["occurrence"]["status"],
                "done": item["occurrence"]["status"] in CLOSED_HABIT_STATUSES,
                # The habit's usual time of day ("HH:MM"), so a wall display can order them.
                "time": str(item["habit"].get("preferred_time") or "")[:5] or None,
            }
            for item in habit_day.get("habits", [])[:30]
        ]
        routines = [
            {
                "name": run["name"],
                "status": run["status"],
                "completed_steps": run["completed_steps"],
                "total_steps": run["total_steps"],
                "steps": [
                    {"name": step["name"], "done": step["done"]}
                    for step in run.get("steps", [])[:30]
                ],
            }
            for run in routine_day.get("routines", [])[:10]
        ]
        open_habits = sum(1 for habit in habits if not habit["done"])
        open_steps = sum(r["total_steps"] - r["completed_steps"] for r in routines)
        self._attr_native_value = open_habits + open_steps
        self._attributes = {
            "stale": False,
            "day": habit_day.get("day"),
            "open_habits": open_habits,
            "open_steps": open_steps,
            "habits": habits,
            "routines": routines,
        }


class SolCaloriesTodaySensor(SensorEntity):
    """Calories logged today in SparkyFitness, with the day's goal.

    Unknown while SparkyFitness cannot be read, so a zero is never shown by mistake.
    """

    _attr_name = "Sol Calories Today"
    _attr_unique_id = "sol_habits_calories_today"
    _attr_icon = "mdi:fire"
    _attr_native_unit_of_measurement = "kcal"

    def __init__(self, client: SolHabitsClient) -> None:
        self._client = client
        self._attributes: dict[str, Any] = {"available": False}
        self._loaded = False

    @property
    def available(self) -> bool:
        return self._loaded

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._attributes

    async def async_update(self) -> None:
        try:
            food = await self._client.request("GET", "food/day")
        except SolHabitsApiError as err:
            _LOGGER.debug("Sol Calories Today could not read food totals: %s", err.detail)
            self._loaded = False
            return
        self._loaded = True
        totals = food.get("totals") if food.get("available") else None
        goals = food.get("goals") if food.get("available") else None
        eaten = round(totals["calories"]) if totals else None
        goal = round(goals["calories"]) if goals and goals.get("calories") else None
        self._attr_native_value = eaten
        self._attributes = {
            "available": bool(food.get("available")),
            "reason": food.get("reason"),
            "day": food.get("day"),
            "goal": goal,
            "remaining": goal - eaten if goal is not None and eaten is not None else None,
            "entries": food.get("entry_count"),
        }
        # Macro totals in grams, and their goals where SparkyFitness has one. SparkyFitness
        # sets no fiber goal and reports fiber per item only, so it is summed here. Only
        # totals are exposed: food names stay admin-only.
        for macro in ("protein", "carbs", "fat"):
            value = totals.get(macro) if totals else None
            target = goals.get(macro) if goals else None
            self._attributes[macro] = round(value) if value is not None else None
            self._attributes[f"{macro}_goal"] = round(target) if target else None
        items = (food.get("items") or []) if totals else []
        self._attributes["fiber"] = (
            round(sum(item.get("fiber") or 0 for item in items)) if totals else None
        )


# How many titles of each kind a sensor carries; a wall display shows fewer than this.
MAX_TITLES = 12
# Vikunja and the grade maths are slower than the habit day; read them less often.
SLOW_REFRESH_SECONDS = 120


def _short(text: Any, limit: int = 90) -> str:
    return str(text or "").strip()[:limit]


class SolTasksOpenSensor(SensorEntity):
    """Open tasks that matter today (overdue, due today, focus) and this week's school work.

    Titles and due times only: no notes, links or project contents. On a failure the last
    lists are kept and marked stale rather than going blank.
    """

    _attr_name = "Sol Tasks Open"
    _attr_unique_id = "sol_habits_tasks_open"
    _attr_icon = "mdi:checkbox-marked-circle-outline"
    _attr_native_unit_of_measurement = "open"

    def __init__(self, client: SolHabitsClient) -> None:
        self._client = client
        self._attributes: dict[str, Any] = {"stale": False, "connected": False}
        self._loaded = False
        self._next_read = 0.0

    @property
    def available(self) -> bool:
        return self._loaded

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._attributes

    async def async_update(self) -> None:
        if self._loaded and time.monotonic() < self._next_read:
            return
        try:
            board = await self._client.request("GET", "tasks")
        except SolHabitsApiError as err:
            self._attributes = {**self._attributes, "stale": True}
            _LOGGER.debug("Sol Tasks Open is keeping its last value: %s", err.detail)
            return
        try:
            school = await self._client.school()
        except SolHabitsApiError:
            school = None
        self._next_read = time.monotonic() + SLOW_REFRESH_SECONDS
        self._loaded = True

        assignments = [a for a in (school or {}).get("upcoming", []) if a.get("done") is not True]
        # School assignments are Vikunja tasks too; list each once, under School.
        school_task_ids = {a["task_id"] for a in assignments if a.get("task_id") is not None}
        today = date.fromisoformat(str(board["today"]))
        groups = board.get("groups") or {}
        focus_ids = {f["task_id"] for f in board.get("focus", []) if not f.get("done")}

        def rows(name: str) -> list[dict[str, Any]]:
            out = []
            for task in groups.get(name, []):
                if task.get("done") or task["id"] in school_task_ids:
                    continue
                due = task.get("due_date")
                out.append(
                    {
                        "title": _short(task["title"]),
                        "due_date": due,
                        "days_late": (today - date.fromisoformat(due)).days if due else None,
                        "focus": task["id"] in focus_ids or bool(task.get("focused")),
                    }
                )
            return out

        overdue = rows("overdue")
        due_today = rows("today")
        listed = {row["title"] for row in overdue + due_today}
        # Focus tasks that are not already listed as overdue or due today.
        focus = [
            {"title": _short(f["title"])}
            for f in board.get("focus", [])
            if not f.get("done") and _short(f["title"]) not in listed
        ]
        self._attr_native_value = len(overdue) + len(due_today)
        self._attributes = {
            "stale": False,
            "connected": bool(board.get("connected")),
            "error": board.get("error"),
            "day": str(board["today"]),
            "overdue": overdue[:MAX_TITLES],
            "due_today": due_today[:MAX_TITLES],
            "focus": focus[:MAX_TITLES],
            "overdue_count": len(overdue),
            "due_today_count": len(due_today),
            "upcoming_count": len(rows("upcoming")),
            "school_configured": bool((school or {}).get("configured")),
            "school": [
                {
                    "title": _short(a["title"]),
                    "course": _short(a.get("course"), 30) or None,
                    "due_at": a["due_at"],
                }
                for a in assignments[:MAX_TITLES]
            ],
        }


class SolGradeTodaySensor(SensorEntity):
    """Today's provisional grade, with yesterday's and the month's average for comparison.

    Letters and scores only. Unknown while the grade cannot be read, never a made-up grade.
    """

    _attr_name = "Sol Grade Today"
    _attr_unique_id = "sol_habits_grade_today"
    _attr_icon = "mdi:alpha-a-box-outline"

    def __init__(self, client: SolHabitsClient) -> None:
        self._client = client
        self._attributes: dict[str, Any] = {"stale": False}
        self._loaded = False
        self._next_read = 0.0

    @property
    def available(self) -> bool:
        return self._loaded

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._attributes

    async def async_update(self) -> None:
        if self._loaded and time.monotonic() < self._next_read:
            return
        try:
            month = await self._client.month_grades()
        except SolHabitsApiError as err:
            self._attributes = {**self._attributes, "stale": True}
            _LOGGER.debug("Sol Grade Today is keeping its last value: %s", err.detail)
            return
        self._next_read = time.monotonic() + SLOW_REFRESH_SECONDS
        self._loaded = True
        current = str(month["current_day"])
        days = {str(day["day"]): day for day in month.get("days", [])}
        today = days.get(current) or {}
        previous = days.get(str(date.fromisoformat(current) - timedelta(days=1))) or {}

        def rounded(value: Any) -> int | None:
            return round(value) if value is not None else None

        self._attr_native_value = today.get("letter")
        self._attributes = {
            "stale": False,
            "day": current,
            "status": today.get("status"),
            "final": bool(today.get("final")),
            "score": rounded(today.get("score")),
            "categories": {
                category["key"]: rounded(category.get("score"))
                for category in today.get("categories", [])
            },
            # Yesterday is missing on the first of a month; the card then leaves it out.
            "yesterday_letter": previous.get("letter"),
            "yesterday_score": rounded(previous.get("score")),
            "month_letter": month.get("average_letter"),
            "month_score": rounded(month.get("average_score")),
            "graded_days": month.get("graded_days"),
        }


# The longest purpose a wall display shows; the API accepts up to 300 characters.
MAX_INTENTION = 160


# The running session's checklist as a wall display lists it.
MAX_ITEMS = 10
MAX_ITEM_TEXT = 60


def _intention(text: Any) -> str:
    """Whitespace-normalised purpose, at most MAX_INTENTION characters; "" when there is none."""
    return " ".join(str(text or "").split())[:MAX_INTENTION].rstrip()


def _items(items: Any) -> list[dict[str, Any]]:
    """The checklist's texts (cut to MAX_ITEM_TEXT) and ticks; [] for a one-line intention."""
    result = []
    for item in list(items or [])[:MAX_ITEMS]:
        text = " ".join(str(item.get("text") or "").split())[:MAX_ITEM_TEXT].rstrip()
        if text:
            result.append({"text": text, "done": bool(item.get("done"))})
    return result


class SolDeepWorkNowSensor(SensorEntity):
    """Whether a deep work session is running, its purpose, and today's raw minutes.

    A wall display shows its focus screen from this. Only the running session's start, source,
    purpose and checklist (texts and ticks) leave the API: no reflections, ratings, notes on what
    was done, session lists, ids or Vikunja links. The purpose and checklist stay out of the
    recorder's history. On an API failure the last values
    are kept and marked stale; it is unavailable until the first good read.
    """

    _attr_name = "Sol Deep Work Now"
    _attr_unique_id = "sol_habits_deep_work_now"
    _attr_icon = "mdi:head-lightbulb-outline"
    # Home Assistant's Entity merges this into the attributes the recorder leaves out.
    _unrecorded_attributes = frozenset({"intention", "items"})

    def __init__(self, client: SolHabitsClient) -> None:
        self._client = client
        self._attributes: dict[str, Any] = {"stale": False}
        self._loaded = False
        self._warned = False

    @property
    def available(self) -> bool:
        return self._loaded

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._attributes

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(
            async_dispatcher_connect(self.hass, SIGNAL_DEEP_WORK_UPDATED, self._refresh_now)
        )

    async def _refresh_now(self) -> None:
        await self.async_update()
        self.async_write_ha_state()

    async def async_update(self) -> None:
        try:
            day = await self._client.deep_work()
        except SolHabitsApiError as err:
            self._attributes = {**self._attributes, "stale": True}
            if not self._warned:
                _LOGGER.warning("Sol Deep Work Now is keeping its last value: %s", err.detail)
                self._warned = True
            return
        self._warned = False
        self._loaded = True
        active = day.get("active") or None
        self._attr_native_value = "running" if active else "idle"
        self._attributes = {
            "stale": False,
            "started_at": str(active["started_at"]) if active else None,
            "start_source": active.get("start_source") if active else None,
            "intention": _intention(active.get("intention")) if active else "",
            "items": _items(active.get("items")) if active else [],
            # The day's raw minutes already run the open session up to now; adding the active
            # session's minutes again would count it twice.
            "minutes_today": int(day.get("minutes") or 0),
            "target_minutes": int(day.get("target_minutes") or 0),
            "stretch_minutes": int(day.get("stretch_minutes") or 0),
            "day": str(day.get("day")) if day.get("day") else None,
        }
