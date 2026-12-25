#!/bin/sh

set -eu

repo_root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
component="$repo_root/homeassistant/custom_components/sol_habits"
cache_dir="$(mktemp -d)"
trap 'rm -rf "$cache_dir"' EXIT HUP INT TERM
export PYTHONPYCACHEPREFIX="$cache_dir"

python3 -m py_compile \
    "$component/__init__.py" \
    "$component/api_client.py" \
    "$component/binary_sensor.py" \
    "$component/const.py" \
    "$component/sensor.py" \
    "$component/websocket.py"

ruby -e 'require "yaml"; ARGV.each { |path| abort("invalid YAML: #{path}") unless YAML.parse_file(path) }' \
    "$repo_root/homeassistant/configuration/sol-habits.yaml" \
    "$repo_root/tests/fixtures/sol-habits-ha/configuration.yaml"

python3 -m json.tool "$component/manifest.json" >/dev/null
python3 -m json.tool "$component/translations/en.json" >/dev/null
ruby -e 'require "yaml"; abort("invalid services.yaml") unless YAML.parse_file(ARGV[0])' "$component/services.yaml"

python3 - "$component/api_client.py" <<'PY'
import asyncio
import importlib.util
import sys
import types


class ClientError(Exception):
    pass


class ClientTimeout:
    def __init__(self, *, total):
        self.total = total


aiohttp = types.ModuleType("aiohttp")
aiohttp.ClientError = ClientError
aiohttp.ClientResponse = object
aiohttp.ClientSession = object
aiohttp.ClientTimeout = ClientTimeout
sys.modules["aiohttp"] = aiohttp

