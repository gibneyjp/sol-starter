"""Narrow asynchronous client for the loopback Sol Habit Tracker API."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import time
from collections.abc import Mapping
from datetime import date, timedelta
from typing import Any
from urllib.parse import urlencode

from aiohttp import ClientError, ClientResponse, ClientSession, ClientTimeout

_LOGGER = logging.getLogger(__name__)

# How many reads one Habit API batch takes (its MAX_PATHS), and how long a Habit API that has no
# batch route is left alone before it is asked again (it may have been updated meanwhile).
BATCH_MAX = 24
BATCH_RETRY_SECONDS = 600


def answer_version(value: Any) -> str:
    """A short fingerprint of an answer: equal answers give equal versions.

    The Sol app sends back the version of the dashboard it holds; when the new answer has the same
    one, the app is told "unchanged" instead of being sent the same data again.
    """
    text = json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.blake2b(text.encode(), digest_size=8).hexdigest()


def inbox_needs_owner(entry: Any) -> bool:
    """True for a chat entry the user still has to act on (the app's own rule, voice.js)."""
    if not isinstance(entry, dict):
        return False
    if entry.get("status") == "review_required":
        return True
    return any(
        isinstance(p, dict) and p.get("state") == "needs_review" and p.get("kind") != "meal_item"
        for p in entry.get("proposals") or []
    )


class SolHabitsApiError(Exception):
    """A safe, user-facing API failure."""

    def __init__(self, status: int, detail: str, body: Mapping[str, Any] | None = None) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail
        # The error response itself, when it carries more than a message (a gym 409 names the
        # workout already in progress).
        self.body = body


class SolHabitsClient:
    """Call only the habit API operations needed by the Home Assistant UI."""

    def __init__(self, session: ClientSession, api_url: str, api_token: str) -> None:
        self._session = session
        self._api_url = api_url.rstrip("/")
        self._api_token = api_token
        # Writes can wait on Vikunja or SparkyFitness; 15 s still answers before the app's 20 s.
        self._timeout = ClientTimeout(total=15)
        # Set when the Habit API answered that it has no batch route (time.monotonic()).
        self._no_batch_at: float | None = None

    @staticmethod
    def _error(status: int, body: Any) -> SolHabitsApiError:
        """The safe error for a failed answer: which field and why, capped."""
        detail = body.get("detail") if isinstance(body, dict) else None
        if isinstance(detail, list):
            # FastAPI validation errors: say which field and why.
            detail = "; ".join(
                f"{'.'.join(str(p) for p in item.get('loc', [])[1:])}: {item.get('msg')}"
                if isinstance(item, dict)
                else str(item)
                for item in detail[:3]
            )
        if not isinstance(detail, str) or not detail:
            detail = "Habit service request failed"
        return SolHabitsApiError(status, detail[:500], body if isinstance(body, dict) else None)

    async def _response_body(self, response: ClientResponse) -> Any:
        if response.status == 204:
            return None
        try:
            return await response.json(content_type=None)
        except (ValueError, ClientError):
            text = (await response.text())[:500]
            return {"detail": text or "Habit service returned an unreadable response"}

    async def request(
        self,
        method: str,
        path: str,
        *,
        payload: Mapping[str, Any] | None = None,
        idempotency_key: str | None = None,
        confirm_delete: str | None = None,
    ) -> Any:
        """Make one authenticated request without exposing the bearer token."""
        headers = {
            "Accept": "application/json",
            "Authorization": f"Bearer {self._api_token}",
        }
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key[:200]
        if confirm_delete:
            headers["X-Confirm-Delete"] = confirm_delete

        try:
            async with self._session.request(
                method,
                f"{self._api_url}/{path.lstrip('/')}",
                json=dict(payload) if payload is not None else None,
                headers=headers,
                timeout=self._timeout,
            ) as response:
                body = await self._response_body(response)
                if response.status >= 400:
                    raise self._error(response.status, body)
                return body
        except SolHabitsApiError:
            raise
        except (TimeoutError, ClientError) as err:
            raise SolHabitsApiError(503, "Habit service is temporarily unavailable") from err

    async def read_many(self, reads: list[tuple[str, bool]]) -> list[Any]:
        """Several GETs, each ``(path, required)``, answered in order.

        One Habit API request when it has the batch route (the reads then run one after another
        inside the API, which on its single worker is faster than sending them all at once), else
        one request per read as before. A required read that fails raises its own error; an
        optional one that fails is ``None``.
        """
        if not reads:
            return []
        answers = await self._batch([path for path, _ in reads])
        if answers is None:
            return list(
                await asyncio.gather(
                    *(
                        self.request("GET", path) if required else self._optional("GET", path)
                        for path, required in reads
                    )
                )
            )
        out: list[Any] = []
        for (path, required), answer in zip(reads, answers, strict=True):
            status = answer.get("status") if isinstance(answer, dict) else None
            body = answer.get("body") if isinstance(answer, dict) else None
            if isinstance(status, int) and status < 400:
                out.append(body)
            elif required:
                raise self._error(status if isinstance(status, int) else 502, body)
            else:
                _LOGGER.debug("Optional Sol Habits read %s failed: %s", path, status)
                out.append(None)
        return out

    async def _batch(self, paths: list[str]) -> list[Any] | None:
        """All of ``paths`` through the Habit API's batch route; ``None`` when it has none."""
        now = time.monotonic()
        if self._no_batch_at is not None and now - self._no_batch_at < BATCH_RETRY_SECONDS:
            return None
        results: list[Any] = []
        for start in range(0, len(paths), BATCH_MAX):
            query = urlencode([("path", path) for path in paths[start : start + BATCH_MAX]])
            try:
                body = await self.request("GET", f"batch?{query}")
            except SolHabitsApiError as err:
                # An older Habit API has no such route (404, or 405 or 422 from a route that
                # happens to match): read one by one, and ask again later.
                if err.status in (404, 405, 422):
                    self._no_batch_at = now
                    return None
                raise
            part = body.get("results") if isinstance(body, dict) else None
            if not isinstance(part, list):
                self._no_batch_at = now
                return None
            results.extend(part)
        if len(results) != len(paths):
            self._no_batch_at = now
            return None
        self._no_batch_at = None
        return results

    async def dashboard(self, *, day: str | None = None, lean: bool = False) -> dict[str, Any]:
        """Fetch the bounded data needed by all dashboard views.

        ``lean`` (asked for by a Sol app that knows it): the chat's newest 20 entries are left out
        except the ones that still need the user (the app reads the chat's day when the chat
        opens), and today's deep work comes along so the app needs no second command for it.
        """
        day_path = "habits/day" if day is None else f"habits/day?day={day}"
        routine_path = "routines/day" if day is None else f"routines/day?day={day}"
        food_day_path = "food/day" if day is None else f"food/day?day={day}"
        # Rest days around the day shown, read alongside the rest (optional: an older Habit API
        # without rest days leaves the list empty). The window is wide enough that the Pi's
        # clock and the habit day's 4 AM rollover can't push the day out of it.
        base = date.fromisoformat(day) if day else date.today()
        rest_path = f"days/rest?start={base - timedelta(days=16)}&end={base + timedelta(days=2)}"
        reads = [
            (day_path, True),
            ("habits?include_inactive=true&limit=200", True),
            ("analytics/daily", True),
            ("analytics/weekly", True),
            ("analytics/monthly", True),
            ("inbox?limit=20", True),
            ("health", True),
            (routine_path, True),
            ("wake/next", True),
            ("wake/schedule", True),
            ("food/review", True),
            (food_day_path, False),
            ("tasks", False),
            (rest_path, False),
            ("school", False),
            # The gym at a glance for Today (null from a Habit API without it, or on failure).
            ("gym/summary", False),
        ]
        if lean and day is None:
            reads.append(("deep-work", False))
        (
            habit_day,
            habits,
            daily,
            weekly,
            monthly,
            inbox,
            health,
            routine_day,
            wake,
            wake_schedule,
            food_review,
            nutrition,
            tasks,
            rest,
            school,
            gym,
            *extra,
        ) = await self.read_many(reads)
        result = {
            "today": habit_day["habits"],
            "habit_day": {
                "day": habit_day["day"],
                "current_day": habit_day["current_day"],
                "is_current": habit_day["is_current"],
                # Replaced by `features` in websocket.py (`_habit_features`) before the app sees it.
                "api_features": habit_day.get("api_features") or [],
            },
            "habits": habits,
            "analytics": {"daily": daily, "weekly": weekly, "monthly": monthly},
            "inbox": inbox,
            "health": health,
            "routines": routine_day["routines"],
            "wake": wake,
            "wake_schedule": wake_schedule,
            "food_review": food_review,
            "nutrition": nutrition,
            "tasks": tasks,
            "rest_days": [str(d) for d in (rest or {}).get("days", [])],
            "school": school,
            "gym": gym,
        }
        if lean:
            entries = inbox if isinstance(inbox, list) else []
            result["inbox"] = {
                "lean": True,
                "items": [entry for entry in entries if inbox_needs_owner(entry)],
            }
            # None when it was not read (a past day) or the read failed: the app then asks itself.
            result["deep_work"] = extra[0] if extra else None
        return result

    async def _optional(self, method: str, path: str) -> Any:
        """Read a part of the dashboard that may be missing without failing the rest."""
        try:
            return await self.request(method, path)
        except SolHabitsApiError as err:
            _LOGGER.debug("Optional Sol Habits read %s failed: %s", path, err.detail)
            return None

    async def capture_voice(self, capture: Mapping[str, Any]) -> Any:
        """Queue one bounded browser audio capture in the private local inbox."""
        return await self.request("POST", "inbox/audio", payload=capture)

    async def capture_text(self, message: Mapping[str, Any]) -> Any:
        """Queue one typed message from the Sol app's chat for the PC to route."""
        return await self.request("POST", "inbox/text", payload=message)

    async def inbox_day(self, day: str | None = None) -> dict[str, Any]:
        """One Sol day of the chat (oldest first) and the days that have messages.

        Without ``day`` the Habit API's current habit day (4 AM rollover) is used. ``days`` is read
        on the optional path, so a Habit API without the day list returns ``None`` there.
        """
        if day is None:
            current = await self.request("GET", "habits/day")
            day = current.get("current_day") if isinstance(current, dict) else None
            if not day:
                raise SolHabitsApiError(502, "Habit service did not report the current habit day")
        entries, days = await asyncio.gather(
            self._inbox_for_day(str(day)),
            self._optional("GET", "inbox/days?limit=60"),
        )
        return {"day": str(day), "entries": entries, "days": days}

    async def _inbox_for_day(self, day: str) -> list[Any]:
        """A day's entries, oldest first, also from a Habit API that predates the day filter.

        That API rejects ``limit=200`` (422) and ignores ``day``; its newest 100 are filtered here
        instead, so recent days still work until the Habit API is updated.
        """
        try:
            return await self.request("GET", f"inbox?day={day}&limit=200")
        except SolHabitsApiError as err:
            if err.status != 422:
                raise
        recent = await self.request("GET", "inbox?limit=100")
        same_day = [e for e in recent or [] if isinstance(e, dict) and str(e.get("habit_day")) == day]
        return sorted(same_day, key=lambda e: str(e.get("captured_at") or ""))

    async def create_habit(self, habit: Mapping[str, Any]) -> Any:
        """Create a habit."""
        return await self.request("POST", "habits", payload=habit)

    async def update_habit(self, habit_id: str, changes: Mapping[str, Any]) -> Any:
        """Update a habit definition or active state."""
        return await self.request("PATCH", f"habits/{habit_id}", payload=changes)

    async def delete_habit(self, habit_id: str) -> None:
        """Permanently delete a habit after exact server-side confirmation."""
        await self.request(
            "DELETE",
            f"habits/{habit_id}",
            confirm_delete=habit_id,
        )

    async def act(
        self,
        habit_id: str,
        occurrence_id: str,
        action: str,
        *,
        idempotency_key: str,
        minutes: int = 30,
        reason: str | None = None,
        occurred_at: str | None = None,
    ) -> Any:
        """Complete, minimum-complete, skip, or snooze one occurrence.

        ``occurred_at`` (ISO with offset) backdates a done or skip ("I did it at 8 AM"); the API
        checks it lies inside the occurrence's habit day. It is sent as source "dashboard", never
        "home_assistant", so a backdated check-off is never taken for a live one (the Getting up
        grade counts home_assistant times as the moment itself).
        """
        payload: dict[str, Any] = {
            "occurrence_id": occurrence_id,
            "source": "dashboard" if occurred_at else "home_assistant",
        }
        if occurred_at:
            if action == "snooze":
                raise SolHabitsApiError(400, "A time can only be given for done or skip")
            payload["occurred_at"] = occurred_at
        endpoint = action
        if action in {"complete", "minimum"}:
            endpoint = "complete"
            payload["completion"] = "minimum" if action == "minimum" else "full"
        elif action == "skip":
            payload["reason"] = reason
        elif action == "snooze":
            payload["minutes"] = minutes
        else:
            raise SolHabitsApiError(400, "Unsupported habit action")
        return await self.request(
            "POST",
            f"habits/{habit_id}/{endpoint}",
            payload=payload,
            idempotency_key=idempotency_key,
        )

    async def next_wake(self) -> Any:
        """Read the next alarm and the coming mornings."""
        return await self.request("GET", "wake/next")

    async def set_wake_schedule(self, days: list[Mapping[str, Any]]) -> Any:
        """Set one or more weekdays of the weekly wake skeleton."""
        return await self.request("PUT", "wake/schedule", payload={"days": list(days)})

    async def set_wake_override(
        self, wake_date: str, wake_time: str | None, note: str | None = None
    ) -> Any:
        """Set a one-off wake time, or no alarm, for one morning."""
        return await self.request(
            "PUT",
            f"wake/overrides/{wake_date}",
            payload={"wake_time": wake_time, "note": note},
        )

    async def wake_from_calendar(
        self, wake_date: str, events: list[Mapping[str, Any]], lead_minutes: int
    ) -> Any:
        """Move one morning's alarm earlier for an early calendar event, or undo that move."""
        return await self.request(
            "POST",
            "wake/calendar",
            payload={"wake_date": wake_date, "events": list(events), "lead_minutes": lead_minutes},
        )

    async def clear_wake_override(self, wake_date: str) -> None:
        """Return one morning to its weekly default."""
        await self.request("DELETE", f"wake/overrides/{wake_date}")

    async def routine_day(self) -> Any:
        """Read today's routine runs with each step's done and skipped state."""
        return await self.request("GET", "routines/day")

    async def routines(self, *, include_inactive: bool = False) -> Any:
        """List routines with their current steps; paused ones only when asked."""
        path = "routines?include_inactive=true" if include_inactive else "routines"
        return await self.request("GET", path)

    async def create_routine(self, routine: Mapping[str, Any]) -> Any:
        """Create one routine with its ordered steps."""
        return await self.request("POST", "routines", payload=routine)

    async def update_routine(self, routine_id: str, changes: Mapping[str, Any]) -> Any:
        """Change a routine's name, description, days, or active flag."""
        return await self.request("PATCH", f"routines/{routine_id}", payload=changes)

    async def replace_routine_steps(self, routine_id: str, steps: list[Mapping[str, Any]]) -> Any:
        """Replace the ordered step list; known step ids are kept, missing ones archived."""
        return await self.request("PUT", f"routines/{routine_id}/steps", payload={"steps": steps})

    async def habit_history(
        self, habit_id: str, *, limit: int = 120, until: str | None = None
    ) -> Any:
        """Read recent occurrences and events for one habit, newest first, up to ``until``."""
        query = f"limit={limit}" + (f"&until={until}" if until else "")
        return await self.request("GET", f"habits/{habit_id}/history?{query}")

    async def habit_histories(
        self, habit_ids: list[str], *, limit: int = 120, until: str | None = None
    ) -> dict[str, Any]:
        """Several habits' histories at once (one batch); a habit whose read failed is ``None``."""
        query = f"limit={limit}" + (f"&until={until}" if until else "")
        answers = await self.read_many(
            [(f"habits/{habit_id}/history?{query}", False) for habit_id in habit_ids]
        )
        return dict(zip(habit_ids, answers, strict=True))

    async def correct_occurrence(
        self, occurrence_id: str, status: str, reason: str, *, idempotency_key: str
    ) -> Any:
        """Set an occurrence's status directly, recorded as a correction event."""
        return await self.request(
            "POST",
            f"occurrences/{occurrence_id}/correct",
            payload={"status": status, "reason": reason, "source": "dashboard"},
            idempotency_key=idempotency_key,
        )

    async def routine_action(
        self,
        routine_id: str,
        action: str,
        *,
        source: str,
        idempotency_key: str | None = None,
        step_id: str | None = None,
        completion: str = "full",
        except_step_ids: list[str] | None = None,
        started_by: str = "manual",
        day: str | None = None,
        occurred_at: str | None = None,
    ) -> Any:
        """Start a routine day, mark, skip, or undo one step, or complete the remaining steps."""
        payload: dict[str, Any] = {"source": source}
        if day is not None:
            payload["day"] = day
        if occurred_at is not None:
            payload["occurred_at"] = occurred_at
        if action == "start":
            path = f"routines/{routine_id}/start"
            payload["started_by"] = started_by
        elif action in {"done", "undo", "skip"}:
            if step_id is None:
                raise SolHabitsApiError(400, "A routine step is required")
            path = f"routines/{routine_id}/steps/{step_id}/{action}"
            if action == "done":
                payload["completion"] = completion
        elif action == "complete":
            path = f"routines/{routine_id}/complete"
            payload["completion"] = completion
            payload["except_step_ids"] = list(except_step_ids or [])
        else:
            raise SolHabitsApiError(400, "Unsupported routine action")
        return await self.request(
            "POST", path, payload=payload, idempotency_key=idempotency_key
        )

    async def voice_proposal(
        self,
        entry_id: str,
        index: int,
        action: str,
        *,
        quantity: float | None = None,
        unit: str | None = None,
    ) -> Any:
        """Apply, undo, or dismiss one Voice Inbox proposal; a meal apply may carry an amount."""
        if action not in {"apply", "undo", "dismiss"}:
            raise SolHabitsApiError(400, "Unsupported proposal action")
        payload = None
        if action == "apply" and quantity is not None:
            payload = {"quantity": quantity, "unit": unit}
        return await self.request(
            "POST", f"inbox/{entry_id}/proposals/{index}/{action}", payload=payload
        )

    async def voice_retry(self, entry_id: str) -> Any:
        """Re-run one recording through the current PC pipeline."""
        return await self.request("POST", f"inbox/{entry_id}/retry")

    async def food_label(self, entry_id: str, index: int, text: str) -> Any:
        """Send pasted label or macro text for one Food review item."""
        return await self.request(
            "POST", f"inbox/{entry_id}/proposals/{index}/label", payload={"text": text}
        )

    async def weekly_review(self, *, day: str | None = None) -> Any:
        """Read the Monday-to-Sunday review for the week containing ``day``."""
        path = "review/weekly" if day is None else f"review/weekly?day={day}"
        return await self.request("GET", path)

    async def create_task(self, task: Mapping[str, Any]) -> Any:
        """Add one task to Vikunja through the Habit API."""
        return await self.request("POST", "tasks", payload=task)

    async def task_action(self, task_id: int, action: str) -> Any:
        """Complete, reopen, focus, or unfocus one Vikunja task."""
        if action in {"complete", "reopen"}:
            return await self.request("POST", f"tasks/{task_id}/{action}")
        method = "PUT" if action == "focus" else "DELETE"
        return await self.request(method, f"tasks/{task_id}/focus")

    async def tasks_completed(self, page: int = 1) -> Any:
        """One page of finished Vikunja tasks, the most recently finished first."""
        return await self.request("GET", f"tasks/completed?page={int(page)}")

    async def task_reschedule(self, task_id: int, due_date: str | None) -> Any:
        """Move one Vikunja task to another day, or take its date away with None."""
        return await self.request("PUT", f"tasks/{task_id}/due", payload={"due_date": due_date})

    async def rest_day(self, day: str, rest: bool, reason: str | None = None) -> Any:
        """Mark a habit day as rest (skips its open habits, no grade), or undo that."""
        if rest:
            payload = {"reason": reason} if reason else {}
            return await self.request("PUT", f"days/{day}/rest", payload=payload)
        return await self.request("DELETE", f"days/{day}/rest")

    # Travel mode: every call answers with the same shape (active, the open period, past ones).

    async def travel(self) -> Any:
        """Whether travel mode is on, since when, and the habits it keeps."""
        return await self.request("GET", "travel")

    async def travel_set(self, habit_ids: list[str], start_day: str | None = None) -> Any:
        """Turn travel mode on, or change the kept habits (and the start) while it is on."""
        payload: dict[str, Any] = {"habit_ids": habit_ids}
        if start_day is not None:
            payload["start_day"] = start_day
        return await self.request("PUT", "travel", payload=payload)

    async def travel_clear(self) -> Any:
        """Turn travel mode off; today is a normal day again."""
        return await self.request("DELETE", "travel")

    async def school_check(self, *, force: bool = False) -> Any:
        """Re-read the Canvas feed when due and claim the school reminders due now."""
        return await self.request("POST", f"school/check?force={'true' if force else 'false'}")

    async def school(self) -> Any:
        """Upcoming school assignments, without reading the feed or claiming reminders."""
        return await self.request("GET", "school")

    async def month_grades(self, *, day: str | None = None) -> Any:
        """Read every habit day's grade in the calendar month containing ``day``."""
        path = "grades/month" if day is None else f"grades/month?day={day}"
        return await self.request("GET", path)

    # --- Finance ------------------------------------------------------------------------------

    async def finance(self, *, refresh: bool = False) -> Any:
        """Net worth, assets, what is owed and each account's balance, read from Sure."""
        return await self.request("GET", "finance?refresh=true" if refresh else "finance")

    async def finance_analytics(self, *, months: int = 6, refresh: bool = False) -> Any:
        """Where the spending goes: by month, week and category, from Sure."""
        query = f"finance/analytics?months={int(months)}"
        return await self.request("GET", f"{query}&refresh=true" if refresh else query)

    # --- Deep work ------------------------------------------------------------------------

    async def food_week(self, *, day: str | None = None) -> Any:
        """The Monday-to-Sunday week holding ``day``: food logged per day against the goals."""
        return await self.request("GET", self._query("food/week", {"day": day}))

    async def deep_work(self, *, day: str | None = None) -> Any:
        """One habit day's deep work: sessions, score so far, and reflections still owed."""
        return await self.request("GET", self._query("deep-work", {"day": day}))

    async def deep_work_range(self, *, start: str | None = None, end: str | None = None) -> Any:
        """Deep work for every habit day of a span: per-day totals and the sessions."""
        query = self._query("deep-work/range", {"start": start, "end": end})
        return await self.request("GET", query)

    async def deep_work_start(
        self,
        *,
        intention: str | None,
        source: str,
        items: list[Mapping[str, Any]] | None = None,
    ) -> Any:
        """Start a session; returns the running one unchanged if there already is one."""
        payload: dict[str, Any] = {"source": source}
        if intention:
            payload["intention"] = intention
        if items:
            payload["items"] = list(items)
        return await self.request("POST", "deep-work/start", payload=payload)

    async def deep_work_stop(self, *, source: str) -> Any:
        """Stop the running session; changes nothing when none is running."""
        return await self.request("POST", "deep-work/stop", payload={"source": source})

    async def deep_work_reflect(self, session_id: str, reflection: Mapping[str, Any]) -> Any:
        return await self.request(
            "POST", f"deep-work/sessions/{session_id}/reflection", payload=reflection
        )

    async def deep_work_log(self, entry: Mapping[str, Any]) -> Any:
        """Log a finished block after the fact."""
        return await self.request("POST", "deep-work/sessions", payload=entry)

    async def deep_work_update(self, session_id: str, changes: Mapping[str, Any]) -> Any:
        return await self.request("PATCH", f"deep-work/sessions/{session_id}", payload=changes)

    async def deep_work_delete(self, session_id: str) -> None:
        await self.request("DELETE", f"deep-work/sessions/{session_id}")

    async def deep_work_items(self, session_id: str, items: list[Mapping[str, Any]]) -> Any:
        """Replace a session's checklist."""
        return await self.request(
            "PUT", f"deep-work/sessions/{session_id}/items", payload={"items": list(items)}
        )

    async def deep_work_tasks_retry(self, session_id: str) -> Any:
        return await self.request("POST", f"deep-work/sessions/{session_id}/tasks/retry")

    async def deep_work_suggestions(self) -> Any:
        """Unfinished checklist items whose Vikunja task is still open."""
        return await self.request("GET", "deep-work/suggestions")

    # --- Sol Gym -------------------------------------------------------------------------

    @staticmethod
    def _query(path: str, params: Mapping[str, Any]) -> str:
        present = {key: value for key, value in params.items() if value not in (None, "")}
        return f"{path}?{urlencode(present)}" if present else path

    async def gym(self) -> Any:
        """Day types, the suggested next day, the workout in progress, and recent workouts."""
        return await self.request("GET", "gym")

    async def gym_day_types_save(self, day_types: list[Mapping[str, Any]]) -> Any:
        """Replace the day types in the order given; a missing one is archived."""
        return await self.request("PUT", "gym/day-types", payload={"day_types": list(day_types)})

    async def gym_exercises(
        self, *, q: str | None = None, area: str | None = None, include_archived: bool = False
    ) -> Any:
        """Exercises by name, optionally searched or limited to one area, with the last set,
        the last workout's sets and the best set. Archived lifts only when asked for."""
        query = {"q": q, "area": area, "include_archived": "true" if include_archived else None}
        return await self.request("GET", self._query("gym/exercises", query))

    async def gym_exercise_archive(self, exercise_id: str, archived: bool) -> Any:
        """Hide a lift from the list (or bring it back); returns the exercise."""
        return await self.request(
            "POST", f"gym/exercises/{exercise_id}/archive", payload={"archived": archived}
        )

    async def gym_exercise_save(self, exercise: Mapping[str, Any]) -> Any:
        """Create a custom exercise, or edit one when it carries an id."""
        return await self.request("POST", "gym/exercises", payload=exercise)

    async def gym_workout_start(self, start: Mapping[str, Any]) -> Any:
        """Start a workout; the Habit API deduplicates on the idempotency key in the body."""
        return await self.request("POST", "gym/workouts", payload=start)

    async def gym_workout(self, workout_id: str) -> Any:
        """One workout with its sets grouped by exercise."""
        return await self.request("GET", f"gym/workouts/{workout_id}")

    async def gym_workout_update(self, workout_id: str, changes: Mapping[str, Any]) -> Any:
        """Rename, note, change the day, finish, or reopen one workout."""
        return await self.request("PATCH", f"gym/workouts/{workout_id}", payload=changes)

    async def gym_workout_delete(self, workout_id: str) -> None:
        """Delete one workout and its sets."""
        await self.request("DELETE", f"gym/workouts/{workout_id}")

    async def gym_set_add(self, workout_id: str, entry: Mapping[str, Any]) -> Any:
        """Log one set; the Habit API deduplicates on the idempotency key in the body."""
        return await self.request("POST", f"gym/workouts/{workout_id}/sets", payload=entry)

    async def gym_set_update(self, set_id: str, changes: Mapping[str, Any]) -> Any:
        """Change one set's weight or reps."""
        return await self.request("PATCH", f"gym/sets/{set_id}", payload=changes)

    async def gym_set_delete(self, set_id: str) -> Any:
        """Delete one set; returns its workout."""
        return await self.request("DELETE", f"gym/sets/{set_id}")

    async def gym_history(
        self, *, start: str | None = None, end: str | None = None, limit: int | None = None
    ) -> Any:
        """Finished workouts, newest first."""
        query = {"from": start, "to": end, "limit": limit}
        return await self.request("GET", self._query("gym/workouts", query))

    async def gym_set_log(self, *, start: str | None = None, end: str | None = None) -> Any:
        """Every set of the finished workouts, newest first, with records and all-time bests."""
        return await self.request("GET", self._query("gym/set-log", {"from": start, "to": end}))

    async def gym_heatmap(self, *, start: str | None = None, end: str | None = None) -> Any:
        """Muscle load over Sol days, in total and week by week."""
        return await self.request("GET", self._query("gym/heatmap", {"from": start, "to": end}))

    async def gym_reports(self, *, weeks: int | None = None) -> Any:
        """Weekly totals, lift progress, records, balance, and rotation counts."""
        return await self.request("GET", self._query("gym/reports", {"weeks": weeks}))
