from __future__ import annotations

import base64
import uuid
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import func, select

from app import clock
from app.models import HabitEvent, HabitOccurrence, VoiceInboxEntry


def create_habit(client, auth_headers, habit_payload):
    response = client.post("/api/v1/habits", headers=auth_headers, json=habit_payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_health_is_public_but_private_routes_require_auth(client, auth_headers):
    health = client.get("/api/v1/health")
    assert health.status_code == 200
    assert health.headers["X-Request-ID"]
    assert health.json() == {
        "status": "healthy",
        "version": "0.1.0",
        "database": "reachable",
    }
    assert client.get("/api/v1/habits").status_code == 401
    assert client.get("/docs").status_code == 401
    assert client.get("/openapi.json", headers=auth_headers).status_code == 200


def test_repeated_authentication_failures_are_rate_limited(client):
    responses = [client.get("/api/v1/habits") for _ in range(11)]
    assert [response.status_code for response in responses[:10]] == [401] * 10
    assert responses[10].status_code == 429


def test_a_token_outside_ascii_is_refused_and_counted(client):
    headers = [(b"authorization", "Bearer café".encode("latin-1"))]
    statuses = [client.get("/api/v1/habits", headers=headers).status_code for _ in range(11)]
    assert statuses == [401] * 10 + [429]


def test_create_habit_generates_occurrences_and_history(
    client, auth_headers, habit_payload, session_factory
):
    habit = create_habit(client, auth_headers, habit_payload)
    assert habit["name"] == "Read"
    assert habit["schedules"][0]["schedule_type"] == "daily"
    with session_factory() as session:
        count = session.scalar(
            select(func.count())
            .select_from(HabitOccurrence)
            .where(HabitOccurrence.habit_id == uuid.UUID(habit["id"]))
        )
        assert count == 15
    history = client.get(f"/api/v1/habits/{habit['id']}/history", headers=auth_headers)
    assert history.status_code == 200
    event_types = [item["event_type"] for item in history.json()["events"]]
    assert "habit_created" in event_types
    assert "scheduled" in event_types


def test_history_until_leaves_out_future_days(client, auth_headers, habit_payload):
    habit = create_habit(client, auth_headers, habit_payload)
    today = client.get("/api/v1/habits/today", headers=auth_headers).json()[0]
    day = today["occurrence"]["local_date"]
    everything = client.get(f"/api/v1/habits/{habit['id']}/history", headers=auth_headers).json()
    assert any(o["local_date"] > day for o in everything["occurrences"])
    past = client.get(
        f"/api/v1/habits/{habit['id']}/history?until={day}", headers=auth_headers
    ).json()
    assert past["occurrences"][0]["local_date"] == day
    assert all(o["local_date"] <= day for o in past["occurrences"])


def test_duplicate_completion_is_idempotent(client, auth_headers, habit_payload, session_factory):
    habit = create_habit(client, auth_headers, habit_payload)
    today = client.get("/api/v1/habits/today", headers=auth_headers).json()[0]
    payload = {"occurrence_id": today["occurrence"]["id"], "completion": "full"}
    headers = {**auth_headers, "Idempotency-Key": "complete-read-2026-10-19"}
    first = client.post(f"/api/v1/habits/{habit['id']}/complete", headers=headers, json=payload)
    second = client.post(f"/api/v1/habits/{habit['id']}/complete", headers=headers, json=payload)
    assert first.status_code == second.status_code == 200
    assert first.json()["id"] == second.json()["id"]
    with session_factory() as session:
        count = session.scalar(
            select(func.count())
            .select_from(HabitEvent)
            .where(
                HabitEvent.occurrence_id == uuid.UUID(today["occurrence"]["id"]),
                HabitEvent.event_type == "completed",
            )
        )
    assert count == 1


def test_an_idempotency_key_reused_for_another_habit_is_refused(
    client, auth_headers, habit_payload
):
    """A key belongs to the habit it was first used on: reusing it on another habit is a 409,
    not the first habit's occurrence handed back with nothing recorded."""
    read = create_habit(client, auth_headers, habit_payload)
    walk = create_habit(client, auth_headers, {**habit_payload, "name": "Walk"})
    headers = {**auth_headers, "Idempotency-Key": "shared-key-1"}
    first = client.post(f"/api/v1/habits/{read['id']}/complete", headers=headers, json={})
    assert first.status_code == 200, first.text
    other = client.post(f"/api/v1/habits/{walk['id']}/complete", headers=headers, json={})
    assert other.status_code == 409, other.text
    assert other.json()["detail"] == "idempotency key was already used for a different habit"
    again = client.post(f"/api/v1/habits/{read['id']}/complete", headers=headers, json={})
    assert again.status_code == 200 and again.json()["id"] == first.json()["id"]


def test_habit_day_endpoint_supports_past_day_review_and_rejects_future_days(
    client, auth_headers, habit_payload
):
    create_habit(client, auth_headers, habit_payload)
    current = client.get("/api/v1/habits/day", headers=auth_headers)
    assert current.status_code == 200
    payload = current.json()
    assert payload["is_current"] is True
    assert payload["day"] == payload["current_day"]
    future = client.get("/api/v1/habits/day?day=2099-01-01", headers=auth_headers)
    assert future.status_code == 422


def test_voice_inbox_persists_private_audio_and_lists_metadata(
    client, auth_headers, settings, session_factory
):
    audio = b"small-test-audio"
    captured = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/x-m4a",
            "audio_base64": base64.b64encode(audio).decode("ascii"),
            "captured_at": "2026-10-20T03:59:00-04:00",
            "duration_ms": 1200,
        },
    )
    assert captured.status_code == 201, captured.text
    body = captured.json()
    assert body["status"] == "queued"
    assert body["habit_day"] == "2026-10-19"
    assert body["size_bytes"] == len(audio)
    assert body["attempt_count"] == 0
    assert body["lease_expires_at"] is None
    assert body["processed_at"] is None
    assert body["proposals"] == []
    assert "audio_filename" not in body
    listed = client.get("/api/v1/inbox", headers=auth_headers)
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()] == [body["id"]]
    with session_factory() as session:
        entry = session.get(VoiceInboxEntry, uuid.UUID(body["id"]))
        assert entry is not None
        assert entry.sha256
        assert (Path(settings.inbox_dir) / entry.audio_filename).read_bytes() == audio


