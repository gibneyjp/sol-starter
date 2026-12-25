"""The habit check-off contract shared with the Sol app (tests/sol-app/habit-action-contract.json).

``tests/sol-app/habit-action-contract.test.mjs`` checks that the app turns each picked clock time
into the contract's ``occurred_at`` and that the integration's schema takes exactly its keys. This
sends the same times to the real Habit API, as the integration sends a backdated check-off
(source "dashboard"), and checks the feature the app looks for is announced.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path

import pytest

CONTRACT = json.loads(
    (
        Path(__file__).resolve().parents[3] / "tests" / "sol-app" / "habit-action-contract.json"
    ).read_text()
)
NOW = datetime.fromisoformat(CONTRACT["now"])


@pytest.fixture
def habit(client, auth_headers, habit_payload):
    clock = {"now": NOW - timedelta(days=2)}
    client.app.state.clock = lambda: clock["now"]
    response = client.post("/api/v1/habits", headers=auth_headers, json=habit_payload)
    assert response.status_code == 201, response.text
    clock["now"] = NOW
    return response.json()


def complete(client, auth_headers, habit_id, day, occurred_at, n):
    body = client.get(f"/api/v1/habits/day?day={day}", headers=auth_headers).json()
    occ = next(h for h in body["habits"] if h["habit"]["id"] == habit_id)["occurrence"]
    return client.post(
        f"/api/v1/habits/{habit_id}/complete",
        headers={**auth_headers, "Idempotency-Key": f"contract-{n}"},
        json={
            "occurrence_id": occ["id"],
            "source": CONTRACT["backdated_source"],
            "occurred_at": occurred_at,
        },
    )


def test_the_feature_the_app_looks_for_is_announced(client, auth_headers, habit):
    body = client.get("/api/v1/habits/day", headers=auth_headers).json()
    assert CONTRACT["feature"] in body["api_features"]


@pytest.mark.parametrize("case", CONTRACT["accepted"], ids=lambda c: f"{c['day']}-{c['clock']}")
def test_accepted_times(client, auth_headers, habit, case):
    response = complete(client, auth_headers, habit["id"], case["day"], case["occurred_at"], 1)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "completed"


@pytest.mark.parametrize(
    "case",
    CONTRACT["refused"] + CONTRACT["api_refuses_outside_day"],
    ids=lambda c: f"{c['day']}-{c['occurred_at']}",
)
def test_refused_times(client, auth_headers, habit, case):
    response = complete(client, auth_headers, habit["id"], case["day"], case["occurred_at"], 2)
    assert response.status_code == 422, response.text
    assert case["why"] in response.json()["detail"]
