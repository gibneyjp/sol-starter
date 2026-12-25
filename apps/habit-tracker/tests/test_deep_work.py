from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest

from app.config import Settings
from app.schemas import GradeItemRead
from app.services import deep_work
from app.services.grades import grade_day

# Thursday 2026-11-19, 09:00 in New York; conftest.py grades deep work from Tuesday 11-17.
START = datetime(2026, 11, 19, 14, 0, tzinfo=UTC)
WEEKDAY = deep_work.Targets(target=90, stretch=150)


class Clock:
    def __init__(self, client, at: datetime) -> None:
        self.at = at
        client.app.state.clock = lambda: self.at

    def advance(self, **delta) -> None:
        self.at += timedelta(**delta)


def ok(response, code=200):
    assert response.status_code == code, response.text
    return response.json() if response.content else None


def post(client, headers, path, body=None, code=200):
    return ok(client.post(f"/api/v1/deep-work{path}", headers=headers, json=body or {}), code)


def item(credit, outcome="completed"):
    return GradeItemRead(name="x", outcome=outcome, credit=credit, detail="")


class Row:
    """A stand-in for a DeepWorkSession row in the pure scoring tests."""

    def __init__(self, minutes, *, ratings=None, met="yes", end_source="app", intention=None):
        self.started_at = START
        self.ended_at = START + timedelta(minutes=minutes)
        self.end_source = end_source
        self.intention = intention
        self.reflected_at = START if ratings else None
        self.focus_rating, self.productivity_rating = ratings or (None, None)
        self.intention_met = met if ratings else None


def score(rows, **kw):
    return deep_work.score_day(rows, WEEKDAY, now=START + timedelta(hours=12), **kw)


def test_time_credit_curve():
    assert deep_work.time_credit(0, WEEKDAY) == 0
    assert deep_work.time_credit(45, WEEKDAY) == pytest.approx(0.4)
    assert deep_work.time_credit(90, WEEKDAY) == pytest.approx(0.8)
    assert deep_work.time_credit(120, WEEKDAY) == pytest.approx(0.9)
    assert deep_work.time_credit(150, WEEKDAY) == 1.0
    assert deep_work.time_credit(400, WEEKDAY) == 1.0
    assert deep_work.targets_for(
        date(2026, 11, 21), weekday_target=90, weekend_target=120, extra=60
    ) == deep_work.Targets(120, 180)


def test_day_scores_from_time_and_reflections():
    # Target reached with 4/4 and partly met: time 80, quality 80.
    good = score([Row(90, ratings=(4, 4), met="partly")], is_current_day=False)
    assert good.score == 80.0
    # Stretch with 5/4 and met: time 100, quality 95.
    great = score([Row(160, ratings=(5, 4))], is_current_day=False)
    assert great.score == 97.5
    # Not reflected: half the time counts and quality is 50.
    unreflected = score([Row(120)], is_current_day=False)
    assert unreflected.counted == 60
    assert unreflected.score == round(50 * 0.8 * 60 / 90 + 25, 1)
    # Reflecting honestly on a poor session still beats not reflecting at all.
    poor = score([Row(120, ratings=(2, 2), met="no")], is_current_day=False)
    assert poor.score > unreflected.score
    # Under the minimum and never stopped add nothing.
    nothing = score(
        [Row(10, ratings=(5, 5)), Row(200, end_source="not_stopped")], is_current_day=False
    )
    assert (nothing.counted, nothing.score) == (0, 0.0)
    assert [i.outcome for i in nothing.items] == ["none", "too_short", "not_stopped"]


def test_current_day_waits_for_the_target():
    short = score([Row(60, ratings=(5, 5))], is_current_day=True)
    assert short.score is None and short.items[0].outcome == "open"
    reached = score([Row(90, ratings=(5, 5))], is_current_day=True)
    assert reached.score == 90.0


def test_deep_work_weights_and_the_a_gate():
    day = date(2026, 11, 19)
    perfect = {"habits": [item(1.0)], "routines": [item(1.0)], "wake": [item(1.0)]}
    none = grade_day(
        day, current_day=date(2026, 11, 20), sources=perfect, deep=score([], is_current_day=False)
    )
    assert (none.score, none.letter, none.formula) == (65.0, "D", "deep_work")
    assert [c.key for c in none.categories] == ["deep_work", "habits", "routines", "wake"]
    # Target met with good reflections and everything else perfect: 95.25, held under an A.
    solid = score([Row(90, ratings=(4, 4))], is_current_day=False)
    held = grade_day(day, current_day=date(2026, 11, 20), sources=perfect, deep=solid)
    assert (held.score, held.letter) == (89.9, "B") and "deep work score of 90" in held.note
    great = score([Row(160, ratings=(5, 4))], is_current_day=False)
    best = grade_day(day, current_day=date(2026, 11, 20), sources=perfect, deep=great)
    assert best.letter == "A" and best.note is None
    good_day = grade_day(
        day,
        current_day=date(2026, 11, 20),
        sources={"habits": [item(0.9)], "routines": [item(0.9)], "wake": [item(0.9)]},
        deep=score([Row(90, ratings=(4, 4), met="partly")], is_current_day=False),
    )
    assert (good_day.score, good_day.letter) == (86.5, "B")


