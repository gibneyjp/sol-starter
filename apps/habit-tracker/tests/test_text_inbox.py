"""Typed messages from the Sol app's chat share the voice inbox queue without audio."""

from __future__ import annotations

import base64
import uuid
from pathlib import Path

from app.models import VoiceInboxEntry


def _send(client, auth_headers, text="Had toast for breakfast and buy stamps friday", **extra):
    return client.post("/api/v1/inbox/text", headers=auth_headers, json={"text": text, **extra})


def _lease(client, worker_auth_headers, **extra):
    return client.post(
        "/api/v1/worker/inbox/lease",
        headers=worker_auth_headers,
        json={"worker_id": "pc-gpu-1", **extra},
    )


def test_text_message_is_queued_with_its_text_as_transcript(
    client, auth_headers, settings, session_factory
):
    sent = _send(
        client,
        auth_headers,
        text="  Read 20 pages  ",
        captured_at="2026-10-20T03:59:00-04:00",
    )
    assert sent.status_code == 201, sent.text
    body = sent.json()
    assert body["status"] == "queued"
    assert body["content_type"] == "text/plain"
    assert body["transcript"] == "Read 20 pages"
    assert body["habit_day"] == "2026-10-19"
    assert body["size_bytes"] == len(b"Read 20 pages")
    assert "audio_filename" not in body
    with session_factory() as session:
        entry = session.get(VoiceInboxEntry, uuid.UUID(body["id"]))
        assert entry is not None
        assert entry.sha256
        # Nothing is written to the audio directory for a typed message.
        assert not (Path(settings.inbox_dir) / entry.audio_filename).exists()
    listed = client.get("/api/v1/inbox", headers=auth_headers).json()
    assert [item["id"] for item in listed] == [body["id"]]


def test_text_message_rejects_blank_and_overlong_text(client, auth_headers):
    assert _send(client, auth_headers, text="   ").status_code == 422
    assert _send(client, auth_headers, text="").status_code == 422
    assert _send(client, auth_headers, text="x" * 4001).status_code == 422
    assert _send(client, auth_headers, text="x" * 4000).status_code == 201


def test_text_message_needs_the_owner_credential(client, worker_auth_headers):
    assert _send(client, worker_auth_headers).status_code == 401


def test_same_idempotency_key_returns_the_same_entry(client, auth_headers):
    first = _send(client, auth_headers, idempotency_key="app-text-12345678")
    again = _send(client, auth_headers, idempotency_key="app-text-12345678")
    other = _send(client, auth_headers, idempotency_key="app-text-87654321")
    assert first.status_code == again.status_code == other.status_code == 201
    assert first.json()["id"] == again.json()["id"]
    assert other.json()["id"] != first.json()["id"]
    assert len(client.get("/api/v1/inbox", headers=auth_headers).json()) == 2


def test_an_old_worker_is_never_offered_a_text_message(client, auth_headers, worker_auth_headers):
    _send(client, auth_headers)
    # An old worker sends only worker_id; it must get nothing rather than a text entry.
    assert _lease(client, worker_auth_headers).status_code == 204
    assert _lease(client, worker_auth_headers, accepts_text=False).status_code == 204
    listed = client.get("/api/v1/inbox", headers=auth_headers).json()[0]
    assert listed["status"] == "queued"
    assert listed["attempt_count"] == 0


def test_an_old_worker_still_gets_audio_behind_a_text_message(
    client, auth_headers, worker_auth_headers
):
    _send(client, auth_headers)
    audio = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/webm",
            "audio_base64": base64.b64encode(b"audio-after-text").decode("ascii"),
        },
    ).json()
    leased = _lease(client, worker_auth_headers)
    assert leased.status_code == 200
    assert leased.json()["entry_id"] == audio["id"]
    assert leased.json()["kind"] == "audio"
    assert leased.json()["text"] is None


def test_new_worker_leases_text_routes_it_and_cannot_download_audio(
    client, auth_headers, worker_auth_headers
):
    entry_id = _send(client, auth_headers, text="Finished reading").json()["id"]
    leased = _lease(client, worker_auth_headers, accepts_text=True)
    assert leased.status_code == 200, leased.text
    lease = leased.json()
    assert lease["entry_id"] == entry_id
    assert lease["kind"] == "text"
    assert lease["text"] == "Finished reading"
    assert lease["content_type"] == "text/plain"
    download = client.get(
        f"/api/v1/worker/inbox/{entry_id}/audio",
        headers={**worker_auth_headers, "X-Lease-Token": lease["lease_token"]},
    )
    assert download.status_code == 409
    completed = client.post(
        f"/api/v1/worker/inbox/{entry_id}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "Finished reading",
            "processor": "sol-voice-worker",
            "model": "fixture-model",
            "proposals": [
                {
                    "kind": "note",
                    "text": "Finished reading",
                    "habit_day": "2026-10-20",
                    "confidence": 0.9,
                    "evidence": "Finished reading",
                }
            ],
        },
    )
    assert completed.status_code == 200, completed.text
    listed = client.get("/api/v1/inbox", headers=auth_headers).json()[0]
    assert listed["status"] != "queued"
    assert listed["transcript"] == "Finished reading"
    assert [p["kind"] for p in listed["proposals"]] == ["note"]


