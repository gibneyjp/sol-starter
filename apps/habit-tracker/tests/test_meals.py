from __future__ import annotations

import base64
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from app.factory import create_app
from app.services.sparky import SparkyError


class FakeSparky:
    """Stands in for SparkyFitness: records log, create, and delete calls."""

    def __init__(self) -> None:
        self.logged: list[dict] = []
        self.created: list[dict] = []
        self.deleted: list[str] = []
        self.entries: list[dict] = []
        self.fail_log = False
        self.custom: dict[str, dict] = {}
        self.goals: dict | Exception = {"calories": 2000, "protein": 100, "carbs": 250, "fat": 65}
        self.timeout_seconds = 30
        # The user's diary history and own library, for the "your foods first" search.
        self.history: list[dict] = []
        self.library: list[dict] = []
        self.foods: dict[str, dict] = {}
        self.library_logged: list[dict] = []
        self.usda: dict[str, dict] = {}

    def providers(self):
        return [
            {"id": "p-off", "provider_type": "openfoodfacts"},
            {"id": "p-cnf", "provider_type": "canadian-nutrient-file"},
        ]

    def search(self, provider_type, query, page_size=5, provider_id=None):
        if provider_type != "openfoodfacts":
            raise SparkyError("provider inactive")
        return [
            {
                "name": "Mushroom Risotto Bowl",
                "brand": "Meadow Kitchen",
                "provider_type": "openfoodfacts",
                "provider_external_id": "0000000012345",
                "default_variant": {
                    "serving_size": 340,
                    "serving_unit": "g",
                    "serving_description": "1 bowl",
                    "calories": 374,
                    "protein": 12,
                    "carbs": 58,
                    "fat": 9,
                },
                "variants": [{"serving_size": 100, "serving_unit": "g", "calories": 110}],
            },
            {"name": "No id", "default_variant": {"serving_size": 1}},
        ]

    def details(self, provider_type, external_id, provider_id=None):
        return self.usda.get(external_id) if provider_type == "usda" else None

    def entries_between(self, start_date, end_date):
        return list(self.history)

    def library_search(self, query):
        return list(self.library)

    def food(self, food_id):
        return self.foods.get(food_id)

    def log_library_food(self, **kwargs):
        self.library_logged.append(kwargs)
        self._add_entry(kwargs["food_name"])
        return "✅ logged"

    def _add_entry(self, name):
        entry_id = f"entry-{len(self.entries) + 1}"
        self.entries.append(
            {"id": entry_id, "food_name": name, "created_at": f"2026-10-24T12:0{len(self.entries)}"}
        )

    def log_external_food(self, **kwargs):
        if self.fail_log:
            raise SparkyError("Unit is ambiguous")
        self.logged.append(kwargs)
        self._add_entry(kwargs["food_name"])
        return "✅ logged"

    def create_and_log_food(self, **kwargs):
        self.created.append(kwargs)
        self._add_entry(kwargs["nutrition"]["name"])
        return "✅ created"

    def set_custom_nutrients(self, entry_id, values):
        self.custom[entry_id] = values

    def entries_on(self, entry_date):
        return list(self.entries)

    def goals_on(self, entry_date):
        if isinstance(self.goals, Exception):
            raise self.goals
        return self.goals

    def delete_entry(self, entry_id):
        self.deleted.append(entry_id)
        self.entries = [e for e in self.entries if e["id"] != entry_id]


@pytest.fixture
def sparky():
    return FakeSparky()


@pytest.fixture
def client(settings, engine, session_factory, sparky):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        sparky_factory=lambda: sparky,
    )
    with TestClient(app) as value:
        yield value


def meal_item(**changes):
    item = {
        "kind": "meal_item",
        "meal_type": "lunch",
        "spoken": "the whole Meadow Kitchen mushroom risotto bowl",
        "match": {
            "provider_type": "openfoodfacts",
            "external_id": "0000000012345",
            "name": "Mushroom Risotto Bowl",
            "brand": "Meadow Kitchen",
        },
        "quantity": 340,
        "unit": "g",
        "confidence": 1.0,
        "evidence": "whole mushroom risotto bowl",
    }
    item.update(changes)
    return item


