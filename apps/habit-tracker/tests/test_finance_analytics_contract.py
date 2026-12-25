"""The Sol app's Money analytics contract, recorded from the real API.

Runs ``GET /finance/analytics`` in-process with a fake Sure in each state the app draws (numbers,
no full month yet, Sure not connected, Sure down with nothing cached, Sure down with old numbers)
and records the *shape* of the answers (keys and value kinds, the ``shape`` of the Gym and Finance
contracts) in ``tests/sol-app/finance-analytics-contract.json`` under ``finance_analytics``.
Maps keyed by data (``by_category`` by category id, ``by_month`` by month) are recorded as one
``*`` key, since their keys differ between any two answers.

``tests/sol-app/finance-analytics-contract.test.mjs`` runs the preview's ``fa-fake.js`` through
the same states and checks it against the file.

After a deliberate contract change:
``UPDATE_FINANCE_CONTRACT=1 pytest tests/test_finance_analytics_contract.py``.
"""

from __future__ import annotations

import json
import os
from datetime import timedelta
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from test_finance_analytics import NOW, ROWS, FakeSure, row
from test_gym_contract import merge, shape

from app.factory import create_app
from app.services.sure import SureError

CONTRACT = (
    Path(__file__).resolve().parents[3] / "tests" / "sol-app" / "finance-analytics-contract.json"
)
KEYED = {"by_category", "by_month"}


def fold(value: Any) -> Any:
    """Maps keyed by data become one ``*`` entry holding the shapes of all their values."""
    if isinstance(value, list):
        return [fold(v) for v in value]
    if isinstance(value, dict):
        out = {}
        for key, v in value.items():
            if key in KEYED and isinstance(v, dict):
                out[key] = {"*": next(iter(v.values()), 0)} if v else {"*": 0}
            else:
                out[key] = fold(v)
        return out
    return value


def test_finance_analytics_contract_matches_the_recorded_shapes(
    settings, engine, session_factory, auth_headers
):
    record: dict[str, Any] = {}
    settings.sure_public_url = "https://sure.example.ts.net:3007/"
    now = {"value": NOW}

    def answer(factory, sure=None) -> dict:
        app = create_app(
            settings=settings, engine=engine, session_factory=session_factory, sure_factory=factory
        )
        app.state.clock = lambda: now["value"]
        with TestClient(app) as client:
            first = client.get("/api/v1/finance/analytics", headers=auth_headers).json()
            record["finance_analytics"] = merge(record.get("finance_analytics"), shape(fold(first)))
            if sure is not None and first["error"] is None:
                sure.fail = SureError("Sure is unreachable: timed out")
                now["value"] = NOW + timedelta(minutes=10)
                stale = client.get("/api/v1/finance/analytics", headers=auth_headers).json()
                record["finance_analytics"] = merge(record["finance_analytics"], shape(fold(stale)))
                sure.fail = None
                now["value"] = NOW
        return first

    full = FakeSure()
    assert answer(lambda: full, full)["full_months"] == 2
    monthly = [row(d, "12.99", "shop", merchant="Filmbox") for d in ("2026-09-20", "2026-10-20")]
    recurring = FakeSure(ROWS + monthly + [row("2026-11-20", "12.99", "shop", merchant="Filmbox")])
    assert answer(lambda: recurring)["recurring"][0]["cadence"] == "monthly"
    # Four $40 grocer charges, then $200 this month: one unusual purchase.
    steady = [row(f"2026-10-{d:02d}", "40.00", "groc", merchant="Grocer") for d in (3, 10, 17, 24)]
    big = FakeSure(ROWS + steady + [row("2026-12-05", "200.00", "groc", merchant="Grocer")])
    assert answer(lambda: big)["unusual"][0]["basis"] == "payee"
    thin = FakeSure([row("2026-12-02", "100.00", "groc"), row("2026-12-09", "-50.00", None)])
    assert answer(lambda: thin, thin)["totals"]["limit_basis"] == "estimate"
    assert answer(lambda: None)["connected"] is False
    down = FakeSure()
    down.fail = SureError("Sure is unreachable: timed out")
    assert answer(lambda: down)["totals"] is None

    actual = {name: record[name] for name in sorted(record)}
    if os.environ.get("UPDATE_FINANCE_CONTRACT"):
        CONTRACT.write_text(json.dumps(actual, indent=1, sort_keys=True) + "\n", newline="\n")
    expected = json.loads(CONTRACT.read_text())
    assert actual == expected, (
        "The Money analytics API's answers changed shape. If that is deliberate, run with "
        "UPDATE_FINANCE_CONTRACT=1, then make the app and fa-fake.js agree."
    )
