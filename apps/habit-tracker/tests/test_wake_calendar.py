from __future__ import annotations

from datetime import UTC, datetime

import pytest

from app import clock

# 01:30 EDT on Wednesday 2026-10-21. Thursday 2026-10-22 is the morning under test.
NOW = datetime(2026, 10, 21, 5, 30, tzinfo=UTC)
THURSDAY = "2026-10-22"
SATURDAY = "2026-10-24"


@pytest.fixture(autouse=True)
def schedule(client, auth_headers, monkeypatch):
    monkeypatch.setattr(clock, "system_now", lambda: NOW)
    weekdays = [{"weekday": day, "wake_time": "08:30:00"} for day in range(5)]
    weekend = [{"weekday": day, "wake_time": None} for day in (5, 6)]
    response = client.put(
        "/api/v1/wake/schedule", headers=auth_headers, json={"days": weekdays + weekend}
    )
    assert response.status_code == 200, response.text


def run(client, auth_headers, events, day=THURSDAY, lead=90, status=200):
    response = client.post(
        "/api/v1/wake/calendar",
        headers=auth_headers,
        json={"wake_date": day, "lead_minutes": lead, "events": events},
    )
    assert response.status_code == status, response.text
    return response.json()


def event(title, start):
    return {"title": title, "start": start}


def morning(client, auth_headers, day=THURSDAY):
    plan = client.get("/api/v1/wake/next", headers=auth_headers).json()
    return next(item for item in plan["upcoming"] if item["wake_date"] == day)


def test_early_event_moves_alarm_earlier_and_labels_it(client, auth_headers):
    body = run(client, auth_headers, [event("ART 110", "2026-10-22T09:00:00-04:00")])

    assert body["action"] == "set"
    assert body["wake_time"] == "07:30:00"
    assert body["usual_time"] == "08:30:00"
    assert body["note"] == "Calendar: ART 110 at 9:00 AM"
    plan = morning(client, auth_headers)
    assert plan["source"] == "override"
    assert plan["wake_time"] == "07:30:00"
    assert plan["note"] == "Calendar: ART 110 at 9:00 AM"


def test_repeat_is_unchanged_then_follows_a_moved_event(client, auth_headers):
    first = [event("ART 110", "2026-10-22T09:00:00-04:00")]
    run(client, auth_headers, first)
    assert run(client, auth_headers, first)["action"] == "unchanged"

    moved = run(client, auth_headers, [event("ART 110", "2026-10-22T08:00:00-04:00")])
    assert moved["action"] == "set"
    assert moved["wake_time"] == "06:30:00"


def test_alarm_goes_back_when_the_early_event_is_gone(client, auth_headers):
    run(client, auth_headers, [event("ART 110", "2026-10-22T09:00:00-04:00")])

    body = run(client, auth_headers, [])

    assert body["action"] == "cleared"
    plan = morning(client, auth_headers)
    assert plan["source"] == "schedule"
    assert plan["wake_time"] == "08:30:00"


def test_usual_alarm_already_early_enough_changes_nothing(client, auth_headers):
    body = run(client, auth_headers, [event("Lunch", "2026-10-22T11:00:00-04:00")])

    assert body["action"] == "none"
    assert morning(client, auth_headers)["source"] == "schedule"


def test_hand_set_morning_is_never_touched(client, auth_headers):
    client.put(f"/api/v1/wake/overrides/{THURSDAY}", headers=auth_headers, json={"wake_time": None})

    body = run(client, auth_headers, [event("ART 110", "2026-10-22T08:00:00-04:00")])

    assert body["action"] == "manual"
    assert morning(client, auth_headers)["wake_time"] is None


def test_no_alarm_day_gets_one_for_an_early_event(client, auth_headers):
    body = run(client, auth_headers, [event("Game", "2026-10-24T10:00:00-04:00")], day=SATURDAY)

    assert body["action"] == "set"
    assert body["wake_time"] == "08:30:00"
    assert body["usual_time"] is None


def test_first_morning_event_wins_and_others_are_ignored(client, auth_headers):
    body = run(
        client,
        auth_headers,
        [
            event("Afternoon class", "2026-10-22T13:00:00-04:00"),
            event("Late night", "2026-10-22T01:00:00-04:00"),
            event("Next day", "2026-10-23T07:00:00-04:00"),
            event("Second", "2026-10-22T09:30:00-04:00"),
            event("First", "2026-10-22T13:00:00Z"),  # 09:00 EDT
        ],
    )

    assert body["note"] == "Calendar: First at 9:00 AM"
    assert body["wake_time"] == "07:30:00"


def test_never_earlier_than_five_and_rounds_down(client, auth_headers):
    assert (
        run(client, auth_headers, [event("Flight", "2026-10-22T05:45:00-04:00")])["wake_time"]
        == "05:00:00"
    )
    assert (
        run(client, auth_headers, [event("Lab", "2026-10-22T07:58:00-04:00")])["wake_time"]
        == "06:25:00"
    )


def test_passed_alarm_is_not_changed(client, auth_headers, monkeypatch):
    # 08:45 EDT Thursday: the 08:30 alarm already rang.
    monkeypatch.setattr(clock, "system_now", lambda: datetime(2026, 10, 22, 12, 45, tzinfo=UTC))

    body = run(client, auth_headers, [event("ART 110", "2026-10-22T09:00:00-04:00")])

    assert body["action"] == "too_late"
    assert client.get("/api/v1/wake/overrides", headers=auth_headers).json() == []


def test_rejects_past_mornings_and_times_without_zone(client, auth_headers):
    run(client, auth_headers, [], day="2026-10-20", status=422)
    run(client, auth_headers, [event("X", "2026-10-22T09:00:00")], status=422)