def test_start_stop_reflect_flow(client, auth_headers):
    clock = Clock(client, START)
    started = post(
        client, auth_headers, "/start", {"intention": "Write the report", "source": "app"}
    )
    assert started["changed"] is True and started["active"]["intention"] == "Write the report"
    # A second start (a double knob hold) returns the running session unchanged.
    again = post(client, auth_headers, "/start", {"source": "knob"})
    assert again["changed"] is False and again["session"]["id"] == started["session"]["id"]
    clock.advance(minutes=100)
    stopped = post(client, auth_headers, "/stop", {"source": "knob"})
    session_id = stopped["session"]["id"]
    assert stopped["changed"] is True and stopped["active"] is None
    assert (stopped["session"]["minutes"], stopped["session"]["counted_minutes"]) == (100, 50)
    assert [s["id"] for s in stopped["needs_reflection"]] == [session_id]
    assert stopped["score"] is None  # 50 counted minutes is short of today's 90
    assert post(client, auth_headers, "/stop")["changed"] is False
    reflected = post(
        client,
        auth_headers,
        f"/sessions/{session_id}/reflection",
        {
            "focus_rating": 4,
            "productivity_rating": 5,
            "intention_met": "yes",
            "accomplished": "Draft done",
        },
    )
    assert reflected["reflected"] is True and reflected["counted_minutes"] == 100
    day = ok(client.get("/api/v1/deep-work", headers=auth_headers))
    assert day["needs_reflection"] == [] and day["graded"] is True
    assert (day["target_minutes"], day["stretch_minutes"]) == (90, 150)
    quality = (0.85 + 1.0 + 1.0) / 3
    expected = round(50 * (0.8 + 0.2 * 10 / 60) + 50 * quality, 1)
    assert day["score"] == expected


def test_reflection_needs_a_stopped_session(client, auth_headers):
    Clock(client, START)
    running = post(client, auth_headers, "/start")["session"]["id"]
    response = client.post(
        f"/api/v1/deep-work/sessions/{running}/reflection",
        headers=auth_headers,
        json={"focus_rating": 3, "productivity_rating": 3, "intention_met": "no"},
    )
    assert response.status_code == 409
    bad = client.post(
        f"/api/v1/deep-work/sessions/{running}/reflection",
        headers=auth_headers,
        json={"focus_rating": 6, "productivity_rating": 3, "intention_met": "no"},
    )
    assert bad.status_code == 422


def test_forgotten_session_is_stopped_at_rollover_and_counts_once_fixed(client, auth_headers):
    clock = Clock(client, START)
    forgotten = post(client, auth_headers, "/start")["session"]["id"]
    clock.at = datetime(2026, 11, 20, 15, 0, tzinfo=UTC)  # next morning, 10:00 local
    day = ok(client.get("/api/v1/deep-work", headers=auth_headers, params={"day": "2026-11-19"}))
    [row] = day["sessions"]
    assert row["needs_end_time"] is True and row["counted_minutes"] == 0
    assert day["active"] is None
    # The stale session no longer blocks a new start.
    assert post(client, auth_headers, "/start")["changed"] is True
    post(client, auth_headers, "/stop")
    fixed = ok(
        client.patch(
            f"/api/v1/deep-work/sessions/{forgotten}",
            headers=auth_headers,
            json={"ended_at": "2026-11-19T15:30:00Z"},
        )
    )
    assert fixed["needs_end_time"] is False and fixed["minutes"] == 90


def test_logged_sessions_are_checked(client, auth_headers):
    Clock(client, datetime(2026, 11, 19, 20, 0, tzinfo=UTC))
    logged = post(
        client,
        auth_headers,
        "/sessions",
        {
            "started_at": "2026-11-19T14:00:00Z",
            "ended_at": "2026-11-19T15:00:00Z",
            "intention": "Study",
        },
        code=201,
    )
    assert (logged["local_date"], logged["minutes"], logged["start_source"]) == (
        "2026-11-19",
        60,
        "manual",
    )
    overlap = client.post(
        "/api/v1/deep-work/sessions",
        headers=auth_headers,
        json={"started_at": "2026-11-19T14:30:00Z", "ended_at": "2026-11-19T16:00:00Z"},
    )
    assert overlap.status_code == 409
    future = client.post(
        "/api/v1/deep-work/sessions",
        headers=auth_headers,
        json={"started_at": "2026-11-19T19:00:00Z", "ended_at": "2026-11-19T21:00:00Z"},
    )
    assert future.status_code == 422
    assert (
        client.delete(
            f"/api/v1/deep-work/sessions/{logged['id']}", headers=auth_headers
        ).status_code
        == 204
    )