spec = importlib.util.spec_from_file_location("sol_habits_api_client", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FakeResponse:
    def __init__(self, status=200, body=None):
        self.status = status
        self.body = {} if body is None else body

    async def json(self, content_type=None):
        return self.body

    async def text(self):
        return str(self.body)


class FakeContext:
    def __init__(self, response):
        self.response = response

    async def __aenter__(self):
        return self.response

    async def __aexit__(self, *_):
        return False


class FakeSession:
    def __init__(self):
        self.calls = []
        self.next_response = FakeResponse()

    def request(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        response = self.next_response
        self.next_response = FakeResponse()
        return FakeContext(response)


async def main():
    session = FakeSession()
    client = module.SolHabitsClient(session, "http://127.0.0.1:3005/api/v1/", "secret-value")
    habit_id = "11111111-1111-4111-8111-111111111111"
    occurrence_id = "22222222-2222-4222-8222-222222222222"

    await client.act(
        habit_id,
        occurrence_id,
        "minimum",
        idempotency_key="test-action-123",
    )
    method, url, options = session.calls[-1]
    assert method == "POST"
    assert url == f"http://127.0.0.1:3005/api/v1/habits/{habit_id}/complete"
    assert options["json"] == {
        "occurrence_id": occurrence_id,
        "source": "home_assistant",
        "completion": "minimum",
    }
    assert options["headers"]["Authorization"] == "Bearer secret-value"
    assert options["headers"]["Idempotency-Key"] == "test-action-123"

    # "Done earlier…": the time is passed on and the source is dashboard, never home_assistant,
    # so a backdated check-off is never taken for a live one (the Getting up grade).
    await client.act(
        habit_id,
        occurrence_id,
        "complete",
        idempotency_key="test-action-456",
        occurred_at="2026-12-10T08:00:00-05:00",
    )
    _, url, options = session.calls[-1]
    assert url.endswith(f"habits/{habit_id}/complete")
    assert options["json"] == {
        "occurrence_id": occurrence_id,
        "source": "dashboard",
        "occurred_at": "2026-12-10T08:00:00-05:00",
        "completion": "full",
    }
    calls = len(session.calls)
    try:
        await client.act(habit_id, occurrence_id, "snooze", idempotency_key="test-action-789",
                         occurred_at="2026-12-10T08:00:00-05:00")
    except module.SolHabitsApiError as error:
        assert error.status == 400
    else:
        raise AssertionError("a snooze must not take a time")
    assert len(session.calls) == calls

    session.next_response = FakeResponse(status=204)
    await client.delete_habit(habit_id)
    method, _, options = session.calls[-1]
    assert method == "DELETE"
    assert options["headers"]["X-Confirm-Delete"] == habit_id

    session.next_response = FakeResponse(status=422, body={"detail": "invalid habit"})
    try:
        await client.create_habit({"name": ""})
    except module.SolHabitsApiError as error:
        assert error.status == 422
        assert error.detail == "invalid habit"
    else:
        raise AssertionError("API errors must reach the authenticated dashboard safely")

    await client.capture_voice({"content_type": "audio/webm", "audio_base64": "dGVzdA=="})
    method, url, options = session.calls[-1]
    assert method == "POST"
    assert url == "http://127.0.0.1:3005/api/v1/inbox/audio"
    assert options["json"]["audio_base64"] == "dGVzdA=="

    await client.capture_text({"text": "buy stamps friday", "idempotency_key": "app-text-12345678"})
    method, url, options = session.calls[-1]
    assert (method, url) == ("POST", "http://127.0.0.1:3005/api/v1/inbox/text")
    assert options["json"] == {"text": "buy stamps friday", "idempotency_key": "app-text-12345678"}

    # The chat's day view: one day oldest first plus the day list; the day list is optional.
    class InboxDaySession(FakeSession):
        def __init__(self, days_status):
            super().__init__()
            self.days_status = days_status

        def request(self, method, url, **kwargs):
            self.calls.append((method, url, kwargs))
            if "/inbox/days" in url:
                body = [{"day": "2026-11-16", "count": 2, "needs_review": 0}] if self.days_status == 200 else {"detail": "Not Found"}
                return FakeContext(FakeResponse(status=self.days_status, body=body))
            if "/habits/day" in url:
                return FakeContext(FakeResponse(body={"habits": [], "day": "2026-11-16", "current_day": "2026-11-16", "is_current": True}))
            if "/inbox?" in url:
                return FakeContext(FakeResponse(body=[{"id": "a"}, {"id": "b"}]))
            return FakeContext(FakeResponse())

    for days_status in (200, 404):
        day_session = InboxDaySession(days_status)
        day_client = module.SolHabitsClient(day_session, "http://127.0.0.1:3005/api/v1/", "secret-value")
        result = await day_client.inbox_day("2026-11-15")
        urls = [url for _, url, _ in day_session.calls]
        assert "http://127.0.0.1:3005/api/v1/inbox?day=2026-11-15&limit=200" in urls
        assert "http://127.0.0.1:3005/api/v1/inbox/days?limit=60" in urls
        assert not any("/habits/day" in url for url in urls)
        assert result["day"] == "2026-11-15"
        assert [e["id"] for e in result["entries"]] == ["a", "b"]
        assert result["days"] == ([{"day": "2026-11-16", "count": 2, "needs_review": 0}] if days_status == 200 else None)
        # Without a day: the Habit API's current habit day.
        result = await day_client.inbox_day()
        assert result["day"] == "2026-11-16"
        assert "http://127.0.0.1:3005/api/v1/inbox?day=2026-11-16&limit=200" in [url for _, url, _ in day_session.calls]

    # An older Habit API rejects the day read (limit over 100): its newest 100 are filtered by day.
    class OldApiSession(FakeSession):
        def request(self, method, url, **kwargs):
            self.calls.append((method, url, kwargs))
            if "/inbox/days" in url:
                return FakeContext(FakeResponse(status=404, body={"detail": "Not Found"}))
            if "/inbox?day=" in url:
                return FakeContext(FakeResponse(status=422, body={"detail": [{"loc": ["query", "limit"], "msg": "too big"}]}))
            if "/inbox?limit=100" in url:
                return FakeContext(FakeResponse(body=[
                    {"id": "late", "habit_day": "2026-11-15", "captured_at": "2026-11-15T20:00:00Z"},
                    {"id": "other", "habit_day": "2026-11-14", "captured_at": "2026-11-14T20:00:00Z"},
                    {"id": "early", "habit_day": "2026-11-15", "captured_at": "2026-11-15T08:00:00Z"},
                ]))
            if "/habits/day" in url:
                return FakeContext(FakeResponse(body={"habits": []}))
            return FakeContext(FakeResponse())

    old_client = module.SolHabitsClient(OldApiSession(), "http://127.0.0.1:3005/api/v1/", "secret-value")
    result = await old_client.inbox_day("2026-11-15")
    assert [e["id"] for e in result["entries"]] == ["early", "late"]
    assert result["days"] is None
    # A habits/day reply without current_day is a safe API error, not a KeyError.
    try:
        await old_client.inbox_day()
    except module.SolHabitsApiError as error:
        assert error.status == 502
    else:
        raise AssertionError("a missing current_day must be reported as an API error")

    routine_id = "33333333-3333-4333-8333-333333333333"
    step_id = "44444444-4444-4444-8444-444444444444"

    # Undo through a correction, history, and routine editing.
    await client.correct_occurrence(occurrence_id, "pending", "Undone in the Sol app", idempotency_key="app-undo-1234")
    method, url, options = session.calls[-1]
    assert method == "POST"
    assert url == f"http://127.0.0.1:3005/api/v1/occurrences/{occurrence_id}/correct"
    assert options["json"] == {"status": "pending", "reason": "Undone in the Sol app", "source": "dashboard"}
    assert options["headers"]["Idempotency-Key"] == "app-undo-1234"

    await client.habit_history(habit_id, limit=60)
    method, url, _ = session.calls[-1]
    assert (method, url) == ("GET", f"http://127.0.0.1:3005/api/v1/habits/{habit_id}/history?limit=60")

    await client.routines(include_inactive=True)
    assert session.calls[-1][:2] == ("GET", "http://127.0.0.1:3005/api/v1/routines?include_inactive=true")
    await client.routines()
    assert session.calls[-1][:2] == ("GET", "http://127.0.0.1:3005/api/v1/routines")

    await client.update_routine("33333333-3333-4333-8333-333333333333", {"active": False})
    method, url, options = session.calls[-1]
    assert (method, url, options["json"]) == ("PATCH", "http://127.0.0.1:3005/api/v1/routines/33333333-3333-4333-8333-333333333333", {"active": False})

    await client.replace_routine_steps("33333333-3333-4333-8333-333333333333", [{"name": "Stretch"}])
    method, url, options = session.calls[-1]
    assert (method, url, options["json"]) == ("PUT", "http://127.0.0.1:3005/api/v1/routines/33333333-3333-4333-8333-333333333333/steps", {"steps": [{"name": "Stretch"}]})

    await client.create_routine({"name": "Evening", "steps": [{"name": "Tidy"}]})
    assert session.calls[-1][:2] == ("POST", "http://127.0.0.1:3005/api/v1/routines")
    await client.routine_action(
        routine_id, "done", source="dashboard", idempotency_key="routine-key-1", step_id=step_id
    )
    method, url, options = session.calls[-1]
    assert url == f"http://127.0.0.1:3005/api/v1/routines/{routine_id}/steps/{step_id}/done"
    assert options["json"] == {"source": "dashboard", "completion": "full"}
    assert options["headers"]["Idempotency-Key"] == "routine-key-1"

    # A step marked with a real time (wake detection sends when the user actually got up).
    await client.routine_action(
        routine_id, "done", source="home_assistant", step_id=step_id,
        occurred_at="2026-12-10T07:12:00-05:00",
    )
    _, url, options = session.calls[-1]
    assert url == f"http://127.0.0.1:3005/api/v1/routines/{routine_id}/steps/{step_id}/done"
    assert options["json"] == {
        "source": "home_assistant", "completion": "full", "occurred_at": "2026-12-10T07:12:00-05:00"
    }

    await client.routine_action(
        routine_id, "skip", source="button", idempotency_key="routine-skip-1", step_id=step_id
    )
    _, url, options = session.calls[-1]
    assert url == f"http://127.0.0.1:3005/api/v1/routines/{routine_id}/steps/{step_id}/skip"
    assert options["json"] == {"source": "button"}

    await client.routine_day()
    assert session.calls[-1][:2] == ("GET", "http://127.0.0.1:3005/api/v1/routines/day")

    await client.routine_action(
        routine_id, "complete", source="dashboard", except_step_ids=[step_id]
    )
    _, url, options = session.calls[-1]
    assert url.endswith(f"/routines/{routine_id}/complete")
    assert options["json"]["except_step_ids"] == [step_id]

    await client.routine_action(routine_id, "start", source="home_assistant", started_by="alarm")
    _, url, options = session.calls[-1]
    assert url.endswith(f"/routines/{routine_id}/start")
    assert options["json"] == {"source": "home_assistant", "started_by": "alarm"}

    try:
        await client.routine_action(routine_id, "done", source="dashboard")
    except module.SolHabitsApiError as error:
        assert error.status == 400
    else:
        raise AssertionError("Marking a step requires a step id")

    await client.set_wake_override("2026-10-22", None)
    method, url, options = session.calls[-1]
    assert (method, url) == ("PUT", "http://127.0.0.1:3005/api/v1/wake/overrides/2026-10-22")
    assert options["json"] == {"wake_time": None, "note": None}

    session.next_response = FakeResponse(status=204)
    await client.clear_wake_override("2026-10-22")
    assert session.calls[-1][0] == "DELETE"

    # Sol Gym: each call maps to one /gym route; queries are encoded and empty ones dropped.
    workout_id = "55555555-5555-4555-8555-555555555555"
    set_id = "66666666-6666-4666-8666-666666666666"
    api = "http://127.0.0.1:3005/api/v1"
    await client.gym()
    assert session.calls[-1][:2] == ("GET", f"{api}/gym")
    await client.gym_day_types_save([{"name": "Push", "focus": []}])
    method, url, options = session.calls[-1]
    assert (method, url, options["json"]) == ("PUT", f"{api}/gym/day-types", {"day_types": [{"name": "Push", "focus": []}]})
    await client.gym_exercises(q="bench press", area="chest")
    assert session.calls[-1][:2] == ("GET", f"{api}/gym/exercises?q=bench+press&area=chest")
    await client.gym_exercises()
    assert session.calls[-1][1] == f"{api}/gym/exercises"
    await client.gym_exercises(include_archived=True)
    assert session.calls[-1][1] == f"{api}/gym/exercises?include_archived=true"
    await client.gym_exercise_archive(set_id, True)
    method, url, options = session.calls[-1]
    assert (method, url, options["json"]) == ("POST", f"{api}/gym/exercises/{set_id}/archive", {"archived": True})
    await client.gym_exercise_save({"name": "Y raise", "primary": ["side_delts"]})
    assert session.calls[-1][:2] == ("POST", f"{api}/gym/exercises")
    await client.gym_workout_start({"day_type_id": None, "idempotency_key": "gym-start-1234"})
    method, url, options = session.calls[-1]
    assert (method, url) == ("POST", f"{api}/gym/workouts")
    assert options["json"] == {"day_type_id": None, "idempotency_key": "gym-start-1234"}
    await client.gym_workout(workout_id)
    assert session.calls[-1][:2] == ("GET", f"{api}/gym/workouts/{workout_id}")
    await client.gym_workout_update(workout_id, {"finish": True})
    assert session.calls[-1][:2] == ("PATCH", f"{api}/gym/workouts/{workout_id}")
    session.next_response = FakeResponse(status=204)
    await client.gym_workout_delete(workout_id)
    assert session.calls[-1][:2] == ("DELETE", f"{api}/gym/workouts/{workout_id}")
    await client.gym_set_add(workout_id, {"exercise_id": set_id, "weight": 185, "reps": 5, "idempotency_key": "gym-set-1234"})
    method, url, options = session.calls[-1]
    assert (method, url) == ("POST", f"{api}/gym/workouts/{workout_id}/sets")
    assert options["json"]["idempotency_key"] == "gym-set-1234"
    await client.gym_set_update(set_id, {"reps": 6})
    assert session.calls[-1][:2] == ("PATCH", f"{api}/gym/sets/{set_id}")
    await client.gym_set_delete(set_id)
    assert session.calls[-1][:2] == ("DELETE", f"{api}/gym/sets/{set_id}")
    await client.gym_history(start="2026-11-01", limit=20)
    assert session.calls[-1][1] == f"{api}/gym/workouts?from=2026-11-01&limit=20"
    await client.gym_set_log()
    assert session.calls[-1][:2] == ("GET", f"{api}/gym/set-log")
    await client.gym_set_log(start="2026-09-01", end="2026-12-04")
    assert session.calls[-1][1] == f"{api}/gym/set-log?from=2026-09-01&to=2026-12-04"
    await client.gym_heatmap(start="2026-11-09", end="2026-11-22")
    assert session.calls[-1][1] == f"{api}/gym/heatmap?from=2026-11-09&to=2026-11-22"
    await client.gym_reports(weeks=8)
    assert session.calls[-1][1] == f"{api}/gym/reports?weeks=8"
    # Deep work.
    await client.deep_work()
    assert session.calls[-1][:2] == ("GET", f"{api}/deep-work")
    await client.deep_work(day="2026-11-19")
    assert session.calls[-1][1] == f"{api}/deep-work?day=2026-11-19"
    await client.deep_work_range()
    assert session.calls[-1][:2] == ("GET", f"{api}/deep-work/range")
    await client.deep_work_range(start="2026-10-01", end="2026-11-25")
    assert session.calls[-1][1] == f"{api}/deep-work/range?start=2026-10-01&end=2026-11-25"
    await client.deep_work_start(intention="Write", source="knob")
    method, url, options = session.calls[-1]
    assert (method, url, options["json"]) == ("POST", f"{api}/deep-work/start", {"source": "knob", "intention": "Write"})
    await client.deep_work_start(intention=None, source="app")
    assert session.calls[-1][2]["json"] == {"source": "app"}
    await client.deep_work_start(intention="A, B", source="app", items=[{"text": "A"}, {"text": "B"}])
    assert session.calls[-1][2]["json"] == {"source": "app", "intention": "A, B", "items": [{"text": "A"}, {"text": "B"}]}
    await client.deep_work_stop(source="knob")
    assert session.calls[-1][:2] == ("POST", f"{api}/deep-work/stop")
    await client.deep_work_reflect(set_id, {"focus_rating": 4, "productivity_rating": 4, "intention_met": "yes"})
    assert session.calls[-1][:2] == ("POST", f"{api}/deep-work/sessions/{set_id}/reflection")
    await client.deep_work_log({"started_at": "2026-11-19T14:00:00Z", "ended_at": "2026-11-19T15:00:00Z"})
    assert session.calls[-1][:2] == ("POST", f"{api}/deep-work/sessions")
    await client.deep_work_update(set_id, {"intention": "Study"})
    assert session.calls[-1][:2] == ("PATCH", f"{api}/deep-work/sessions/{set_id}")
    await client.deep_work_items(set_id, [{"text": "A", "done": True}])
    method, url, options = session.calls[-1]
    assert (method, url, options["json"]) == ("PUT", f"{api}/deep-work/sessions/{set_id}/items", {"items": [{"text": "A", "done": True}]})
    await client.deep_work_tasks_retry(set_id)
    assert session.calls[-1][:2] == ("POST", f"{api}/deep-work/sessions/{set_id}/tasks/retry")
    await client.deep_work_suggestions()
    assert session.calls[-1][:2] == ("GET", f"{api}/deep-work/suggestions")
    session.next_response = FakeResponse(status=204)
    await client.deep_work_delete(set_id)
    assert session.calls[-1][:2] == ("DELETE", f"{api}/deep-work/sessions/{set_id}")
    # Finance: read-only; a refresh asks the API to skip its five-minute cache.
    await client.finance()
    assert session.calls[-1][:2] == ("GET", f"{api}/finance")
    await client.finance(refresh=True)
    assert session.calls[-1][:2] == ("GET", f"{api}/finance?refresh=true")
    await client.food_week(day="2026-12-07")
    assert session.calls[-1][:2] == ("GET", f"{api}/food/week?day=2026-12-07")
    await client.finance_analytics(months=4)
    assert session.calls[-1][:2] == ("GET", f"{api}/finance/analytics?months=4")
    await client.finance_analytics(refresh=True)
    assert session.calls[-1][:2] == ("GET", f"{api}/finance/analytics?months=6&refresh=true")
    # A 409 on start keeps the response body, so the integration can name the active workout.
    session.next_response = FakeResponse(status=409, body={"detail": "a workout is already in progress", "active_workout_id": workout_id})
    try:
        await client.gym_workout_start({"day_type_id": None, "idempotency_key": "gym-start-5678"})
    except module.SolHabitsApiError as error:
        assert error.status == 409 and error.body["active_workout_id"] == workout_id
    else:
        raise AssertionError("a workout already in progress must be reported")

    # Food totals are optional: a Habit API without them, or a failed read, leaves the rest intact.
    class DashboardSession(FakeSession):
        def __init__(self, food_status):
            super().__init__()
            self.food_status = food_status

        def request(self, method, url, **kwargs):
            self.calls.append((method, url, kwargs))
            if "/food/day" in url:
                body = {"available": True, "totals": {"calories": 410}} if self.food_status == 200 else {"detail": "Not Found"}
                return FakeContext(FakeResponse(status=self.food_status, body=body))
            if "/habits/day" in url:
                return FakeContext(FakeResponse(body={"habits": [], "day": "2026-10-24", "current_day": "2026-10-25", "is_current": False}))
            if "/routines/day" in url:
                return FakeContext(FakeResponse(body={"routines": []}))
            return FakeContext(FakeResponse())

    for status, expected in ((404, None), (200, 410)):
        session = DashboardSession(status)
        dashboard = await module.SolHabitsClient(session, "http://127.0.0.1:3005/api/v1/", "secret-value").dashboard(day="2026-10-24")
        assert dashboard["habit_day"]["day"] == "2026-10-24"
        assert ((dashboard["nutrition"] or {}).get("totals") or {}).get("calories") == expected
        assert any(url.endswith("/food/day?day=2026-10-24") for _, url, _ in session.calls)

    # Food totals are optional: a Habit API without them, or a failed read, leaves the rest intact.
    class DashboardSession(FakeSession):
        def __init__(self, food_status):
            super().__init__()
            self.food_status = food_status

        def request(self, method, url, **kwargs):
            self.calls.append((method, url, kwargs))
            if "/food/day" in url:
                body = {"available": True, "totals": {"calories": 410}}
                return FakeContext(FakeResponse(status=self.food_status, body=body if self.food_status == 200 else {"detail": "Not Found"}))
            if "/habits/day" in url:
                return FakeContext(FakeResponse(body={"habits": [], "day": "2026-10-25", "current_day": "2026-10-25", "is_current": True}))
            if "/routines/day" in url:
                return FakeContext(FakeResponse(body={"routines": []}))
            return FakeContext(FakeResponse())

    for status, expected in ((404, None), (200, 410)):
        session = DashboardSession(status)
        dashboard = await module.SolHabitsClient(session, "http://127.0.0.1:3005/api/v1/", "secret-value").dashboard(day="2026-10-24")
        assert dashboard["habit_day"]["day"] == "2026-10-25"
        assert (dashboard["nutrition"] or {}).get("totals", {}).get("calories") == expected
        assert any(url.endswith("/food/day?day=2026-10-24") for _, url, _ in session.calls)

    # The gym summary is optional too: missing (404), failing (500) or slow (timeout) gives null.
    class GymDashboardSession(DashboardSession):
        def __init__(self, gym_outcome):
            super().__init__(200)
            self.gym_outcome = gym_outcome

        def request(self, method, url, **kwargs):
            if url.endswith("/gym/summary"):
                self.calls.append((method, url, kwargs))
                if self.gym_outcome == "timeout":
                    raise TimeoutError()
                if self.gym_outcome == 200:
                    return FakeContext(FakeResponse(body={"active": None, "next_day_type": None, "week": {"workouts": 1, "sets": 12, "minutes": 50}, "last": None}))
                return FakeContext(FakeResponse(status=self.gym_outcome, body={"detail": "no"}))
            return super().request(method, url, **kwargs)

    for outcome in (404, 500, "timeout", 200):
        session = GymDashboardSession(outcome)
        dashboard = await module.SolHabitsClient(session, "http://127.0.0.1:3005/api/v1/", "secret-value").dashboard(day="2026-10-24")
        assert any(url.endswith("/gym/summary") for _, url, _ in session.calls)
        assert dashboard["habit_day"]["day"] == "2026-10-25"
        if outcome == 200:
            assert dashboard["gym"]["week"] == {"workouts": 1, "sets": 12, "minutes": 50}
        else:
            assert dashboard["gym"] is None, outcome


async def task_routes():
    session = FakeSession()
    client = module.SolHabitsClient(session, "http://127.0.0.1:3005/api/v1/", "secret-value")
    expected = {
        "complete": ("POST", "tasks/5/complete"),
        "reopen": ("POST", "tasks/5/reopen"),
        "focus": ("PUT", "tasks/5/focus"),
        "unfocus": ("DELETE", "tasks/5/focus"),
    }
    for action, (method, path) in expected.items():
        session.next_response = FakeResponse(status=204 if "focus" in action else 200)
        await client.task_action(5, action)
        assert session.calls[-1][0] == method, action
        assert session.calls[-1][1] == f"http://127.0.0.1:3005/api/v1/{path}", action
    await client.create_task({"title": "Call the bank", "due_date": "2026-11-04"})
    method, url, options = session.calls[-1]
    assert (method, url) == ("POST", "http://127.0.0.1:3005/api/v1/tasks")
    assert options["json"] == {"title": "Call the bank", "due_date": "2026-11-04"}
    for due in ("2026-11-05", None):
        session.next_response = FakeResponse(status=200)
        await client.task_reschedule(5, due)
        method, url, options = session.calls[-1]
        assert (method, url) == ("PUT", "http://127.0.0.1:3005/api/v1/tasks/5/due")
        assert options["json"] == {"due_date": due}
    session.next_response = FakeResponse(status=200)
    await client.tasks_completed(2)
    assert session.calls[-1][:2] == ("GET", "http://127.0.0.1:3005/api/v1/tasks/completed?page=2")
    session.next_response = FakeResponse(status=200)
    await client.rest_day("2026-11-14", True, "sick")
    method, url, options = session.calls[-1]
    assert (method, url) == ("PUT", "http://127.0.0.1:3005/api/v1/days/2026-11-14/rest")
    assert options["json"] == {"reason": "sick"}
    session.next_response = FakeResponse(status=200)
    await client.rest_day("2026-11-14", False)
    assert session.calls[-1][:2] == ("DELETE", "http://127.0.0.1:3005/api/v1/days/2026-11-14/rest")
    # Travel mode.
    url = "http://127.0.0.1:3005/api/v1/travel"
    await client.travel()
    assert session.calls[-1][:2] == ("GET", url)
    await client.travel_set(["a"])
    assert session.calls[-1][:2] == ("PUT", url)
    assert session.calls[-1][2]["json"] == {"habit_ids": ["a"]}
    await client.travel_set([], "2026-12-18")
    assert session.calls[-1][2]["json"] == {"habit_ids": [], "start_day": "2026-12-18"}
    await client.travel_clear()
    assert session.calls[-1][:2] == ("DELETE", url)


asyncio.run(main())
asyncio.run(task_routes())
PY

grep -q 'api_token: !secret sol_habits_api_token' \
    "$repo_root/homeassistant/configuration/sol-habits.yaml"
# Every command the app uses is defined and registered.
for command in dashboard create update delete action capture_voice capture_text inbox_day \
    routine_action wake_schedule wake_override weekly_review month_grades voice_proposal \
    food_label voice_retry task_create task_action task_reschedule tasks_completed rest_day \
    correct habit_history routines routine_create routine_update routine_steps \
    gym gym_day_types_save gym_exercises gym_exercise_save gym_exercise_archive \
    gym_workout_start gym_workout gym_workout_update gym_workout_delete gym_set_add \
    gym_set_update gym_set_delete gym_history gym_set_log gym_heatmap gym_reports \
    deep_work deep_work_action deep_work_range deep_work_reflect deep_work_session \
    deep_work_items deep_work_tasks_retry deep_work_suggestions \
    finance finance_analytics food_week travel travel_set travel_clear; do
    grep -q "{DOMAIN}/$command\"" "$component/websocket.py"
    grep -q "async_register_command(hass, websocket_$command)" "$component/websocket.py"
done
grep -q '"start_deep_work"' "$component/__init__.py"
grep -q '"stop_deep_work"' "$component/__init__.py"
grep -q '^start_deep_work:' "$component/services.yaml"
grep -q '^stop_deep_work:' "$component/services.yaml"
grep -q 'vol.Optional("occurred_at"): OCCURRED_AT' "$component/__init__.py"
grep -q 'occurred_at=call.data.get("occurred_at")' "$component/__init__.py"
grep -q '^    occurred_at:' "$component/services.yaml"
grep -q '"occurred_at": { "name"' "$component/translations/en.json"
grep -q '"start", "done", "undo", "skip", "complete"' "$component/websocket.py"
grep -q '"advance_routine",' "$component/__init__.py"
grep -q 'not s\["done"\] and not s.get("skipped")' "$component/__init__.py"
# Starting or reopening while a workout is in progress is a distinct error carrying its id.
grep -q 'GYM_ACTIVE_ERROR = "gym_workout_active"' "$component/websocket.py"
[ "$(grep -c '_send_gym_error(connection' "$component/websocket.py")" -eq 2 ]
grep -q '@websocket_api.require_admin' "$component/websocket.py"
[ "$(grep -c '@websocket_api.require_admin' "$component/websocket.py")" -eq "$(grep -c '@websocket_api.websocket_command' "$component/websocket.py")" ]
grep -q '_require_admin_or_automation' "$component/__init__.py"
grep -q 'SensorDeviceClass.TIMESTAMP' "$component/sensor.py"
if grep -R -E 'Bearer [A-Za-z0-9_-]{32,}' \
    "$component" \
    "$repo_root/homeassistant/configuration/sol-habits.yaml"
then
    printf 'Possible committed bearer token found.\n' >&2
    exit 1
fi

# Duplicate protection for voice and task creates (websocket._run_once), tested on its own.
python3 - "$component/websocket.py" <<'PY'
import ast, asyncio, sys, time
from collections.abc import Awaitable, Callable
from typing import Any

tree = ast.parse(open(sys.argv[1]).read())
keep = [n for n in tree.body if (isinstance(n, ast.AsyncFunctionDef) and n.name == "_run_once")
        or (isinstance(n, (ast.Assign, ast.AnnAssign)) and any(
            getattr(t, "id", "") in {"_ONCE_TTL_SECONDS", "_once"}
            for t in (n.targets if isinstance(n, ast.Assign) else [n.target])))]
ns = {"asyncio": asyncio, "time": time, "Awaitable": Awaitable, "Callable": Callable, "Any": Any}
exec(compile(ast.Module(body=keep, type_ignores=[]), "websocket", "exec"), ns)
run_once = ns["_run_once"]

async def main():
    calls = []
    async def slow():
        calls.append(1)
        await asyncio.sleep(0.05)
        return {"id": len(calls)}
    # A retry while the first call runs waits for it and gets the same result.
    first, second = await asyncio.gather(run_once("task", "key-12345678", slow), run_once("task", "key-12345678", slow))
    assert first == second == {"id": 1} and len(calls) == 1
    # A later repeat within the window gets the cached result without a new call.
    assert await run_once("task", "key-12345678", slow) == {"id": 1} and len(calls) == 1
    # Another scope or key is independent; no key means no protection.
    await run_once("voice", "key-12345678", slow)
    await run_once("task", None, slow)
    assert len(calls) == 3
    # A failure is forgotten, so a real retry runs again.
    async def boom():
        calls.append("x")
        raise RuntimeError("down")
    for _ in range(2):
        try:
            await run_once("task", "fail-1234567", boom)
        except RuntimeError:
            pass
    assert calls.count("x") == 2

asyncio.run(main())
PY

# Gym 409 mapping (websocket._send_gym_error), tested on its own.
python3 - "$component/websocket.py" <<'PY'
import ast, sys, types

tree = ast.parse(open(sys.argv[1]).read())
keep = [n for n in tree.body if (isinstance(n, ast.FunctionDef) and n.name in {"_send_error", "_send_gym_error"})
        or (isinstance(n, ast.Assign) and any(getattr(t, "id", "") == "GYM_ACTIVE_ERROR" for t in n.targets))]
ns = {"websocket_api": types.SimpleNamespace(ActiveConnection=object), "SolHabitsApiError": object, "Any": object}
exec(compile(ast.Module(body=keep, type_ignores=[]), "websocket", "exec"), ns)


class Error:
    def __init__(self, status, detail, body=None):
        self.status, self.detail, self.body = status, detail, body


class Connection:
    def __init__(self):
        self.sent = []

    def send_error(self, message_id, code, message):
        self.sent.append((message_id, code, message))


active = "55555555-5555-4555-8555-555555555555"
conn = Connection()
ns["_send_gym_error"](conn, 1, Error(409, "a workout is already in progress", {"active_workout_id": active}))
ns["_send_gym_error"](conn, 2, Error(404, "workout not found", {"detail": "workout not found"}))
ns["_send_gym_error"](conn, 3, Error(409, "an exercise with that name already exists", None))
assert conn.sent == [
    (1, "gym_workout_active", active),
    (2, "sol_habits_api_error", "workout not found"),
    (3, "sol_habits_api_error", "an exercise with that name already exists"),
], conn.sent
PY

# Drop sets: the set commands accept and forward the new
# fields only when sent, and `gym` announces what the API and this integration can both do.
# The set log is announced the same way and its range is forwarded as given.
grep -q 'vol.Optional("drop_of_key"): IDEMPOTENCY_KEY' "$component/websocket.py"
grep -q 'vol.Optional("drop_of"): GYM_ID,' "$component/websocket.py"
grep -q 'vol.Optional("drop_of"): vol.Any(None, GYM_ID)' "$component/websocket.py"
python3 - "$component/websocket.py" <<'PY'
import ast, asyncio, sys, types

source = open(sys.argv[1]).read()
tree = ast.parse(source)
wanted = {"_gym_features", "websocket_gym", "websocket_gym_set_add", "websocket_gym_set_update",
          "websocket_gym_set_log"}
keep = []
for node in tree.body:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in wanted:
        node.decorator_list = []
        keep.append(node)
    elif isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "GYM_FEATURES" for t in node.targets):
        keep.append(node)
assert {n.name for n in keep if not isinstance(n, ast.Assign)} == wanted


class Client:
    def __init__(self):
        self.calls = []
        self.overview = {"day_types": [], "api_features": ["drop_sets", "something_newer"]}

    async def gym(self):
        return self.overview

    async def gym_set_add(self, workout_id, entry):
        self.calls.append(("add", workout_id, entry))
        return {"id": workout_id}

    async def gym_set_update(self, set_id, changes):
        self.calls.append(("update", set_id, changes))
        return {"id": set_id}

    async def gym_set_log(self, *, start=None, end=None):
        self.calls.append(("set_log", start, end))
        return {"workouts": [], "exercises": {}, "bests": {}}


class Connection:
    def __init__(self):
        self.results = []

    def send_result(self, message_id, result):
        self.results.append(result)


client, conn = Client(), Connection()
ns = {
    "websocket_api": types.SimpleNamespace(ActiveConnection=object),
    "HomeAssistant": object,
    "SolHabitsApiError": Exception,
    "Any": object,
    "_client": lambda hass: client,
    "_send_error": None,
}
exec(compile(ast.Module(body=keep, type_ignores=[]), "websocket", "exec"), ns)
assert ns["GYM_FEATURES"] == ("drop_sets", "set_log", "set_time")
features = ns["_gym_features"]
assert features({"api_features": ["drop_sets", "something_newer"]}) == ["drop_sets"]
assert features({"api_features": ["drop_sets", "set_log"]}) == ["drop_sets", "set_log"]
# An older Habit API sends no api_features: nothing is offered.
assert features({"day_types": []}) == [] and features({"api_features": None}) == []
assert features({"api_features": "drop_sets"}) == [] and features(None) == []


async def main():
    workout, a_set = "55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666"
    await ns["websocket_gym"](None, conn, {"id": 1})
    assert conn.results[-1]["features"] == ["drop_sets"]
    assert conn.results[-1]["api_features"] == ["drop_sets", "something_newer"]
    client.overview = {"day_types": []}
    await ns["websocket_gym"](None, conn, {"id": 2})
    assert conn.results[-1] == {"day_types": [], "features": []}

    base = {"id": 3, "workout_id": workout, "exercise_id": a_set, "weight": 20.0, "reps": 7,
            "idempotency_key": "gym-set-drop-1"}
    await ns["websocket_gym_set_add"](None, conn, dict(base))
    assert "drop_of_key" not in client.calls[-1][2]
    await ns["websocket_gym_set_add"](None, conn, {**base, "drop_of_key": "gym-set-main-1"})
    assert client.calls[-1][2]["drop_of_key"] == "gym-set-main-1"
    assert set(client.calls[-1][2]) == {"exercise_id", "weight", "reps", "idempotency_key", "drop_of_key"}
    # By id, when the phone no longer knows the main set's key.
    await ns["websocket_gym_set_add"](None, conn, {**base, "drop_of": a_set})
    assert client.calls[-1][2]["drop_of"] == a_set and "drop_of_key" not in client.calls[-1][2]

    await ns["websocket_gym_set_update"](None, conn, {"id": 4, "set_id": a_set, "weight": 20.0})
    assert client.calls[-1] == ("update", a_set, {"weight": 20.0})
    await ns["websocket_gym_set_update"](None, conn, {"id": 5, "set_id": a_set, "drop_of": workout})
    assert client.calls[-1] == ("update", a_set, {"drop_of": workout})
    # null is forwarded as null (an ordinary set again), not dropped.
    await ns["websocket_gym_set_update"](None, conn, {"id": 6, "set_id": a_set, "drop_of": None})
    assert client.calls[-1] == ("update", a_set, {"drop_of": None})

    await ns["websocket_gym_set_log"](None, conn, {"id": 7})
    assert client.calls[-1] == ("set_log", None, None)
    assert conn.results[-1] == {"workouts": [], "exercises": {}, "bests": {}}
    await ns["websocket_gym_set_log"](None, conn, {"id": 8, "from": "2026-09-01", "to": "2026-12-04"})
    assert client.calls[-1] == ("set_log", "2026-09-01", "2026-12-04")


asyncio.run(main())
PY

# Backdating: `occurred_at` on sol_habits/action must carry an
# offset, and the dashboard's habit_day announces what the API and this integration both do.
grep -q 'vol.Optional("occurred_at"): OCCURRED_AT' "$component/websocket.py"
python3 - "$component/websocket.py" "$component/api_client.py" <<'PY'
import ast, asyncio, sys, types
from datetime import datetime



class Invalid(Exception):
    pass


def _all(*validators):
    # The part of voluptuous's All these validators use: a type is an isinstance check, and a
    # ValueError from a function is Invalid.
    def run(value):
        for v in validators:
            if isinstance(v, type):
                if not isinstance(value, v):
                    raise Invalid("wrong type")
                continue
            try:
                value = v(value)
            except ValueError as err:
                raise Invalid(str(err)) from err
        return value
    return run


def _length(min=None, max=None):
    def run(value):
        if (min is not None and len(value) < min) or (max is not None and len(value) > max):
            raise Invalid("length")
        return value
    return run


vol = types.SimpleNamespace(All=_all, Length=_length, Invalid=Invalid)

tree = ast.parse(open(sys.argv[1]).read())
wanted = {"_aware_datetime", "_habit_features", "websocket_dashboard"}
names = {"OCCURRED_AT", "HABIT_FEATURES"}
keep = []
for node in tree.body:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in wanted:
        node.decorator_list = []
        keep.append(node)
    elif isinstance(node, ast.Assign) and any(getattr(t, "id", "") in names for t in node.targets):
        keep.append(node)


class Client:
    def __init__(self):
        self.day = {"day": "2026-12-10", "current_day": "2026-12-10", "is_current": True,
                    "api_features": ["backdate", "travel", "something_newer"]}
        self.today = []
        self.deep_work = {"day": "2026-12-10", "sessions": [], "minutes": 0}

    async def dashboard(self, *, day=None, lean=False):
        self.asked = {"day": day, "lean": lean}
        out = {"today": list(self.today), "habit_day": dict(self.day)}
        if lean:
            out["inbox"] = {"lean": True, "items": []}
            out["deep_work"] = dict(self.deep_work)
        return out


class Connection:
    def __init__(self):
        self.results = []

    def send_result(self, message_id, result):
        self.results.append(result)


client, conn = Client(), Connection()
ns = {"vol": vol, "datetime": datetime, "websocket_api": types.SimpleNamespace(ActiveConnection=object),
      "HomeAssistant": object, "SolHabitsApiError": Exception, "Any": object,
      "_client": lambda hass: client, "_send_error": None}
# The real fingerprint function, from api_client.py (it imports aiohttp, stubbed as above).
import importlib.util

_aiohttp = types.ModuleType("aiohttp")
for _name in ("ClientError", "ClientResponse", "ClientSession", "ClientTimeout"):
    setattr(_aiohttp, _name, type(_name, (Exception,), {}))
sys.modules["aiohttp"] = _aiohttp
_spec = importlib.util.spec_from_file_location("sol_habits_api_client", sys.argv[2])
_api = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_api)
ns["answer_version"] = _api.answer_version
exec(compile(ast.Module(body=keep, type_ignores=[]), "websocket", "exec"), ns)
check = ns["OCCURRED_AT"]
assert check("2026-12-10T08:00:00-05:00") == "2026-12-10T08:00:00-05:00"
assert check("2026-12-10T13:00:00Z") == "2026-12-10T13:00:00Z"
for bad in ["2026-12-10T08:00:00", "08:00", "not a time at all here", 5]:
    try:
        check(bad)
    except vol.Invalid:
        pass
    else:
        raise AssertionError(f"accepted {bad!r}")


