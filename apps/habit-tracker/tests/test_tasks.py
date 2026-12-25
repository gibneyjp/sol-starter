from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app import clock
from app.factory import create_app
from app.services.vikunja import NO_DATE, VikunjaError, VikunjaForbidden, VikunjaNotFound

# 01:00 on 3 Nov 2026 in New York is still the 2 Nov habit day (4:00 AM rollover).
NOW = datetime(2026, 11, 3, 6, 0, tzinfo=UTC)


def vikunja_task(task_id, title, due=NO_DATE, **extra):
    return {
        "id": task_id,
        "title": title,
        "project_id": 1,
        "done": False,
        "due_date": due,
        "priority": 0,
        "repeat_after": 0,
        "repeat_mode": 0,
        **extra,
    }


class FakeVikunja:
    def __init__(self):
        self.timeout_seconds = 10
        self.projects_list = [{"id": 7, "title": "Sol"}, {"id": 1, "title": "Inbox"}]
        self.tasks = [
            vikunja_task(1, "Return library books", "2026-11-01T04:59:00Z"),
            # 23:59 on 2 Nov local: due in the current habit day even though it is 3 Nov in UTC.
            vikunja_task(2, "Draft outline", "2026-11-03T04:59:00Z", priority=3),
            vikunja_task(3, "Book gym", "2026-11-03T04:59:00Z", priority=1),
            vikunja_task(4, "Renew passport", "2026-11-06T17:00:00Z", repeat_after=604800),
            vikunja_task(5, "Plan trip", "2026-12-20T17:00:00Z"),
            vikunja_task(6, "Read about Vikunja", priority=2),
            vikunja_task(7, "Sort photos"),
        ]
        self.created = []
        self.done_calls = []
        self.due_calls = []
        self.deleted = []
        self.can_delete = True
        self.fail = None
        self.done_pages = []

    def done_tasks(self, *, page=1, per_page=25):
        if self.fail:
            raise self.fail
        self.done_pages.append((page, per_page))
        done = [
            vikunja_task(
                41, "Call the plumber", done=True, done_at="2026-11-02T23:30:00Z", project_id=7
            ),
            vikunja_task(40, "Old thing", done=True, done_at="0001-01-01T00:00:00Z"),
        ]
        return {"items": done if page == 1 else [], "total": 27, "total_pages": 2}

    def projects(self):
        if self.fail:
            raise self.fail
        return self.projects_list

    def open_tasks(self):
        if self.fail:
            raise self.fail
        return self.tasks

    def create_task(self, project_id, fields):
        if self.fail:
            raise self.fail
        self.created.append((project_id, fields))
        return {**vikunja_task(99, fields["title"]), "project_id": project_id, **fields}

    def set_done(self, task_id, done):
        if task_id == 404:
            raise VikunjaNotFound("that task no longer exists in Vikunja")
        self.done_calls.append((task_id, done))
        return {**vikunja_task(task_id, "Draft outline"), "done": done}

    def set_due(self, task_id, due_date):
        if self.fail:
            raise self.fail
        if task_id == 404:
            raise VikunjaNotFound("that task no longer exists in Vikunja")
        self.due_calls.append((task_id, due_date))
        return vikunja_task(task_id, "Return library books", due_date)

    def delete_task(self, task_id):
        if self.fail:
            raise self.fail
        if task_id == 404:
            raise VikunjaNotFound("that task no longer exists in Vikunja")
        if not self.can_delete:
            raise VikunjaForbidden("Vikunja refused the token (403)")
        self.deleted.append(task_id)


@pytest.fixture
def vikunja():
    return FakeVikunja()


@pytest.fixture
def client(settings, engine, session_factory, vikunja, monkeypatch):
    monkeypatch.setattr(clock, "system_now", lambda: NOW)
    settings.vikunja_public_url = "https://tasks.example.ts.net:3006/"
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        vikunja_factory=lambda: vikunja,
    )
    with TestClient(app) as value:
        yield value


def titles(group):
    return [task["title"] for task in group]


def test_board_groups_by_habit_day(client, auth_headers):
    board = client.get("/api/v1/tasks", headers=auth_headers).json()

    assert board["connected"] is True
    assert board["error"] is None
    assert board["today"] == "2026-11-02"
    groups = board["groups"]
    assert titles(groups["overdue"]) == ["Return library books"]
    assert titles(groups["today"]) == ["Draft outline", "Book gym"]
    assert titles(groups["upcoming"]) == ["Renew passport"]
    assert titles(groups["later"]) == ["Plan trip"]
    assert titles(groups["no_date"]) == ["Read about Vikunja", "Sort photos"]


def test_board_task_details(client, auth_headers):
    board = client.get("/api/v1/tasks", headers=auth_headers).json()

    passport = board["groups"]["upcoming"][0]
    assert passport["repeats"] is True
    assert passport["due_date"] == "2026-11-06"
    assert passport["project_title"] == "Inbox"
    assert passport["url"] == "https://tasks.example.ts.net:3006/tasks/4"
    assert board["groups"]["no_date"][0]["due_at"] is None
    assert {"id": 7, "title": "Sol"} in board["projects"]


