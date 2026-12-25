from __future__ import annotations

from datetime import date

from test_review import freeze, make_week

from app.schemas import GradeItemRead
from app.services.grades import _wake_credit, grade_day, letter_for


def grades(client, auth_headers, day=None):
    params = {"day": day} if day else None
    response = client.get("/api/v1/grades/month", headers=auth_headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def by_day(body):
    return {item["day"]: item for item in body["days"]}


def item(credit, outcome="completed"):
    return GradeItemRead(name="x", outcome=outcome, credit=credit, detail="")


def test_letters_and_wake_credit():
    assert [letter_for(s) for s in (95, 90, 89.9, 80, 70, 60, 59.9, None)] == [
        "A",
        "A",
        "B",
        "B",
        "C",
        "D",
        "F",
        None,
    ]
    assert _wake_credit(-30) == 1.0
    assert _wake_credit(10) == 1.0
    assert _wake_credit(35) == 0.5
    assert _wake_credit(60) == 0.0


def test_unmeasured_categories_drop_out_and_weights_rescale():
    day = date(2026, 10, 20)
    graded = grade_day(
        day,
        current_day=date(2026, 10, 23),
        sources={"habits": [item(1.0), item(0.0, "missed")], "wake": [item(1.0)]},
    )
    # Habits 50 at weight .5 and wake 100 at weight .2, rescaled over .7.
    assert graded.score == round((0.5 * 50 + 0.2 * 100) / 0.7, 1)
    assert graded.status == "graded" and graded.final is True
    assert {c.key: c.weight for c in graded.categories} == {
        "habits": round(0.5 / 0.7, 4),
        "wake": round(0.2 / 0.7, 4),
    }
    # Only skipped items means nothing was measured, which is not a failing grade.
    empty = grade_day(
        day,
        current_day=date(2026, 10, 23),
        sources={"habits": [item(None, "skipped")]},
    )
    assert (empty.status, empty.score, empty.letter) == ("not_measured", None, None)


def test_month_grades_from_routines_and_wake(client, auth_headers, session_factory, monkeypatch):
    freeze(monkeypatch)
    make_week(client, auth_headers, session_factory)
    body = grades(client, auth_headers)
    assert (body["month_start"], body["month_end"]) == ("2026-10-01", "2026-10-31")
    days = by_day(body)
    assert len(days) == 31
    # Monday predates the routine, so nothing was measured.
    assert days["2026-10-19"]["status"] == "not_measured"
    # Tuesday: the routine applied and nothing was checked off.
    assert (days["2026-10-20"]["score"], days["2026-10-20"]["letter"]) == (0.0, "F")
    assert (days["2026-10-21"]["score"], days["2026-10-21"]["letter"]) == (100.0, "A")
    thursday = days["2026-10-22"]
    categories = {c["key"]: c for c in thursday["categories"]}
    assert categories["routines"]["score"] == 33.3
    [wake] = categories["wake"]["items"]
    # Up 15 minutes after an 08:30 alarm: five minutes past the grace period.
    assert wake["outcome"] == "late" and wake["credit"] == 0.9
    assert "Stretch" in categories["routines"]["items"][0]["detail"]
    assert thursday["score"] == 56.0 and thursday["letter"] == "F"
    # Today: the routine is unfinished, so it is open and not yet counted.
    today = days["2026-10-23"]
    assert today["status"] == "in_progress" and today["final"] is False
    assert today["score"] is None
    assert today["categories"][0]["items"][0]["outcome"] == "open"
    assert days["2026-10-24"]["status"] == "future"
    assert body["graded_days"] == 3
    assert body["average_score"] == round((0 + 100 + 56) / 3, 1)


def test_habits_count_full_minimum_and_skip(client, auth_headers, habit_payload, monkeypatch):
    freeze(monkeypatch)
    ids = []
    for name in ("Read", "Walk", "Journal"):
        habit = client.post(
            "/api/v1/habits", headers=auth_headers, json={**habit_payload, "name": name}
        ).json()
        ids.append(habit["id"])
    today = {
        row["habit"]["id"]: row["occurrence"]["id"]
        for row in client.get("/api/v1/habits/today", headers=auth_headers).json()
    }
    read, walk, journal = ids
    client.post(
        f"/api/v1/habits/{read}/complete",
        headers=auth_headers,
        json={"occurrence_id": today[read], "completion": "full"},
    )
    client.post(
        f"/api/v1/habits/{walk}/complete",
        headers=auth_headers,
        json={"occurrence_id": today[walk], "completion": "minimum"},
    )
    client.post(
        f"/api/v1/habits/{journal}/skip",
        headers=auth_headers,
        json={"occurrence_id": today[journal]},
    )
    day = by_day(grades(client, auth_headers))["2026-10-23"]
    [habits] = day["categories"]
    outcomes = {i["name"]: (i["outcome"], i["credit"]) for i in habits["items"]}
    assert outcomes == {
        "Journal": ("skipped", None),
        "Read": ("completed", 1.0),
        "Walk": ("minimum", 0.75),
    }
    assert day["score"] == 87.5 and day["letter"] == "B"
    assert day["status"] == "in_progress"


def test_past_months_allowed_and_future_months_refused(client, auth_headers, monkeypatch):
    freeze(monkeypatch)
    past = grades(client, auth_headers, "2026-09-14")
    assert (past["month_start"], past["month_end"]) == ("2026-09-01", "2026-09-30")
    assert all(d["status"] == "not_measured" for d in past["days"])
    assert past["average_letter"] is None
    later_this_month = grades(client, auth_headers, "2026-10-30")
    assert later_this_month["month_start"] == "2026-10-01"
    future = client.get("/api/v1/grades/month", headers=auth_headers, params={"day": "2026-11-01"})
    assert future.status_code == 422


def test_late_hand_logged_wake_is_not_measured(client, auth_headers, session_factory, monkeypatch):
    from datetime import time as clock

    from sqlalchemy import select

    from app.models import RoutineRun, WakeOverride

    freeze(monkeypatch)
    routine = make_week(client, auth_headers, session_factory)
    first = routine["steps"][0]["id"]
    # Tuesday's alarm was at 08:00; Get out of bed was only logged on the dashboard at 23:00.
    client.post(
        f"/api/v1/routines/{routine['id']}/steps/{first}/done",
        headers=auth_headers,
        json={"day": "2026-10-20", "occurred_at": "2026-10-20T23:00:00-04:00"},
    )
    with session_factory() as session:
        session.add(
            WakeOverride(user_id="owner", wake_date=date(2026, 10, 20), wake_time=clock(8, 0))
        )
        run = session.scalars(
            select(RoutineRun).where(RoutineRun.local_date == date(2026, 10, 20))
        ).one()
        run.started_by = "alarm"
        session.commit()
    days = by_day(grades(client, auth_headers))
    tuesday = days["2026-10-20"]
    wake = next(c for c in tuesday["categories"] if c["key"] == "wake")
    assert wake["score"] is None and wake["items"][0]["outcome"] == "not_recorded"
    assert "logged later" in wake["items"][0]["detail"]
    # The step still counts for the routine, and the day is graded on routines alone.
    assert tuesday["score"] == 33.3
    # Thursday's 08:45 dashboard check-off is within two hours, so it still counts as late.
    thursday = days["2026-10-22"]
    assert next(c for c in thursday["categories"] if c["key"] == "wake")["score"] == 90.0


def test_a_past_day_grade_can_be_set_by_hand_and_cleared(client, auth_headers, monkeypatch):
    freeze(monkeypatch)  # the habit day is 2026-10-23
    put = client.put(
        "/api/v1/days/2026-10-20/grade",
        headers=auth_headers,
        json={"letter": "C", "reason": "Away, not logged"},
    )
    assert put.status_code == 200, put.text
    body = grades(client, auth_headers)
    day = by_day(body)["2026-10-20"]
    assert (day["status"], day["letter"], day["score"], day["overridden"]) == (
        "graded",
        "C",
        75.0,
        True,
    )
    assert day["note"] == "Set by hand to C; nothing measured. Away, not logged"
    # It counts in the month's average; untouched days are as before.
    assert (body["graded_days"], body["average_score"], body["average_letter"]) == (1, 75.0, "C")
    assert by_day(body)["2026-10-21"]["overridden"] is False

    # Setting it again replaces the letter.
    client.put("/api/v1/days/2026-10-20/grade", headers=auth_headers, json={"letter": "D"})
    assert by_day(grades(client, auth_headers))["2026-10-20"]["letter"] == "D"

    cleared = client.delete("/api/v1/days/2026-10-20/grade", headers=auth_headers)
    assert cleared.status_code == 200
    day = by_day(grades(client, auth_headers))["2026-10-20"]
    assert (day["status"], day["letter"], day["overridden"]) == ("not_measured", None, False)


def test_today_and_bad_letters_cannot_be_set_by_hand(client, auth_headers, monkeypatch):
    freeze(monkeypatch)
    today = client.put("/api/v1/days/2026-10-23/grade", headers=auth_headers, json={"letter": "C"})
    assert today.status_code == 422
    bad = client.put("/api/v1/days/2026-10-20/grade", headers=auth_headers, json={"letter": "E"})
    assert bad.status_code == 422


def test_a_rest_day_stays_a_rest_day_under_a_hand_set_grade(client, auth_headers, monkeypatch):
    freeze(monkeypatch)
    client.put("/api/v1/days/2026-10-20/rest", headers=auth_headers, json={})
    client.put("/api/v1/days/2026-10-20/grade", headers=auth_headers, json={"letter": "D"})
    assert by_day(grades(client, auth_headers))["2026-10-20"]["status"] == "rest"
