"""What each client method sends to the Habit API, and how it reads the answers."""

from __future__ import annotations

import pytest
from sol_habits.api_client import SolHabitsApiError, SolHabitsClient

API = "http://127.0.0.1:3005/api/v1"
HABIT = "11111111-1111-4111-8111-111111111111"
OCCURRENCE = "22222222-2222-4222-8222-222222222222"
ROUTINE = "33333333-3333-4333-8333-333333333333"
STEP = "44444444-4444-4444-8444-444444444444"
WORKOUT = "55555555-5555-4555-8555-555555555555"
ITEM = "66666666-6666-4666-8666-666666666666"
EIGHT_AM = "2026-12-10T08:00:00-05:00"


class FakeResponse:
    def __init__(self, status: int = 200, body: object = None) -> None:
        self.status = status
        self._body = {} if body is None else body

    async def json(self, content_type=None):
        return self._body

    async def text(self):
        return str(self._body)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


class FakeSession:
    """Records every request. `routes` maps part of a URL to its (status, body) or an exception."""

    def __init__(self, routes: dict[str, object] | None = None) -> None:
        self.routes = routes or {}
        self.requests: list[tuple[str, str, dict]] = []

    def request(self, method, url, **options):
        self.requests.append((method, url, options))
        for part, answer in self.routes.items():
            if part in url:
                if isinstance(answer, Exception):
                    raise answer
                return FakeResponse(*answer)
        return FakeResponse()

    @property
    def urls(self) -> list[str]:
        return [url for _, url, _ in self.requests]


def connect(routes: dict[str, object] | None = None) -> tuple[SolHabitsClient, FakeSession]:
    session = FakeSession(routes)
    return SolHabitsClient(session, f"{API}/", "secret-value"), session


