from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app import clock

WAKE_UP_STEPS = ["Get out of bed", "Stretch", "Water the plants", "Shower", "Breakfast"]


def freeze(monkeypatch, value: datetime) -> None:
    monkeypatch.setattr(clock, "system_now", lambda: value)


# 01:30 EDT on Wednesday 2026-10-21: still the 2026-10-20 habit day.
BEFORE_ROLLOVER = datetime(2026, 10, 21, 5, 30, tzinfo=UTC)


@pytest.fixture
def wake_up(client, auth_headers, monkeypatch):
    freeze(monkeypatch, BEFORE_ROLLOVER)
    response = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={
            "name": "Wake up",
            "steps": [
                {"name": name, "minimum_name": "2-minute stretch" if name == "Stretch" else None}
                for name in WAKE_UP_STEPS
            ],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def step_ids(routine):
    return {step["name"]: step["id"] for step in routine["steps"]}


def day_view(client, auth_headers, day=None):
    params = {"day": day} if day else None
    response = client.get("/api/v1/routines/day", headers=auth_headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_routine_day_uses_open_habit_day_before_rollover(client, auth_headers, wake_up):
    view = day_view(client, auth_headers)
    assert view["day"] == view["current_day"] == "2026-10-20"
    [routine] = view["routines"]
    assert routine["status"] == "pending"
    assert routine["run_id"] is None
    assert [step["name"] for step in routine["steps"]] == WAKE_UP_STEPS


def test_tap_step_then_undo(client, auth_headers, wake_up):
    ids = step_ids(wake_up)
    url = f"/api/v1/routines/{wake_up['id']}/steps/{ids['Shower']}"
    done = client.post(f"{url}/done", headers=auth_headers, json={"source": "dashboard"})
    assert done.status_code == 200, done.text
    assert done.json()["day"] == "2026-10-20"
    assert done.json()["status"] == "in_progress"
    assert done.json()["completed_steps"] == 1
    undone = client.post(f"{url}/undo", headers=auth_headers, json={"source": "dashboard"})
    assert undone.json()["completed_steps"] == 0
    assert undone.json()["status"] == "pending"


def test_done_all_except_one_step_then_partial_after_rollover(
    client, auth_headers, wake_up, monkeypatch
):
    ids = step_ids(wake_up)
    response = client.post(
        f"/api/v1/routines/{wake_up['id']}/complete",
        headers=auth_headers,
        json={"source": "voice", "except_step_ids": [ids["Stretch"]]},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["completed_steps"] == 4
    assert [step["name"] for step in body["steps"] if not step["done"]] == ["Stretch"]
    assert body["status"] == "in_progress"
    # After the 4:00 AM rollover the same day reads as partly done, not missed.
    freeze(monkeypatch, datetime(2026, 10, 21, 9, 0, tzinfo=UTC))
    past = day_view(client, auth_headers, "2026-10-20")["routines"][0]
    assert past["status"] == "partial"
    assert day_view(client, auth_headers)["routines"][0]["status"] == "pending"


def test_done_all_is_idempotent_and_keys_cannot_change_action(client, auth_headers, wake_up):
    url = f"/api/v1/routines/{wake_up['id']}"
    headers = {**auth_headers, "Idempotency-Key": "morning-2026-10-20"}
    first = client.post(f"{url}/complete", headers=headers, json={"source": "dashboard"})
    second = client.post(f"{url}/complete", headers=headers, json={"source": "dashboard"})
    assert first.status_code == second.status_code == 200
    assert first.json()["status"] == second.json()["status"] == "completed"
    reused = client.post(f"{url}/start", headers=headers, json={"source": "dashboard"})
    assert reused.status_code == 409


def test_start_records_alarm_once(client, auth_headers, wake_up):
    url = f"/api/v1/routines/{wake_up['id']}/start"
    payload = {"source": "home_assistant", "started_by": "alarm"}
    first = client.post(url, headers=auth_headers, json=payload).json()
    second = client.post(url, headers=auth_headers, json={**payload, "started_by": "button"})
    assert first["status"] == "in_progress"
    assert second.json()["started_by"] == "alarm"
    assert second.json()["started_at"] == first["started_at"]


def test_minimum_requires_a_minimum_version(client, auth_headers, wake_up):
    ids = step_ids(wake_up)
    url = f"/api/v1/routines/{wake_up['id']}/steps"
    shower = client.post(
        f"{url}/{ids['Shower']}/done", headers=auth_headers, json={"completion": "minimum"}
    )
    assert shower.status_code == 422
    stretch = client.post(
        f"{url}/{ids['Stretch']}/done", headers=auth_headers, json={"completion": "minimum"}
    )
    assert stretch.status_code == 200
    [step] = [item for item in stretch.json()["steps"] if item["done"]]
    assert step["completion"] == "minimum"


def test_step_edits_do_not_rewrite_past_days(client, auth_headers, wake_up, monkeypatch):
    ids = step_ids(wake_up)
    client.post(
        f"/api/v1/routines/{wake_up['id']}/steps/{ids['Get out of bed']}/done",
        headers=auth_headers,
        json={},
    )
    edited = client.put(
        f"/api/v1/routines/{wake_up['id']}/steps",
        headers=auth_headers,
        json={
            "steps": [
                {"id": ids["Get out of bed"], "name": "Get up"},
                {"name": "Drink water"},
                {"id": ids["Shower"], "name": "Shower"},
            ]
        },
    )
    assert edited.status_code == 200, edited.text
    assert [step["name"] for step in edited.json()["steps"]] == ["Get up", "Drink water", "Shower"]
    freeze(monkeypatch, datetime(2026, 10, 21, 12, 0, tzinfo=UTC))
    past = day_view(client, auth_headers, "2026-10-20")["routines"][0]
    assert [step["name"] for step in past["steps"]] == WAKE_UP_STEPS
    today = day_view(client, auth_headers)["routines"][0]
    assert [step["name"] for step in today["steps"]] == ["Get up", "Drink water", "Shower"]


def test_rejects_future_and_unscheduled_days(client, auth_headers, wake_up):
    url = f"/api/v1/routines/{wake_up['id']}/start"
    assert client.post(url, headers=auth_headers, json={"day": "2026-10-21"}).status_code == 422
    client.patch(
        f"/api/v1/routines/{wake_up['id']}", headers=auth_headers, json={"days_of_week": [0]}
    )
    # 2026-10-20 is a Tuesday; the routine now runs on Mondays only.
    assert client.post(url, headers=auth_headers, json={}).status_code == 409
    assert day_view(client, auth_headers)["routines"] == []


def test_wake_schedule_next_alarm_uses_calendar_morning(client, auth_headers, monkeypatch):
    freeze(monkeypatch, BEFORE_ROLLOVER)
    weekdays = [{"weekday": day, "wake_time": "06:30:00"} for day in range(5)]
    weekend = [{"weekday": day, "wake_time": None} for day in (5, 6)]
    saved = client.put(
        "/api/v1/wake/schedule", headers=auth_headers, json={"days": weekdays + weekend}
    )
    assert saved.status_code == 200, saved.text
    override = client.put(
        "/api/v1/wake/overrides/2026-10-22",
        headers=auth_headers,
        json={"wake_time": "07:15:00", "note": "late start"},
    )
    assert override.status_code == 200, override.text

    plan = client.get("/api/v1/wake/next", headers=auth_headers).json()
    # At 01:30 the next alarm is later this calendar morning, not tomorrow.
    assert plan["next"]["wake_date"] == "2026-10-21"
    assert plan["next"]["wake_at"] == "2026-10-21T10:30:00Z"
    by_date = {item["wake_date"]: item for item in plan["upcoming"]}
    assert by_date["2026-10-22"]["source"] == "override"
    assert by_date["2026-10-24"]["wake_time"] is None

    freeze(monkeypatch, datetime(2026, 10, 21, 11, 0, tzinfo=UTC))
    later = client.get("/api/v1/wake/next", headers=auth_headers).json()
    assert later["next"]["wake_at"] == "2026-10-22T11:15:00Z"
    assert later["upcoming"][0]["wake_date"] == "2026-10-22"


def test_no_alarm_override_and_past_mornings(client, auth_headers, monkeypatch):
    freeze(monkeypatch, BEFORE_ROLLOVER)
    client.put(
        "/api/v1/wake/schedule",
        headers=auth_headers,
        json={"days": [{"weekday": day, "wake_time": "06:30:00"} for day in range(7)]},
    )
    client.put("/api/v1/wake/overrides/2026-10-21", headers=auth_headers, json={})
    plan = client.get("/api/v1/wake/next", headers=auth_headers).json()
    assert plan["next"]["wake_date"] == "2026-10-22"
    past = client.put(
        "/api/v1/wake/overrides/2026-10-20", headers=auth_headers, json={"wake_time": "06:00:00"}
    )
    assert past.status_code == 422
    assert (
        client.delete("/api/v1/wake/overrides/2026-10-21", headers=auth_headers).status_code == 204
    )
    assert (
        client.get("/api/v1/wake/next", headers=auth_headers).json()["next"]["wake_date"]
        == "2026-10-21"
    )


def test_export_includes_routines_and_wake_schedule(client, auth_headers, wake_up):
    client.post(f"/api/v1/routines/{wake_up['id']}/complete", headers=auth_headers, json={})
    client.put(
        "/api/v1/wake/schedule",
        headers=auth_headers,
        json={"days": [{"weekday": 0, "wake_time": "06:30:00"}]},
    )
    exported = client.get("/api/v1/export", headers=auth_headers).json()
    [routine] = exported["routines"]
    assert routine["name"] == "Wake up"
    assert len(routine["runs"][0]["events"]) == 6
    assert exported["wake_schedule"] == [{"weekday": 0, "wake_time": "06:30:00"}]


def test_failed_commit_is_reported_before_the_response(settings, engine, auth_headers):
    """Writes commit before responding, so a client never sees success for unsaved data."""
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import Session, sessionmaker

    from app.factory import create_app

    class FailingCommitSession(Session):
        def commit(self) -> None:
            raise RuntimeError("simulated commit failure")

    factory = sessionmaker(bind=engine, class_=FailingCommitSession, expire_on_commit=False)
    app = create_app(settings=settings, engine=engine, session_factory=factory)
    with TestClient(app, raise_server_exceptions=False) as failing_client:
        response = failing_client.put(
            "/api/v1/wake/schedule",
            headers=auth_headers,
            json={"days": [{"weekday": 0, "wake_time": "06:30:00"}]},
        )
    assert response.status_code == 500


def test_skip_counts_as_not_done_and_undo_clears_it(client, auth_headers, wake_up):
    ids = step_ids(wake_up)
    url = f"/api/v1/routines/{wake_up['id']}/steps/{ids['Stretch']}"
    skipped = client.post(f"{url}/skip", headers=auth_headers, json={"source": "button"})
    assert skipped.status_code == 200, skipped.text
    body = skipped.json()
    stretch = next(step for step in body["steps"] if step["name"] == "Stretch")
    assert stretch["skipped"] is True and stretch["done"] is False
    assert stretch["skipped_at"] is not None
    assert body["skipped_steps"] == 1 and body["completed_steps"] == 0
    # Skipping again changes nothing.
    again = client.post(f"{url}/skip", headers=auth_headers, json={"source": "button"})
    assert again.json()["skipped_steps"] == 1
    undone = client.post(f"{url}/undo", headers=auth_headers, json={"source": "dashboard"})
    assert undone.json()["skipped_steps"] == 0
    assert not any(step["skipped"] for step in undone.json()["steps"])


def test_marking_a_skipped_step_done_replaces_the_skip(client, auth_headers, wake_up):
    ids = step_ids(wake_up)
    url = f"/api/v1/routines/{wake_up['id']}/steps/{ids['Shower']}"
    client.post(f"{url}/skip", headers=auth_headers, json={"source": "button"})
    done = client.post(f"{url}/done", headers=auth_headers, json={"source": "button"}).json()
    shower = next(step for step in done["steps"] if step["name"] == "Shower")
    assert shower["done"] is True and shower["skipped"] is False
    assert done["skipped_steps"] == 0 and done["completed_steps"] == 1


def test_a_done_step_cannot_be_skipped(client, auth_headers, wake_up):
    ids = step_ids(wake_up)
    url = f"/api/v1/routines/{wake_up['id']}/steps/{ids['Shower']}"
    client.post(f"{url}/done", headers=auth_headers, json={"source": "button"})
    response = client.post(f"{url}/skip", headers=auth_headers, json={"source": "button"})
    assert response.status_code == 409


def test_all_steps_resolved_with_a_skip_is_partial_and_done_all_keeps_the_skip(
    client, auth_headers, wake_up
):
    ids = step_ids(wake_up)
    base = f"/api/v1/routines/{wake_up['id']}"
    client.post(
        f"{base}/steps/{ids['Stretch']}/skip", headers=auth_headers, json={"source": "button"}
    )
    body = client.post(
        f"{base}/complete", headers=auth_headers, json={"source": "dashboard"}
    ).json()
    assert body["completed_steps"] == 4 and body["skipped_steps"] == 1
    assert body["status"] == "partial"
    stretch = next(step for step in body["steps"] if step["name"] == "Stretch")
    assert stretch["skipped"] is True and stretch["done"] is False


def test_skip_is_idempotent_by_key(client, auth_headers, wake_up):
    ids = step_ids(wake_up)
    url = f"/api/v1/routines/{wake_up['id']}/steps/{ids['Stretch']}/skip"
    headers = {**auth_headers, "Idempotency-Key": "button-press-1"}
    first = client.post(url, headers=headers, json={"source": "button"})
    second = client.post(url, headers=headers, json={"source": "button"})
    assert first.status_code == second.status_code == 200
    assert second.json()["skipped_steps"] == 1


def test_a_backdated_done_sent_after_an_undo_shows_done(client, auth_headers, wake_up):
    """Done, undo, then "I did it at 00:30": events count in the order they arrived, so the
    backdated mark wins and keeps its claimed time."""
    url = f"/api/v1/routines/{wake_up['id']}/steps/{step_ids(wake_up)['Stretch']}"
    assert client.post(f"{url}/done", headers=auth_headers, json={}).status_code == 200
    assert client.post(f"{url}/undo", headers=auth_headers, json={}).status_code == 200
    response = client.post(
        f"{url}/done", headers=auth_headers, json={"occurred_at": "2026-10-21T00:30:00-04:00"}
    )
    assert response.status_code == 200, response.text
    stretch = next(step for step in response.json()["steps"] if step["name"] == "Stretch")
    assert stretch["done"] is True
    assert stretch["done_at"].startswith("2026-10-21T04:30:00")
    # And an undo sent after a backdated done clears it, whatever the claimed times.
    undone = client.post(f"{url}/undo", headers=auth_headers, json={}).json()
    assert next(step for step in undone["steps"] if step["name"] == "Stretch")["done"] is False


@pytest.mark.parametrize(
    ("occurred_at", "status"),
    [
        ("2026-10-21T01:31:00-04:00", 200),  # a minute ahead: phone clock skew
        ("2026-10-21T01:32:00-04:00", 422),  # in the future
        ("2026-10-24T09:00:00-04:00", 422),  # days in the future
        ("2026-10-20T04:00:00-04:00", 200),  # the habit day's first instant
        ("2026-10-20T03:59:00-04:00", 422),  # the habit day before
    ],
)
def test_routine_occurred_at_is_bounded_like_habit_check_offs(
    client, auth_headers, wake_up, occurred_at, status
):
    url = f"/api/v1/routines/{wake_up['id']}/steps/{step_ids(wake_up)['Stretch']}/done"
    response = client.post(url, headers=auth_headers, json={"occurred_at": occurred_at})
    assert response.status_code == status, response.text


def test_home_assistant_wake_mark_counts_as_the_alarm_run(client, auth_headers, monkeypatch):
    """The wake detection mark exactly as Home Assistant sends it (sol_habits.mark_routine_step:
    source home_assistant, completion full, occurred_at from timestamp_local) on an alarm-started
    run: alarm run at 08:00:02, mark at 08:23:40 for a get-up time of 08:20:15."""
    freeze(monkeypatch, datetime(2026, 12, 11, 13, 0, 2, tzinfo=UTC))
    created = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={"name": "Wake up", "steps": [{"name": name} for name in WAKE_UP_STEPS]},
    ).json()
    url = f"/api/v1/routines/{created['id']}"
    started = client.post(
        f"{url}/start",
        headers=auth_headers,
        json={"source": "home_assistant", "started_by": "alarm"},
    )
    assert started.status_code == 200, started.text
    freeze(monkeypatch, datetime(2026, 12, 11, 13, 23, 40, tzinfo=UTC))
    response = client.post(
        f"{url}/steps/{step_ids(created)['Get out of bed']}/done",
        headers=auth_headers,
        json={
            "source": "home_assistant",
            "completion": "full",
            "occurred_at": "2026-12-11T08:20:15-05:00",
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["day"] == "2026-12-11" and body["started_by"] == "alarm"
    first = body["steps"][0]
    assert (first["done"], first["source"]) == (True, "home_assistant")
    assert first["done_at"].startswith("2026-12-11T13:20:15")


def test_a_wake_mark_before_the_alarm_starts_the_run_still_counts_as_the_alarm_run(
    client, auth_headers, monkeypatch
):
    """Wake detection opens 14 minutes before the alarm: a mark then creates the day's run, and
    the alarm's start a few minutes later still records it as alarm-started."""
    freeze(monkeypatch, datetime(2026, 12, 11, 12, 50, tzinfo=UTC))  # 07:50, alarm at 08:00
    created = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={"name": "Wake up", "steps": [{"name": name} for name in WAKE_UP_STEPS]},
    ).json()
    url = f"/api/v1/routines/{created['id']}"
    marked = client.post(
        f"{url}/steps/{step_ids(created)['Get out of bed']}/done",
        headers=auth_headers,
        json={"source": "home_assistant", "occurred_at": "2026-12-11T07:47:00-05:00"},
    )
    assert marked.status_code == 200, marked.text
    freeze(monkeypatch, datetime(2026, 12, 11, 13, 0, 2, tzinfo=UTC))
    started = client.post(
        f"{url}/start",
        headers=auth_headers,
        json={"source": "home_assistant", "started_by": "alarm"},
    ).json()
    assert started["started_by"] == "alarm" and started["steps"][0]["done"] is True