def test_voice_inbox_rejects_invalid_or_oversized_audio(client, auth_headers, settings):
    invalid = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={"content_type": "audio/webm", "audio_base64": "not-base64"},
    )
    assert invalid.status_code == 422
    settings.inbox_max_bytes = 4
    oversized = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/webm",
            "audio_base64": base64.b64encode(b"12345").decode("ascii"),
        },
    )
    assert oversized.status_code == 413


def test_worker_credential_is_limited_to_worker_routes(client, auth_headers, worker_auth_headers):
    assert client.get("/api/v1/habits", headers=worker_auth_headers).status_code == 401
    assert (
        client.post(
            "/api/v1/worker/inbox/lease",
            headers=auth_headers,
            json={"worker_id": "test-worker"},
        ).status_code
        == 401
    )


def test_worker_leases_audio_and_submits_reviewable_proposals(
    client, auth_headers, worker_auth_headers
):
    audio = b"voice-worker-audio"
    captured = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/webm",
            "audio_base64": base64.b64encode(audio).decode("ascii"),
            "captured_at": "2026-10-20T18:00:00-04:00",
        },
    )
    entry_id = captured.json()["id"]
    leased = client.post(
        "/api/v1/worker/inbox/lease",
        headers=worker_auth_headers,
        json={"worker_id": "pc-gpu-1"},
    )
    assert leased.status_code == 200, leased.text
    lease = leased.json()
    assert lease["entry_id"] == entry_id
    assert lease["sha256"]
    assert "audio_filename" not in lease

    downloaded = client.get(
        f"/api/v1/worker/inbox/{entry_id}/audio",
        headers={**worker_auth_headers, "X-Lease-Token": lease["lease_token"]},
    )
    assert downloaded.status_code == 200
    assert downloaded.content == audio

    completed = client.post(
        f"/api/v1/worker/inbox/{entry_id}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "I finished reading and need to call the florist tomorrow.",
            "processor": "sol-voice-worker",
            "model": "fixture-model",
            "processing_ms": 123,
            "proposals": [
                {
                    "kind": "habit_completion",
                    "habit_name": "Read",
                    "habit_day": "2026-10-20",
                    "completion": "full",
                    "confidence": 0.95,
                    "evidence": "finished reading",
                },
                {
                    "kind": "task",
                    "title": "Call the florist",
                    "due_at": "2026-10-21T12:00:00-04:00",
                    "confidence": 0.8,
                    "evidence": "call the florist tomorrow",
                },
            ],
        },
    )
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "review_required"
    replayed = client.post(
        f"/api/v1/worker/inbox/{entry_id}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "replay",
            "processor": "sol-voice-worker",
            "model": "fixture-model",
        },
    )
    assert replayed.status_code == 409

    listed = client.get("/api/v1/inbox", headers=auth_headers).json()[0]
    assert listed["transcript"].startswith("I finished")
    assert listed["attempt_count"] == 1
    assert listed["lease_expires_at"] is None
    assert listed["processed_at"] is not None
    assert [proposal["kind"] for proposal in listed["proposals"]] == [
        "habit_completion",
        "task",
    ]


