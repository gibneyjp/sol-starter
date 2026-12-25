"""Minimal client for the user's Vikunja task store.

Vikunja owns tasks and projects; Sol reads open tasks, adds new ones, and marks them done or not
done. It uses Vikunja's v2 API because upstream says v1 will eventually go away.

The token is a scoped Vikunja API token (task read, create, update and delete; project read).
Delete is used only to undo a task that a voice note added; without it that Undo marks the task
done instead. It never
leaves the Pi, and Home Assistant never talks to Vikunja directly.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

# Vikunja's zero time; it means "no date set".
NO_DATE = "0001-01-01T00:00:00Z"
# Open tasks are read in pages; this bounds one board load.
MAX_PAGES = 10


class VikunjaError(RuntimeError):
    pass


class VikunjaNotFound(VikunjaError):
    pass


class VikunjaForbidden(VikunjaError):
    """The token lacks the permission for this call."""


class VikunjaClient:
    def __init__(self, base_url: str, token: str, timeout_seconds: float = 10) -> None:
        if not token:
            raise VikunjaError("Vikunja is not connected (no API token configured)")
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout_seconds = timeout_seconds

    def _request(
        self,
        method: str,
        path: str,
        *,
        query: dict[str, Any] | None = None,
        body: dict[str, Any] | None = None,
        content_type: str = "application/json",
    ) -> Any:
        url = f"{self.base_url}/api/v2{path}"
        if query:
            url = f"{url}?{urllib.parse.urlencode(query)}"
        request = urllib.request.Request(
            url,
            method=method,
            data=None if body is None else json.dumps(body).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/json",
                **({"Content-Type": content_type} if body is not None else {}),
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_seconds) as response:
                payload = response.read()
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:300]
            if exc.code == 404:
                raise VikunjaNotFound("that task no longer exists in Vikunja") from exc
            if exc.code in {401, 403}:
                raise VikunjaForbidden(f"Vikunja refused the token ({exc.code})") from exc
            raise VikunjaError(f"Vikunja returned {exc.code}: {detail}") from exc
        except (urllib.error.URLError, TimeoutError) as exc:
            reason = getattr(exc, "reason", exc)
            raise VikunjaError(f"Vikunja is unreachable: {reason}") from exc
        return json.loads(payload) if payload else None

    def open_tasks(self) -> list[dict[str, Any]]:
        tasks: list[dict[str, Any]] = []
        for page in range(1, MAX_PAGES + 1):
            result = self._request(
                "GET",
                "/tasks",
                query={"filter": "done = false", "page": page, "per_page": 50},
            )
            tasks.extend(result.get("items") or [])
            if page >= int(result.get("total_pages") or 1):
                break
        return tasks

    def done_tasks(self, *, page: int = 1, per_page: int = 25) -> dict[str, Any]:
        """One page of finished tasks, the most recently finished first.

        A repeating task never shows here: Vikunja keeps it open with its next due date.
        """
        return self._request(
            "GET",
            "/tasks",
            query={
                "filter": "done = true",
                "sort_by": "done_at",
                "order_by": "desc",
                "page": page,
                "per_page": per_page,
            },
        )

    def projects(self) -> list[dict[str, Any]]:
        result = self._request("GET", "/projects", query={"is_archived": "false", "per_page": 50})
        # Saved filters come back as pseudo-projects with negative ids; tasks cannot be added there.
        return [project for project in result.get("items") or [] if project["id"] > 0]

    def create_task(self, project_id: int, fields: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", f"/projects/{project_id}/tasks", body=fields)

    def set_done(self, task_id: int, done: bool) -> dict[str, Any]:
        # A repeating task marked done stays open in Vikunja with its due date moved forward.
        return self._request(
            "PATCH",
            f"/tasks/{task_id}",
            body={"done": done},
            content_type="application/merge-patch+json",
        )

    def set_due(self, task_id: int, due_date: str) -> dict[str, Any]:
        """Move a task to a new due date: an ISO timestamp, or NO_DATE to take its date away."""
        return self._request(
            "PATCH",
            f"/tasks/{task_id}",
            body={"due_date": due_date},
            content_type="application/merge-patch+json",
        )

    def update_task(self, task_id: int, fields: dict[str, Any]) -> dict[str, Any]:
        """Change some of a task's fields (title, due date) and leave the rest as they are."""
        return self._request(
            "PATCH",
            f"/tasks/{task_id}",
            body=fields,
            content_type="application/merge-patch+json",
        )

    def delete_task(self, task_id: int) -> None:
        self._request("DELETE", f"/tasks/{task_id}")
