"""Backdated check-offs: "I did it at 8 AM".

A complete or skip may name its own ``occurred_at``. It is refused when it is in the future (a
minute of clock skew allowed) or outside the occurrence's habit day (04:00 to 04:00 in the habit's
timezone). Without ``occurred_at`` nothing changes.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models import HabitEvent, RoutineEvent

# 14:00 in New York (EST, UTC-5) on 10 December 2026: habit day 2026-12-10 runs from 09:00 UTC
# that day to 09:00 UTC on the 11th.
NOW = datetime(2026, 12, 10, 19, 0, tzinfo=UTC)


@pytest.fixture
def at(client):
    """Sets the API's clock; starts at NOW."""
    clock = {"now": NOW}
    client.app.state.clock = lambda: clock["now"]

    def set_now(value: datetime) -> None:
        clock["now"] = value

    return set_now


@pytest.fixture
def habit(client, auth_headers, habit_payload, at):
    """A daily habit made two days ago, so the 9th has an occurrence too."""
    at(NOW - timedelta(days=2))
    response = client.post("/api/v1/habits", headers=auth_headers, json=habit_payload)
    assert response.status_code == 201, response.text
    at(NOW)
    return response.json()


def occurrence_on(client, auth_headers, habit_id, day=None):
    query = f"?day={day}" if day else ""
    response = client.get(f"/api/v1/habits/day{query}", headers=auth_headers)
    assert response.status_code == 200, response.text
    return next(h for h in response.json()["habits"] if h["habit"]["id"] == habit_id)["occurrence"]


def act(
    client, auth_headers, habit_id, occurrence_id, occurred_at=None, action="complete", key="k"
):
    body = {"occurrence_id": occurrence_id, "source": "dashboard"}
    if occurred_at is not None:
        body["occurred_at"] = occurred_at
    return client.post(
        f"/api/v1/habits/{habit_id}/{action}",
        headers={**auth_headers, "Idempotency-Key": f"backdate-{key}"},
        json=body,
    )


def utc(value: datetime) -> datetime:
    """SQLite gives naive UTC back, PostgreSQL an aware time."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def event_times(session_factory, occurrence_id):
    with session_factory() as session:
        rows = session.scalars(
            select(HabitEvent).where(HabitEvent.occurrence_id == uuid.UUID(occurrence_id))
        ).all()
        return [
            (r.event_type, utc(r.event_timestamp), r.source)
            for r in rows
            if r.event_type in {"completed", "skipped"}
        ]


def test_habit_day_announces_backdate(client, auth_headers, at):
    body = client.get("/api/v1/habits/day", headers=auth_headers).json()
    assert body["api_features"] == ["backdate", "travel"]


def test_a_time_earlier_today_is_stored(client, auth_headers, habit, session_factory):
    occ = occurrence_on(client, auth_headers, habit["id"])
    done = act(client, auth_headers, habit["id"], occ["id"], "2026-12-10T08:00:00-05:00")
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "completed"
    assert event_times(session_factory, occ["id"]) == [
        ("completed", datetime(2026, 12, 10, 13, 0, tzinfo=UTC), "dashboard")
    ]


def test_a_future_time_is_refused_but_a_little_clock_skew_is_not(client, auth_headers, habit):
    occ = occurrence_on(client, auth_headers, habit["id"])
    late = (NOW + timedelta(minutes=5)).isoformat()
    refused = act(client, auth_headers, habit["id"], occ["id"], late)
    assert refused.status_code == 422
    assert "future" in refused.json()["detail"]
    skew = (NOW + timedelta(seconds=30)).isoformat()
    assert act(client, auth_headers, habit["id"], occ["id"], skew).status_code == 200


def test_a_time_before_the_habit_day_starts_is_refused(client, auth_headers, habit):
    occ = occurrence_on(client, auth_headers, habit["id"])
    # 03:30 on the 10th belongs to the habit day of the 9th.
    refused = act(client, auth_headers, habit["id"], occ["id"], "2026-12-10T03:30:00-05:00")
    assert refused.status_code == 422
    assert "before" in refused.json()["detail"]
    # 04:00 exactly is the start of the day.
    ok = act(client, auth_headers, habit["id"], occ["id"], "2026-12-10T04:00:00-05:00")
    assert ok.status_code == 200, ok.text


def test_a_time_after_a_past_habit_day_ends_is_refused(client, auth_headers, habit):
    occ = occurrence_on(client, auth_headers, habit["id"], "2026-12-09")
    refused = act(client, auth_headers, habit["id"], occ["id"], "2026-12-10T04:00:00-05:00")
    assert refused.status_code == 422
    assert "after" in refused.json()["detail"]


def test_a_past_day_takes_a_time_after_midnight_in_its_habit_day(
    client, auth_headers, habit, session_factory
):
    occ = occurrence_on(client, auth_headers, habit["id"], "2026-12-09")
    done = act(client, auth_headers, habit["id"], occ["id"], "2026-12-10T01:30:00-05:00")
    assert done.status_code == 200, done.text
    assert event_times(session_factory, occ["id"])[-1] == (
        "completed",
        datetime(2026, 12, 10, 6, 30, tzinfo=UTC),
        "dashboard",
    )


def test_skip_is_checked_the_same_way(client, auth_headers, habit):
    occ = occurrence_on(client, auth_headers, habit["id"])
    late = (NOW + timedelta(hours=1)).isoformat()
    assert act(client, auth_headers, habit["id"], occ["id"], late, action="skip").status_code == 422
    ok = act(client, auth_headers, habit["id"], occ["id"], "2026-12-10T09:00:00-05:00", "skip")
    assert ok.status_code == 200, ok.text
    assert ok.json()["status"] == "skipped"


def test_without_occurred_at_nothing_changes(client, auth_headers, habit, session_factory):
    # A past day's habit checked off now: the event is stamped now, outside that day, as before.
    occ = occurrence_on(client, auth_headers, habit["id"], "2026-12-09")
    done = act(client, auth_headers, habit["id"], occ["id"])
    assert done.status_code == 200, done.text
    assert event_times(session_factory, occ["id"])[-1] == ("completed", NOW, "dashboard")


def test_a_linked_routine_step_gets_the_same_time_and_source(
    client, auth_headers, habit, session_factory
):
    routine = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={"name": "Wake up", "steps": [{"name": "Get out of bed"}, {"name": "Read"}]},
    ).json()
    steps = [
        {"id": s["id"], "name": s["name"]}
        | ({"habit_id": habit["id"]} if s["name"] == "Read" else {})
        for s in routine["steps"]
    ]
    linked = client.put(
        f"/api/v1/routines/{routine['id']}/steps", headers=auth_headers, json={"steps": steps}
    )
    assert linked.status_code == 200, linked.text
    step_id = next(s["id"] for s in linked.json()["steps"] if s["name"] == "Read")

    occ = occurrence_on(client, auth_headers, habit["id"])
    done = act(client, auth_headers, habit["id"], occ["id"], "2026-12-10T08:00:00-05:00")
    assert done.status_code == 200, done.text
    with session_factory() as session:
        event = session.scalars(
            select(RoutineEvent).where(
                RoutineEvent.event_type == "step_done", RoutineEvent.step_id == uuid.UUID(step_id)
            )
        ).one()
        assert utc(event.event_timestamp) == datetime(2026, 12, 10, 13, 0, tzinfo=UTC)
        assert event.source == "dashboard"