def test_month_grades_use_deep_work_from_the_start_date(client, auth_headers):
    clock = Clock(client, START)
    post(client, auth_headers, "/start", {"intention": "Deep"})
    clock.advance(minutes=160)
    session_id = post(client, auth_headers, "/stop")["session"]["id"]
    post(
        client,
        auth_headers,
        f"/sessions/{session_id}/reflection",
        {"focus_rating": 5, "productivity_rating": 5, "intention_met": "yes"},
    )
    clock.at = datetime(2026, 11, 21, 15, 0, tzinfo=UTC)  # Saturday morning
    ok(client.put("/api/v1/days/2026-11-20/rest", headers=auth_headers, json={}))
    days = {
        d["day"]: d for d in ok(client.get("/api/v1/grades/month", headers=auth_headers))["days"]
    }
    # Before the start date nothing changes.
    assert days["2026-11-16"]["formula"] == "habits"
    thursday = days["2026-11-19"]
    assert (thursday["formula"], thursday["score"], thursday["letter"]) == ("deep_work", 100.0, "A")
    # A rest day needs no deep work.
    assert days["2026-11-20"]["status"] == "rest"
    # Today has no deep work yet, so it is left out of the provisional grade.
    saturday = {c["key"]: c for c in days["2026-11-21"]["categories"]}
    assert saturday["deep_work"]["score"] is None
    assert "2h" in saturday["deep_work"]["items"][0]["detail"]


def _log(client, headers, start, end):
    return post(client, headers, "/sessions", {"started_at": start, "ended_at": end}, code=201)


def test_range_read_answers_every_day_of_a_span(client, auth_headers):
    # Monday 2026-11-23 evening; sessions on Thursday 11-19 (reflected) and Saturday 11-21.
    Clock(client, datetime(2026, 11, 23, 23, 0, tzinfo=UTC))
    first = _log(client, auth_headers, "2026-11-19T14:00:00Z", "2026-11-19T15:40:00Z")
    post(
        client,
        auth_headers,
        f"/sessions/{first['id']}/reflection",
        {"focus_rating": 4, "productivity_rating": 4, "intention_met": "yes"},
    )
    _log(client, auth_headers, "2026-11-21T15:00:00Z", "2026-11-21T16:00:00Z")
    body = ok(
        client.get(
            "/api/v1/deep-work/range",
            headers=auth_headers,
            params={"start": "2026-11-16", "end": "2026-11-23"},
        )
    )
    assert (body["start"], body["end"], body["current_day"]) == (
        "2026-11-16",
        "2026-11-23",
        "2026-11-23",
    )
    assert body["graded_from"] == "2026-11-17"
    assert [d["day"] for d in body["days"]] == [
        "2026-11-16",
        "2026-11-17",
        "2026-11-18",
        "2026-11-19",
        "2026-11-20",
        "2026-11-21",
        "2026-11-22",
        "2026-11-23",
    ]
    by_day = {d["day"]: d for d in body["days"]}
    assert by_day["2026-11-16"]["graded"] is False
    assert by_day["2026-11-17"]["graded"] is True
    assert (by_day["2026-11-19"]["minutes"], by_day["2026-11-19"]["counted_minutes"]) == (100, 100)
    # Saturday's hour is not reflected on: half counts, against the weekend target.
    assert by_day["2026-11-21"]["counted_minutes"] == 30
    assert by_day["2026-11-21"]["target_minutes"] == 120
    assert by_day["2026-11-20"]["sessions"] == 0 and by_day["2026-11-20"]["score"] == 0
    assert [s["local_date"] for s in body["sessions"]] == ["2026-11-19", "2026-11-21"]
    # The per-day read agrees with the range on the same day.
    day = ok(client.get("/api/v1/deep-work", headers=auth_headers, params={"day": "2026-11-19"}))
    assert day["counted_minutes"] == by_day["2026-11-19"]["counted_minutes"]
    assert day["score"] == by_day["2026-11-19"]["score"]


def test_range_read_defaults_and_refusals(client, auth_headers):
    Clock(client, datetime(2026, 11, 23, 23, 0, tzinfo=UTC))
    body = ok(client.get("/api/v1/deep-work/range", headers=auth_headers))
    assert (body["start"], body["end"], len(body["days"])) == ("2026-09-29", "2026-11-23", 56)
    for params in (
        {"end": "2026-11-24"},
        {"start": "2026-11-23", "end": "2026-11-20"},
        {"start": "2025-01-01", "end": "2026-11-23"},
    ):
        response = client.get("/api/v1/deep-work/range", headers=auth_headers, params=params)
        assert response.status_code == 422, params


@pytest.mark.parametrize("value", ["", "  ", "2026-03-01"])
def test_a_blank_grades_from_date_grades_every_day(value):
    settings = Settings(environment="test", deep_work_grades_from=value)
    expected = date.fromisoformat(value) if value.strip() else date(2000, 1, 1)
    assert settings.deep_work_grades_from == expected