def test_worker_retry_requeues_with_a_new_lease_token(client, auth_headers, worker_auth_headers):
    client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/wav",
            "audio_base64": base64.b64encode(b"retry-audio").decode("ascii"),
        },
    )
    first = client.post(
        "/api/v1/worker/inbox/lease",
        headers=worker_auth_headers,
        json={"worker_id": "pc-gpu-1"},
    ).json()
    failed = client.post(
        f"/api/v1/worker/inbox/{first['entry_id']}/fail",
        headers=worker_auth_headers,
        json={
            "lease_token": first["lease_token"],
            "code": "model_unavailable",
            "message": "model is still loading",
            "retryable": True,
        },
    )
    assert failed.status_code == 200
    assert failed.json()["status"] == "queued"
    second = client.post(
        "/api/v1/worker/inbox/lease",
        headers=worker_auth_headers,
        json={"worker_id": "pc-gpu-1"},
    ).json()
    assert second["entry_id"] == first["entry_id"]
    assert second["lease_token"] != first["lease_token"]
    assert second["lease_token"]


def test_worker_cannot_submit_device_actions_and_attempts_are_bounded(
    client, auth_headers, worker_auth_headers, settings
):
    settings.worker_max_attempts = 1
    client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/wav",
            "audio_base64": base64.b64encode(b"bounded-audio").decode("ascii"),
        },
    )
    lease = client.post(
        "/api/v1/worker/inbox/lease",
        headers=worker_auth_headers,
        json={"worker_id": "pc-gpu-1"},
    ).json()
    rejected = client.post(
        f"/api/v1/worker/inbox/{lease['entry_id']}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "turn off every light",
            "processor": "sol-voice-worker",
            "model": "fixture-model",
            "proposals": [
                {
                    "kind": "device_action",
                    "entity_id": "light.all",
                    "action": "turn_off",
                    "confidence": 1,
                    "evidence": "turn off every light",
                }
            ],
        },
    )
    assert rejected.status_code == 422
    failed = client.post(
        f"/api/v1/worker/inbox/{lease['entry_id']}/fail",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "code": "unsupported_request",
            "message": "router output was outside the allowed schema",
            "retryable": True,
        },
    )
    assert failed.status_code == 200
    assert failed.json()["status"] == "failed"
    empty = client.post(
        "/api/v1/worker/inbox/lease",
        headers=worker_auth_headers,
        json={"worker_id": "pc-gpu-1"},
    )
    assert empty.status_code == 204