async def main():
    await ns["websocket_dashboard"](None, conn, {"id": 1})
    day = conn.results[-1]["habit_day"]
    assert day == {"day": "2026-12-10", "current_day": "2026-12-10", "is_current": True,
                   "features": ["backdate", "travel"]}
    # An older Habit API announces nothing: nothing is offered.
    del client.day["api_features"]
    await ns["websocket_dashboard"](None, conn, {"id": 2})
    assert conn.results[-1]["habit_day"]["features"] == []
    # With neither lean nor known: the whole answer and no version keys.
    assert set(conn.results[-1]) == {"today", "habit_day"}
    assert client.asked == {"day": None, "lean": False}

    # lean: the smaller answer and a version; the same version back answers "unchanged" alone.
    await ns["websocket_dashboard"](None, conn, {"id": 3, "lean": True})
    first = conn.results[-1]
    assert client.asked["lean"] is True
    assert first["inbox"] == {"lean": True, "items": []} and "unchanged" not in first
    version = first["version"]
    assert len(version.split(".")) == 2
    await ns["websocket_dashboard"](None, conn, {"id": 4, "lean": True, "known": version})
    assert conn.results[-1] == {"unchanged": True, "version": version}
    # Only deep work moved (a running session's minutes): unchanged, with the new deep work.
    client.deep_work = {**client.deep_work, "minutes": 7}
    await ns["websocket_dashboard"](None, conn, {"id": 5, "lean": True, "known": version})
    moved = conn.results[-1]
    assert set(moved) == {"unchanged", "version", "deep_work"} and moved["deep_work"]["minutes"] == 7
    assert moved["version"] != version and moved["version"].split(".")[0] == version.split(".")[0]
    # The day itself changed: the whole answer, with a new version.
    client.today = [{"habit": {"id": "h"}}]
    await ns["websocket_dashboard"](None, conn, {"id": 6, "lean": True, "known": moved["version"]})
    full = conn.results[-1]
    assert "unchanged" not in full and full["today"] and full["version"].split(".")[0] != version.split(".")[0]
    # A version from another shape of question (a past day, or not lean) never matches.
    await ns["websocket_dashboard"](None, conn, {"id": 7, "lean": True, "day": "2026-12-09", "known": full["version"]})
    assert "unchanged" not in conn.results[-1]
    await ns["websocket_dashboard"](None, conn, {"id": 8, "known": "nonsense"})
    assert "unchanged" not in conn.results[-1] and "version" in conn.results[-1]