# (call, method, path, JSON body). The body is checked only when one is given.
REQUESTS = [
    (lambda c: c.habit_history(HABIT, limit=60), "GET", f"habits/{HABIT}/history?limit=60", None),
    (lambda c: c.routines(), "GET", "routines", None),
    (lambda c: c.routines(include_inactive=True), "GET", "routines?include_inactive=true", None),
    (lambda c: c.routine_day(), "GET", "routines/day", None),
    (lambda c: c.create_routine({"name": "Evening"}), "POST", "routines", {"name": "Evening"}),
    (
        lambda c: c.update_routine(ROUTINE, {"active": False}),
        "PATCH",
        f"routines/{ROUTINE}",
        {"active": False},
    ),
    (
        lambda c: c.replace_routine_steps(ROUTINE, [{"name": "Stretch"}]),
        "PUT",
        f"routines/{ROUTINE}/steps",
        {"steps": [{"name": "Stretch"}]},
    ),
    (
        lambda c: c.set_wake_override("2026-10-22", None),
        "PUT",
        "wake/overrides/2026-10-22",
        {"wake_time": None, "note": None},
    ),
    (lambda c: c.clear_wake_override("2026-10-22"), "DELETE", "wake/overrides/2026-10-22", None),
    (
        lambda c: c.capture_text({"text": "buy stamps", "idempotency_key": "app-text-1"}),
        "POST",
        "inbox/text",
        {"text": "buy stamps", "idempotency_key": "app-text-1"},
    ),
    (lambda c: c.create_task({"title": "Call the bank"}), "POST", "tasks", {"title": "Call the bank"}),
    (lambda c: c.task_action(5, "complete"), "POST", "tasks/5/complete", None),
    (lambda c: c.task_action(5, "reopen"), "POST", "tasks/5/reopen", None),
    (lambda c: c.task_action(5, "focus"), "PUT", "tasks/5/focus", None),
    (lambda c: c.task_action(5, "unfocus"), "DELETE", "tasks/5/focus", None),
    (lambda c: c.task_reschedule(5, None), "PUT", "tasks/5/due", {"due_date": None}),
    (lambda c: c.tasks_completed(2), "GET", "tasks/completed?page=2", None),
    (lambda c: c.rest_day("2026-11-14", True, "sick"), "PUT", "days/2026-11-14/rest", {"reason": "sick"}),
    (lambda c: c.rest_day("2026-11-14", False), "DELETE", "days/2026-11-14/rest", None),
    (lambda c: c.travel(), "GET", "travel", None),
    (lambda c: c.travel_set(["a"]), "PUT", "travel", {"habit_ids": ["a"]}),
    (
        lambda c: c.travel_set([], "2026-12-18"),
        "PUT",
        "travel",
        {"habit_ids": [], "start_day": "2026-12-18"},
    ),
    (lambda c: c.travel_clear(), "DELETE", "travel", None),
    (lambda c: c.gym(), "GET", "gym", None),
    (lambda c: c.gym_exercises(), "GET", "gym/exercises", None),
    (
        lambda c: c.gym_exercises(q="bench press", area="chest"),
        "GET",
        "gym/exercises?q=bench+press&area=chest",
        None,
    ),
    (
        lambda c: c.gym_exercise_archive(ITEM, True),
        "POST",
        f"gym/exercises/{ITEM}/archive",
        {"archived": True},
    ),
    (lambda c: c.gym_workout(WORKOUT), "GET", f"gym/workouts/{WORKOUT}", None),
    (lambda c: c.gym_workout_update(WORKOUT, {"finish": True}), "PATCH", f"gym/workouts/{WORKOUT}", None),
    (lambda c: c.gym_workout_delete(WORKOUT), "DELETE", f"gym/workouts/{WORKOUT}", None),
    (lambda c: c.gym_set_add(WORKOUT, {"reps": 5}), "POST", f"gym/workouts/{WORKOUT}/sets", {"reps": 5}),
    (lambda c: c.gym_set_update(ITEM, {"reps": 6}), "PATCH", f"gym/sets/{ITEM}", {"reps": 6}),
    (lambda c: c.gym_set_delete(ITEM), "DELETE", f"gym/sets/{ITEM}", None),
    (
        lambda c: c.gym_history(start="2026-11-01", limit=20),
        "GET",
        "gym/workouts?from=2026-11-01&limit=20",
        None,
    ),
    (lambda c: c.gym_set_log(), "GET", "gym/set-log", None),
    (lambda c: c.gym_reports(weeks=8), "GET", "gym/reports?weeks=8", None),
    (lambda c: c.deep_work(day="2026-11-19"), "GET", "deep-work?day=2026-11-19", None),
    (
        lambda c: c.deep_work_range(start="2026-10-01", end="2026-11-25"),
        "GET",
        "deep-work/range?start=2026-10-01&end=2026-11-25",
        None,
    ),
    (lambda c: c.deep_work_start(intention=None, source="app"), "POST", "deep-work/start", {"source": "app"}),
    (
        lambda c: c.deep_work_start(intention="A", source="app", items=[{"text": "A"}]),
        "POST",
        "deep-work/start",
        {"source": "app", "intention": "A", "items": [{"text": "A"}]},
    ),
    (
        lambda c: c.deep_work_items(ITEM, [{"text": "A", "done": True}]),
        "PUT",
        f"deep-work/sessions/{ITEM}/items",
        {"items": [{"text": "A", "done": True}]},
    ),
    (lambda c: c.deep_work_delete(ITEM), "DELETE", f"deep-work/sessions/{ITEM}", None),
    (lambda c: c.finance(), "GET", "finance", None),
    (lambda c: c.finance(refresh=True), "GET", "finance?refresh=true", None),
    (
        lambda c: c.finance_analytics(refresh=True),
        "GET",
        "finance/analytics?months=6&refresh=true",
        None,
    ),
    (lambda c: c.finance_analytics(months=4), "GET", "finance/analytics?months=4", None),
    (
        lambda c: c.capture_voice({"content_type": "audio/webm", "audio_base64": "dGVzdA=="}),
        "POST",
        "inbox/audio",
        {"content_type": "audio/webm", "audio_base64": "dGVzdA=="},
    ),
    (
        lambda c: c.gym_day_types_save([{"name": "Push", "focus": []}]),
        "PUT",
        "gym/day-types",
        {"day_types": [{"name": "Push", "focus": []}]},
    ),
    (
        lambda c: c.gym_exercises(include_archived=True),
        "GET",
        "gym/exercises?include_archived=true",
        None,
    ),
    (lambda c: c.gym_exercise_save({"name": "Y raise"}), "POST", "gym/exercises", {"name": "Y raise"}),
    (
        lambda c: c.gym_workout_start({"day_type_id": None, "idempotency_key": "start-1"}),
        "POST",
        "gym/workouts",
        {"day_type_id": None, "idempotency_key": "start-1"},
    ),
    (
        lambda c: c.gym_set_log(start="2026-09-01", end="2026-12-04"),
        "GET",
        "gym/set-log?from=2026-09-01&to=2026-12-04",
        None,
    ),
    (
        lambda c: c.gym_heatmap(start="2026-11-09", end="2026-11-22"),
        "GET",
        "gym/heatmap?from=2026-11-09&to=2026-11-22",
        None,
    ),
    (lambda c: c.deep_work(), "GET", "deep-work", None),
    (lambda c: c.deep_work_range(), "GET", "deep-work/range", None),
    (lambda c: c.deep_work_stop(source="knob"), "POST", "deep-work/stop", None),
    (
        lambda c: c.deep_work_reflect(ITEM, {"focus_rating": 4}),
        "POST",
        f"deep-work/sessions/{ITEM}/reflection",
        {"focus_rating": 4},
    ),
    (
        lambda c: c.deep_work_log({"started_at": EIGHT_AM}),
        "POST",
        "deep-work/sessions",
        {"started_at": EIGHT_AM},
    ),
    (
        lambda c: c.deep_work_update(ITEM, {"intention": "Study"}),
        "PATCH",
        f"deep-work/sessions/{ITEM}",
        {"intention": "Study"},
    ),
    (lambda c: c.deep_work_tasks_retry(ITEM), "POST", f"deep-work/sessions/{ITEM}/tasks/retry", None),
    (lambda c: c.deep_work_suggestions(), "GET", "deep-work/suggestions", None),
    (lambda c: c.food_week(day="2026-12-07"), "GET", "food/week?day=2026-12-07", None),
]


