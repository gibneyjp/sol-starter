from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time

from app import clock
from app.models import Routine, WakeOverride

# Friday 2026-10-23 12:00 EDT. The review week is Monday 10-19 through Sunday 10-25.
NOW = datetime(2026, 10, 23, 16, 0, tzinfo=UTC)
STEPS = ["Get out of bed", "Stretch", "Shower"]


def freeze(monkeypatch):
    monkeypatch.setattr(clock, "system_now", lambda: NOW)


def make_week(client, auth_headers, session_factory):
    routine = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={"name": "Wake up", "steps": [{"name": name} for name in STEPS]},
    ).json()
    # The routine started existing on Tuesday, so Monday must not count against the user.
    with session_factory() as session:
        row = session.get(Routine, uuid.UUID(routine["id"]))
        row.created_at = datetime(2026, 10, 20, 12, 0, tzinfo=UTC)
        session.commit()
    ids = {step["name"]: step["id"] for step in routine["steps"]}
    base = f"/api/v1/routines/{routine['id']}"
    # Tuesday 10-20: nothing recorded. Wednesday 10-21: everything done.
    client.post(f"{base}/complete", headers=auth_headers, json={"day": "2026-10-21"})
    # Thursday 10-22: the alarm planned for 08:30, answered at 08:45 with only the first step.
    # Set the night before; the API refuses past mornings, so write it as it would exist.
    with session_factory() as session:
        session.add(
            WakeOverride(user_id="owner", wake_date=date(2026, 10, 22), wake_time=time(8, 30))
        )
        session.commit()
    client.post(
        f"{base}/start",
        headers=auth_headers,
        json={
            "day": "2026-10-22",
            "started_by": "alarm",
            "occurred_at": "2026-10-22T08:30:00-04:00",
        },
    )
    client.post(
        f"{base}/steps/{ids['Get out of bed']}/done",
        headers=auth_headers,
        json={"day": "2026-10-22", "occurred_at": "2026-10-22T08:45:00-04:00"},
    )
    # Friday 10-23 (today, still open): one step done so far.
    client.post(f"{base}/steps/{ids['Get out of bed']}/done", headers=auth_headers, json={})
    return routine


