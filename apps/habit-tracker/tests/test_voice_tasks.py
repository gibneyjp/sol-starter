"""Voice notes that add or finish Vikunja tasks."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.factory import create_app
from app.services.vikunja import VikunjaError
from tests.test_tasks import FakeVikunja
from tests.test_voice_apply import submit


@pytest.fixture
def vikunja():
    return FakeVikunja()


@pytest.fixture
def client(settings, engine, session_factory, vikunja):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        vikunja_factory=lambda: vikunja,
    )
    with TestClient(app) as value:
        yield value


def new_task(title="Call the bank", *, confidence=0.95, **extra):
    return {"kind": "task", "title": title, "confidence": confidence, **extra}


def finished(task_id=2, title="Draft outline", *, confidence=0.99):
    return {
        "kind": "task_completion",
        "task_id": task_id,
        "task_title": title,
        "confidence": confidence,
    }


def act(client, auth_headers, entry, index, action):
    return client.post(
        f"/api/v1/inbox/{entry['id']}/proposals/{index}/{action}", headers=auth_headers
    )


def test_a_spoken_task_goes_straight_to_the_inbox(
    client, auth_headers, worker_auth_headers, vikunja
):
    entry = submit(client, auth_headers, worker_auth_headers, [new_task(due_date="2026-11-06")])

    proposal = entry["proposals"][0]
    assert proposal["state"] == "applied"
    assert proposal["applied_ref"] == {"task_id": 99, "project_id": 1}
    assert vikunja.created == [
        (1, {"title": "Call the bank", "due_date": "2026-11-06T23:59:00-05:00"})
    ]
    assert entry["status"] == "transcribed"


def test_undo_deletes_the_spoken_task(client, auth_headers, worker_auth_headers, vikunja):
    entry = submit(client, auth_headers, worker_auth_headers, [new_task()])

    response = act(client, auth_headers, entry, 0, "undo")

    assert response.status_code == 200, response.text
    assert response.json()["proposals"][0]["state"] == "undone"
    assert vikunja.deleted == [99]


def test_undo_without_delete_permission_marks_the_task_done(
    client, auth_headers, worker_auth_headers, vikunja
):
    vikunja.can_delete = False
    entry = submit(client, auth_headers, worker_auth_headers, [new_task()])

    response = act(client, auth_headers, entry, 0, "undo")

    proposal = response.json()["proposals"][0]
    assert proposal["state"] == "undone"
    assert proposal["state_reason"] == "marked done in Vikunja; the token cannot delete tasks"
    assert vikunja.deleted == []
    assert vikunja.done_calls == [(99, True)]


def test_undo_of_a_task_already_deleted_in_vikunja(
    client, auth_headers, worker_auth_headers, vikunja
):
    vikunja.create_task = lambda project_id, fields: {"id": 404, "title": fields["title"]}
    entry = submit(client, auth_headers, worker_auth_headers, [new_task()])

    response = act(client, auth_headers, entry, 0, "undo")

    assert response.json()["proposals"][0]["state"] == "undone"


def test_an_unsure_task_waits_for_the_owner(client, auth_headers, worker_auth_headers, vikunja):
    entry = submit(client, auth_headers, worker_auth_headers, [new_task(confidence=0.5)])

    assert entry["proposals"][0]["state"] == "needs_review"
    assert vikunja.created == []

    applied = act(client, auth_headers, entry, 0, "apply")

    assert applied.json()["proposals"][0]["state"] == "applied"
    assert len(vikunja.created) == 1


def test_a_task_waits_when_vikunja_is_down(client, auth_headers, worker_auth_headers, vikunja):
    vikunja.fail = VikunjaError("Vikunja is unreachable: timed out")

    entry = submit(client, auth_headers, worker_auth_headers, [new_task()])

    assert entry["proposals"][0]["state"] == "needs_review"
    assert "unreachable" in entry["proposals"][0]["state_reason"]
    assert entry["status"] == "review_required"


def test_a_finished_task_is_never_checked_off_without_confirmation(
    client, auth_headers, worker_auth_headers, vikunja
):
    entry = submit(client, auth_headers, worker_auth_headers, [finished()])

    assert entry["proposals"][0]["state"] == "needs_review"
    assert entry["proposals"][0]["state_reason"] == "confirm that you finished this task"
    assert vikunja.done_calls == []

    confirmed = act(client, auth_headers, entry, 0, "apply")
    assert confirmed.json()["proposals"][0]["state"] == "applied"
    assert vikunja.done_calls == [(2, True)]

    undone = act(client, auth_headers, entry, 0, "undo")
    assert undone.json()["proposals"][0]["state"] == "undone"
    assert vikunja.done_calls == [(2, True), (2, False)]


def test_confirming_a_task_that_no_longer_exists(client, auth_headers, worker_auth_headers):
    entry = submit(client, auth_headers, worker_auth_headers, [finished(task_id=404)])

    assert act(client, auth_headers, entry, 0, "apply").status_code == 404


def test_catalog_lists_open_tasks_soonest_first(client, worker_auth_headers):
    catalog = client.get("/api/v1/worker/catalog", headers=worker_auth_headers).json()

    tasks = catalog["tasks"]
    assert [task["id"] for task in tasks] == [1, 2, 3, 4, 5, 6, 7]
    assert tasks[0] == {"id": 1, "title": "Return library books", "due_date": "2026-11-01"}
    assert tasks[-1]["due_date"] is None


def test_catalog_still_answers_when_vikunja_is_down(client, worker_auth_headers, vikunja):
    vikunja.fail = VikunjaError("Vikunja is unreachable: timed out")

    catalog = client.get("/api/v1/worker/catalog", headers=worker_auth_headers)

    assert catalog.status_code == 200
    assert catalog.json()["tasks"] == []


def test_retry_does_not_add_the_same_task_twice(client, auth_headers, worker_auth_headers, vikunja):
    entry = submit(client, auth_headers, worker_auth_headers, [new_task()])
    assert (
        client.post(f"/api/v1/inbox/{entry['id']}/retry", headers=auth_headers).status_code == 200
    )
    lease = client.post(
        "/api/v1/worker/inbox/lease", headers=worker_auth_headers, json={"worker_id": "pc"}
    ).json()
    client.post(
        f"/api/v1/worker/inbox/{entry['id']}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "fixture transcript",
            "processor": "sol-voice-worker",
            "model": "fixture",
            "proposals": [{**new_task("call the bank"), "evidence": "again"}],
        },
    )

    assert len(vikunja.created) == 1
