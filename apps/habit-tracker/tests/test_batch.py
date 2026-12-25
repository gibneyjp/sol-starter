"""GET /api/v1/batch: several reads in one request, each answered as it would be alone."""

from __future__ import annotations

from urllib.parse import urlencode

from tests.test_api import create_habit

# The Sol app's dashboard, as the Home Assistant integration asks for it (api_client.py).
DASHBOARD = [
    "habits/day",
    "habits?include_inactive=true&limit=200",
    "analytics/daily",
    "analytics/weekly",
    "analytics/monthly",
    "inbox?limit=20",
    "health",
    "routines/day",
    "wake/next",
    "wake/schedule",
    "food/review",
    "food/day",
    "tasks",
    "days/rest?start=2026-01-01&end=2026-01-19",
    "school",
    "gym/summary",
    "deep-work",
]


def batch(client, headers, paths):
    return client.get("/api/v1/batch?" + urlencode([("path", p) for p in paths]), headers=headers)


def test_batch_answers_each_read_as_it_answers_alone(client, auth_headers, habit_payload):
    create_habit(client, auth_headers, habit_payload)
    alone = [client.get(f"/api/v1/{path}", headers=auth_headers) for path in DASHBOARD]
    together = batch(client, auth_headers, DASHBOARD)
    assert together.status_code == 200
    results = together.json()["results"]
    assert len(results) == len(DASHBOARD)
    for path, one, got in zip(DASHBOARD, alone, results, strict=True):
        assert got["status"] == one.status_code, path
        assert got["body"] == one.json(), path
    # The habit just made is in the day, so the reads are not all empty.
    assert results[0]["body"]["habits"]


def test_batch_keeps_each_reads_own_failure(client, auth_headers):
    response = batch(client, auth_headers, ["health", "habits/day?day=2099-01-01", "no/such/read"])
    assert response.status_code == 200
    statuses = [r["status"] for r in response.json()["results"]]
    assert statuses == [200, 422, 404]
    assert "future" in response.json()["results"][1]["body"]["detail"]


def test_batch_needs_the_token_and_gives_no_more_than_it(client, auth_headers, worker_auth_headers):
    assert batch(client, {}, ["habits"]).status_code == 401
    # The worker's token is not the user's: the batch itself is refused.
    assert batch(client, worker_auth_headers, ["habits"]).status_code == 401
    # The user's token cannot reach worker routes, a nested batch, the export or paths outside.
    for path in ["worker/jobs", "batch?path=health", "export", "../docs", "habits//x", ""]:
        assert batch(client, auth_headers, [path]).status_code == 422, path
    assert batch(client, auth_headers, ["health"] * 25).status_code == 422
    assert client.post("/api/v1/batch?path=health", headers=auth_headers).status_code == 405


def test_a_read_that_crashes_fails_only_its_own_slot(client, auth_headers):
    """An unhandled error in one read (an optional dashboard part) answers 500 in its slot; the
    other reads and the batch itself still answer, so the dashboard does not fail whole."""

    def boom() -> dict:
        raise RuntimeError("a read that crashes")

    client.app.add_api_route("/api/v1/boom-for-test", boom, methods=["GET"])
    answer = batch(client, auth_headers, ["health", "boom-for-test", "habits"])
    assert answer.status_code == 200
    health, crashed, habits = answer.json()["results"]
    assert health["status"] == 200 and habits["status"] == 200
    assert crashed == {"status": 500, "body": {"detail": "read failed"}}
