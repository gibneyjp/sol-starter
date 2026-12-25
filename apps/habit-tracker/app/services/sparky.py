"""Minimal client for the user's SparkyFitness server (meal logging).

Food search uses SparkyFitness's REST API, which returns structured foods with serving variants.
Logging and custom foods go through its MCP tool ``sparky_manage_food`` because that path already
resolves units, saves provider foods into the library, and avoids duplicates. Entries are found and
deleted through REST so undo works by id.

The API key is the user's write-scoped SparkyFitness key. It never leaves the Pi: the voice
worker reaches food search only through the Habit API's worker proxy.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

MCP_PROTOCOL_VERSION = "2025-06-18"


class SparkyError(RuntimeError):
    pass


class SparkyClient:
    def __init__(self, base_url: str, api_key: str, timeout_seconds: float = 30) -> None:
        if not api_key:
            raise SparkyError("SparkyFitness is not connected (no API key configured)")
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds

    # --- transport -----------------------------------------------------------------------

    def _http(
        self,
        method: str,
        path: str,
        *,
        body: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, bytes, dict[str, str]]:
        request = urllib.request.Request(
            f"{self.base_url}{path}",
            method=method,
            data=None if body is None else json.dumps(body).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Accept": "application/json",
                **({"Content-Type": "application/json"} if body is not None else {}),
                **(headers or {}),
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_seconds) as response:
                return response.status, response.read(), dict(response.headers)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:300]
            raise SparkyError(f"SparkyFitness returned {exc.code}: {detail}") from exc
        except urllib.error.URLError as exc:
            raise SparkyError(f"SparkyFitness is unreachable: {exc.reason}") from exc

    def _json(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        _, payload, _ = self._http(method, path, body=body)
        return json.loads(payload) if payload else None

    @staticmethod
    def _rpc_result(payload: bytes, content_type: str) -> dict[str, Any]:
        """Return the JSON-RPC message from a plain JSON or server-sent-events response."""
        text = payload.decode("utf-8", errors="replace")
        if "text/event-stream" in content_type:
            messages = [
                json.loads(line[5:].strip())
                for line in text.splitlines()
                if line.startswith("data:") and line[5:].strip()
            ]
            message = next((m for m in reversed(messages) if "id" in m), None)
            if message is None:
                raise SparkyError("SparkyFitness MCP sent no reply")
        else:
            message = json.loads(text)
        if "error" in message:
            raise SparkyError(f"SparkyFitness MCP error: {message['error'].get('message')}")
        return message["result"]

    def call_tool(self, name: str, arguments: dict[str, Any]) -> str:
        """Run one MCP tool call in a fresh session and return its text output."""
        accept = {"Accept": "application/json, text/event-stream"}
        _, payload, headers = self._http(
            "POST",
            "/mcp",
            body={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": MCP_PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": {"name": "sol-habits", "version": "0.1"},
                },
            },
            headers=accept,
        )
        lowered = {key.lower(): value for key, value in headers.items()}
        session = lowered.get("mcp-session-id")
        self._rpc_result(payload, lowered.get("content-type", ""))
        session_headers = {
            **accept,
            "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
            **({"Mcp-Session-Id": session} if session else {}),
        }
        self._http(
            "POST",
            "/mcp",
            body={"jsonrpc": "2.0", "method": "notifications/initialized"},
            headers=session_headers,
        )
        _, payload, headers = self._http(
            "POST",
            "/mcp",
            body={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            },
            headers=session_headers,
        )
        lowered = {key.lower(): value for key, value in headers.items()}
        result = self._rpc_result(payload, lowered.get("content-type", ""))
        text = "\n".join(
            part.get("text", "") for part in result.get("content", []) if part.get("type") == "text"
        )
        if result.get("isError"):
            raise SparkyError(text[:300] or "SparkyFitness tool call failed")
        return text

    def _manage_food(self, arguments: dict[str, Any]) -> str:
        text = self.call_tool("sparky_manage_food", arguments)
        if not text.lstrip().startswith("✅"):
            raise SparkyError(text.strip()[:300] or "SparkyFitness did not confirm the change")
        return text

    # --- food search ---------------------------------------------------------------------

    def providers(self) -> list[dict[str, Any]]:
        """Active external providers (ids and types only; credentials stay in SparkyFitness)."""
        data = self._json("GET", "/api/external-providers")
        rows = data if isinstance(data, list) else (data or {}).get("providers") or []
        return [
            {"id": row.get("id"), "provider_type": row.get("provider_type")}
            for row in rows
            if row.get("is_active") and row.get("id") and row.get("provider_type")
        ]

    def search(
        self,
        provider_type: str,
        query: str,
        page_size: int = 5,
        provider_id: str | None = None,
    ) -> list[dict[str, Any]]:
        query_params: dict[str, Any] = {"query": query, "pageSize": page_size}
        if provider_id:
            query_params["providerId"] = provider_id
        params = urllib.parse.urlencode(query_params)
        data = self._json(
            "GET", f"/api/v2/foods/search/{urllib.parse.quote(provider_type)}?{params}"
        )
        return list((data or {}).get("foods") or [])

    def details(
        self, provider_type: str, external_id: str, provider_id: str | None = None
    ) -> dict[str, Any] | None:
        """Full provider record with household and package servings (USDA needs this step)."""
        query = f"?{urllib.parse.urlencode({'providerId': provider_id})}" if provider_id else ""
        data = self._json(
            "GET",
            f"/api/v2/foods/details/{urllib.parse.quote(provider_type)}/"
            f"{urllib.parse.quote(external_id)}{query}",
        )
        return (data or {}).get("food", data) if isinstance(data, dict) else None

    def library_search(self, query: str) -> list[dict[str, Any]]:
        """Foods in the user's own SparkyFitness library whose names match ``query``."""
        params = urllib.parse.urlencode(
            {"name": query, "broadMatch": "true", "checkCustom": "true"}
        )
        data = self._json("GET", f"/api/foods/search?{params}")
        return list((data or {}).get("searchResults") or [])

    def food(self, food_id: str) -> dict[str, Any] | None:
        """One library food with its default serving."""
        data = self._json("GET", f"/api/foods/{urllib.parse.quote(food_id)}")
        return data if isinstance(data, dict) else None

    # --- diary ---------------------------------------------------------------------------

    def log_library_food(
        self,
        *,
        food_name: str,
        quantity: float,
        unit: str,
        meal_type: str,
        entry_date: str,
    ) -> str:
        """Log a food the user already has in the library (for example one made from a label)."""
        return self._manage_food(
            {
                "action": "log_food",
                "food_name": food_name,
                "quantity": quantity,
                "unit": unit,
                "meal_type": meal_type,
                "entry_date": entry_date,
            }
        )

    def log_external_food(
        self,
        *,
        food_name: str,
        provider_type: str,
        external_id: str,
        quantity: float,
        unit: str,
        meal_type: str,
        entry_date: str,
    ) -> str:
        return self._manage_food(
            {
                "action": "log_external_food",
                "food_name": food_name,
                "provider_type": provider_type,
                "external_id": external_id,
                "quantity": quantity,
                "unit": unit,
                "meal_type": meal_type,
                "entry_date": entry_date,
            }
        )

    def create_and_log_food(
        self,
        *,
        nutrition: dict[str, Any],
        quantity: float,
        unit: str,
        meal_type: str,
        entry_date: str,
    ) -> str:
        """Save a food whose values are per one label serving, then log the amount eaten."""
        arguments = {
            "action": "create_food",
            "food_name": nutrition["name"],
            "calories": nutrition["calories"],
            "protein": nutrition["protein"],
            "carbs": nutrition["carbs"],
            "fat": nutrition["fat"],
            "quantity": nutrition["serving_size"],
            "unit": nutrition["serving_unit"],
        }
        for field in (
            "brand",
            "saturated_fat",
            "trans_fat",
            "cholesterol",
            "fiber",
            "sugar",
            "sodium",
            "potassium",
            "calcium",
            "iron",
        ):
            if nutrition.get(field) is not None:
                arguments[field] = nutrition[field]
        self._manage_food(arguments)
        return self._manage_food(
            {
                "action": "log_food",
                "food_name": nutrition["name"],
                "quantity": quantity,
                "unit": unit,
                "meal_type": meal_type,
                "entry_date": entry_date,
            }
        )

    def set_custom_nutrients(self, entry_id: str, values: dict[str, float]) -> None:
        """Write per-serving custom nutrients (for example Vitamin D) onto a diary entry.

        The MCP create_food action has no custom nutrient fields, so they are added after logging.
        """
        self._http(
            "PUT",
            f"/api/food-entries/{urllib.parse.quote(entry_id)}",
            body={"custom_nutrients": values},
        )

    def entries_on(self, entry_date: str) -> list[dict[str, Any]]:
        data = self._json("GET", f"/api/food-entries/by-date/{entry_date}")
        return list(data or [])

    def entries_between(self, start_date: str, end_date: str) -> list[dict[str, Any]]:
        data = self._json("GET", f"/api/food-entries/range/{start_date}/{end_date}")
        return list(data or [])

    def goals_on(self, entry_date: str) -> dict[str, Any]:
        """The day's goals; SparkyFitness converts percentage macro goals to grams."""
        query = urllib.parse.urlencode({"date": entry_date})
        return dict(self._json("GET", f"/api/goals/for-date?{query}") or {})

    def exercise_groups_on(self, entry_date: str) -> list[dict[str, Any]]:
        """The day's exercise diary: workouts (with their exercises) and single entries.

        Apple Watch workouts synced through the SparkyFitness iPhone app land here too, labeled
        ``Strength`` or ``Cardio`` from the watch's activity type.
        """
        query = urllib.parse.urlencode({"selectedDate": entry_date})
        data = self._json("GET", f"/api/exercise-entries/by-date?{query}")
        return list(data or [])

    def medications(self) -> list[dict[str, Any]]:
        data = self._json("GET", "/api/v2/medications")
        return list(data or [])

    def medication_entries_on(self, entry_date: str) -> list[dict[str, Any]]:
        """Doses recorded for one day (supplements are medications marked as supplements)."""
        query = urllib.parse.urlencode({"fromDate": entry_date, "toDate": entry_date})
        data = self._json("GET", f"/api/v2/medications/entries?{query}")
        return list(data or [])

    def delete_entry(self, entry_id: str) -> None:
        self._http("DELETE", f"/api/food-entries/{urllib.parse.quote(entry_id)}")
