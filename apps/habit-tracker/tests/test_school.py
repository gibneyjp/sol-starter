from __future__ import annotations

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.factory import create_app
from app.services import school
from app.services.vikunja import VikunjaError, VikunjaNotFound

NY = ZoneInfo("America/New_York")


def local(*args):
    return datetime(*args, tzinfo=NY).astimezone(UTC)


FEED = "\r\n".join(
    [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Instructure//Canvas",
        "BEGIN:VEVENT",
        "DTSTART:20261120T045900Z",
        "DTEND:20261120T045900Z",
        "SUMMARY:Essay 2 [ART 110]",
        "UID:event-assignment-1001",
        "URL;VALUE=URI:https://canvas.example.edu/courses/1/assignments/1001",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "DTSTART;VALUE=DATE:20261118",
        "SUMMARY:Reading quiz\\, chapter 4 [GEO 210]",
        "UID:event-assignment-1002",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "DTSTART;TZID=America/New_York:20261121T080000",
        "SUMMARY:Lab report on the long and winding experiment that needs a folded",
        "  line [BIO 120]",
        "UID:event-assignment-1003",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "DTSTART:20261119T150000Z",
        "SUMMARY:Office hours [ART 110]",
        "UID:event-calendar-event-55",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "DTSTART:20261101T045900Z",
        "SUMMARY:Old lab [MATH 140]",
        "UID:event-assignment-900",
        "END:VEVENT",
        "END:VCALENDAR",
        "",
    ]
)


class FakeVikunja:
    def __init__(self):
        self.projects_list = [{"id": 1, "title": "Inbox"}, {"id": 5, "title": "School"}]
        self.tasks: dict[int, dict] = {}
        self.next_id = 100
        self.updates = []
        self.fail_create = None

    def projects(self):
        return self.projects_list

    def open_tasks(self):
        return [t for t in self.tasks.values() if not t["done"]]

    def create_task(self, project_id, fields):
        if self.fail_create:
            raise self.fail_create
        self.next_id += 1
        task = {"id": self.next_id, "project_id": project_id, "done": False, **fields}
        self.tasks[task["id"]] = task
        return task

    def update_task(self, task_id, fields):
        if task_id not in self.tasks:
            raise VikunjaNotFound("that task no longer exists in Vikunja")
        self.updates.append((task_id, fields))
        self.tasks[task_id].update(fields)
        return self.tasks[task_id]


class Clock:
    def __init__(self, value):
        self.value = value

    def __call__(self):
        return self.value


@pytest.fixture
def vikunja():
    return FakeVikunja()


@pytest.fixture
def feed():
    return {"text": FEED, "error": None, "calls": 0}


@pytest.fixture
def clock():
    return Clock(local(2026, 11, 14, 12, 0))


@pytest.fixture
def client(settings, engine, session_factory, vikunja, feed, clock):
    settings.canvas_feed_url = SecretStr("https://canvas.example.edu/feeds/calendars/user_x.ics")
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        vikunja_factory=lambda: vikunja,
    )

    def fetch(url):
        feed["calls"] += 1
        if feed["error"]:
            raise school.FeedError(feed["error"])
        return feed["text"]

    app.state.canvas_fetch = fetch
    app.state.clock = clock
    with TestClient(app) as value:
        yield value