def submit(client, auth_headers, worker_auth_headers, proposals):
    entry = client.post(
        "/api/v1/inbox/audio",
        headers=auth_headers,
        json={
            "content_type": "audio/webm",
            "audio_base64": base64.b64encode(b"voice").decode("ascii"),
            "captured_at": datetime.now(UTC).isoformat(),
        },
    ).json()
    lease = client.post(
        "/api/v1/worker/inbox/lease", headers=worker_auth_headers, json={"worker_id": "pc"}
    ).json()
    for proposal in proposals:
        proposal.setdefault("habit_day", entry["habit_day"])
    response = client.post(
        f"/api/v1/worker/inbox/{entry['id']}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "fixture",
            "processor": "sol-voice-worker",
            "model": "fixture",
            "proposals": proposals,
        },
    )
    assert response.status_code == 200, response.text
    entries = client.get("/api/v1/inbox", headers=auth_headers).json()
    return next(e for e in entries if e["id"] == entry["id"])


def test_food_search_proxy_skips_inactive_providers(client, worker_auth_headers, auth_headers):
    response = client.get(
        "/api/v1/worker/food/search", params={"q": "mushroom risotto"}, headers=worker_auth_headers
    )
    assert response.status_code == 200, response.text
    candidates = response.json()["candidates"]
    assert [c["external_id"] for c in candidates] == ["0000000012345"]
    assert candidates[0]["variants"][0]["serving_description"] == "1 bowl"
    assert (
        client.get(
            "/api/v1/worker/food/search", params={"q": "x y"}, headers=auth_headers
        ).status_code
        == 401
    )


def test_matched_meal_is_logged_in_grams_and_undo_deletes_the_entry(
    client, auth_headers, worker_auth_headers, sparky
):
    entry = submit(client, auth_headers, worker_auth_headers, [meal_item()])
    proposal = entry["proposals"][0]
    assert proposal["state"] == "applied"
    assert proposal["applied_ref"]["food_entry_id"] == "entry-1"
    assert sparky.logged[0]["quantity"] == 340
    assert sparky.logged[0]["unit"] == "g"
    assert sparky.logged[0]["meal_type"] == "lunch"
    assert entry["status"] == "transcribed"

    undone = client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/undo", headers=auth_headers)
    assert undone.status_code == 200, undone.text
    assert sparky.deleted == ["entry-1"]
    assert undone.json()["proposals"][0]["state"] == "undone"


def test_unmatched_item_goes_to_food_review_and_a_pasted_label_logs_it(
    client, auth_headers, worker_auth_headers, sparky
):
    entry = submit(
        client,
        auth_headers,
        worker_auth_headers,
        [
            meal_item(
                match=None,
                quantity=None,
                unit=None,
                review_reason="package size unknown",
                confidence=0.0,
            )
        ],
    )
    assert entry["proposals"][0]["state"] == "needs_review"
    review = client.get("/api/v1/food/review", headers=auth_headers).json()
    # The worker's reason survives even though an unmatched item carries confidence 0.
    assert review[0]["state_reason"] == "package size unknown"

    pasted = client.post(
        f"/api/v1/inbox/{entry['id']}/proposals/0/label",
        headers=auth_headers,
        json={"text": "Serving 1 bowl (340g) Calories 374 Protein 12g Carbs 58g Fat 9g"},
    )
    assert pasted.status_code == 200, pasted.text
    assert pasted.json()["proposals"][0]["state"] == "parsing"

    job = client.post("/api/v1/worker/food/labels/lease", headers=worker_auth_headers)
    assert job.status_code == 200, job.text
    assert job.json()["label_text"].startswith("Serving 1 bowl")
    assert (
        client.post("/api/v1/worker/food/labels/lease", headers=worker_auth_headers).status_code
        == 204
    )
    done = client.post(
        "/api/v1/worker/food/labels/complete",
        headers=worker_auth_headers,
        json={
            "entry_id": entry["id"],
            "index": 0,
            "nutrition": {
                "name": "Meadow Kitchen Mushroom Risotto Bowl",
                "calories": 374,
                "protein": 12,
                "carbs": 58,
                "fat": 9,
                "serving_size": 340,
                "serving_unit": "g",
            },
            "quantity": 340,
            "unit": "g",
        },
    )
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "transcribed"
    assert sparky.created[0]["quantity"] == 340
    assert client.get("/api/v1/food/review", headers=auth_headers).json() == []