asyncio.run(main())
PY

# Travel mode: the commands forward only what was sent and refresh both sensors, and the binary
# sensor keeps its last state while the Habit API is unreachable, across a restart too.
grep -q 'Platform.BINARY_SENSOR' "$component/__init__.py"
python3 - "$component" <<'PY'
import ast, asyncio, importlib.util, sys, types

component = sys.argv[1]


class ApiError(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status, self.detail = status, detail


class Client:
    def __init__(self):
        self.calls, self.fail = [], None
        self.answer = {"active": True, "start_day": "2026-12-18", "end_day": None,
                       "habit_ids": ["a"], "periods": []}

    async def _call(self, *call):
        self.calls.append(call)
        if self.fail:
            raise self.fail
        return self.answer

    async def travel(self):
        return await self._call("travel")

    async def travel_set(self, habit_ids, start_day=None):
        return await self._call("travel_set", habit_ids, start_day)

    async def travel_clear(self):
        return await self._call("travel_clear")


class Connection:
    def __init__(self):
        self.results, self.errors = [], []

    def send_result(self, message_id, result):
        self.results.append(result)

    def send_error(self, message_id, code, message):
        self.errors.append((code, message))


tree = ast.parse(open(f"{component}/websocket.py").read())
wanted = {"_send_error", "_travel_changed", "websocket_travel", "websocket_travel_set",
          "websocket_travel_clear"}
keep = []
for node in tree.body:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in wanted:
        if node.name.startswith("websocket_"):
            assert "websocket_api.require_admin" in [ast.unparse(d) for d in node.decorator_list]
        node.decorator_list = []
        keep.append(node)
client, conn, signals = Client(), Connection(), []
ns = {"websocket_api": types.SimpleNamespace(ActiveConnection=object), "HomeAssistant": object,
      "SolHabitsApiError": ApiError, "Any": object, "_client": lambda hass: client,
      "async_dispatcher_send": lambda hass, signal: signals.append(signal),
      "SIGNAL_TRAVEL_UPDATED": "travel", "SIGNAL_WAKE_UPDATED": "wake"}
exec(compile(ast.Module(body=keep, type_ignores=[]), "websocket", "exec"), ns)


async def commands():
    await ns["websocket_travel"](None, conn, {"id": 1})
    assert client.calls[-1] == ("travel",) and signals == []
    await ns["websocket_travel_set"](None, conn, {"id": 2, "habit_ids": ["a"]})
    assert client.calls[-1] == ("travel_set", ["a"], None) and signals == ["travel", "wake"]
    await ns["websocket_travel_set"](
        None, conn, {"id": 3, "habit_ids": [], "start_day": "2026-12-18"})
    assert client.calls[-1] == ("travel_set", [], "2026-12-18")
    await ns["websocket_travel_clear"](None, conn, {"id": 4})
    assert client.calls[-1] == ("travel_clear",) and signals == ["travel", "wake"] * 3
    assert conn.results == [client.answer] * 4
    client.fail = ApiError(422, "not your habit")
    for name in ("websocket_travel", "websocket_travel_set", "websocket_travel_clear"):
        await ns[name](None, conn, {"id": 5, "habit_ids": ["x"]})
    assert conn.errors == [("sol_habits_api_error", "not your habit")] * 3
    assert len(signals) == 6


asyncio.run(commands())


def stub(name, **members):
    module = types.ModuleType(name)
    module.__dict__.update(members)
    sys.modules[name] = module
    return module


class RestoreEntity:
    hass = None
    last = None
    written = 0

    async def async_added_to_hass(self):
        pass

    async def async_get_last_state(self):
        return self.last

    def async_on_remove(self, func):
        pass

    def async_write_ha_state(self):
        self.written += 1


connected = {}
stub("homeassistant")
stub("homeassistant.components")
stub("homeassistant.components.binary_sensor", BinarySensorEntity=type("BinarySensorEntity", (), {}))
stub("homeassistant.core", HomeAssistant=object)
stub("homeassistant.helpers")
stub("homeassistant.helpers.dispatcher",
     async_dispatcher_connect=lambda hass, signal, target: connected.update({signal: target}))
stub("homeassistant.helpers.entity_platform", AddEntitiesCallback=object)
stub("homeassistant.helpers.restore_state", RestoreEntity=RestoreEntity)
stub("homeassistant.helpers.typing", ConfigType=dict, DiscoveryInfoType=dict)
stub("sol_habits").__path__ = [component]
stub("sol_habits.api_client", SolHabitsApiError=ApiError, SolHabitsClient=object)
spec = importlib.util.spec_from_file_location("sol_habits.binary_sensor", f"{component}/binary_sensor.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


async def sensor():
    client = Client()
    added = []
    hass = types.SimpleNamespace(data={"sol_habits": client})
    await module.async_setup_platform(hass, {}, lambda entities, **_: added.extend(entities), {})
    [entity] = added
    assert (entity._attr_unique_id, entity._attr_name) == ("sol_travel_mode", "Sol travel mode")
    assert entity.available is False
    await entity.async_update()
    await entity.async_added_to_hass()
    assert entity.available and entity._attr_is_on is True
    assert entity.extra_state_attributes == {
        "stale": False, "start_day": "2026-12-18", "habit_ids": ["a"]}
    client.fail = ApiError(503, "down")
    await entity.async_update()
    assert entity.available and entity._attr_is_on is True
    assert entity.extra_state_attributes == {
        "stale": True, "start_day": "2026-12-18", "habit_ids": ["a"]}
    # The change signal re-reads at once.
    client.fail = None
    client.answer = {"active": False, "start_day": None, "end_day": None, "habit_ids": [], "periods": []}
    await connected["sol_habits_travel_updated"]()
    assert entity._attr_is_on is False and entity.written == 1

    # Home Assistant restarted while the API is down: the state from before is used.
    client.fail = ApiError(503, "down")
    again = module.SolTravelModeSensor(client)
    again.last = types.SimpleNamespace(
        state="on", attributes={"start_day": "2026-12-18", "habit_ids": ["a"]})
    await again.async_update()
    assert again.available is False
    await again.async_added_to_hass()
    assert again.available and again._attr_is_on is True
    assert again.extra_state_attributes["start_day"] == "2026-12-18"
    # Never known: unavailable, not off.
    fresh = module.SolTravelModeSensor(client)
    await fresh.async_update()
    await fresh.async_added_to_hass()
    assert fresh.available is False


asyncio.run(sensor())
PY

# School reminders: the service returns data to the automation, which sends each reminder once.
python3 - "$component/__init__.py" "$component/api_client.py" "$repo_root/homeassistant/packages/sol_school.yaml" <<'PY'
import sys
init, client, package = (open(path, encoding="utf-8").read() for path in sys.argv[1:])
assert '"school_check"' in init and "SupportsResponse.ONLY" in init
assert "_require_admin_or_automation(hass, call)" in init.split("async def school_check")[1][:400]
assert 'f"school/check?force=' in client
assert "sol_habits.school_check" in package and "response_variable: school" in package
assert 'minutes: "/15"' in package and "notify.sol_phone" in package
assert 'for_each: "{{ school.reminders }}"' in package
PY
ruby -e 'require "yaml"; abort("invalid sol_school.yaml") unless YAML.parse_file(ARGV[0])' "$repo_root/homeassistant/packages/sol_school.yaml"

# Early-event alarm: the service passes calendar events on, the Habit API decides.
python3 - "$component/__init__.py" "$component/api_client.py" <<'PY'
import sys
init, client = (open(path, encoding="utf-8").read() for path in sys.argv[1:])
body = init.split("async def wake_from_calendar")[1][:1200]
assert '"wake_from_calendar"' in init and "_require_admin_or_automation(hass, call)" in body
assert "SIGNAL_WAKE_UPDATED" in body
assert '"wake/calendar"' in client
PY

printf 'Sol Habits Home Assistant tests passed.\n'
