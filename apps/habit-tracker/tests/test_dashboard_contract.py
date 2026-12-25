"""The dashboard read as Home Assistant's integration makes it, against the real Habit API.

``homeassistant/custom_components/sol_habits/api_client.py`` is loaded as it is (aiohttp stubbed,
its session replaced by one that calls this test's app) and asked for the dashboard twice: through
``GET /api/v1/batch`` and, as against a Habit API without that route, one read at a time. Both
must give the same answer, with the keys the Sol app's contract names
(``tests/sol-app/dashboard-contract.json``, also read by ``dashboard-contract.test.mjs``).
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import sys
import types
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from tests.conftest import TOKEN
from tests.test_api import create_habit

ROOT = Path(__file__).resolve().parents[3]
CONTRACT = json.loads((ROOT / "tests" / "sol-app" / "dashboard-contract.json").read_text())


@pytest.fixture(scope="module")
def api_client_module():
    stub = types.ModuleType("aiohttp")
    for name in ("ClientError", "ClientResponse", "ClientSession"):
        setattr(stub, name, type(name, (Exception,), {}))
    stub.ClientTimeout = lambda *, total: total
    saved = sys.modules.get("aiohttp")
    sys.modules["aiohttp"] = stub
    try:
        path = ROOT / "homeassistant" / "custom_components" / "sol_habits" / "api_client.py"
        spec = importlib.util.spec_from_file_location("sol_habits_api_client_contract", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        yield module
    finally:
        if saved is None:
            sys.modules.pop("aiohttp", None)
        else:
            sys.modules["aiohttp"] = saved


class _Response:
    def __init__(self, response):
        self.status = response.status_code
        self._response = response

    async def json(self, content_type=None):
        return self._response.json()

    async def text(self):
        return self._response.text

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


class _Session:
    """aiohttp's session, as far as the client uses it, over the test's own app."""

    def __init__(self, client, *, batch: bool):
        self.client = client
        self.batch = batch
        self.paths: list[str] = []

    def request(self, method, url, *, json=None, headers=None, timeout=None):
        parts = urlsplit(url)
        path = parts.path + (f"?{parts.query}" if parts.query else "")
        self.paths.append(path)
        if not self.batch and parts.path.endswith("/batch"):
            # A Habit API from before the batch route.
            return _Response(self.client.get("/api/v1/no-such-route", headers=headers))
        return _Response(self.client.request(method, path, json=json, headers=headers))


def make(module, client, *, batch: bool):
    session = _Session(client, batch=batch)
    return module.SolHabitsClient(session, "http://habit-api/api/v1", TOKEN), session


def test_batched_and_one_by_one_give_the_same_dashboard(
    api_client_module, client, auth_headers, habit_payload
):
    create_habit(client, auth_headers, habit_payload)
    batched, batched_session = make(api_client_module, client, batch=True)
    single, single_session = make(api_client_module, client, batch=False)
    for lean in (False, True):
        batched_session.paths.clear()
        single_session.paths.clear()
        one = asyncio.run(batched.dashboard(lean=lean))
        other = asyncio.run(single.dashboard(lean=lean))
        assert one == other
        # One Habit API request against the sixteen (seventeen with deep work).
        reads = CONTRACT["batch_reads"] - (0 if lean else 1)
        assert len(batched_session.paths) == 1 and "/batch?" in batched_session.paths[0]
        # The first try finds no batch route; after that it is not asked again for a while.
        assert len(single_session.paths) == reads + (0 if lean else 1)
        keys = set(CONTRACT["answer_keys"])
        if lean:
            keys |= set(CONTRACT["lean_adds"]) - {"version"}  # the version is added in websocket.py
            assert sorted(one["inbox"]) == CONTRACT["lean_inbox_keys"]
            assert one["deep_work"]["day"] == one["habit_day"]["current_day"]
        else:
            assert isinstance(one["inbox"], list)
        assert set(one) == keys
        assert one["today"] and one["health"]["status"] == "healthy"


def test_a_past_day_is_read_without_deep_work(api_client_module, client, auth_headers):
    batched, _ = make(api_client_module, client, batch=True)
    today = asyncio.run(batched.dashboard())["habit_day"]["current_day"]
    past = asyncio.run(batched.dashboard(day=today, lean=True))
    assert past["deep_work"] is None


def test_a_required_read_that_fails_fails_the_dashboard_either_way(
    api_client_module, client, auth_headers
):
    for batch in (True, False):
        api, _ = make(api_client_module, client, batch=batch)
        with pytest.raises(api_client_module.SolHabitsApiError) as raised:
            asyncio.run(api.dashboard(day="2099-01-01"))
        assert raised.value.status == 422
        assert "future" in raised.value.detail


def test_lean_keeps_only_the_chat_entries_that_need_the_owner(api_client_module):
    needs = api_client_module.inbox_needs_owner
    assert needs({"status": "review_required"})
    assert needs({"status": "done", "proposals": [{"state": "needs_review", "kind": "task"}]})
    assert not needs(
        {"status": "done", "proposals": [{"state": "needs_review", "kind": "meal_item"}]}
    )
    assert not needs({"status": "done", "proposals": [{"state": "applied", "kind": "task"}]})
    assert not needs({"status": "queued"}) and not needs(None)


def test_many_histories_in_one_request(api_client_module, client, auth_headers, habit_payload):
    first = create_habit(client, auth_headers, habit_payload)
    second = create_habit(client, auth_headers, {**habit_payload, "name": "Stretch"})
    api, session = make(api_client_module, client, batch=True)
    missing = "00000000-0000-4000-8000-000000000000"
    got = asyncio.run(api.habit_histories([first["id"], second["id"], missing], limit=120))
    assert len(session.paths) == 1
    alone = asyncio.run(api.habit_history(first["id"], limit=120))
    assert got[first["id"]] == alone
    assert got[second["id"]]["occurrences"] is not None
    assert got[missing] is None


def test_equal_answers_have_equal_versions(api_client_module):
    version = api_client_module.answer_version
    assert version({"a": 1, "b": [1, 2]}) == version({"b": [1, 2], "a": 1})
    assert version({"a": 1}) != version({"a": 2})
    assert len(version(None)) == 16
