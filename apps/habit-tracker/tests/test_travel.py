"""Travel mode (services/travel.py): the switch, the habits it leaves out, and what it turns off.

The habits exist from Monday 7 December 2026; most tests run at noon on Friday the 11th in New
York. Deep work counts toward every one of these days.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime

import pytest
from sqlalchemy import select

from app.models import Habit, HabitOccurrence, Routine, TravelPeriod
from app.services.scheduler import run_scheduler_tick

MON, TUE, WED, THU, FRI, SAT = (f"2026-12-{day:02d}" for day in (7, 8, 9, 10, 11, 12))
OFF = {"active": False, "start_day": None, "end_day": None, "habit_ids": [], "periods": []}


class World:
    """One API client on a clock the test moves."""

    def __init__(self, client, headers, session_factory, habit_payload):
        self.client, self.headers, self.session_factory = client, headers, session_factory
        self.payload = habit_payload
        client.app.state.clock = lambda: self.now
        self.at(MON)

    def at(self, day: str, hour: int = 12) -> None:
        self.now = datetime.fromisoformat(f"{day}T{hour:02d}:00:00-05:00").astimezone(UTC)

    def call(self, method: str, path: str, body=None, code: int = 200):
        response = self.client.request(method, f"/api/v1{path}", headers=self.headers, json=body)
        assert response.status_code == code, response.text
        return response.json() if response.content else None

    def habit(self, name: str) -> str:
        return self.call("POST", "/habits", {**self.payload, "name": name}, 201)["id"]

    def tick(self) -> None:
        with self.session_factory() as session:
            run_scheduler_tick(session, now=self.now, user_id="owner", horizon_days=14)
            session.commit()

    def statuses(self, habit_id: str) -> dict[str, str]:
        with self.session_factory() as session:
            rows = session.scalars(
                select(HabitOccurrence).where(HabitOccurrence.habit_id == uuid.UUID(habit_id))
            )
            return {row.local_date.isoformat(): row.status for row in rows}

    def events(self, habit_id: str, day: str) -> list[dict]:
        history = self.call("GET", f"/habits/{habit_id}/history?limit=500")
        [occurrence] = [o for o in history["occurrences"] if o["local_date"] == day]
        found = [e for e in history["events"] if e["occurrence_id"] == occurrence["id"]]
        return [e for e in found if e["event_type"] != "scheduled"]

    def complete(self, habit_id: str, day: str) -> None:
        history = self.call("GET", f"/habits/{habit_id}/history?limit=500")
        [occurrence] = [o for o in history["occurrences"] if o["local_date"] == day]
        self.call(
            "POST",
            f"/habits/{habit_id}/complete",
            {"occurrence_id": occurrence["id"], "completion": "full"},
        )

    def travel(self, habit_ids, start_day=None, code: int = 200):
        body = {"habit_ids": habit_ids, **({"start_day": start_day} if start_day else {})}
        return self.call("PUT", "/travel", body, code)

    def grade(self, day: str) -> dict:
        month = self.call("GET", f"/grades/month?day={day}")
        return next(item for item in month["days"] if item["day"] == day)


@pytest.fixture
def world(client, auth_headers, session_factory, habit_payload):
    return World(client, auth_headers, session_factory, habit_payload)


@pytest.fixture
def habits(world):
    """Read (kept while away) and Walk (left at home), scheduled daily; now it is Friday."""
    ids = world.habit("Read"), world.habit("Walk")
    world.at(FRI)
    world.tick()
    return ids


# ---- The switch ---------------------------------------------------------------------------------


def test_off_by_default_and_turning_it_off_then_does_nothing(world):
    assert world.call("GET", "/travel") == OFF
    assert world.call("DELETE", "/travel") == OFF


def test_every_route_needs_the_owner_token(client):
    for method in ("GET", "PUT", "DELETE"):
        assert client.request(method, "/api/v1/travel", json={}).status_code == 401


def test_on_then_off_the_next_day(world, habits):
    read, _ = habits
    on = world.travel([read, read])
    assert on == {
        "active": True,
        "start_day": FRI,
        "end_day": None,
        "habit_ids": [read],
        "periods": [{"start_day": FRI, "end_day": None, "habit_ids": [read]}],
    }
    assert world.call("GET", "/travel") == on
    world.at(SAT)
    off = world.call("DELETE", "/travel")
    assert off == {
        **OFF,
        "periods": [{"start_day": FRI, "end_day": FRI, "habit_ids": [read]}],
    }


def test_turned_off_on_the_day_it_started_leaves_no_period(world, habits):
    read, walk = habits
    before = world.statuses(walk)
    world.travel([read])
    assert world.call("DELETE", "/travel") == OFF
    assert world.statuses(walk) == before


def test_the_day_follows_the_habit_day_not_the_calendar(world, habits):
    world.at(SAT, 1)
    assert world.travel([])["start_day"] == FRI


def test_refused_habits_and_start_days(world, habits, session_factory):
    read, _ = habits
    world.travel([str(uuid.uuid4())], code=422)
    with session_factory() as session:
        row = session.get(Habit, uuid.UUID(read))
        foreign = Habit(
            user_id="someone else",
            **{
                key: getattr(row, key)
                for key in ("name", "category", "habit_type", "timezone", "preferred_time")
            },
        )
        session.add(foreign)
        session.commit()
        foreign_id = str(foreign.id)
    world.travel([read, foreign_id], code=422)
    world.travel([read], SAT, code=422)
    world.travel([read], "2026-11-10", code=422)
    assert world.call("GET", "/travel") == OFF
    assert world.travel([read], "2026-11-11")["start_day"] == "2026-11-11"


def test_a_long_trip_can_send_its_own_start_day_back(world, habits):
    read, walk = habits
    world.travel([read])
    world.at("2027-01-20")
    assert world.travel([walk], FRI)["habit_ids"] == [walk]


def test_a_deleted_habit_leaves_the_list(world, habits, auth_headers):
    read, walk = habits
    world.travel([read, walk])
    response = world.client.delete(
        f"/api/v1/habits/{walk}", headers={**auth_headers, "X-Confirm-Delete": walk}
    )
    assert response.status_code == 204, response.text
    assert world.call("GET", "/travel")["habit_ids"] == [read]


def test_the_ten_latest_periods_are_listed(world, habits, session_factory):
    with session_factory() as session:
        for month in range(1, 12):
            day = date(2026, month, 1)
            session.add(TravelPeriod(user_id="owner", start_day=day, end_day=day, habit_ids=[]))
        session.commit()
    starts = [period["start_day"] for period in world.call("GET", "/travel")["periods"]]
    assert starts == [f"2026-{month:02d}-01" for month in range(11, 1, -1)]


# ---- Habits left out ----------------------------------------------------------------------------


def test_left_out_habits_are_skipped_and_reopened(world, habits):
    read, walk = habits
    before = world.statuses(walk)
    assert before[THU] == "missed" and before[FRI] == "pending"
    kept = world.statuses(read)

    world.travel([read], WED)
    away = world.statuses(walk)
    assert {day: status for day, status in away.items() if day < WED} == {
        MON: "missed",
        TUE: "missed",
    }
    assert {status for day, status in away.items() if day >= WED} == {"skipped"}
    assert world.statuses(read) == kept
    [event] = [e for e in world.events(walk, FRI) if e["event_type"] == "skipped"]
    assert event["event_metadata"]["reason"] == "travel"
    assert event["event_metadata"]["travel"] is True

    # Sending the same thing again changes nothing.
    world.travel([read], WED)
    assert world.statuses(walk) == away and len(world.events(walk, FRI)) == 1

    # Turned off on Friday: Wednesday and Thursday stay travel days, the rest is open again.
    world.call("DELETE", "/travel")
    after = world.statuses(walk)
    assert (after[WED], after[THU], after[FRI], after[SAT]) == (
        "skipped",
        "skipped",
        "pending",
        "pending",
    )


def test_done_and_hand_skipped_habits_are_left_alone(world, habits):
    read, walk = habits
    world.complete(walk, FRI)
    world.at(SAT)
    world.call("POST", f"/habits/{walk}/skip", {"reason": "sore"})
    world.travel([read], FRI)
    world.travel([read, walk])
    statuses = world.statuses(walk)
    assert statuses[FRI] == "completed" and statuses[SAT] == "skipped"
    assert statuses["2026-12-13"] == "pending"


def test_changing_the_kept_habits_reopens_and_skips(world, habits):
    read, walk = habits
    world.travel([read], THU)
    on = world.travel([walk])
    assert (on["start_day"], on["habit_ids"], len(on["periods"])) == (THU, [walk], 1)
    back, gone = world.statuses(walk), world.statuses(read)
    assert (back[THU], back[FRI], back[SAT]) == ("missed", "pending", "pending")
    assert (gone[WED], gone[THU], gone[FRI]) == ("missed", "skipped", "skipped")


def test_moving_the_start_later_reopens_the_days_before_it(world, habits):
    read, walk = habits
    world.travel([read], TUE)
    world.travel([read], THU)
    statuses = world.statuses(walk)
    assert (statuses[TUE], statuses[WED], statuses[THU]) == ("missed", "missed", "skipped")


def test_new_occurrences_start_skipped(world, habits):
    read, walk = habits
    world.travel([read])
    stretch = world.habit("Stretch")
    assert set(world.statuses(stretch).values()) == {"skipped"}
    world.at("2026-12-20")
    world.tick()
    assert world.statuses(walk)["2027-01-02"] == "skipped"
    assert world.statuses(read)["2027-01-02"] == "pending"
    world.call("DELETE", "/travel")
    for habit in (walk, stretch):
        statuses = world.statuses(habit)
        assert statuses["2026-12-19"] == "skipped"
        assert statuses["2026-12-20"] == statuses["2027-01-02"] == "pending"


def test_a_habit_archived_while_away_does_not_come_back(world, habits):
    read, walk = habits
    world.travel([read])
    world.call("PATCH", f"/habits/{walk}", {"active": False})
    world.call("DELETE", "/travel")
    assert world.statuses(walk)[SAT] == "canceled"


def test_a_rest_day_inside_a_trip(world, habits):
    read, walk = habits
    # Rest first, then travel; taking the rest day off again leaves Walk out for travel.
    world.call("PUT", f"/days/{FRI}/rest", {})
    world.travel([read])
    assert world.call("DELETE", f"/days/{FRI}/rest")["reopened"] == 1
    assert (world.statuses(read)[FRI], world.statuses(walk)[FRI]) == ("pending", "skipped")
    # Travel first, then rest; turning travel off keeps the rest day whole.
    world.call("PUT", f"/days/{FRI}/rest", {})
    world.call("DELETE", "/travel")
    assert (world.statuses(read)[FRI], world.statuses(walk)[FRI]) == ("skipped", "skipped")
    assert world.call("DELETE", f"/days/{FRI}/rest")["reopened"] == 2
    assert (world.statuses(read)[FRI], world.statuses(walk)[FRI]) == ("pending", "pending")


# ---- Grades, routines and the weekly review -----------------------------------------------------


def morning_routine(world) -> str:
    body = {"name": "Wake up", "steps": [{"name": "Get out of bed"}, {"name": "Stretch"}]}
    routine_id = world.call("POST", "/routines", body, 201)["id"]
    # The row is stamped with the real clock; the routine exists since Monday here.
    with world.session_factory() as session:
        session.get(Routine, uuid.UUID(routine_id)).created_at = datetime(
            2026, 12, 7, 17, tzinfo=UTC
        )
        session.commit()
    return routine_id


def test_a_travel_day_is_graded_on_the_kept_habits_alone(world):
    read, walk = world.habit("Read"), world.habit("Walk")
    routine = morning_routine(world)
    days = [{"weekday": day, "wake_time": "08:00:00"} for day in range(7)]
    world.call("PUT", "/wake/schedule", {"days": days})
    world.at(THU, 9)
    # An alarm-started run with nothing checked off, and a short deep work session.
    world.call("POST", f"/routines/{routine}/start", {"started_by": "alarm"})
    world.call(
        "POST",
        "/deep-work/sessions",
        {"started_at": f"{THU}T08:00:00-05:00", "ended_at": f"{THU}T08:20:00-05:00"},
        201,
    )
    world.at(THU, 20)
    world.complete(read, THU)
    world.at(FRI)
    world.tick()
    home = world.grade(THU)
    assert home["letter"] == "F" and home["travel"] is False
    assert {c["key"] for c in home["categories"]} >= {"deep_work", "habits", "routines"}

    world.travel([read], WED)
    thursday = world.grade(THU)
    assert (thursday["score"], thursday["letter"]) == (100.0, "A")
    assert (thursday["status"], thursday["travel"], thursday["note"]) == ("graded", True, None)
    [category] = thursday["categories"]
    assert (category["key"], category["weight"]) == ("habits", 1.0)
    assert [item["name"] for item in category["items"]] == ["Read"]
    # Read was missed on Wednesday, which is a real F; Tuesday was still at home.
    assert (world.grade(WED)["score"], world.grade(WED)["travel"]) == (0.0, True)
    assert world.grade(TUE)["travel"] is False
    today = world.grade(FRI)
    assert (today["status"], today["travel"], today["score"]) == ("in_progress", True, None)
    assert world.grade(SAT)["travel"] is False

    # A habit not kept earns nothing, and a day with no kept habit is not measured.
    world.travel([walk], WED)
    world.travel([], WED)
    empty = world.grade(THU)
    assert (empty["status"], empty["score"], empty["categories"]) == ("not_measured", None, [])


def test_rest_days_and_hand_set_grades_win(world, habits):
    read, _ = habits
    world.travel([read], WED)
    world.call("PUT", f"/days/{WED}/rest", {})
    world.call("PUT", f"/days/{THU}/grade", {"letter": "C"})
    assert world.grade(WED)["status"] == "rest"
    thursday = world.grade(THU)
    assert (thursday["letter"], thursday["overridden"], thursday["travel"]) == ("C", True, True)
    assert thursday["note"] == "Set by hand to C; measured F (0)"


def test_routines_do_not_apply(world, habits):
    routine = morning_routine(world)
    names = [r["name"] for r in world.call("GET", f"/routines/day?day={FRI}")["routines"]]
    assert names == ["Wake up"]
    world.call("POST", f"/routines/{routine}/complete", {"day": THU})
    world.travel([], WED)
    assert world.call("GET", f"/routines/day?day={FRI}")["routines"] == []
    world.call("POST", f"/routines/{routine}/start", {}, 409)
    week = world.call("GET", "/review/weekly")
    assert [r["days"] for r in week["routines"]] == [2]  # Monday and Tuesday
    assert [d["wake_date"] for d in week["wake"]["days"]] == [MON, TUE]
    world.call("DELETE", "/travel")
    assert len(world.call("GET", f"/routines/day?day={FRI}")["routines"]) == 1


# ---- The alarm and the rest --------------------------------------------------------------------


def test_no_alarm_while_away_and_the_plan_is_back_afterwards(world, habits):
    days = [{"weekday": day, "wake_time": "08:30:00"} for day in range(7)]
    world.call("PUT", "/wake/schedule", {"days": days})
    world.call("PUT", "/wake/overrides/2026-12-14", {"wake_time": "05:00:00"})
    plan = world.call("GET", "/wake/next")
    schedule = world.call("GET", "/wake/schedule")
    overrides = world.call("GET", "/wake/overrides")
    assert plan["next"]["wake_date"] == SAT

    world.travel([])
    away = world.call("GET", "/wake/next")
    assert away["next"] is None and len(away["upcoming"]) == 7
    assert all(item["wake_time"] is None and item["wake_at"] is None for item in away["upcoming"])
    assert world.call("GET", "/wake/schedule") == schedule
    assert world.call("GET", "/wake/overrides") == overrides

    world.call("DELETE", "/travel")
    assert world.call("GET", "/wake/next") == plan


def test_the_calendar_leaves_travel_days_alone(world, habits):
    days = [{"weekday": day, "wake_time": "08:30:00"} for day in range(7)]
    world.call("PUT", "/wake/schedule", {"days": days})
    early = {
        "wake_date": SAT,
        "lead_minutes": 60,
        "events": [{"title": "Flight", "start": f"{SAT}T08:00:00-05:00"}],
    }
    assert world.call("POST", "/wake/calendar", early)["action"] == "set"
    stored = world.call("GET", "/wake/overrides")
    world.travel([])
    # Neither moved for an event nor cleared when the event goes away.
    for events in (early["events"], []):
        answer = world.call("POST", "/wake/calendar", {**early, "events": events})
        assert (answer["action"], answer["wake_time"]) == ("none", None)
    assert world.call("GET", "/wake/overrides") == stored


def test_the_api_announces_travel_and_exports_it(world, habits):
    read, _ = habits
    assert "travel" in world.call("GET", "/habits/day")["api_features"]
    world.travel([read])
    [period] = world.call("GET", "/export")["travel_periods"]
    assert (period["start_day"], period["end_day"], period["habit_ids"]) == (FRI, None, [read])
