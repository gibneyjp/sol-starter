from __future__ import annotations

import base64
from datetime import UTC, datetime

from sqlalchemy import func, select

from app.models import HabitEvent, VoiceInboxEntry

WAKE_UP_STEPS = ["Get out of bed", "Stretch", "Shower"]


def create_habit(client, auth_headers, habit_payload, **changes):
    response = client.post(
        "/api/v1/habits", headers=auth_headers, json={**habit_payload, **changes}
    )
    assert response.status_code == 201, response.text
    return response.json()


def create_wake_up(client, auth_headers):
    response = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={
            "name": "Wake up",
            "steps": [{"name": name, "minimum_name": None} for name in WAKE_UP_STEPS],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def submit(client, auth_headers, worker_auth_headers, proposals):
    """Capture now, lease as the worker, and complete with the given proposals."""
    captured = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/webm",
            "audio_base64": base64.b64encode(b"voice").decode("ascii"),
            "captured_at": datetime.now(UTC).isoformat(),
        },
    )
    assert captured.status_code == 201, captured.text
    entry = captured.json()
    lease = client.post(
        "/api/v1/worker/inbox/lease", headers=worker_auth_headers, json={"worker_id": "pc"}
    ).json()
    for proposal in proposals:
        proposal.setdefault("habit_day", entry["habit_day"])
        proposal.setdefault("evidence", "fixture")
    completed = client.post(
        f"/api/v1/worker/inbox/{entry['id']}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "fixture transcript",
            "processor": "sol-voice-worker",
            "model": "fixture",
            "proposals": proposals,
        },
    )
    assert completed.status_code == 200, completed.text
    return listed(client, auth_headers, entry["id"])


def listed(client, auth_headers, entry_id):
    entries = client.get("/api/v1/inbox", headers=auth_headers).json()
    return next(entry for entry in entries if entry["id"] == entry_id)


def today_status(client, auth_headers, habit_id):
    habits = client.get("/api/v1/habits/today", headers=auth_headers).json()
    return next(habit for habit in habits if habit["habit"]["id"] == habit_id)


def habit_proposal(name, *, confidence=0.95, completion="full"):
    return {
        "kind": "habit_completion",
        "habit_name": name,
        "completion": completion,
        "confidence": confidence,
    }


def step_proposal(step, *, confidence=0.95):
    return {
        "kind": "routine_step_completion",
        "routine_name": "Wake up",
        "step_name": step,
        "completion": "full",
        "confidence": confidence,
    }


def test_catalog_lists_active_names_for_the_worker_only(
    client, auth_headers, worker_auth_headers, habit_payload
):
    create_habit(client, auth_headers, habit_payload)
    create_wake_up(client, auth_headers)
    assert client.get("/api/v1/worker/catalog", headers=auth_headers).status_code == 401
    response = client.get("/api/v1/worker/catalog", headers=worker_auth_headers)
    assert response.status_code == 200, response.text
    catalog = response.json()
    assert [habit["name"] for habit in catalog["habits"]] == ["Read"]
    assert catalog["routines"][0]["name"] == "Wake up"
    assert [step["name"] for step in catalog["routines"][0]["steps"]] == WAKE_UP_STEPS
    assert "id" not in catalog["habits"][0]


def test_confident_habit_completion_is_applied_and_can_be_undone(
    client, auth_headers, worker_auth_headers, habit_payload, session_factory
):
    habit = create_habit(client, auth_headers, habit_payload)
    entry = submit(client, auth_headers, worker_auth_headers, [habit_proposal("read")])
    proposal = entry["proposals"][0]
    assert proposal["state"] == "applied"
    assert entry["status"] == "transcribed"
    assert today_status(client, auth_headers, habit["id"])["occurrence"]["status"] == "completed"
    with session_factory() as session:
        sources = session.scalars(select(HabitEvent.source)).all()
    assert "voice" in sources

    undone = client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/undo", headers=auth_headers)
    assert undone.status_code == 200, undone.text
    assert undone.json()["proposals"][0]["state"] == "undone"
    assert today_status(client, auth_headers, habit["id"])["occurrence"]["status"] == "pending"

    # A retried undo (the answer to the first was lost) returns the entry unchanged.
    with session_factory() as session:
        events_before = session.scalar(select(func.count()).select_from(HabitEvent))
    again = client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/undo", headers=auth_headers)
    assert again.status_code == 200, again.text
    assert again.json()["proposals"] == undone.json()["proposals"]
    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(HabitEvent)) == events_before

    reapplied = client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/apply", headers=auth_headers)
    assert reapplied.status_code == 200, reapplied.text
    assert reapplied.json()["proposals"][0]["state"] == "applied"
    assert today_status(client, auth_headers, habit["id"])["occurrence"]["status"] == "completed"


