"""Deep work checklists: items, the share-checked credit, and their Vikunja tasks."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from app.factory import create_app
from app.models import DeepWorkItem
from app.services import deep_work
from app.services.vikunja import VikunjaError

START = datetime(2026, 11, 19, 14, 0, tzinfo=UTC)
BASE = "/api/v1/deep-work"


class Clock:
    def __init__(self, client, at: datetime) -> None:
        self.at = at
        client.app.state.clock = lambda: self.at

    def advance(self, **delta) -> None:
        self.at += timedelta(**delta)


class FakeVikunja:
    def __init__(self) -> None:
        self.timeout_seconds = 10
        self.created: list[tuple[int, dict]] = []
        self.done_calls: list[int] = []
        self.open_ids: set[int] = set()
        self.next_id = 500
        self.fail: Exception | None = None

    def projects(self):
        if self.fail:
            raise self.fail
        return [{"id": 7, "title": "Sol"}, {"id": 1, "title": "Inbox"}]

    def create_task(self, project_id, fields):
        if self.fail:
            raise self.fail
        self.next_id += 1
        self.created.append((project_id, fields))
        self.open_ids.add(self.next_id)
        return {"id": self.next_id, "title": fields["title"]}

    def set_done(self, task_id, done):
        if self.fail:
            raise self.fail
        self.done_calls.append(task_id)
        self.open_ids.discard(task_id)
        return {"id": task_id, "done": done}

    def open_tasks(self):
        if self.fail:
            raise self.fail
        return [{"id": task_id} for task_id in sorted(self.open_ids)]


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


def ok(response, code=200):
    assert response.status_code == code, response.text
    return response.json() if response.content else None


def post(client, headers, path, body=None, code=200):
    return ok(client.post(f"{BASE}{path}", headers=headers, json=body or {}), code)


def items(*texts):
    return [{"text": text} for text in texts]


def run_session(client, headers, clock, texts, minutes=100):
    started = post(client, headers, "/start", {"items": items(*texts)})
    clock.advance(minutes=minutes)
    stopped = post(client, headers, "/stop")
    return started, stopped["session"]


def reflect(client, headers, session, checked_texts, **extra):
    checked = [i["id"] for i in session["items"] if i["text"] in checked_texts]
    body = {"focus_rating": 4, "productivity_rating": 4, "checked": checked, **extra}
    return post(client, headers, f"/sessions/{session['id']}/reflection", body)


# --- Pure rules ---------------------------------------------------------------------------


def test_items_join_into_the_intention_at_an_item_boundary():
    assert deep_work.joined_intention(["A", "B", "C"]) == "A, B, C"
    long = ["x" * 120, "y" * 120, "z" * 120]
    assert deep_work.joined_intention(long) == f"{'x' * 120}, {'y' * 120}"
    assert deep_work.joined_intention([]) is None
    assert deep_work.clean_item_text("  read   ch 4 \n") == "read ch 4"


class _Item:
    def __init__(self, done):
        self.done_at = START if done else None


class _Row:
    def __init__(self, ticks, met=None):
        self.reflected_at = START
        self.items = [_Item(done) for done in ticks]
        self.intention_met = met
        self.focus_rating = self.productivity_rating = 4


@pytest.mark.parametrize(
    ("ticks", "credit", "met"),
    [
        ([True, True, True], 1.0, "yes"),
        ([True, True, False], 0.3 + 0.7 * 2 / 3, "partly"),
        ([True, False, False], 0.3 + 0.7 / 3, "partly"),
        ([False, False, False], 0.3, "no"),
    ],
)
def test_checklist_credit_is_the_share_checked(ticks, credit, met):
    row = _Row(ticks)
    assert deep_work.intention_credit(row) == pytest.approx(credit)
    assert deep_work.met_from_items(row.items) == met


def test_sessions_without_items_keep_the_old_credit():
    for met, credit in {"yes": 1.0, "partly": 0.7, "no": 0.3}.items():
        assert deep_work.intention_credit(_Row([], met=met)) == credit


# --- Through the API ----------------------------------------------------------------------


def test_start_with_items_writes_the_list_and_the_joined_intention(client, auth_headers):
    Clock(client, START)
    started = post(
        client,
        auth_headers,
        "/start",
        {"items": [{"text": " Worksheet 3 "}, {"text": "Email   the tutor"}]},
    )
    active = started["active"]
    assert [i["text"] for i in active["items"]] == ["Worksheet 3", "Email the tutor"]
    assert [i["position"] for i in active["items"]] == [0, 1]
    assert active["intention"] == "Worksheet 3, Email the tutor"
    assert active["intention_credit"] is None


def test_too_many_or_too_long_items_are_refused(client, auth_headers):
    Clock(client, START)
    many = client.post(f"{BASE}/start", headers=auth_headers, json={"items": items(*"ABCDEFGHIJK")})
    assert many.status_code == 422
    long = client.post(f"{BASE}/start", headers=auth_headers, json={"items": items("x" * 121)})
    assert long.status_code == 422


def test_a_knob_start_then_items_added_while_running(client, auth_headers):
    clock = Clock(client, START)
    session = post(client, auth_headers, "/start", {"source": "knob"})["session"]
    assert session["items"] == []
    clock.advance(minutes=20)
    listed = ok(
        client.put(
            f"{BASE}/sessions/{session['id']}/items",
            headers=auth_headers,
            json={"items": [{"text": "Outline"}, {"text": "Draft", "done": True}]},
        )
    )
    assert listed["intention"] == "Outline, Draft"
    assert [i["done"] for i in listed["items"]] == [False, True]
    # Editing keeps an item's identity when its id is sent back.
    first = listed["items"][0]
    edited = ok(
        client.put(
            f"{BASE}/sessions/{session['id']}/items",
            headers=auth_headers,
            json={"items": [{"id": first["id"], "text": "Outline v2", "done": True}]},
        )
    )
    assert [(i["id"], i["text"], i["done"]) for i in edited["items"]] == [
        (first["id"], "Outline v2", True)
    ]


def test_reflection_derives_met_and_scores_by_share(client, auth_headers, vikunja):
    clock = Clock(client, START)
    _, session = run_session(client, auth_headers, clock, ["A", "B", "C"])
    reflected = reflect(client, auth_headers, session, {"A", "B"})
    assert reflected["intention_met"] == "partly"
    assert reflected["intention_credit"] == pytest.approx(round(0.3 + 0.7 * 2 / 3, 4))
    day = ok(client.get(BASE, headers=auth_headers))
    quality = (0.85 + 0.85 + 0.3 + 0.7 * 2 / 3) / 3
    expected = round(50 * (0.8 + 0.2 * 10 / 60) + 50 * quality, 1)
    assert day["score"] == expected
    [grade_item] = [s for s in day["sessions"]]
    assert grade_item["items"][2]["task_state"] == "created"


def test_reflection_without_items_still_needs_met(client, auth_headers):
    clock = Clock(client, START)
    post(client, auth_headers, "/start", {"intention": "Old style"})
    clock.advance(minutes=30)
    session = post(client, auth_headers, "/stop")["session"]
    missing = client.post(
        f"{BASE}/sessions/{session['id']}/reflection",
        headers=auth_headers,
        json={"focus_rating": 3, "productivity_rating": 3},
    )
    assert missing.status_code == 422
    done = post(
        client,
        auth_headers,
        f"/sessions/{session['id']}/reflection",
        {"focus_rating": 3, "productivity_rating": 3, "intention_met": "partly"},
    )
    assert done["intention_credit"] == 0.7 and done["items"] == []


def test_unchecked_items_become_inbox_tasks_once(client, auth_headers, vikunja):
    clock = Clock(client, START)
    _, session = run_session(client, auth_headers, clock, ["Worksheet 3", "Email the tutor"])
    reflected = reflect(client, auth_headers, session, {"Worksheet 3"})
    assert vikunja.created == [
        (1, {"title": "Email the tutor", "description": "From deep work on Thu 19 Nov"})
    ]
    left = reflected["items"][1]
    assert (left["task_state"], left["task_id"]) == ("created", 501)
    # Replacing the reflection never makes a second task.
    reflect(client, auth_headers, session, {"Worksheet 3"}, accomplished="again")
    assert len(vikunja.created) == 1


def test_carried_item_reuses_its_task_and_finishing_it_marks_it_done(client, auth_headers, vikunja):
    clock = Clock(client, START)
    _, first = run_session(client, auth_headers, clock, ["Read ch 4"])
    reflect(client, auth_headers, first, set())
    [task_id] = list(vikunja.open_ids)
    clock.advance(minutes=30)
    suggested = ok(client.get(f"{BASE}/suggestions", headers=auth_headers))
    assert suggested == {
        "items": [{"text": "Read ch 4", "task_id": task_id, "from_day": "2026-11-19"}],
        "stale": False,
    }
    post(
        client,
        auth_headers,
        "/start",
        {"items": [{"text": "Read ch 4", "source_task_id": task_id}]},
    )
    clock.advance(minutes=40)
    second = post(client, auth_headers, "/stop")["session"]
    # Left unchecked again: the same task stands for it, no new one.
    again = reflect(client, auth_headers, second, set())
    assert again["items"][0]["task_id"] == task_id and len(vikunja.created) == 1
    # Ticked later from the day sheet: the task is marked done in Vikunja.
    item = again["items"][0]
    done = ok(
        client.put(
            f"{BASE}/sessions/{second['id']}/items",
            headers=auth_headers,
            json={"items": [{"id": item["id"], "text": item["text"], "done": True}]},
        )
    )
    assert done["items"][0]["task_state"] == "done_sent" and vikunja.done_calls == [task_id]
    assert done["intention_met"] == "yes"
    # Finished tasks are no longer suggested.
    assert ok(client.get(f"{BASE}/suggestions", headers=auth_headers))["items"] == []


def test_vikunja_down_never_blocks_the_reflection_and_is_retried(client, auth_headers, vikunja):
    clock = Clock(client, START)
    _, session = run_session(client, auth_headers, clock, ["A", "B"])
    vikunja.fail = VikunjaError("Vikunja is unreachable: timed out")
    reflected = reflect(client, auth_headers, session, {"A"})
    assert reflected["reflected"] is True
    assert reflected["items"][1]["task_state"] == "pending"
    # Vikunja back; a read within the retry gap does not try again, one after it does.
    vikunja.fail = None
    clock.advance(minutes=5)
    ok(client.get(BASE, headers=auth_headers))
    assert vikunja.created == []
    clock.advance(minutes=10)
    day = ok(client.get(BASE, headers=auth_headers))
    assert len(vikunja.created) == 1
    assert day["sessions"][0]["items"][1]["task_state"] == "created"
    # Suggestions say when Vikunja could not be read.
    vikunja.fail = VikunjaError("down")
    assert ok(client.get(f"{BASE}/suggestions", headers=auth_headers))["stale"] is True


def test_items_that_keep_failing_are_marked_failed_and_can_be_retried(
    client, auth_headers, vikunja, session_factory
):
    clock = Clock(client, START)
    _, session = run_session(client, auth_headers, clock, ["A"])
    vikunja.fail = VikunjaError("down")
    reflect(client, auth_headers, session, set())
    clock.advance(days=4)
    day = ok(client.get(BASE, headers=auth_headers, params={"day": "2026-11-19"}))
    assert day["sessions"][0]["items"][0]["task_state"] == "failed"
    vikunja.fail = None
    retried = post(client, auth_headers, f"/sessions/{session['id']}/tasks/retry")
    assert retried["items"][0]["task_state"] == "created" and len(vikunja.created) == 1


def test_without_vikunja_items_wait_and_the_reflection_saves(
    settings, engine, session_factory, auth_headers
):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        vikunja_factory=lambda: None,
    )
    with TestClient(app) as client:
        clock = Clock(client, START)
        _, session = run_session(client, auth_headers, clock, ["A"])
        reflected = reflect(client, auth_headers, session, set())
        assert reflected["items"][0]["task_state"] == "pending"
        suggested = ok(client.get(f"{BASE}/suggestions", headers=auth_headers))
        assert suggested == {
            "items": [{"text": "A", "task_id": None, "from_day": "2026-11-19"}],
            "stale": False,
        }


def test_checked_ids_must_belong_to_the_session(client, auth_headers):
    clock = Clock(client, START)
    _, session = run_session(client, auth_headers, clock, ["A"])
    bad = client.post(
        f"{BASE}/sessions/{session['id']}/reflection",
        headers=auth_headers,
        json={
            "focus_rating": 3,
            "productivity_rating": 3,
            "checked": ["00000000-0000-0000-0000-000000000000"],
        },
    )
    assert bad.status_code == 422


def test_deleting_a_session_removes_its_items_but_not_its_tasks(
    client, auth_headers, vikunja, session_factory
):
    clock = Clock(client, START)
    _, session = run_session(client, auth_headers, clock, ["A"])
    reflect(client, auth_headers, session, set())
    ok(client.delete(f"{BASE}/sessions/{session['id']}", headers=auth_headers), 204)
    with session_factory() as db:
        assert db.query(DeepWorkItem).count() == 0
    assert vikunja.open_ids  # the to-do stays in Vikunja


def test_grade_item_names_the_first_item_and_counts_ticks(client, auth_headers):
    clock = Clock(client, START)
    _, session = run_session(client, auth_headers, clock, ["Worksheet 3", "Email", "Read"])
    reflect(client, auth_headers, session, {"Email"})
    month = ok(
        client.get("/api/v1/grades/month", headers=auth_headers, params={"month": "2026-11"})
    )
    day = next(d for d in month["days"] if d["day"] == "2026-11-19")
    deep = next(c for c in day["categories"] if c["key"] == "deep_work")
    session_item = deep["items"][1]
    assert session_item["name"] == "Worksheet 3 +2 more"
    assert session_item["detail"].endswith("1 of 3 done")


def test_range_loads_items_without_a_query_per_session(client, auth_headers, engine):
    clock = Clock(client, START)
    for _ in range(3):
        run_session(client, auth_headers, clock, ["A", "B"], minutes=20)
        clock.advance(minutes=5)
    statements: list[str] = []

    def count(conn, cursor, statement, *args):
        if "deep_work_items" in statement:
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        ranged = ok(client.get(f"{BASE}/range", headers=auth_headers))
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert sum(len(s["items"]) for s in ranged["sessions"]) == 6
    assert len(statements) <= 2
