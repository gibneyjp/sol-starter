from __future__ import annotations

from test_api import create_habit


def today_occurrence(client, auth_headers):
    return client.get("/api/v1/habits/today", headers=auth_headers).json()[0]["occurrence"]


def test_rest_day_skips_open_habits_and_leaves_the_day_out_of_grades(
    client, auth_headers, habit_payload
):
    create_habit(client, auth_headers, habit_payload)
    second = create_habit(client, auth_headers, {**habit_payload, "name": "Walk"})
    occ = today_occurrence(client, auth_headers)
    day = occ["local_date"]
    # One habit done by hand first: a rest day leaves finished habits alone.
    done = client.post(
        f"/api/v1/habits/{second['id']}/complete",
        headers=auth_headers,
        json={"completion": "full"},
    )
    assert done.status_code == 200, done.text

    marked = client.put(f"/api/v1/days/{day}/rest", headers=auth_headers, json={"reason": "sick"})
    assert marked.status_code == 200, marked.text
    assert marked.json()["skipped"] == 1

    statuses = {
        item["habit"]["name"]: item["occurrence"]["status"]
        for item in client.get("/api/v1/habits/today", headers=auth_headers).json()
    }
    assert statuses == {"Read": "skipped", "Walk": "completed"}

    month = client.get("/api/v1/grades/month", headers=auth_headers).json()
    today = next(d for d in month["days"] if d["day"] == day)
    assert today["status"] == "rest"
    assert today["score"] is None

    listed = client.get(f"/api/v1/days/rest?start={day}&end={day}", headers=auth_headers).json()
    assert listed == {"days": [day]}

    # Marking twice changes nothing more.
    again = client.put(f"/api/v1/days/{day}/rest", headers=auth_headers, json={})
    assert again.json()["skipped"] == 0


def test_removing_a_rest_day_reopens_only_what_it_skipped(client, auth_headers, habit_payload):
    first = create_habit(client, auth_headers, habit_payload)
    create_habit(client, auth_headers, {**habit_payload, "name": "Walk"})
    items = client.get("/api/v1/habits/today", headers=auth_headers).json()
    day = items[0]["occurrence"]["local_date"]
    read = next(i for i in items if i["habit"]["name"] == "Read")
    # Skipped by hand before the rest day: that skip stays.
    skip = client.post(
        f"/api/v1/habits/{first['id']}/skip",
        headers=auth_headers,
        json={"occurrence_id": read["occurrence"]["id"], "reason": "not today"},
    )
    assert skip.status_code == 200, skip.text
    client.put(f"/api/v1/days/{day}/rest", headers=auth_headers, json={})

    cleared = client.delete(f"/api/v1/days/{day}/rest", headers=auth_headers)
    assert cleared.status_code == 200
    assert cleared.json()["reopened"] == 1
    statuses = {
        item["habit"]["name"]: item["occurrence"]["status"]
        for item in client.get("/api/v1/habits/today", headers=auth_headers).json()
    }
    assert statuses == {"Read": "skipped", "Walk": "pending"}
    month = client.get("/api/v1/grades/month", headers=auth_headers).json()
    assert next(d for d in month["days"] if d["day"] == day)["status"] != "rest"


def test_rest_day_cannot_be_far_ahead(client, auth_headers):
    response = client.put("/api/v1/days/2099-01-01/rest", headers=auth_headers, json={})
    assert response.status_code == 422


def test_a_habit_added_after_a_rest_day_starts_skipped_that_day(
    client, auth_headers, habit_payload
):
    create_habit(client, auth_headers, habit_payload)
    day = today_occurrence(client, auth_headers)["local_date"]
    client.put(f"/api/v1/days/{day}/rest", headers=auth_headers, json={})
    create_habit(client, auth_headers, {**habit_payload, "name": "Stretch"})
    statuses = {
        item["habit"]["name"]: item["occurrence"]["status"]
        for item in client.get("/api/v1/habits/today", headers=auth_headers).json()
    }
    assert statuses == {"Read": "skipped", "Stretch": "skipped"}
    # And removing the rest day reopens it too.
    client.delete(f"/api/v1/days/{day}/rest", headers=auth_headers)
    statuses = {
        item["habit"]["name"]: item["occurrence"]["status"]
        for item in client.get("/api/v1/habits/today", headers=auth_headers).json()
    }
    assert statuses == {"Read": "pending", "Stretch": "pending"}


def test_rest_day_cannot_reach_back_more_than_two_weeks(client, auth_headers, habit_payload):
    create_habit(client, auth_headers, habit_payload)
    day = today_occurrence(client, auth_headers)["local_date"]
    from datetime import date, timedelta

    old = (date.fromisoformat(day) - timedelta(days=15)).isoformat()
    assert client.put(f"/api/v1/days/{old}/rest", headers=auth_headers, json={}).status_code == 422