def review(client, auth_headers, day=None):
    params = {"day": day} if day else None
    response = client.get("/api/v1/review/weekly", headers=auth_headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_week_bounds_and_routine_days(client, auth_headers, session_factory, monkeypatch):
    freeze(monkeypatch)
    make_week(client, auth_headers, session_factory)
    body = review(client, auth_headers)
    assert (body["week_start"], body["week_end"]) == ("2026-10-19", "2026-10-25")
    assert body["current_day"] == "2026-10-23"
    assert body["is_current_week"] is True
    [routine] = body["routines"]
    # Tuesday through Friday count; Monday predates the routine.
    assert routine["days"] == 4
    assert (routine["completed"], routine["partial"], routine["not_recorded"]) == (1, 1, 1)
    assert routine["today_open"] is True


def test_least_done_steps_come_first_and_today_is_not_counted(
    client, auth_headers, session_factory, monkeypatch
):
    freeze(monkeypatch)
    make_week(client, auth_headers, session_factory)
    steps = review(client, auth_headers)["routines"][0]["steps"]
    # Closed days are Tue, Wed, Thu. Get out of bed was done Wed and Thu; the rest only Wed.
    assert [(s["name"], s["done_days"], s["days"]) for s in steps] == [
        ("Stretch", 1, 3),
        ("Shower", 1, 3),
        ("Get out of bed", 2, 3),
    ]


def test_wake_drift_uses_the_alarm_runs_first_step(
    client, auth_headers, session_factory, monkeypatch
):
    freeze(monkeypatch)
    make_week(client, auth_headers, session_factory)
    wake = review(client, auth_headers)["wake"]
    assert [day["wake_date"] for day in wake["days"]] == [
        "2026-10-19",
        "2026-10-20",
        "2026-10-21",
        "2026-10-22",
        "2026-10-23",
    ]
    thursday = wake["days"][3]
    assert thursday["planned_time"] == "08:30:00"
    assert thursday["planned_source"] == "override"
    assert thursday["alarm_started_at"] == "2026-10-22T12:30:00Z"
    assert thursday["got_up_at"] == "2026-10-22T12:45:00Z"
    assert thursday["minutes_after_planned"] == 15
    assert wake["average_got_up"] == "08:45:00"
    assert wake["average_minutes_after_planned"] == 15
    # Days without an alarm run report no wake-up time rather than a guess.
    assert wake["days"][2]["got_up_at"] is None


def test_habits_summary_and_per_habit(client, auth_headers, habit_payload, monkeypatch):
    freeze(monkeypatch)
    habit = client.post("/api/v1/habits", headers=auth_headers, json=habit_payload).json()
    today = client.get("/api/v1/habits/today", headers=auth_headers).json()[0]
    client.post(
        f"/api/v1/habits/{habit['id']}/complete",
        headers=auth_headers,
        json={"occurrence_id": today["occurrence"]["id"], "completion": "full"},
    )
    body = review(client, auth_headers)
    [item] = body["habits"]
    assert item["name"] == "Read"
    assert item["completed"] == 1
    assert item["consistency_rate"] == 1.0
    assert body["habits_summary"]["completed"] == 1
    assert body["previous_summary"]["scheduled"] == 0


def test_past_weeks_allowed_and_future_weeks_refused(client, auth_headers, monkeypatch):
    freeze(monkeypatch)
    past = review(client, auth_headers, "2026-10-14")
    assert (past["week_start"], past["week_end"]) == ("2026-10-12", "2026-10-18")
    assert past["is_current_week"] is False
    assert past["routines"] == []
    future = client.get("/api/v1/review/weekly", headers=auth_headers, params={"day": "2026-10-26"})
    assert future.status_code == 422


def _alarm_morning(client, auth_headers, base, step_id, day, alarm, got_up, source):
    client.post(
        f"{base}/start",
        headers=auth_headers,
        json={"day": day, "started_by": "alarm", "occurred_at": alarm},
    )
    response = client.post(
        f"{base}/steps/{step_id}/done",
        headers=auth_headers,
        json={"day": day, "occurred_at": got_up, "source": source},
    )
    assert response.status_code == 200, response.text


def _alarm_week(client, auth_headers, session_factory):
    routine = client.post(
        "/api/v1/routines",
        headers=auth_headers,
        json={"name": "Wake up", "steps": [{"name": name} for name in STEPS]},
    ).json()
    with session_factory() as session:
        for offset in range(5):
            session.add(
                WakeOverride(
                    user_id="owner", wake_date=date(2026, 10, 19 + offset), wake_time=time(7, 0)
                )
            )
        session.commit()
    return f"/api/v1/routines/{routine['id']}", routine["steps"][0]["id"]


def test_wake_average_leaves_out_mornings_logged_later(
    client, auth_headers, session_factory, monkeypatch
):
    """Evening check-offs at 23:30 and 00:30 must not average to a wake-up at "12:00 PM"."""
    freeze(monkeypatch)
    base, first = _alarm_week(client, auth_headers, session_factory)
    _alarm_morning(
        client,
        auth_headers,
        base,
        first,
        "2026-10-19",
        "2026-10-19T07:00:00-04:00",
        "2026-10-19T23:30:00-04:00",
        "dashboard",
    )
    _alarm_morning(
        client,
        auth_headers,
        base,
        first,
        "2026-10-20",
        "2026-10-20T07:00:00-04:00",
        "2026-10-21T00:30:00-04:00",
        "dashboard",
    )
    wake = review(client, auth_headers)["wake"]
    monday, tuesday = wake["days"][0], wake["days"][1]
    assert monday["measured"] is False and tuesday["measured"] is False
    # The rows still carry the logged time; the averages do not use it.
    assert monday["minutes_after_planned"] == 990
    assert wake["average_got_up"] is None
    assert wake["average_minutes_after_planned"] is None
    assert wake["measured_mornings"] == 0
    # Mon-Thu planned and closed; Friday is today and still open, so it does not count yet.
    assert wake["planned_mornings"] == 4
    assert wake["on_time_grace_minutes"] == 10


def test_wake_average_counts_live_and_prompt_mornings_across_midnight(
    client, auth_headers, session_factory, monkeypatch
):
    freeze(monkeypatch)
    base, first = _alarm_week(client, auth_headers, session_factory)
    # A live button press at 23:50 (an alarm moved here by override) and one at 04:35, the earliest
    # a habit day can hold; mean_clock's own test below covers the wrap across midnight.
    with session_factory() as session:
        session.query(WakeOverride).filter_by(wake_date=date(2026, 10, 19)).one().wake_time = time(
            23, 45
        )
        session.query(WakeOverride).filter_by(wake_date=date(2026, 10, 20)).one().wake_time = time(
            4, 30
        )
        session.commit()
    _alarm_morning(
        client,
        auth_headers,
        base,
        first,
        "2026-10-19",
        "2026-10-19T23:45:00-04:00",
        "2026-10-19T23:50:00-04:00",
        "button",
    )
    _alarm_morning(
        client,
        auth_headers,
        base,
        first,
        "2026-10-20",
        "2026-10-20T04:30:00-04:00",
        "2026-10-20T04:35:00-04:00",
        "button",
    )
    # A dashboard check-off 20 minutes after the alarm is inside the two-hour window: measured.
    _alarm_morning(
        client,
        auth_headers,
        base,
        first,
        "2026-10-21",
        "2026-10-21T07:00:00-04:00",
        "2026-10-21T07:20:00-04:00",
        "dashboard",
    )
    wake = review(client, auth_headers)["wake"]
    assert [d["measured"] for d in wake["days"][:3]] == [True, True, True]
    assert wake["measured_mornings"] == 3
    assert wake["average_minutes_after_planned"] == 10


def test_mean_clock_wraps_midnight():
    from app.services.review import mean_clock

    assert mean_clock([]) is None
    assert mean_clock([23 * 60 + 30, 30]) == time(0, 0)
    assert mean_clock([23 * 60 + 50, 10]) == time(0, 0)
    assert mean_clock([7 * 60, 7 * 60 + 30]) == time(7, 15)
    assert mean_clock([6 * 60 + 50, 7 * 60 + 10, 7 * 60 + 30]) == time(7, 10)