@pytest.mark.parametrize(
    ("call", "method", "path", "body"), REQUESTS, ids=[f"{m} {p}" for _, m, p, _ in REQUESTS]
)
async def test_request(call, method, path, body):
    client, session = connect()
    await call(client)
    sent_method, url, options = session.requests[-1]
    assert (sent_method, url) == (method, f"{API}/{path}")
    assert options["headers"]["Authorization"] == "Bearer secret-value"
    if body is not None:
        assert options["json"] == body


async def test_a_check_off_carries_its_idempotency_key():
    client, session = connect()
    await client.act(HABIT, OCCURRENCE, "minimum", idempotency_key="test-action-123")
    method, url, options = session.requests[-1]
    assert (method, url) == ("POST", f"{API}/habits/{HABIT}/complete")
    assert options["headers"]["Idempotency-Key"] == "test-action-123"
    assert options["json"] == {
        "occurrence_id": OCCURRENCE,
        "source": "home_assistant",
        "completion": "minimum",
    }


async def test_a_backdated_check_off_is_not_reported_as_live():
    """Its source is the dashboard: only a live press may count for getting up on time."""
    client, session = connect()
    await client.act(HABIT, OCCURRENCE, "complete", idempotency_key="k", occurred_at=EIGHT_AM)
    assert session.requests[-1][2]["json"] == {
        "occurrence_id": OCCURRENCE,
        "source": "dashboard",
        "occurred_at": EIGHT_AM,
        "completion": "full",
    }


async def test_a_snooze_cannot_be_backdated():
    client, session = connect()
    with pytest.raises(SolHabitsApiError) as error:
        await client.act(HABIT, OCCURRENCE, "snooze", idempotency_key="k", occurred_at=EIGHT_AM)
    assert error.value.status == 400
    assert session.requests == []


async def test_undo_is_a_correction():
    client, session = connect()
    await client.correct_occurrence(OCCURRENCE, "pending", "Undone", idempotency_key="undo-1")
    method, url, options = session.requests[-1]
    assert (method, url) == ("POST", f"{API}/occurrences/{OCCURRENCE}/correct")
    assert options["json"] == {"status": "pending", "reason": "Undone", "source": "dashboard"}


async def test_deleting_a_habit_names_it_twice():
    client, session = connect({"habits/": (204,)})
    await client.delete_habit(HABIT)
    method, _, options = session.requests[-1]
    assert method == "DELETE"
    assert options["headers"]["X-Confirm-Delete"] == HABIT


@pytest.mark.parametrize(
    ("action", "options", "path", "body"),
    [
        (
            "done",
            {"source": "home_assistant", "step_id": STEP, "occurred_at": EIGHT_AM},
            f"steps/{STEP}/done",
            {"source": "home_assistant", "completion": "full", "occurred_at": EIGHT_AM},
        ),
        ("skip", {"source": "button", "step_id": STEP}, f"steps/{STEP}/skip", {"source": "button"}),
        (
            "start",
            {"source": "home_assistant", "started_by": "alarm"},
            "start",
            {"source": "home_assistant", "started_by": "alarm"},
        ),
    ],
)
async def test_routine_actions(action, options, path, body):
    client, session = connect()
    await client.routine_action(ROUTINE, action, idempotency_key="routine-key-1", **options)
    _, url, sent = session.requests[-1]
    assert url == f"{API}/routines/{ROUTINE}/{path}"
    assert sent["json"] == body
    assert sent["headers"]["Idempotency-Key"] == "routine-key-1"


async def test_finishing_a_routine_can_leave_steps_open():
    client, session = connect()
    await client.routine_action(ROUTINE, "complete", source="dashboard", except_step_ids=[STEP])
    _, url, options = session.requests[-1]
    assert url == f"{API}/routines/{ROUTINE}/complete"
    assert options["json"]["except_step_ids"] == [STEP]


