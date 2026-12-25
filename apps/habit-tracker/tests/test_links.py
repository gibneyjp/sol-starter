from __future__ import annotations

import base64
from datetime import UTC, datetime

import pytest

STEPS = ["Get out of bed", "Stretch", "Shower"]


@pytest.fixture
def linked(client, auth_headers, habit_payload):
    """A Morning stretch habit linked to the Stretch step of a Wake up routine."""
    habit = client.post(
        "/api/v1/habits",
        headers=auth_headers,
        json={
            **habit_payload,
            "name": "Morning stretch",
            "minimum_value": None,
            "minimum_unit": None,
        },
    ).json()
    routine = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={"name": "Wake up", "steps": [{"name": name} for name in STEPS]},
    ).json()
    steps = [
        {"id": step["id"], "name": step["name"]}
        | ({"habit_id": habit["id"]} if step["name"] == "Stretch" else {})
        for step in routine["steps"]
    ]
    response = client.put(
        f"/api/v1/routines/{routine['id']}/steps", headers=auth_headers, json={"steps": steps}
    )
    assert response.status_code == 200, response.text
    stretch = next(step for step in response.json()["steps"] if step["name"] == "Stretch")
    assert stretch["habit_id"] == habit["id"]
    return {"habit": habit, "routine": routine, "step_id": stretch["id"]}


def habit_status(client, auth_headers, habit_id):
    habits = client.get("/api/v1/habits/today", headers=auth_headers).json()
    return next(h for h in habits if h["habit"]["id"] == habit_id)["occurrence"]


def step_done(client, auth_headers, name="Stretch"):
    day = client.get("/api/v1/routines/day", headers=auth_headers).json()
    return next(s for s in day["routines"][0]["steps"] if s["name"] == name)["done"]


def test_completing_the_habit_checks_the_linked_step_and_undo_clears_both(
    client, auth_headers, linked
):
    occurrence = habit_status(client, auth_headers, linked["habit"]["id"])
    done = client.post(
        f"/api/v1/habits/{linked['habit']['id']}/complete",
        headers={**auth_headers, "Idempotency-Key": "habit-tap-1"},
        json={"occurrence_id": occurrence["id"], "source": "dashboard"},
    )
    assert done.status_code == 200, done.text
    assert step_done(client, auth_headers)
    assert not step_done(client, auth_headers, "Shower")

    corrected = client.post(
        f"/api/v1/occurrences/{occurrence['id']}/correct",
        headers=auth_headers,
        json={"status": "pending", "reason": "tapped by mistake", "source": "dashboard"},
    )
    assert corrected.status_code == 200, corrected.text
    assert not step_done(client, auth_headers)


def test_tapping_the_step_completes_the_habit_and_undo_reverts_it(client, auth_headers, linked):
    routine_id = linked["routine"]["id"]
    step_id = linked["step_id"]
    done = client.post(
        f"/api/v1/routines/{routine_id}/steps/{step_id}/done",
        headers={**auth_headers, "Idempotency-Key": "step-tap-1"},
        json={"source": "dashboard"},
    )
    assert done.status_code == 200, done.text
    assert habit_status(client, auth_headers, linked["habit"]["id"])["status"] == "completed"

    undone = client.post(
        f"/api/v1/routines/{routine_id}/steps/{step_id}/undo",
        headers={**auth_headers, "Idempotency-Key": "step-undo-1"},
        json={"source": "dashboard"},
    )
    assert undone.status_code == 200, undone.text
    assert habit_status(client, auth_headers, linked["habit"]["id"])["status"] == "pending"


def test_done_all_completes_linked_habits(client, auth_headers, linked):
    response = client.post(
        f"/api/v1/routines/{linked['routine']['id']}/complete",
        headers={**auth_headers, "Idempotency-Key": "done-all-1"},
        json={"source": "dashboard"},
    )
    assert response.status_code == 200, response.text
    assert habit_status(client, auth_headers, linked["habit"]["id"])["status"] == "completed"


def test_skipping_the_habit_leaves_the_step_alone(client, auth_headers, linked):
    occurrence = habit_status(client, auth_headers, linked["habit"]["id"])
    skipped = client.post(
        f"/api/v1/habits/{linked['habit']['id']}/skip",
        headers=auth_headers,
        json={"occurrence_id": occurrence["id"], "source": "dashboard", "reason": "rest day"},
    )
    assert skipped.status_code == 200, skipped.text
    assert not step_done(client, auth_headers)


def test_steps_keep_links_unless_changed_and_reject_foreign_habits(client, auth_headers, linked):
    routine_id = linked["routine"]["id"]
    current = client.get("/api/v1/routines", headers=auth_headers).json()[0]["steps"]
    unchanged = [{"id": step["id"], "name": step["name"]} for step in current]
    kept = client.put(
        f"/api/v1/routines/{routine_id}/steps", headers=auth_headers, json={"steps": unchanged}
    ).json()
    assert next(s for s in kept["steps"] if s["name"] == "Stretch")["habit_id"]

    bogus = [{**step, "habit_id": "00000000-0000-0000-0000-000000000000"} for step in unchanged]
    rejected = client.put(
        f"/api/v1/routines/{routine_id}/steps", headers=auth_headers, json={"steps": bogus}
    )
    assert rejected.status_code == 422

    cleared = [
        {**step, "habit_id": None} if step["name"] == "Stretch" else step for step in unchanged
    ]
    result = client.put(
        f"/api/v1/routines/{routine_id}/steps", headers=auth_headers, json={"steps": cleared}
    ).json()
    assert next(s for s in result["steps"] if s["name"] == "Stretch")["habit_id"] is None


def test_voice_habit_completion_checks_the_linked_step_and_undo_clears_both(
    client, auth_headers, worker_auth_headers, linked
):
    entry = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/webm",
            "audio_base64": base64.b64encode(b"voice").decode("ascii"),
            "captured_at": datetime.now(UTC).isoformat(),
        },
    ).json()
    lease = client.post(
        "/api/v1/worker/inbox/lease", headers=worker_auth_headers, json={"worker_id": "pc"}
    ).json()
    completed = client.post(
        f"/api/v1/worker/inbox/{entry['id']}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "I did my morning stretch",
            "processor": "sol-voice-worker",
            "model": "fixture",
            "proposals": [
                {
                    "kind": "habit_completion",
                    "habit_name": "Morning stretch",
                    "habit_day": entry["habit_day"],
                    "completion": "full",
                    "confidence": 1.0,
                    "evidence": "morning stretch",
                }
            ],
        },
    )
    assert completed.status_code == 200, completed.text
    assert step_done(client, auth_headers)

    undone = client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/undo", headers=auth_headers)
    assert undone.status_code == 200, undone.text
    assert not step_done(client, auth_headers)
    assert habit_status(client, auth_headers, linked["habit"]["id"])["status"] == "pending"


def test_skipping_and_unskipping_the_step_leaves_the_habit_alone(client, auth_headers, linked):
    url = f"/api/v1/routines/{linked['routine']['id']}/steps/{linked['step_id']}"
    before = habit_status(client, auth_headers, linked["habit"]["id"])["status"]
    skipped = client.post(f"{url}/skip", headers=auth_headers, json={"source": "button"})
    assert skipped.status_code == 200, skipped.text
    assert habit_status(client, auth_headers, linked["habit"]["id"])["status"] == before
    client.post(f"{url}/undo", headers=auth_headers, json={"source": "dashboard"})
    assert habit_status(client, auth_headers, linked["habit"]["id"])["status"] == before