def test_unreadable_label_returns_to_review(client, auth_headers, worker_auth_headers):
    entry = submit(
        client, auth_headers, worker_auth_headers, [meal_item(match=None, quantity=None, unit=None)]
    )
    client.post(
        f"/api/v1/inbox/{entry['id']}/proposals/0/label",
        headers=auth_headers,
        json={"text": "no numbers here"},
    )
    client.post("/api/v1/worker/food/labels/lease", headers=worker_auth_headers)
    client.post(
        "/api/v1/worker/food/labels/complete",
        headers=worker_auth_headers,
        json={"entry_id": entry["id"], "index": 0, "error": "no calories found"},
    )
    review = client.get("/api/v1/food/review", headers=auth_headers).json()
    assert review[0]["state"] == "needs_review"
    assert review[0]["state_reason"] == "no calories found"


def test_undo_never_targets_a_same_named_entry_logged_by_hand(
    client, auth_headers, worker_auth_headers, sparky
):
    sparky.entries.append({"id": "manual-1", "food_name": "Mushroom Risotto Bowl"})
    entry = submit(client, auth_headers, worker_auth_headers, [meal_item()])
    assert entry["proposals"][0]["applied_ref"]["food_entry_id"] != "manual-1"
    client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/undo", headers=auth_headers)
    assert "manual-1" not in sparky.deleted


def test_failed_log_waits_for_review_instead_of_guessing(
    client, auth_headers, worker_auth_headers, sparky
):
    sparky.fail_log = True
    entry = submit(client, auth_headers, worker_auth_headers, [meal_item()])
    assert entry["proposals"][0]["state"] == "needs_review"
    assert "ambiguous" in entry["proposals"][0]["state_reason"]


def test_without_sparkyfitness_meals_wait_for_review(
    settings, engine, session_factory, auth_headers, worker_auth_headers
):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        sparky_factory=lambda: None,
    )
    with TestClient(app) as client:
        entry = submit(client, auth_headers, worker_auth_headers, [meal_item()])
        assert entry["proposals"][0]["state_reason"] == "SparkyFitness is not connected"
        assert (
            client.get(
                "/api/v1/worker/food/search", params={"q": "eggs"}, headers=worker_auth_headers
            ).status_code
            == 503
        )


def test_web_search_is_off_without_a_search_address(client, worker_auth_headers):
    response = client.get(
        "/api/v1/worker/food/web-search", params={"q": "greek yogurt"}, headers=worker_auth_headers
    )
    assert response.status_code == 503