def test_minimum_completion_and_skip_are_distinct(client, auth_headers, habit_payload):
    first = create_habit(client, auth_headers, habit_payload)
    second_payload = {**habit_payload, "name": "Stretch", "category": "Morning"}
    second = create_habit(client, auth_headers, second_payload)
    today = client.get("/api/v1/habits/today", headers=auth_headers).json()
    occurrences = {item["habit"]["id"]: item["occurrence"]["id"] for item in today}
    minimum = client.post(
        f"/api/v1/habits/{first['id']}/complete",
        headers=auth_headers,
        json={"occurrence_id": occurrences[first["id"]], "completion": "minimum"},
    )
    skipped = client.post(
        f"/api/v1/habits/{second['id']}/skip",
        headers=auth_headers,
        json={"occurrence_id": occurrences[second["id"]], "reason": "schedule conflict"},
    )
    assert minimum.json()["status"] == "minimum_completed"
    assert skipped.json()["status"] == "skipped"


def test_correction_appends_history_instead_of_erasing(client, auth_headers, habit_payload):
    habit = create_habit(client, auth_headers, habit_payload)
    occurrence = client.get("/api/v1/habits/today", headers=auth_headers).json()[0]["occurrence"]
    completed = client.post(
        f"/api/v1/habits/{habit['id']}/complete",
        headers=auth_headers,
        json={"occurrence_id": occurrence["id"], "completion": "full"},
    )
    assert completed.status_code == 200
    corrected = client.post(
        f"/api/v1/occurrences/{occurrence['id']}/correct",
        headers={**auth_headers, "Idempotency-Key": "correction-1"},
        json={"status": "skipped", "reason": "marked the wrong day"},
    )
    assert corrected.status_code == 200
    assert corrected.json()["status"] == "skipped"
    history = client.get(f"/api/v1/habits/{habit['id']}/history", headers=auth_headers).json()
    event_types = [item["event_type"] for item in history["events"]]
    assert "completed" in event_types
    assert "corrected" in event_types
    correction = next(item for item in history["events"] if item["event_type"] == "corrected")
    assert correction["event_metadata"]["prior_status"] == "completed"


def test_schedule_replacement_preserves_completed_history(
    client, auth_headers, habit_payload, session_factory
):
    habit = create_habit(client, auth_headers, habit_payload)
    occurrence = client.get("/api/v1/habits/today", headers=auth_headers).json()[0]["occurrence"]
    client.post(
        f"/api/v1/habits/{habit['id']}/complete",
        headers=auth_headers,
        json={"occurrence_id": occurrence["id"], "completion": "full"},
    )
    patched = client.patch(
        f"/api/v1/habits/{habit['id']}",
        headers=auth_headers,
        json={
            "preferred_time": "07:00:00",
            "schedule": {"schedule_type": "weekly", "days_of_week": [0, 2, 4]},
        },
    )
    assert patched.status_code == 200, patched.text
    assert len(patched.json()["schedules"]) == 2
    with session_factory() as session:
        original = session.get(HabitOccurrence, uuid.UUID(occurrence["id"]))
        assert original.status == "completed"


def test_analytics_excludes_skips_from_eligible_denominator(client, auth_headers, habit_payload):
    habit = create_habit(client, auth_headers, habit_payload)
    occurrence = client.get("/api/v1/habits/today", headers=auth_headers).json()[0]["occurrence"]
    client.post(
        f"/api/v1/habits/{habit['id']}/skip",
        headers=auth_headers,
        json={"occurrence_id": occurrence["id"]},
    )
    analytics = client.get("/api/v1/analytics/daily", headers=auth_headers)
    assert analytics.status_code == 200, analytics.text
    assert analytics.json()["skipped"] == 1
    assert analytics.json()["eligible"] == 0
    assert analytics.json()["completion_rate"] == 0.0