def test_board_shortens_the_vikunja_timeout(client, auth_headers, vikunja):
    client.get("/api/v1/tasks", headers=auth_headers)

    assert vikunja.timeout_seconds == 5


def test_board_reports_vikunja_failure_without_breaking(client, auth_headers, vikunja):
    vikunja.fail = VikunjaError("Vikunja is unreachable: timed out")

    response = client.get("/api/v1/tasks", headers=auth_headers)

    assert response.status_code == 200
    assert response.json()["error"] == "Vikunja is unreachable: timed out"
    assert response.json()["groups"]["today"] == []


def test_board_without_a_token(settings, engine, session_factory, auth_headers):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        vikunja_factory=lambda: None,
    )
    with TestClient(app) as unconnected:
        board = unconnected.get("/api/v1/tasks", headers=auth_headers).json()
        created = unconnected.post("/api/v1/tasks", headers=auth_headers, json={"title": "x"})

    assert board["connected"] is False
    assert board["error"] == "Vikunja is not connected yet"
    assert created.status_code == 503


def test_tasks_require_the_owner_token(client):
    assert client.get("/api/v1/tasks").status_code == 401


def test_create_goes_to_inbox_due_at_end_of_local_day(client, auth_headers, vikunja):
    response = client.post(
        "/api/v1/tasks",
        headers=auth_headers,
        json={"title": "  Call the bank  ", "due_date": "2026-11-04", "priority": 2},
    )

    assert response.status_code == 201
    assert vikunja.created == [
        (
            1,
            {
                "title": "Call the bank",
                "due_date": "2026-11-04T23:59:00-05:00",
                "priority": 2,
            },
        )
    ]
    assert response.json()["due_date"] == "2026-11-04"
    assert response.json()["project_title"] == "Inbox"


def test_create_in_a_chosen_project_without_a_date(client, auth_headers, vikunja):
    response = client.post(
        "/api/v1/tasks", headers=auth_headers, json={"title": "Sketch UI", "project_id": 7}
    )

    assert response.status_code == 201
    assert vikunja.created == [(7, {"title": "Sketch UI"})]
    assert response.json()["due_at"] is None


def test_create_uses_the_configured_project(client, auth_headers, vikunja, settings):
    settings.vikunja_default_project_id = 7

    client.post("/api/v1/tasks", headers=auth_headers, json={"title": "Anything"})

    assert vikunja.created[0][0] == 7


def test_create_rejects_a_blank_title(client, auth_headers, vikunja):
    response = client.post("/api/v1/tasks", headers=auth_headers, json={"title": "   "})

    assert response.status_code == 422
    assert vikunja.created == []


def test_create_reports_vikunja_failure(client, auth_headers, vikunja):
    vikunja.fail = VikunjaError("Vikunja returned 500: boom")

    response = client.post("/api/v1/tasks", headers=auth_headers, json={"title": "x"})

    assert response.status_code == 502
    assert response.json()["detail"] == "Vikunja returned 500: boom"


def test_complete_and_reopen(client, auth_headers, vikunja):
    done = client.post("/api/v1/tasks/2/complete", headers=auth_headers)
    reopened = client.post("/api/v1/tasks/2/reopen", headers=auth_headers)

    assert done.status_code == 200
    assert done.json()["done"] is True
    assert reopened.json()["done"] is False
    assert vikunja.done_calls == [(2, True), (2, False)]


def test_complete_a_missing_task(client, auth_headers):
    response = client.post("/api/v1/tasks/404/complete", headers=auth_headers)

    assert response.status_code == 404


def test_saved_filters_are_not_offered_as_projects():
    from app.services.vikunja import VikunjaClient

    client = VikunjaClient("http://vikunja.invalid", "token")
    client._request = lambda *args, **kwargs: {
        "items": [{"id": 1, "title": "Inbox"}, {"id": -2, "title": "My Open Tasks"}]
    }

    assert client.projects() == [{"id": 1, "title": "Inbox"}]


def focus_titles(client, auth_headers):
    board = client.get("/api/v1/tasks", headers=auth_headers).json()
    return [(item["title"], item["done"]) for item in board["focus"]]


def test_focus_a_task_for_today(client, auth_headers):
    assert client.put("/api/v1/tasks/2/focus", headers=auth_headers).status_code == 204
    assert client.put("/api/v1/tasks/2/focus", headers=auth_headers).status_code == 204

    board = client.get("/api/v1/tasks", headers=auth_headers).json()

    assert board["focus_limit"] == 3
    assert board["focus"] == [
        {
            "task_id": 2,
            "title": "Draft outline",
            "project_title": "Inbox",
            "due_at": "2026-11-02T23:59:00-05:00",
            "done": False,
            "url": "https://tasks.example.ts.net:3006/tasks/2",
        }
    ]
    today = {task["id"]: task["focused"] for task in board["groups"]["today"]}
    assert today == {2: True, 3: False}