def test_web_search_route_returns_links_only(client, settings, worker_auth_headers, monkeypatch):
    from app import worker_api

    settings.searxng_url = "http://search.example:8080"

    monkeypatch.setattr(
        worker_api,
        "search_web",
        lambda base, q: [{"url": "https://example.com/yogurt", "title": "Yogurt", "snippet": ""}],
    )
    response = client.get(
        "/api/v1/worker/food/web-search", params={"q": "greek yogurt"}, headers=worker_auth_headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["results"][0]["url"] == "https://example.com/yogurt"


def test_web_values_are_logged_with_their_source_and_can_be_undone(
    client, auth_headers, worker_auth_headers, sparky
):
    web = {
        "nutrition": {
            "name": "Hillside Plain Skyr",
            "calories": 95,
            "protein": 15,
            "carbs": 7,
            "fat": 0,
            "serving_size": 150,
            "serving_unit": "g",
        },
        "quantity": 210.5,
        "unit": "g",
        "source_url": "https://example.com/hillside-skyr",
    }
    entry = submit(
        client,
        auth_headers,
        worker_auth_headers,
        [meal_item(match=None, quantity=None, unit=None, web_nutrition=web)],
    )
    proposal = entry["proposals"][0]
    assert proposal["state"] == "applied"
    assert proposal["source"] == "web"
    assert proposal["state_reason"].startswith("from the web: https://example.com")
    assert sparky.created[0]["quantity"] == 210.5
    undone = client.post(f"/api/v1/inbox/{entry['id']}/proposals/0/undo", headers=auth_headers)
    assert undone.status_code == 200
    assert sparky.deleted


def lease_and_complete(client, worker_auth_headers, entry_id, proposals, habit_day):
    lease = client.post(
        "/api/v1/worker/inbox/lease", headers=worker_auth_headers, json={"worker_id": "pc"}
    ).json()
    assert lease["entry_id"] == entry_id
    for proposal in proposals:
        proposal.setdefault("habit_day", habit_day)
    response = client.post(
        f"/api/v1/worker/inbox/{entry_id}/complete",
        headers=worker_auth_headers,
        json={
            "lease_token": lease["lease_token"],
            "transcript": "retry",
            "processor": "sol-voice-worker",
            "model": "fixture",
            "proposals": proposals,
        },
    )
    assert response.status_code == 200, response.text


def test_retry_reprocesses_only_what_was_not_logged(
    client, auth_headers, worker_auth_headers, sparky
):
    pear = meal_item(spoken="a ripe pear", evidence="a ripe pear", quantity=1, unit="small")
    fruit = meal_item(spoken="eight apricots", match=None, quantity=None, unit=None, confidence=0.0)
    entry = submit(client, auth_headers, worker_auth_headers, [pear, fruit])
    assert [p["state"] for p in entry["proposals"]] == ["applied", "needs_review"]
    assert len(sparky.logged) == 1

    retried = client.post(f"/api/v1/inbox/{entry['id']}/retry", headers=auth_headers)
    assert retried.status_code == 200, retried.text
    assert retried.json()["status"] == "queued"
    assert (
        client.post(f"/api/v1/inbox/{entry['id']}/retry", headers=auth_headers).status_code == 409
    )

    fixed_fruit = meal_item(
        spoken="eight apricots",
        match={"provider_type": "usda", "external_id": "s1", "name": "Apricots, raw"},
        quantity=8,
        unit="medium",
    )
    again_pear = meal_item(spoken="a ripe pear", evidence="a ripe pear", quantity=1, unit="small")
    lease_and_complete(
        client, worker_auth_headers, entry["id"], [again_pear, fixed_fruit], entry["habit_day"]
    )
    final = listed(client, auth_headers, entry["id"])
    assert [p["spoken"] for p in final["proposals"]] == ["a ripe pear", "eight apricots"]
    assert [p["state"] for p in final["proposals"]] == ["applied", "applied"]
    assert [call["food_name"] for call in sparky.logged] == [
        "Mushroom Risotto Bowl",
        "Apricots, raw",
    ]
    assert final["status"] == "transcribed"


def listed(client, auth_headers, entry_id):
    entries = client.get("/api/v1/inbox", headers=auth_headers).json()
    return next(e for e in entries if e["id"] == entry_id)


# --- Daily totals ----------------------------------------------------------------------


def test_food_day_scales_entries_by_quantity_and_groups_meals(client, auth_headers, sparky):
    sparky.entries = [
        # 340 g of a food stored per 340 g serving: one whole bowl.
        {
            "id": "a",
            "meal_type": "Lunch",
            "quantity": 340,
            "serving_size": 340,
            "calories": 374,
            "protein": 12,
            "carbs": 58,
            "fat": 9,
        },
        # 50 g of a food stored per 100 g.
        {
            "id": "b",
            "meal_type": "breakfast",
            "quantity": 50,
            "serving_size": 100,
            "calories": 200,
            "protein": 10,
            "carbs": 30,
            "fat": 5.5,
        },
        # No serving size: SparkyFitness treats the reference as 100.
        {
            "id": "c",
            "meal_type": "breakfast",
            "quantity": 100,
            "serving_size": None,
            "calories": "90",
            "protein": None,
            "carbs": 20,
            "fat": 0,
        },
    ]
    response = client.get("/api/v1/food/day", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["available"] is True
    assert body["entry_count"] == 3
    assert body["totals"] == {"calories": 564, "protein": 17.0, "carbs": 93.0, "fat": 11.8}
    assert body["goals"] == {"calories": 2000, "protein": 100, "carbs": 250, "fat": 65}
    assert body["meals"] == [
        {"meal_type": "lunch", "calories": 374},
        {"meal_type": "breakfast", "calories": 190},
    ]
    # Items are grouped breakfast first and carry the amounts eaten, not per-serving values.
    assert [item["id"] for item in body["items"]] == ["b", "c", "a"]
    half = body["items"][0]
    assert (half["calories"], half["protein"], half["carbs"], half["fat"]) == (100, 5.0, 15.0, 2.8)
    assert half["meal_type"] == "breakfast"
    assert half["fiber"] is None
    assert sparky.timeout_seconds == 5


def test_food_day_without_goals_still_returns_totals(client, auth_headers, sparky):
    sparky.goals = SparkyError("SparkyFitness returned 403: forbidden")
    body = client.get("/api/v1/food/day", headers=auth_headers).json()
    assert body["available"] is True
    assert body["totals"] == {"calories": 0, "protein": 0.0, "carbs": 0.0, "fat": 0.0}
    assert body["goals"] is None


def test_food_day_reports_an_outage_instead_of_failing(client, auth_headers, sparky):
    def unavailable(entry_date):
        raise SparkyError("SparkyFitness is unreachable: refused")

    sparky.entries_on = unavailable
    response = client.get("/api/v1/food/day", headers=auth_headers)
    assert response.status_code == 200
    assert response.json()["available"] is False
    assert response.json()["reason"] == "SparkyFitness is unavailable"
    assert response.json()["totals"] is None


def test_food_day_refuses_future_days_and_requires_auth(client, auth_headers):
    assert client.get("/api/v1/food/day?day=2999-01-01", headers=auth_headers).status_code == 422
    assert client.get("/api/v1/food/day").status_code == 401


def test_food_day_without_sparkyfitness_connected(settings, engine, session_factory, auth_headers):
    app = create_app(
        settings=settings,
        engine=engine,
        session_factory=session_factory,
        sparky_factory=lambda: None,
    )
    with TestClient(app) as no_sparky:
        body = no_sparky.get("/api/v1/food/day", headers=auth_headers).json()
    assert body["available"] is False
    assert body["reason"] == "SparkyFitness is not connected"


def test_label_micronutrients_and_custom_nutrients_reach_sparkyfitness(
    client, auth_headers, worker_auth_headers, sparky
):
    web = {
        "nutrition": {
            "name": "Hillside Plain Skyr",
            "calories": 95,
            "protein": 15,
            "carbs": 7,
            "fat": 0,
            "cholesterol": 5,
            "potassium": 200,
            "calcium": 12.5,
            "vitamin_d": 2.0,
            "added_sugar": 0,
            "serving_size": 150,
            "serving_unit": "g",
        },
        "quantity": 210.5,
        "unit": "g",
        "source_url": "https://example.com/hillside-skyr",
    }
    submit(
        client,
        auth_headers,
        worker_auth_headers,
        [meal_item(match=None, quantity=None, unit=None, web_nutrition=web)],
    )
    nutrition = sparky.created[0]["nutrition"]
    assert (nutrition["potassium"], nutrition["calcium"]) == (200, 12.5)
    assert list(sparky.custom.values()) == [{"Vitamin D": 2.0, "Added Sugars": 0}]


# --- Your foods first, and guessed amounts --------------------------------------------

RIPE_PEAR = {
    "id": "food-ripe-pear",
    "name": "Ripe pear",
    "provider_type": None,
    "provider_external_id": None,
    "default_variant": {"serving_size": 1, "serving_unit": "small", "calories": 80},
}
USDA_PEAR = {
    "name": "Pear, raw",
    "provider_type": "usda",
    "provider_external_id": "1000001",
    "default_variant": {"serving_size": 100, "serving_unit": "g", "calories": 60},
    "variants": [{"serving_size": 1, "serving_unit": "medium", "calories": 102}],
}
PEAR_MATCH = {"provider_type": "usda", "external_id": "1000001", "name": "Pear, raw"}


def apricots(spoken, quantity):
    return meal_item(
        spoken=spoken,
        match={"provider_type": "usda", "external_id": "1000002", "name": "Apricots, raw"},
        quantity=quantity,
        evidence=spoken,
    )


def test_food_search_offers_recent_and_own_foods_before_the_databases(
    client, worker_auth_headers, sparky
):
    sparky.history = [
        {
            "food_id": "food-bowl",
            "food_name": "Mushroom Risotto Bowl",
            "quantity": 340,
            "unit": "g",
            "serving_size": 340,
            "serving_unit": "g",
            "calories": 374,
            "entry_date": "2026-10-20",
        },
        {"food_id": "food-tea", "food_name": "Green tea", "entry_date": "2026-10-21"},
    ]
    sparky.foods["food-bowl"] = {
        "name": "Mushroom Risotto Bowl",
        "provider_type": "openfoodfacts",
        "provider_external_id": "0000000012345",
    }
    sparky.library = [{**RIPE_PEAR, "id": "food-risotto", "name": "Homemade mushroom risotto"}]
    response = client.get(
        "/api/v1/worker/food/search", params={"q": "mushroom risotto"}, headers=worker_auth_headers
    )
    assert response.status_code == 200, response.text
    candidates = response.json()["candidates"]
    # The recent bowl keeps its database identity and is not repeated from the search results.
    assert [(c["provider_type"], c["external_id"], c.get("source")) for c in candidates] == [
        ("openfoodfacts", "0000000012345", "recent"),
        ("sparkyfitness", "food-risotto", "your food"),
    ]
    assert candidates[0]["last_logged"] == {
        "quantity": 340,
        "unit": "g",
        "date": "2026-10-20",
        "times_in_30_days": 1,
    }


def test_a_bracketed_note_does_not_push_a_frequent_food_out_of_the_search(
    client, worker_auth_headers, sparky
):
    # "chicken" once offered meatballs, nuggets and a sandwich, not the saved side portion logged
    # many times, because the note in brackets diluted its name score.
    names = {
        "food-serving": "Chicken, side portion (90 kcal, 15 g protein)",
        "food-meatballs": "Freezer chicken meatballs",
        "food-nuggets": "Oven chicken nuggets",
        "food-sandwich": "Cafe chicken sandwich",
    }
    times = {"food-serving": 12, "food-meatballs": 1, "food-nuggets": 1, "food-sandwich": 1}
    sparky.history = [
        {"food_id": food_id, "food_name": names[food_id], "entry_date": "2026-12-01"}
        for food_id, count in times.items()
        for _ in range(count)
    ]
    sparky.foods = {food_id: {"name": name} for food_id, name in names.items()}
    response = client.get(
        "/api/v1/worker/food/search", params={"q": "chicken"}, headers=worker_auth_headers
    )
    assert response.status_code == 200, response.text
    assert response.json()["candidates"][0]["external_id"] == "food-serving"


def test_an_own_food_is_logged_by_name_in_its_own_serving(
    client, auth_headers, worker_auth_headers, sparky
):
    sparky.foods[RIPE_PEAR["id"]] = RIPE_PEAR
    item = meal_item(
        spoken="a ripe pear",
        match={
            "provider_type": "sparkyfitness",
            "external_id": RIPE_PEAR["id"],
            "name": "Ripe pear",
        },
        quantity=1,
        unit="small",
    )
    entry = submit(client, auth_headers, worker_auth_headers, [item])
    assert entry["proposals"][0]["state"] == "applied"
    assert sparky.library_logged[0]["food_name"] == "Ripe pear"
    assert sparky.library_logged[0]["unit"] == "small"
    assert sparky.logged == []


def test_a_guessed_weight_waits_in_review_and_the_owner_amount_is_logged(
    client, auth_headers, worker_auth_headers, sparky
):
    sparky.usda["1000001"] = USDA_PEAR
    item = meal_item(spoken="a ripe pear", match=PEAR_MATCH, quantity=200)
    entry = submit(client, auth_headers, worker_auth_headers, [item])
    proposal = entry["proposals"][0]
    assert proposal["state"] == "needs_review"
    assert proposal["state_reason"].startswith("Sol guessed 200 g for “a ripe pear”")
    assert sparky.logged == []

    review = client.get("/api/v1/food/review", headers=auth_headers).json()
    assert review[0]["match"]["name"] == "Pear, raw"
    assert (review[0]["quantity"], review[0]["unit"]) == (200, "g")

    applied = client.post(
        f"/api/v1/inbox/{entry['id']}/proposals/0/apply",
        headers=auth_headers,
        json={"quantity": 150, "unit": "g"},
    )
    assert applied.status_code == 200, applied.text
    proposal = applied.json()["proposals"][0]
    assert proposal["state"] == "applied"
    assert proposal["confirmed"] is True
    assert sparky.logged[0]["quantity"] == 150
    assert client.get("/api/v1/food/review", headers=auth_headers).json() == []


def test_known_amounts_are_logged_without_review(client, auth_headers, worker_auth_headers, sparky):
    sparky.usda["1000001"] = USDA_PEAR
    items = [
        # A weight the user said.
        meal_item(spoken="200 grams of pear", match=PEAR_MATCH, quantity=200),
        # A named household serving: 1 medium is 102 kcal at 60 kcal per 100 g, so 170 g.
        meal_item(spoken="two medium pears", match=PEAR_MATCH, quantity=340),
        # A serving unit rather than grams.
        meal_item(spoken="a pear", match=PEAR_MATCH, quantity=1, unit="medium"),
    ]
    entry = submit(client, auth_headers, worker_auth_headers, items)
    assert [p["state"] for p in entry["proposals"]] == ["applied"] * 3


def test_an_amount_from_the_owners_last_entry_is_logged_without_review(
    client, auth_headers, worker_auth_headers, sparky
):
    # "My normal pear": the PC reused the weight the user logged last time.
    sparky.usda["1000001"] = USDA_PEAR
    item = meal_item(
        spoken="my normal ripe pear",
        match=PEAR_MATCH,
        quantity=170,
        amount_source="your last logged amount (170 g on 2026-11-15)",
    )
    entry = submit(client, auth_headers, worker_auth_headers, [item])
    proposal = entry["proposals"][0]
    assert proposal["state"] == "applied"
    assert proposal["amount_source"].startswith("your last logged amount")
    assert sparky.logged[0]["quantity"] == 170


def test_a_serving_size_the_owner_never_named_is_still_a_guess(
    client, auth_headers, worker_auth_headers, sparky
):
    # 170 g is the food's "medium" pear, but the user only said "a ripe pear".
    sparky.usda["1000001"] = USDA_PEAR
    item = meal_item(spoken="a ripe pear", match=PEAR_MATCH, quantity=170)
    entry = submit(client, auth_headers, worker_auth_headers, [item])
    assert entry["proposals"][0]["state"] == "needs_review"


def test_a_confirmed_amount_per_item_is_trusted_next_time(
    client, auth_headers, worker_auth_headers, sparky
):
    first = submit(client, auth_headers, worker_auth_headers, [apricots("eight apricots", 280)])
    assert first["proposals"][0]["state"] == "needs_review"
    client.post(f"/api/v1/inbox/{first['id']}/proposals/0/apply", headers=auth_headers)

    # 210 g for six is the same 35 g per apricot; 300 g for six is not.
    later = submit(
        client,
        auth_headers,
        worker_auth_headers,
        [apricots("six apricots", 210), apricots("six apricots", 300)],
    )
    assert [p["state"] for p in later["proposals"]] == ["applied", "needs_review"]


@pytest.mark.parametrize(
    ("spoken", "count"),
    [
        ("a ripe pear", 1),
        ("six apricots", 6),
        ("one-third of a tub of Hillside's plain skyr", 1 / 3),
        ("a third of a packet of soup mix", 1 / 3),
        ("two thirds of the bag", 2 / 3),
        ("half a bag of frozen broccoli", 0.5),
        ("3 eggs", 3),
        ("1/2 cup of oats", 0.5),
        ("the whole bowl", 1),
    ],
)
def test_spoken_count(spoken, count):
    from app.services.meals import spoken_count

    assert spoken_count(spoken) == pytest.approx(count)


# --- A week against the goals ----------------------------------------------------------


def food_row(day, calories, protein, quantity=100, serving=100):
    return {
        "entry_date": day,
        "quantity": quantity,
        "serving_size": serving,
        "calories": calories,
        "protein": protein,
    }


def test_food_week_counts_logged_days_only_and_leaves_today_out():
    from datetime import date

    from app.services.meals import food_week

    sparky = FakeSparky()
    sparky.goals = {"calories": 1800, "protein": 100, "carbs": 225, "fat": 55}
    sparky.history = [
        # The week before (Nov 30 to Dec 6): 2 logged days, protein met on one.
        food_row("2026-12-01", 1800, 110),
        food_row("2026-12-02", 1300, 60),
        # This week (Dec 7 to 13, today the 11th).
        food_row("2026-12-07", 900, 55),
        food_row("2026-12-07T00:00:00", 900, 55),  # two entries the same day: 1800 cal, 110 g
        food_row("2026-12-08", 2100, 100, quantity=50, serving=100),  # half: 1050 cal, 50 g
        food_row("2026-12-10", 1950, 101),
        food_row("2026-12-11", 400, 30),  # today: shown, not counted
    ]
    week = food_week(sparky, date(2026, 12, 9), date(2026, 12, 11))
    assert week["available"] is True
    assert (week["start"], week["end"]) == (date(2026, 12, 7), date(2026, 12, 13))
    assert week["goals"] == {"calories": 1800, "protein": 100}
    by_day = {str(d["day"]): d for d in week["days"]}
    assert by_day["2026-12-07"] == {
        "day": date(2026, 12, 7),
        "logged": True,
        "complete": True,
        "calories": 1800,
        "protein": 110.0,
    }
    assert by_day["2026-12-09"]["logged"] is False
    today = by_day["2026-12-11"]
    assert today["complete"] is False and today["logged"] is True
    # Dec 7 (met, in band), 8 (missed, out of band), 10 (met, 1950 within 10%); 9 is a gap.
    assert week["summary"] == {
        "days": 4,
        "logged_days": 3,
        "protein_met_days": 2,
        "calories_in_band_days": 2,
        "average_protein": round((110 + 50 + 101) / 3, 1),
        "average_calories": round((1800 + 1050 + 1950) / 3),
    }
    assert week["previous"]["start"] == date(2026, 11, 30)
    assert week["previous"]["summary"]["logged_days"] == 2
    assert week["previous"]["summary"]["protein_met_days"] == 1


def test_food_week_without_goals_or_sparkyfitness():
    from datetime import date

    from app.services.meals import food_week

    sparky = FakeSparky()
    sparky.goals = SparkyError("forbidden")
    sparky.history = [food_row("2026-12-08", 1700, 90)]
    week = food_week(sparky, date(2026, 12, 8), date(2026, 12, 20))
    assert week["goals"] is None
    assert week["summary"]["protein_met_days"] is None
    assert week["summary"]["calories_in_band_days"] is None
    assert week["summary"]["logged_days"] == 1
    gone = food_week(None, date(2026, 12, 8), date(2026, 12, 20))
    assert (gone["available"], gone["reason"]) == (False, "SparkyFitness is not connected")


def test_food_week_endpoint(client, auth_headers, sparky):
    sparky.history = [food_row("2026-01-05", 1950, 120)]
    body = client.get("/api/v1/food/week?day=2026-01-07", headers=auth_headers).json()
    assert body["start"] == "2026-01-05" and body["end"] == "2026-01-11"
    assert body["summary"]["logged_days"] == 1
    assert body["summary"]["protein_met_days"] == 1
    assert body["calorie_band"] == 0.1
    assert client.get("/api/v1/food/week?day=2999-01-01", headers=auth_headers).status_code == 422
    assert client.get("/api/v1/food/week").status_code == 401


def test_worker_catalog_lists_the_most_logged_foods_and_logged_lifts(
    client, worker_auth_headers, sparky, session_factory, settings
):
    from datetime import date

    from app.models import GymExercise, GymSet, GymWorkout

    sparky.history = [
        {
            "food_name": "Northpeak Shake",
            "brand_name": "Northpeak",
            "entry_date": "2026-11-01",
        },
        {"food_name": "Ripe pear", "brand_name": None, "entry_date": "2026-11-02"},
        {
            "food_name": "Northpeak Shake",
            "brand_name": "Northpeak",
            "entry_date": "2026-11-03",
        },
        {"food_name": "  ", "brand_name": None, "entry_date": "2026-11-03"},
    ]
    with session_factory() as session:
        bench = GymExercise(user_id=settings.owner_id, name="Bench Press", equipment="barbell")
        curl = GymExercise(user_id=settings.owner_id, name="Hammer Curl", equipment="dumbbell")
        workout = GymWorkout(
            user_id=settings.owner_id,
            name="Push",
            habit_day=date(2026, 11, 3),
            started_at=datetime(2026, 11, 3, 15, 0, tzinfo=UTC),
        )
        session.add_all([bench, curl, workout])
        session.flush()
        session.add(
            GymSet(workout_id=workout.id, exercise_id=bench.id, position=1, weight=135, reps=8)
        )
        session.commit()

    catalog = client.get("/api/v1/worker/catalog", headers=worker_auth_headers).json()

    assert catalog["foods"] == [
        {"name": "Northpeak Shake", "brand": "Northpeak", "times": 2},
        {"name": "Ripe pear", "brand": None, "times": 1},
    ]
    # Only lifts with logged sets: the 150 seeded names would drown the speech hints.
    assert catalog["exercises"] == ["Bench Press"]


def test_worker_catalog_survives_a_sparky_outage(client, worker_auth_headers, sparky):
    def down(start_date, end_date):
        raise SparkyError("connection refused")

    sparky.entries_between = down
    catalog = client.get("/api/v1/worker/catalog", headers=worker_auth_headers)
    assert catalog.status_code == 200 and catalog.json()["foods"] == []