async def test_marking_a_step_needs_the_step():
    client, session = connect()
    with pytest.raises(SolHabitsApiError) as error:
        await client.routine_action(ROUTINE, "done", source="dashboard")
    assert error.value.status == 400
    assert session.requests == []


async def test_an_api_error_keeps_its_status_reason_and_body():
    body = {"detail": "a workout is already in progress", "active_workout_id": WORKOUT}
    client, _ = connect({"gym/workouts": (409, body)})
    with pytest.raises(SolHabitsApiError) as error:
        await client.gym_workout_start({"day_type_id": None, "idempotency_key": "start-1"})
    assert (error.value.status, error.value.detail) == (409, body["detail"])
    assert error.value.body["active_workout_id"] == WORKOUT


async def test_a_validation_error_names_the_field():
    body = {"detail": [{"loc": ["body", "name"], "msg": "too short"}]}
    client, _ = connect({"habits": (422, body)})
    with pytest.raises(SolHabitsApiError) as error:
        await client.create_habit({"name": ""})
    assert error.value.detail == "name: too short"


async def test_an_unreachable_api_is_a_503_without_the_token():
    client, _ = connect({"habits": TimeoutError("secret-value")})
    with pytest.raises(SolHabitsApiError) as error:
        await client.create_habit({"name": "Read"})
    assert error.value.status == 503
    assert "secret-value" not in str(error.value)


DAY = {"habits": [], "day": "2026-10-24", "current_day": "2026-10-25", "is_current": False}


@pytest.mark.parametrize("food", [(404, {"detail": "Not Found"}), (200, {"totals": {"calories": 410}})])
@pytest.mark.parametrize("gym", [(404, {}), (500, {}), TimeoutError(), (200, {"week": {"workouts": 1}})])
async def test_the_dashboard_survives_a_missing_optional_part(food, gym):
    client, _ = connect(
        {
            "/batch": (404, {"detail": "Not Found"}),
            "/food/day": food,
            "/gym/summary": gym,
            "/habits/day": (200, DAY),
            "/routines/day": (200, {"routines": []}),
        }
    )
    dashboard = await client.dashboard(day="2026-10-24")
    assert dashboard["habit_day"]["day"] == "2026-10-24"
    assert dashboard["nutrition"] == (food[1] if food[0] == 200 else None)
    assert dashboard["gym"] == (gym[1] if isinstance(gym, tuple) and gym[0] == 200 else None)


async def test_the_inbox_opens_on_the_current_habit_day():
    client, session = connect(
        {
            "/habits/day": (200, DAY),
            "/inbox/days": (200, [{"day": "2026-10-25", "count": 2}]),
            "/inbox?": (200, [{"id": "a"}, {"id": "b"}]),
        }
    )
    result = await client.inbox_day()
    assert result["day"] == "2026-10-25"
    assert [entry["id"] for entry in result["entries"]] == ["a", "b"]
    assert f"{API}/inbox?day=2026-10-25&limit=200" in session.urls


@pytest.mark.parametrize("has_day_list", [True, False])
async def test_the_inbox_day_list_is_optional(has_day_list):
    days = [{"day": "2026-11-16", "count": 2, "needs_review": 0}]
    client, session = connect(
        {
            "/inbox/days": (200, days) if has_day_list else (404, {"detail": "Not Found"}),
            "/inbox?": (200, [{"id": "a"}]),
        }
    )
    result = await client.inbox_day("2026-11-15")
    assert result["day"] == "2026-11-15"
    assert result["days"] == (days if has_day_list else None)
    assert not any("/habits/day" in url for url in session.urls)


async def test_the_inbox_works_with_an_older_api():
    """It refuses the day read, so the newest 100 entries are filtered here, oldest first."""
    client, _ = connect(
        {
            "/inbox/days": (404, {"detail": "Not Found"}),
            "/inbox?day=": (422, {"detail": [{"loc": ["query", "limit"], "msg": "too big"}]}),
            "/inbox?limit=100": (
                200,
                [
                    {"id": "late", "habit_day": "2026-11-15", "captured_at": "2026-11-15T20:00:00Z"},
                    {"id": "other", "habit_day": "2026-11-14", "captured_at": "2026-11-14T20:00:00Z"},
                    {"id": "early", "habit_day": "2026-11-15", "captured_at": "2026-11-15T08:00:00Z"},
                ],
            ),
            "/habits/day": (200, {"habits": []}),
        }
    )
    result = await client.inbox_day("2026-11-15")
    assert [entry["id"] for entry in result["entries"]] == ["early", "late"]
    with pytest.raises(SolHabitsApiError) as error:
        await client.inbox_day()  # that API does not say which day is current either
    assert error.value.status == 502
