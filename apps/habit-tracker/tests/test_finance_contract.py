"""The Sol app's Finance contract, recorded from the real API.

Runs ``GET /finance`` in-process with a fake Sure in each state the app draws (numbers, a bank
sync running, a failed sync, Sure not connected, Sure down with nothing cached, Sure down with
old numbers) and records the *shape* of the answers (keys and value kinds, the same ``shape`` as
the Gym contract) in ``tests/sol-app/finance-contract.json`` under
``finance``, the WebSocket command the app sends.

``tests/sol-app/finance-contract.test.mjs`` runs the preview's ``fn-fake.js`` through the same
states and checks it against the file, so the fake and the API cannot drift apart.

After a deliberate contract change:
``UPDATE_FINANCE_CONTRACT=1 pytest tests/test_finance_contract.py``.
"""

from __future__ import annotations

import json
import os
from datetime import timedelta
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from test_finance import NOW, FakeSure
from test_gym_contract import merge, shape

from app.factory import create_app
from app.services.sure import SureError

CONTRACT = Path(__file__).resolve().parents[3] / "tests" / "sol-app" / "finance-contract.json"


def test_finance_contract_matches_the_recorded_shapes(
    settings, engine, session_factory, auth_headers
):
    record: dict[str, Any] = {}
    settings.sure_public_url = "https://sure.example.ts.net:3007/"
    sure = FakeSure()
    now = {"value": NOW}

    def answer(factory) -> dict:
        app = create_app(
            settings=settings, engine=engine, session_factory=session_factory, sure_factory=factory
        )
        app.state.clock = lambda: now["value"]
        with TestClient(app) as client:
            first = client.get("/api/v1/finance", headers=auth_headers).json()
            record["finance"] = merge(record.get("finance"), shape(first))
            if factory() is not None:
                # Sure down after a good answer: the old numbers, marked stale.
                sure.fail = SureError("Sure is unreachable: timed out")
                now["value"] = NOW + timedelta(minutes=10)
                stale = client.get("/api/v1/finance", headers=auth_headers).json()
                record["finance"] = merge(record["finance"], shape(stale))
                sure.fail = None
                now["value"] = NOW
        return first

    assert answer(lambda: sure)["sync_state"] == "ok"
    sure.sync = {"status": "syncing", "in_progress": True, "completed_at": None}
    assert answer(lambda: sure)["sync_state"] == "running"
    sure.sync = {"status": "failed", "in_progress": False, "failed_at": "2026-12-10T19:00:00Z"}
    assert answer(lambda: sure)["sync_state"] == "failed"
    assert answer(lambda: None)["connected"] is False
    sure.fail = SureError("Sure is unreachable: timed out")
    down = answer(lambda: sure)
    assert down["error"] and down["net_worth_cents"] is None

    actual = {name: record[name] for name in sorted(record)}
    if os.environ.get("UPDATE_FINANCE_CONTRACT"):
        CONTRACT.write_text(json.dumps(actual, indent=1, sort_keys=True) + "\n", newline="\n")
    expected = json.loads(CONTRACT.read_text())
    assert actual == expected, (
        "The Finance API's answers changed shape. If that is deliberate, run with "
        "UPDATE_FINANCE_CONTRACT=1, then make the app and fn-fake.js agree."
    )