def test_focus_is_limited_to_three(client, auth_headers):
    for task_id in (1, 2, 3):
        client.put(f"/api/v1/tasks/{task_id}/focus", headers=auth_headers)

    response = client.put("/api/v1/tasks/4/focus", headers=auth_headers)

    assert response.status_code == 409
    assert len(focus_titles(client, auth_headers)) == 3


def test_focus_needs_an_open_task(client, auth_headers):
    response = client.put("/api/v1/tasks/77/focus", headers=auth_headers)

    assert response.status_code == 404


def test_completing_a_focus_item_keeps_it_on_today(client, auth_headers, vikunja):
    client.put("/api/v1/tasks/2/focus", headers=auth_headers)

    client.post("/api/v1/tasks/2/complete", headers=auth_headers)
    assert focus_titles(client, auth_headers) == [("Draft outline", True)]

    client.post("/api/v1/tasks/2/reopen", headers=auth_headers)
    assert focus_titles(client, auth_headers) == [("Draft outline", False)]


def test_a_focus_item_finished_in_vikunja_counts_as_done(client, auth_headers, vikunja):
    client.put("/api/v1/tasks/2/focus", headers=auth_headers)
    vikunja.tasks = [task for task in vikunja.tasks if task["id"] != 2]

    assert focus_titles(client, auth_headers) == [("Draft outline", True)]


def test_focus_items_show_while_vikunja_is_down(client, auth_headers, vikunja):
    client.put("/api/v1/tasks/2/focus", headers=auth_headers)
    vikunja.fail = VikunjaError("Vikunja is unreachable: timed out")

    board = client.get("/api/v1/tasks", headers=auth_headers).json()

    assert board["error"] == "Vikunja is unreachable: timed out"
    assert [(item["title"], item["done"]) for item in board["focus"]] == [("Draft outline", False)]


def test_unfocus_removes_only_the_choice(client, auth_headers, vikunja):
    client.put("/api/v1/tasks/2/focus", headers=auth_headers)

    assert client.delete("/api/v1/tasks/2/focus", headers=auth_headers).status_code == 204
    assert focus_titles(client, auth_headers) == []
    assert vikunja.done_calls == []


def test_focus_belongs_to_one_habit_day(client, auth_headers, monkeypatch):
    client.put("/api/v1/tasks/2/focus", headers=auth_headers)
    # 04:00 New York on 3 Nov starts the next habit day.
    monkeypatch.setattr(clock, "system_now", lambda: datetime(2026, 11, 3, 9, 0, tzinfo=UTC))

    assert focus_titles(client, auth_headers) == []


def test_reschedule_moves_a_task_to_the_end_of_a_local_day(client, auth_headers, vikunja):
    response = client.put(
        "/api/v1/tasks/1/due", json={"due_date": "2026-11-04"}, headers=auth_headers
    )
    assert response.status_code == 200
    assert vikunja.due_calls == [(1, "2026-11-04T23:59:00-05:00")]
    assert response.json()["due_date"] == "2026-11-04"


def test_reschedule_can_take_the_date_away(client, auth_headers, vikunja):
    response = client.put("/api/v1/tasks/1/due", json={"due_date": None}, headers=auth_headers)
    assert response.status_code == 200
    assert vikunja.due_calls == [(1, NO_DATE)]
    assert response.json()["due_date"] is None


def test_reschedule_a_missing_task(client, auth_headers):
    response = client.put("/api/v1/tasks/404/due", json={"due_date": None}, headers=auth_headers)
    assert response.status_code == 404


def test_reschedule_reports_vikunja_failure(client, auth_headers, vikunja):
    vikunja.fail = VikunjaError("Vikunja is unreachable: timed out")
    response = client.put(
        "/api/v1/tasks/1/due", json={"due_date": "2026-11-04"}, headers=auth_headers
    )
    assert response.status_code == 502


def test_completed_history_newest_first(client, auth_headers, vikunja):
    body = client.get("/api/v1/tasks/completed", headers=auth_headers).json()

    assert vikunja.done_pages == [(1, 25)]
    assert body["page"] == 1 and body["total"] == 27 and body["has_more"] is True
    first, second = body["items"]
    assert first["title"] == "Call the plumber"
    assert first["project_title"] == "Sol"
    # Shown in the user's zone: 23:30 UTC is 18:30 in New York.
    assert first["done_at"].startswith("2026-11-02T18:30:00")
    assert first["url"] == "https://tasks.example.ts.net:3006/tasks/41"
    assert second["done_at"] is None

    last = client.get("/api/v1/tasks/completed?page=2", headers=auth_headers).json()
    assert last["items"] == [] and last["has_more"] is False


def test_completed_history_reports_vikunja_failure(client, auth_headers, vikunja):
    vikunja.fail = VikunjaError("Vikunja is unreachable: timed out")
    response = client.get("/api/v1/tasks/completed", headers=auth_headers)
    assert response.status_code == 502
    assert client.get("/api/v1/tasks/completed?page=0", headers=auth_headers).status_code == 422