def test_export_and_confirmed_deletion(client, auth_headers, habit_payload, session_factory):
    habit = create_habit(client, auth_headers, habit_payload)
    exported = client.get("/api/v1/export", headers=auth_headers)
    assert exported.status_code == 200
    assert exported.json()["schema_version"] == 1
    assert [item["id"] for item in exported.json()["habits"]] == [habit["id"]]

    refused = client.delete(f"/api/v1/habits/{habit['id']}", headers=auth_headers)
    assert refused.status_code == 409
    deleted = client.delete(
        f"/api/v1/habits/{habit['id']}",
        headers={**auth_headers, "X-Confirm-Delete": habit["id"]},
    )
    assert deleted.status_code == 204
    assert client.get("/api/v1/habits?include_inactive=true", headers=auth_headers).json() == []
    with session_factory() as session:
        assert session.scalar(select(func.count()).select_from(HabitEvent)) == 0
        assert session.scalar(select(func.count()).select_from(HabitOccurrence)) == 0


def freeze_before_rollover(monkeypatch):
    # 01:30 EDT on 2026-10-21 still belongs to the 2026-10-20 habit day.
    monkeypatch.setattr(clock, "system_now", lambda: datetime(2026, 10, 21, 5, 30, tzinfo=UTC))


def test_completion_without_occurrence_id_uses_open_habit_day_before_rollover(
    client, auth_headers, habit_payload, monkeypatch
):
    freeze_before_rollover(monkeypatch)
    habit = create_habit(client, auth_headers, habit_payload)
    completed = client.post(
        f"/api/v1/habits/{habit['id']}/complete",
        headers=auth_headers,
        json={"completion": "full", "occurred_at": "2026-10-21T01:30:00-04:00"},
    )
    assert completed.status_code == 200, completed.text
    assert completed.json()["local_date"] == "2026-10-20"
    history = client.get(f"/api/v1/habits/{habit['id']}/history", headers=auth_headers).json()
    next_day = [item for item in history["occurrences"] if item["local_date"] == "2026-10-21"]
    assert [item["status"] for item in next_day] == ["pending"]


def test_daily_analytics_default_to_open_habit_day_before_rollover(
    client, auth_headers, habit_payload, monkeypatch
):
    freeze_before_rollover(monkeypatch)
    habit = create_habit(client, auth_headers, habit_payload)
    day = client.get("/api/v1/habits/day", headers=auth_headers).json()
    occurrence_id = day["habits"][0]["occurrence"]["id"]
    client.post(
        f"/api/v1/habits/{habit['id']}/complete",
        headers=auth_headers,
        json={"occurrence_id": occurrence_id, "completion": "full"},
    )
    daily = client.get("/api/v1/analytics/daily", headers=auth_headers)
    assert daily.status_code == 200
    body = daily.json()
    assert body["start_date"] == body["end_date"] == "2026-10-20"
    assert body["completed"] == 1


def test_missed_occurrence_can_still_be_completed_or_skipped_late(
    client, auth_headers, habit_payload, session_factory
):
    """The dashboard offers Done, Minimum, and Skip on missed and past-day habits."""
    first = create_habit(client, auth_headers, habit_payload)
    second = create_habit(
        client, auth_headers, {**habit_payload, "name": "Stretch", "category": "Morning"}
    )
    today = client.get("/api/v1/habits/today", headers=auth_headers).json()
    occurrences = {item["habit"]["id"]: item["occurrence"]["id"] for item in today}
    with session_factory() as session:
        for occurrence_id in occurrences.values():
            session.get(HabitOccurrence, uuid.UUID(occurrence_id)).status = "missed"
        session.commit()
    completed = client.post(
        f"/api/v1/habits/{first['id']}/complete",
        headers=auth_headers,
        json={"occurrence_id": occurrences[first["id"]], "completion": "full"},
    )
    skipped = client.post(
        f"/api/v1/habits/{second['id']}/skip",
        headers=auth_headers,
        json={"occurrence_id": occurrences[second["id"]], "reason": "logged late"},
    )
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "completed"
    assert skipped.json()["status"] == "skipped"