def check(client, auth_headers, force=True):
    response = client.post(
        f"/api/v1/school/check?force={str(force).lower()}&wait=true", headers=auth_headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_feed_parsing_keeps_assignments_only():
    items = school.parse_feed(FEED, timezone="America/New_York")

    # Matched by the assignment id in the URL when there is one, else by the UID.
    assert [i.uid for i in items] == [
        "assignment-1001",
        "event-assignment-1002",
        "event-assignment-1003",
        "event-assignment-900",
    ]
    essay, quiz, lab, _ = items
    assert (essay.title, essay.course) == ("Essay 2", "ART 110")
    assert essay.url == "https://canvas.example.edu/courses/1/assignments/1001"
    assert quiz.title == "Reading quiz, chapter 4"
    # A date-only assignment is due at the end of that local day.
    assert quiz.due_at == local(2026, 11, 18, 23, 59)
    assert lab.title == "Lab report on the long and winding experiment that needs a folded line"
    assert lab.course == "BIO 120"
    assert lab.due_at == local(2026, 11, 21, 8, 0)


def test_check_adds_future_assignments_to_school_once(client, auth_headers, vikunja):
    body = check(client, auth_headers)

    assert body["configured"] is True
    assert body["error"] is None
    assert body["changes"]["added"] == 3
    titles = sorted(t["title"] for t in vikunja.tasks.values())
    assert titles == [
        "Essay 2 (ART 110)",
        "Lab report on the long and winding experiment that needs a folded line (BIO 120)",
        "Reading quiz, chapter 4 (GEO 210)",
    ]
    assert {t["project_id"] for t in vikunja.tasks.values()} == {5}
    assert [a["title"] for a in body["upcoming"]] == [
        "Reading quiz, chapter 4",
        "Essay 2",
        "Lab report on the long and winding experiment that needs a folded line",
    ]

    again = check(client, auth_headers)
    assert again["changes"]["added"] == 0
    assert len(vikunja.tasks) == 3


def test_without_a_school_project_tasks_go_to_the_inbox(client, auth_headers, vikunja):
    vikunja.projects_list = [{"id": 1, "title": "Inbox"}]
    check(client, auth_headers)
    assert {t["project_id"] for t in vikunja.tasks.values()} == {1}


def test_feed_is_read_at_most_every_15_minutes(client, auth_headers, feed, clock):
    check(client, auth_headers, force=False)
    clock.value = local(2026, 11, 14, 12, 10)
    check(client, auth_headers, force=False)
    assert feed["calls"] == 1
    clock.value = local(2026, 11, 14, 12, 16)
    check(client, auth_headers, force=False)
    assert feed["calls"] == 2


def test_a_moved_due_date_moves_the_task(client, auth_headers, vikunja, feed):
    check(client, auth_headers)
    feed["text"] = FEED.replace("DTSTART:20261120T045900Z", "DTSTART:20261122T045900Z")

    body = check(client, auth_headers)

    assert body["changes"]["moved"] == 1
    (task_id, fields) = vikunja.updates[-1]
    assert vikunja.tasks[task_id]["title"] == "Essay 2 (ART 110)"
    assert fields["due_date"].startswith("2026-11-22T04:59:00")


def test_a_task_the_owner_deleted_is_never_added_back(client, auth_headers, vikunja, feed):
    check(client, auth_headers)
    essay = next(i for i, t in vikunja.tasks.items() if t["title"].startswith("Essay"))
    del vikunja.tasks[essay]
    feed["text"] = FEED.replace("DTSTART:20261120T045900Z", "DTSTART:20261122T045900Z")

    check(client, auth_headers)
    check(client, auth_headers)

    assert not any(t["title"].startswith("Essay") for t in vikunja.tasks.values())
    assert len(vikunja.tasks) == 2


def test_an_assignment_that_leaves_the_feed_is_dropped_not_deleted(
    client, auth_headers, vikunja, feed
):
    check(client, auth_headers)
    feed["text"] = FEED.replace("UID:event-assignment-1001", "UID:event-calendar-event-1")

    body = check(client, auth_headers)

    assert body["changes"]["dropped"] == 1
    assert len(vikunja.tasks) == 3
    assert "Essay 2" not in [a["title"] for a in body["upcoming"]]


def test_reminders_two_days_ahead_and_on_the_day(client, auth_headers, clock, vikunja):
    check(client, auth_headers)  # Saturday 14 Nov, noon: nothing within two days yet.
    clock.value = local(2026, 11, 16, 9, 59)
    assert check(client, auth_headers)["reminders"] == []

    clock.value = local(2026, 11, 16, 10, 5)  # Quiz due Wed 18th 23:59: two days ahead.
    early = check(client, auth_headers)["reminders"]
    assert [(r["kind"], r["title"]) for r in early] == [("early", "Reading quiz, chapter 4")]
    assert early[0]["message"] == "GEO 210 · due Wednesday at 11:59 PM"

    clock.value = local(2026, 11, 16, 10, 20)
    assert check(client, auth_headers)["reminders"] == []

    clock.value = local(2026, 11, 18, 9, 0)
    due = check(client, auth_headers)["reminders"]
    kinds = sorted((r["kind"], r["title"]) for r in due)
    # The quiz is due today; the essay (Thu 19th 23:59) reaches its two-day point at 10:00 on
    # the 17th, which passed while no check ran, so it goes out now.
    assert kinds == [("due", "Reading quiz, chapter 4"), ("early", "Essay 2")]
    assert (
        next(r for r in due if r["kind"] == "due")["message"] == "GEO 210 · due today at 11:59 PM"
    )


def test_an_early_morning_deadline_is_reminded_the_evening_before(client, auth_headers, clock):
    check(client, auth_headers)
    clock.value = local(2026, 11, 20, 19, 0)
    titles = {r["title"]: r["kind"] for r in check(client, auth_headers)["reminders"]}
    assert titles["Lab report on the long and winding experiment that needs a folded line"] == "due"


def test_no_reminders_for_checked_off_work_or_at_night(client, auth_headers, clock, vikunja):
    check(client, auth_headers)
    for task in vikunja.tasks.values():
        task["done"] = task["title"].startswith("Reading quiz")
    clock.value = local(2026, 11, 18, 23, 0)
    assert check(client, auth_headers)["reminders"] == []
    clock.value = local(2026, 11, 18, 9, 0)
    titles = [r["title"] for r in check(client, auth_headers)["reminders"]]
    assert "Reading quiz, chapter 4" not in titles


def test_feed_failure_is_reported_and_keeps_what_was_there(client, auth_headers, feed, vikunja):
    check(client, auth_headers)
    feed["error"] = "Canvas returned 401"

    body = check(client, auth_headers)

    assert body["error"] == "Canvas returned 401"
    assert len(body["upcoming"]) == 3
    status = client.get("/api/v1/school", headers=auth_headers).json()
    assert status["error"] == "Canvas returned 401"


def test_a_vikunja_failure_is_retried_without_duplicates(client, auth_headers, vikunja):
    vikunja.fail_create = VikunjaError("Vikunja is unreachable: timed out")
    body = check(client, auth_headers)
    assert body["changes"]["failed"] == 3
    assert "could not be saved" in body["error"]

    vikunja.fail_create = None
    body = check(client, auth_headers)
    assert body["changes"]["added"] == 3
    assert body["error"] is None
    assert len(vikunja.tasks) == 3


def test_school_is_off_without_a_feed(settings, engine, session_factory, auth_headers):
    app = create_app(settings=settings, engine=engine, session_factory=session_factory)
    with TestClient(app) as test_client:
        body = test_client.post("/api/v1/school/check", headers=auth_headers).json()
    assert body["configured"] is False
    assert body["upcoming"] == []


def test_reminder_times_follow_the_due_time():
    early, on_day = school.reminder_times(local(2026, 11, 19, 23, 59), NY)
    assert early == local(2026, 11, 17, 10, 0)
    assert on_day == local(2026, 11, 19, 9, 0)
    _, morning = school.reminder_times(local(2026, 11, 19, 8, 0), NY)
    assert morning == local(2026, 11, 18, 19, 0)


def test_a_repeated_or_overridden_assignment_is_one_task(client, auth_headers, vikunja, feed):
    override = "\r\n".join(
        [
            "BEGIN:VEVENT",
            "DTSTART:20261123T045900Z",
            "SUMMARY:Essay 2 [ART 110]",
            "UID:event-assignment-override-777",
            "URL;VALUE=URI:https://canvas.example.edu/courses/1/assignments/1001",
            "END:VEVENT",
            "END:VCALENDAR",
        ]
    )
    feed["text"] = FEED.replace("END:VCALENDAR", override)

    check(client, auth_headers)
    check(client, auth_headers)

    essays = [t for t in vikunja.tasks.values() if t["title"].startswith("Essay")]
    assert len(essays) == 1
    # The override (the extension) is the date that counts.
    assert essays[0]["due_date"].startswith("2026-11-23T04:59:00")
    assert len(vikunja.tasks) == 3


def test_tasks_already_added_survive_a_later_failure(client, auth_headers, vikunja, monkeypatch):
    real = vikunja.create_task
    calls = {"n": 0}

    def flaky(project_id, fields):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("boom")
        return real(project_id, fields)

    vikunja.create_task = flaky
    body = check(client, auth_headers)
    assert "RuntimeError" in body["error"]
    vikunja.create_task = real
    check(client, auth_headers)
    assert len(vikunja.tasks) == 3  # The first task was kept, not added twice.


def test_without_wait_reminders_come_back_before_the_feed_is_read(
    client, auth_headers, feed, clock
):
    check(client, auth_headers)
    clock.value = local(2026, 11, 16, 10, 30)
    response = client.post("/api/v1/school/check?force=true", headers=auth_headers).json()
    assert [r["title"] for r in response["reminders"]] == ["Reading quiz, chapter 4"]
    assert response["changes"] == {}
    assert feed["calls"] == 2  # The read still ran, after the answer.


def test_feed_errors_never_include_the_address():
    secret = "https://canvas.example.edu/feeds/calendars/user_SECRET.ics x"
    with pytest.raises(school.FeedError) as caught:
        school.fetch_feed(secret)
    assert "SECRET" not in str(caught.value)
    with pytest.raises(school.FeedError) as caught:
        school.fetch_feed("https://127.0.0.1:9/feeds/calendars/user_SECRET.ics", timeout=2)
    assert "SECRET" not in str(caught.value)


def test_sync_lock_is_released_across_its_commits(client, auth_headers, vikunja, engine):
    """The sync commits after each new task; the advisory lock must still be released, so the
    next sync runs (on Postgres; SQLite has no advisory locks and always runs)."""
    from sqlalchemy import text

    first = check(client, auth_headers)
    assert first["error"] is None and len(vikunja.tasks) == 3
    if engine.dialect.name == "postgresql":
        with engine.connect() as connection:
            held = connection.scalar(
                text("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND granted")
            )
        assert held == 0
    vikunja.tasks.clear()
    with engine.begin() as connection:
        connection.execute(text("DELETE FROM school_assignments"))
    second = check(client, auth_headers)
    assert second["error"] is None and len(vikunja.tasks) == 3


def test_sync_is_skipped_while_another_holds_the_lock(client, auth_headers, vikunja, engine):
    if engine.dialect.name != "postgresql":
        pytest.skip("advisory locks are PostgreSQL only")
    from sqlalchemy import text

    with engine.connect() as other:
        assert other.scalar(
            text("SELECT pg_try_advisory_lock(:a, :b)"),
            dict(zip("ab", school.SYNC_LOCK, strict=True)),
        )
        check(client, auth_headers)
        assert vikunja.tasks == {}
        other.scalar(
            text("SELECT pg_advisory_unlock(:a, :b)"),
            dict(zip("ab", school.SYNC_LOCK, strict=True)),
        )
    check(client, auth_headers)
    assert len(vikunja.tasks) == 3


def test_a_failed_unlock_never_hides_the_sync_failure(engine, session_factory, monkeypatch):
    if engine.dialect.name != "postgresql":
        pytest.skip("advisory locks are PostgreSQL only")
    from sqlalchemy import text

    def broken_sync(*args, **kwargs):
        raise ValueError("feed row broke the sync")

    def broken_unlock(connection):
        raise RuntimeError("unlock failed")

    monkeypatch.setattr(school, "_sync", broken_sync)
    monkeypatch.setattr(school, "_unlock", broken_unlock)
    with session_factory() as session, pytest.raises(ValueError, match="feed row broke"):
        school.sync(
            session,
            FakeVikunja(),
            [],
            user_id="owner",
            now=local(2026, 11, 14, 12, 0),
            project_name="School",
            fallback_project=None,
        )
    # The connection holding the lock was discarded, so the lock is gone.
    with engine.connect() as connection:
        held = connection.scalar(
            text("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND granted")
        )
    assert held == 0