def test_uncertain_or_unknown_items_wait_for_review(
    client, auth_headers, worker_auth_headers, habit_payload
):
    habit = create_habit(client, auth_headers, habit_payload, minimum_value=None, minimum_unit=None)
    entry = submit(
        client,
        auth_headers,
        worker_auth_headers,
        [
            habit_proposal("Read", confidence=0.5),
            habit_proposal("Juggling"),
            habit_proposal("Read", completion="minimum"),
            {"kind": "note", "text": "Felt good today.", "confidence": 1.0},
        ],
    )
    states = [proposal["state"] for proposal in entry["proposals"]]
    assert states == ["needs_review", "needs_review", "needs_review", "noted"]
    assert entry["status"] == "review_required"
    assert today_status(client, auth_headers, habit["id"])["occurrence"]["status"] == "pending"

    applied = client.post(
        f"/api/v1/inbox/{entry['id']}/proposals/0/apply", headers=auth_headers
    ).json()
    assert applied["proposals"][0]["state"] == "applied"
    for index in (1, 2):
        dismissed = client.post(
            f"/api/v1/inbox/{entry['id']}/proposals/{index}/dismiss", headers=auth_headers
        )
        assert dismissed.status_code == 200
    assert dismissed.json()["status"] == "transcribed"
    assert (
        client.post(
            f"/api/v1/inbox/{entry['id']}/proposals/3/apply", headers=auth_headers
        ).status_code
        == 422
    )


def test_already_completed_habit_is_skipped(
    client, auth_headers, worker_auth_headers, habit_payload
):
    create_habit(client, auth_headers, habit_payload)
    submit(client, auth_headers, worker_auth_headers, [habit_proposal("Read")])
    second = submit(client, auth_headers, worker_auth_headers, [habit_proposal("Read")])
    assert second["proposals"][0]["state"] == "skipped"
    assert second["proposals"][0]["state_reason"] == "already completed"


def test_routine_step_is_applied_and_undone(client, auth_headers, worker_auth_headers):
    create_wake_up(client, auth_headers)
    entry = submit(
        client,
        auth_headers,
        worker_auth_headers,
        [step_proposal("shower"), step_proposal("Breakfast")],
    )
    assert [p["state"] for p in entry["proposals"]] == ["applied", "needs_review"]

    def shower_done():
        day = client.get("/api/v1/routines/day", headers=auth_headers).json()
        steps = day["routines"][0]["steps"]
        return next(step for step in steps if step["name"] == "Shower")["done"]

    assert shower_done()
    undone = client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/undo", headers=auth_headers)
    assert undone.status_code == 200, undone.text
    assert not shower_done()


def test_auto_apply_can_be_turned_off(
    client, auth_headers, worker_auth_headers, habit_payload, settings
):
    settings.voice_auto_apply = False
    create_habit(client, auth_headers, habit_payload)
    entry = submit(client, auth_headers, worker_auth_headers, [habit_proposal("Read")])
    assert entry["proposals"][0]["state"] == "needs_review"
    assert entry["proposals"][0]["state_reason"] == "auto-apply is turned off"


def test_worker_timings_are_kept_with_the_entry(
    client, auth_headers, worker_auth_headers, session_factory
):
    captured = client.post(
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
    body = {
        "lease_token": lease["lease_token"],
        "transcript": "fixture transcript",
        "processor": "sol-voice-worker",
        "model": "fixture",
        "proposals": [],
        "processing_ms": 9100,
        "timings": {"transcribe_ms": 6000, "route_ms": 3000, "prompts": {"tasks": {"calls": 1}}},
    }
    url = f"/api/v1/worker/inbox/{captured['id']}/complete"
    too_big = {**body, "timings": {"note": "x" * 5000}}
    assert client.post(url, headers=worker_auth_headers, json=too_big).status_code == 422
    assert client.post(url, headers=worker_auth_headers, json=body).status_code == 200
    with session_factory() as session:
        metadata = session.scalars(select(VoiceInboxEntry.processor_metadata)).one()
    assert metadata["timings"]["transcribe_ms"] == 6000
    assert metadata["processing_ms"] == 9100
