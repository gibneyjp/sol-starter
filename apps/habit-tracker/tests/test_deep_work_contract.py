"""The Sol app's deep work range contract, recorded from the real API.

Runs ``GET /deep-work/range`` in-process over a span holding every kind of session the app draws
(reflected, not reflected, too short, never stopped, running today, a checklist session, and
days with none) and
records the *shape* of the answer (keys and value kinds, the ``shape`` of the Gym contract) in
``tests/sol-app/deep-work-contract.json`` under ``deep_work_range``.

``tests/sol-app/deep-work-contract.test.mjs`` runs the preview's ``dw-fake.js`` and checks it
against the file, and that every field the app reads is one the API sends.

After a deliberate contract change:
``UPDATE_DEEP_WORK_CONTRACT=1 pytest tests/test_deep_work_contract.py``.
"""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from conftest import POSTGRES_URL
from test_deep_work import Clock, ok, post
from test_gym_contract import merge, shape

CONTRACT = Path(__file__).resolve().parents[3] / "tests" / "sol-app" / "deep-work-contract.json"


@pytest.mark.skipif(
    bool(POSTGRES_URL),
    reason="recorded on SQLite, which returns times without an offset; PostgreSQL adds one",
)
def test_deep_work_range_contract_matches_the_recorded_shapes(client, auth_headers):
    clock = Clock(client, datetime(2026, 11, 19, 14, 0, tzinfo=UTC))
    # Thursday 11-19: a session started and never stopped (stopped at the rollover).
    post(client, auth_headers, "/start", {"intention": "Forgot to stop"})
    clock.at = datetime(2026, 11, 21, 20, 0, tzinfo=UTC)
    # Friday 11-20: one reflected, one too short. Saturday 11-21: one not reflected.
    done = post(
        client,
        auth_headers,
        "/sessions",
        {"started_at": "2026-11-20T14:00:00Z", "ended_at": "2026-11-20T15:40:00Z"},
        code=201,
    )
    post(
        client,
        auth_headers,
        f"/sessions/{done['id']}/reflection",
        {
            "focus_rating": 4,
            "productivity_rating": 5,
            "intention_met": "partly",
            "accomplished": "Two sections drafted",
        },
    )
    post(
        client,
        auth_headers,
        "/sessions",
        {"started_at": "2026-11-20T18:00:00Z", "ended_at": "2026-11-20T18:05:00Z"},
        code=201,
    )
    post(
        client,
        auth_headers,
        "/sessions",
        {"started_at": "2026-11-21T14:00:00Z", "ended_at": "2026-11-21T15:00:00Z"},
        code=201,
    )
    # Saturday 11-21: a checklist session, one item ticked, reflected.
    listed = post(
        client,
        auth_headers,
        "/sessions",
        {
            "started_at": "2026-11-21T16:00:00Z",
            "ended_at": "2026-11-21T17:00:00Z",
            "items": [{"text": "Outline"}, {"text": "Draft"}],
        },
        code=201,
    )
    post(
        client,
        auth_headers,
        f"/sessions/{listed['id']}/reflection",
        {"focus_rating": 3, "productivity_rating": 4, "checked": [listed["items"][0]["id"]]},
    )
    # And one running now, on the current day.
    post(client, auth_headers, "/start", {"intention": "Now"})
    clock.advance(minutes=30)
    record: dict[str, Any] = {}
    for params in ({"start": "2026-11-17", "end": "2026-11-21"}, {}):
        body = ok(client.get("/api/v1/deep-work/range", headers=auth_headers, params=params))
        record["deep_work_range"] = merge(record.get("deep_work_range"), shape(body))

    if os.environ.get("UPDATE_DEEP_WORK_CONTRACT"):
        CONTRACT.write_text(json.dumps(record, indent=1, sort_keys=True) + "\n", newline="\n")
    expected = json.loads(CONTRACT.read_text())
    assert record == expected, (
        "The deep work range answer changed shape. If that is deliberate, run with "
        "UPDATE_DEEP_WORK_CONTRACT=1, then make the app and dw-fake.js agree."
    )