def test_text_message_can_be_retried_without_a_recording(client, auth_headers, worker_auth_headers):
    entry_id = _send(client, auth_headers, text="Call the dentist").json()["id"]
    lease = _lease(client, worker_auth_headers, accepts_text=True).json()
    failed = client.post(
        f"/api/v1/worker/inbox/{entry_id}/fail",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "code": "router_failed",
            "message": "model crashed",
            "retryable": False,
        },
    )
    assert failed.json()["status"] == "failed"
    retried = client.post(f"/api/v1/inbox/{entry_id}/retry", headers=auth_headers)
    assert retried.status_code == 200, retried.text
    assert retried.json()["status"] == "queued"
    again = _lease(client, worker_auth_headers, accepts_text=True).json()
    assert again["entry_id"] == entry_id
    assert again["text"] == "Call the dentist"


def test_a_day_lists_that_habit_days_messages_oldest_first(client, auth_headers):
    # 03:59 local still belongs to the day before; 04:00 starts the new Sol day.
    late = _send(client, auth_headers, text="late night", captured_at="2026-10-20T03:59:00-04:00")
    early = _send(client, auth_headers, text="new day", captured_at="2026-10-20T04:00:00-04:00")
    later = _send(client, auth_headers, text="lunch", captured_at="2026-10-20T12:30:00-04:00")
    first = _send(client, auth_headers, text="morning", captured_at="2026-10-19T08:00:00-04:00")
    assert late.json()["habit_day"] == "2026-10-19"
    assert early.json()["habit_day"] == "2026-10-20"

    day = client.get("/api/v1/inbox", headers=auth_headers, params={"day": "2026-10-20"})
    assert day.status_code == 200, day.text
    assert [item["transcript"] for item in day.json()] == ["new day", "lunch"]
    before = client.get("/api/v1/inbox", headers=auth_headers, params={"day": "2026-10-19"})
    assert [item["id"] for item in before.json()] == [first.json()["id"], late.json()["id"]]
    assert later.status_code == 201
    empty = client.get("/api/v1/inbox", headers=auth_headers, params={"day": "2026-10-18"})
    assert empty.json() == []


def test_a_busy_day_can_be_read_in_full(client, auth_headers):
    for minute in range(25):
        _send(
            client,
            auth_headers,
            text=f"note {minute}",
            captured_at=f"2026-10-20T09:{minute:02d}:00-04:00",
        )
    day = client.get(
        "/api/v1/inbox", headers=auth_headers, params={"day": "2026-10-20", "limit": 200}
    )
    assert [item["transcript"] for item in day.json()] == [f"note {m}" for m in range(25)]
    # The newest-first list keeps its old cap; only a day's list may ask for more.
    assert (
        client.get("/api/v1/inbox", headers=auth_headers, params={"limit": 101}).status_code == 422
    )
    assert (
        client.get(
            "/api/v1/inbox", headers=auth_headers, params={"day": "2026-10-20", "limit": 201}
        ).status_code
        == 422
    )


def test_days_list_counts_messages_and_those_needing_the_owner(
    client, auth_headers, session_factory
):
    _send(client, auth_headers, text="a", captured_at="2026-10-18T09:00:00-04:00")
    review = _send(client, auth_headers, text="b", captured_at="2026-10-19T09:00:00-04:00")
    _send(client, auth_headers, text="c", captured_at="2026-10-19T10:00:00-04:00")
    _send(client, auth_headers, text="d", captured_at="2026-10-20T03:59:00-04:00")
    _send(client, auth_headers, text="e", captured_at="2026-10-20T04:00:00-04:00")
    with session_factory() as session:
        entry = session.get(VoiceInboxEntry, uuid.UUID(review.json()["id"]))
        entry.status = "review_required"
        session.commit()

    days = client.get("/api/v1/inbox/days", headers=auth_headers)
    assert days.status_code == 200, days.text
    assert days.json() == [
        {"day": "2026-10-20", "count": 1, "needs_review": 0},
        {"day": "2026-10-19", "count": 3, "needs_review": 1},
        {"day": "2026-10-18", "count": 1, "needs_review": 0},
    ]
    limited = client.get("/api/v1/inbox/days", headers=auth_headers, params={"limit": 1})
    assert [d["day"] for d in limited.json()] == ["2026-10-20"]


def test_day_views_need_the_owner_credential(client, worker_auth_headers):
    assert client.get("/api/v1/inbox/days", headers=worker_auth_headers).status_code == 401
    assert (
        client.get(
            "/api/v1/inbox", headers=worker_auth_headers, params={"day": "2026-10-20"}
        ).status_code
        == 401
    )


def test_a_day_over_the_limit_keeps_its_newest_messages(client, auth_headers):
    for minute in range(30):
        _send(
            client,
            auth_headers,
            text=f"note {minute}",
            captured_at=f"2026-10-20T10:{minute:02d}:00-04:00",
        )
    capped = client.get(
        "/api/v1/inbox", headers=auth_headers, params={"day": "2026-10-20", "limit": 5}
    )
    assert [item["transcript"] for item in capped.json()] == [f"note {m}" for m in range(25, 30)]
    # Without a limit a day comes whole (up to 200), not the default 20 of the recent list.
    whole = client.get("/api/v1/inbox", headers=auth_headers, params={"day": "2026-10-20"})
    assert len(whole.json()) == 30
    assert len(client.get("/api/v1/inbox", headers=auth_headers).json()) == 20
