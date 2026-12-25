"""Money analytics from Sure: what counts, full periods, limits, the route and cache."""

from __future__ import annotations

import io
import json
import statistics
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import clock
from app.factory import create_app
from app.services import finance_analytics as fa
from app.services.sure import SureClient, SureError

# 01:30 UTC on Dec 12 is still Dec 11 in New York, the user's day.
NOW = datetime(2026, 12, 12, 1, 30, tzinfo=UTC)
TODAY = date(2026, 12, 11)
KEY = "sure-read-key-for-tests"

CATS = [
    {"id": "food", "name": "Food & Drink", "color": "#f97316", "parent": None},
    {
        "id": "rest",
        "name": "Restaurants",
        "color": "#f97316",
        "parent": {"id": "food", "name": "Food & Drink"},
    },
    {"id": "groc", "name": "Groceries", "color": "#407706", "parent": None},
    {"id": "shop", "name": "Shopping", "color": "#3b82f6", "parent": None},
    {"id": "misc", "name": "Miscellaneous", "color": "#737373", "parent": None},
    {"id": "inc", "name": "Income", "color": "#e99537", "parent": None},
    {
        "id": "studio",
        "name": "Example Studio",
        "color": "#e99537",
        "parent": {"id": "inc", "name": "Income"},
    },
    {
        "id": "weekend",
        "name": "Weekend Job",
        "color": "#e99537",
        "parent": {"id": "inc", "name": "Income"},
    },
]


def row(day, amount, cat=None, kind="standard", name="Shop - SHOP 123", merchant=None, **extra):
    c = next((x for x in CATS if x["id"] == cat), None)
    return {
        "id": f"t-{day}-{amount}-{cat}",
        "date": day,
        "amount_decimal": str(amount),
        "currency": "USD",
        "kind": kind,
        "excluded": False,
        "split_parent": False,
        "name": name,
        "category": {"id": c["id"], "name": c["name"], "color": c["color"]} if c else None,
        "merchant": {"id": "m", "name": merchant} if merchant else None,
        "account": {"id": "a1", "name": "Everyday Checking", "account_type": "depository"},
        **extra,
    }


ROWS = [
    # September: history starts on the 12th, so September is not a full month.
    row("2026-09-12", "64.00", "groc", merchant="Green Basket"),
    # October.
    row("2026-10-03", "90.00", "groc", merchant="Green Basket"),
    row("2026-10-17", "60.00", "groc", merchant="Farm Stand"),
    row("2026-10-09", "24.00", "rest", merchant="Noodle Bar"),
    row("2026-10-11", "170.00", "shop", name="Webshop - WEBSHOP ORDER"),
    row("2026-10-20", "-15.00", "shop", name="Webshop - WEBSHOP REFUND"),
    row("2026-10-14", "45.00", "misc", name="PAY A FRIEND"),
    row("2026-10-15", "-27.00", "misc", name="PAY A FRIEND"),
    row("2026-10-29", "-1240.00", "studio", name="EXAMPLE STUDIO"),
    row("2026-10-16", "-75.00", "weekend", name="WEEKEND JOB PAY"),
    row("2026-10-14", "700.00", None, kind="funds_movement", name="Withdrawal to savings"),
    row("2026-10-14", "-700.00", None, kind="funds_movement", name="Deposit from checking"),
    row("2026-10-21", "320.00", None, kind="cc_payment", name="CARD PAYMENT"),
    row("2026-10-22", "88.00", "shop", excluded=True, name="Left out by the user"),
    row("2026-10-23", "-450.00", None, name="Branch Deposit"),
    # November.
    row("2026-11-05", "274.00", "groc", merchant="Green Basket"),
    row("2026-11-07", "12.00", "rest", merchant="Noodle Bar"),
    row("2026-11-12", "95.00", "shop", name="Webshop - WEBSHOP ORDER"),
    row("2026-11-30", "-1240.00", "studio", name="EXAMPLE STUDIO"),
    # December so far: Dec 7 is a Monday, so the 8th is this week.
    row("2026-12-02", "70.00", "shop", name="Homeware - HOMEWARE 0042"),
    row("2026-12-08", "55.00", "groc", merchant="Green Basket"),
]


class FakeSure:
    def __init__(self, rows=None, older=False):
        self.rows = list(ROWS if rows is None else rows)
        self.older = older
        self.fail: Exception | None = None
        self.calls = 0
        self.asked = []

    def transactions(self, start_date, end_date):
        self.calls += 1
        self.asked.append((start_date, end_date))
        if self.fail:
            raise self.fail
        return [r for r in self.rows if start_date <= r["date"] <= end_date]

    def categories(self):
        return CATS

    def has_transactions_before(self, day):
        return self.older


def build(sure=None, months=4):
    return fa.build_analytics(sure or FakeSure(), today=TODAY, months=months)


def cat(body, name):
    return next(c for c in body["categories"] if c["name"] == name)


def test_months_and_what_counts():
    body = build()
    months = {m["month"]: m for m in body["months"]}
    assert list(months) == ["2026-09", "2026-10", "2026-11", "2026-12"]
    assert body["start"] == "2026-09-01" and body["covered_from"] == "2026-09-12"
    assert [m["full"] for m in months.values()] == [False, True, True, False]
    assert months["2026-12"]["current"] is True
    # October: groceries 150 + restaurants 24 + shopping 155 (a refund lowers it) + misc 18.
    assert months["2026-10"]["spending_cents"] == 34700
    assert months["2026-10"]["income_cents"] == 131500
    assert months["2026-10"]["unplaced_in_cents"] == 45000
    assert months["2026-10"]["net_cents"] == 131500 - 34700
    # Transfers, a card payment and an excluded row are left out.
    assert body["totals"]["left_out_rows"] == 4
    assert months["2026-11"]["spending_cents"] == 38100


def test_categories_roll_up_to_their_top_level():
    body = build()
    food = cat(body, "Food & Drink")
    assert food["total_cents"] == 3600
    assert food["subcategories"] == [{"name": "Restaurants", "total_cents": 3600}]
    assert food["sure_color"] == "#f97316"
    assert "Income" not in [c["name"] for c in body["categories"]]
    assert [c["name"] for c in body["categories"]][0] == "Groceries"


def test_full_month_stats_limits_and_trend():
    body = build()
    g = cat(body, "Groceries")
    assert (g["avg_month_cents"], g["median_month_cents"]) == (21200, 21200)
    # The median of full months ($212) rounded up to the next $10.
    assert g["suggested_month_cents"] == 22000 and g["limit_basis"] == "median"
    assert g["trend"] == "up"
    assert (g["this_month_cents"], g["this_week_cents"]) == (5500, 5500)
    assert g["total_cents"] == 54300
    s = cat(body, "Shopping")
    assert s["median_month_cents"] == 12500 and s["trend"] == "down"
    m = cat(body, "Miscellaneous")
    assert m["median_month_cents"] == 900 and m["suggested_month_cents"] == 1000
    assert body["full_weeks"] == 12
    # The week's limit is the month's over 52 / 12 weeks, up to the next $5: $220 / 4.33 = $50.77.
    assert g["suggested_week_cents"] == 5500


def test_totals_and_suggested_overall_limit():
    t = build()["totals"]
    assert t["median_month_cents"] == 36400
    # "Typical" is the median for the week too, overall as per category; the mean stays as the
    # average.
    weeks = [w["spending_cents"] for w in build()["weeks"] if w["full"]]
    assert t["median_week_cents"] == round(statistics.median(weeks))
    assert t["avg_week_cents"] == round(sum(weeks) / len(weeks))
    assert t["median_week_cents"] != t["avg_week_cents"]
    assert t["suggested_month_cents"] == 37000 and t["limit_basis"] == "median"
    assert t["suggested_week_cents"] == 9000
    assert t["this_month_cents"] == 12500 and t["this_week_cents"] == 5500
    assert t["income_cents"] == 255500 and t["unplaced_in_cents"] == 45000


def test_month_pace_follows_how_full_months_ran_not_a_straight_line():
    # A large bill lands on the 1st. On the 3rd this month has spent $920 and each full month
    # had spent $920 by its 3rd and $1,710 in all: on pace, not "far over" a straight line
    # ($1,710 x 3 / 31 = $165).
    pace = fa.month_pace(92000, [171000, 171000], [92000, 92000])
    assert pace == {"typical_by_today": 92000, "forecast": 171000, "low": 171000, "high": 171000}
    # Two months that ran differently after today give a range around the median.
    pace = fa.month_pace(5000, [30000, 50000], [10000, 10000])
    assert (pace["forecast"], pace["low"], pace["high"]) == (35000, 25000, 45000)
    # No full month: nothing is guessed.
    assert fa.month_pace(5000, [], []) == {
        "typical_by_today": None,
        "forecast": None,
        "low": None,
        "high": None,
    }


def test_month_pace_in_the_answer():
    body = build()
    t = body["totals"]
    # By the 11th, October had spent $284 and November $286; after it, $63 and $95.
    assert t["typical_by_today_cents"] == 28500
    assert t["forecast_month_cents"] == 12500 + 7900
    assert (t["forecast_low_cents"], t["forecast_high_cents"]) == (18800, 22000)
    assert t["days_left"] == 20
    g = cat(body, "Groceries")
    # Groceries by the 11th: $90 and $274; after it: $60 and $0.
    assert (g["typical_by_today_cents"], g["forecast_month_cents"]) == (18200, 5500 + 3000)
    thin = build(FakeSure([row("2026-12-02", "100.00", "groc")]), months=1)
    assert thin["totals"]["forecast_month_cents"] is None
    assert thin["totals"]["typical_by_today_cents"] is None
    assert cat(thin, "Groceries")["forecast_month_cents"] is None


def buy(day, cents, name, category="shop"):
    return {"date": day, "name": name, "amount_cents": cents, "category": category, "account": ""}


def test_recurring_finds_steady_charges_and_skips_look_alikes():
    today = date(2026, 12, 11)
    rows = [
        # A monthly subscription, a 5% price rise in December: still one (the typical amount is
        # the median, $12.99).
        *(buy(d, 1299, "Filmbox", "ent") for d in ("2026-09-03", "2026-10-03", "2026-11-03")),
        buy("2026-12-03", 1364, "Filmbox", "ent"),
        # A weekly class at the same price.
        *(buy(f"2026-11-{d:02d}", 1200, "Climbing class") for d in (6, 13, 20, 27)),
        buy("2026-12-04", 1200, "Climbing class"),
        # Every week at the shop, a different basket each time: not recurring.
        *(
            buy(f"2026-11-{d:02d}", c, "Green Basket", "groc")
            for d, c in ((2, 4000), (9, 11000), (16, 6500), (23, 9000), (30, 2500))
        ),
        # Monthly until September, then cancelled: not still going.
        *(buy(d, 899, "Old app") for d in ("2026-07-10", "2026-08-10", "2026-09-10")),
        # Only twice so far.
        *(buy(d, 500, "New app") for d in ("2026-11-01", "2026-12-01")),
        # A skipped month breaks the schedule rather than being guessed.
        *(buy(d, 1099, "Tunebox", "ent") for d in ("2026-08-15", "2026-09-15", "2026-11-15")),
        # A refund (negative) is never a charge.
        *(buy(d, -1299, "Refunder") for d in ("2026-09-01", "2026-10-01", "2026-11-01")),
    ]
    found = fa.find_recurring(rows, today)
    assert [r["name"] for r in found] == ["Climbing class", "Filmbox"]
    climbing, filmbox = found
    assert (climbing["cadence"], climbing["every_days"], climbing["count"], climbing["next"]) == (
        "weekly",
        7,
        5,
        "2026-12-11",
    )
    # A weekly $12 is $52 in an average month.
    assert climbing["monthly_cents"] == 5200 and climbing["category"] == "shop"
    assert (filmbox["cadence"], filmbox["amount_cents"], filmbox["monthly_cents"]) == (
        "monthly",
        1299,
        1299,
    )
    assert (filmbox["first"], filmbox["last"], filmbox["next"]) == (
        "2026-09-03",
        "2026-12-03",
        "2027-01-02",
    )
    assert fa.find_recurring([], today) == []


def test_unusual_purchases_against_the_payee_then_the_category():
    from app.services.finance_analytics import find_unusual

    today = date(2026, 12, 11)
    rows = [
        # A grocer at about $40 four times, then $150 (over 3x $40): unusual by payee.
        *[buy(f"2026-10-{d:02d}", 4000, "Grocer", "groc") for d in (3, 10, 17, 24)],
        buy("2026-12-05", 15000, "Grocer", "groc"),
        # $110 at the grocer (2.75x): not unusual.
        buy("2026-12-06", 11000, "Grocer", "groc"),
        # Twenty shop charges of $10 to $29, then a new shop at $200: unusual by category.
        *[buy(f"2026-09-{d:02d}", 1000 + d * 100, f"Shop {d}") for d in range(1, 21)],
        buy("2026-12-08", 20000, "New shop"),
        # A big charge before the last 30 days: left out.
        buy("2026-10-30", 90000, "Grocer", "groc"),
        # Over the bar but under the $50 floor: left out.
        buy("2026-12-09", 4900, "Shop 3"),
    ]
    found = find_unusual(rows, today)
    assert [(u["name"], u["basis"], u["amount_cents"]) for u in found] == [
        ("New shop", "category", 20000),
        ("Grocer", "payee", 15000),
    ]
    grocer = found[1]
    # Five earlier grocer charges (the October $900 one too); their median is still $40.
    assert (grocer["typical_cents"], grocer["of"]) == (4000, 5)
    assert found[0]["of"] == 20
    # Too few earlier charges anywhere: nothing is called unusual.
    assert find_unusual([buy("2026-12-01", 50000, "Anything")], today) == []


def test_recurring_in_the_answer():
    rows = [
        *(row(d, "12.99", "shop", merchant="Filmbox") for d in ("2026-09-20", "2026-10-20")),
        row("2026-11-20", "12.99", "shop", merchant="Filmbox"),
    ]
    body = build(FakeSure(ROWS + rows))
    assert [(r["name"], r["monthly_cents"]) for r in body["recurring"]] == [("Filmbox", 1299)]
    assert body["totals"]["recurring_month_cents"] == 1299


def test_income_sources_payees_largest_and_unplaced():
    body = build()
    assert [(s["name"], s["total_cents"]) for s in body["income_sources"]] == [
        ("Example Studio", 248000),
        ("Weekend Job", 7500),
    ]
    payees = {p["name"]: p for p in body["payees"]}
    assert payees["Green Basket"]["total_cents"] == 48300
    assert payees["Green Basket"]["count"] == 4
    # A cleaned name before " - " when Sure has no merchant.
    assert payees["Webshop"]["total_cents"] == 26500
    assert payees["Webshop"]["category"] == "shop"
    assert (body["largest"][0]["name"], body["largest"][0]["amount_cents"]) == (
        "Green Basket",
        27400,
    )
    assert body["largest"][0]["category"] == "groc"
    assert body["unplaced"] == [
        {
            "date": "2026-10-23",
            "name": "Branch Deposit",
            "amount_cents": 45000,
            "account": "Everyday Checking",
        }
    ]


def test_no_full_month_uses_a_labelled_estimate():
    rows = [row("2026-12-02", "100.00", "groc"), row("2026-12-09", "50.00", "groc")]
    body = build(FakeSure(rows), months=1)
    g = cat(body, "Groceries")
    assert body["full_months"] == 0 and g["median_month_cents"] is None and g["trend"] is None
    # $150 over Dec 2..11 (10 days) times 30.44 days = $456.56, rounded up to $460.
    assert g["suggested_month_cents"] == 46000 and g["limit_basis"] == "estimate"
    # The month's limit over 4.33 weeks, up to the next $5.
    assert g["suggested_week_cents"] == 11000


def test_months_before_the_history_are_not_drawn():
    body = build(months=6)
    assert body["start"] == "2026-07-01" and body["months"][0]["month"] == "2026-09"
    assert body["weeks"][0]["week"] == "2026-09-07"


def test_older_history_makes_the_first_month_full():
    body = build(FakeSure(older=True))
    assert body["covered_from"] == "2026-09-01"
    assert [m["full"] for m in body["months"]] == [True, True, True, False]


def test_investment_contributions_are_invested_not_spent():
    rows = [row("2026-11-03", "130.00", None, kind="investment_contribution", name="To brokerage")]
    body = build(FakeSure(rows), months=2)
    nov = next(m for m in body["months"] if m["month"] == "2026-11")
    assert nov["invested_cents"] == 13000 and nov["spending_cents"] == 0


def test_uncategorized_spending_has_its_own_row():
    body = build(FakeSure([row("2026-11-03", "12.00", None, name="MYSTERY CO")]), months=2)
    assert cat(body, "Uncategorized")["key"] == fa.UNCATEGORIZED


def test_bad_rows_are_an_error():
    with pytest.raises(SureError):
        build(FakeSure([{**row("2026-11-03", "1"), "amount_decimal": "x"}]))


def test_limits_round_up_and_never_go_negative():
    assert fa.ceil_to(-500, 10) == 0 and fa.ceil_to(1, 10) == 1000 and fa.ceil_to(1000, 10) == 1000
    assert fa.suggest_month_limit([], 0, 10) == (0, "none")
    assert fa.suggest_week_limit(0) == 0


# ---- The route and the cache -----------------------------------------------------------------


@pytest.fixture
def sure():
    return FakeSure()


@pytest.fixture
def now():
    return {"value": NOW}


@pytest.fixture
def client(settings, engine, session_factory, sure, now, monkeypatch):
    monkeypatch.setattr(clock, "system_now", lambda: now["value"])
    settings.sure_public_url = "https://sure.example.ts.net:3007/"
    app = create_app(
        settings=settings, engine=engine, session_factory=session_factory, sure_factory=lambda: sure
    )
    with TestClient(app) as value:
        yield value


def get(client, auth_headers, **params):
    response = client.get("/api/v1/finance/analytics", headers=auth_headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_route_uses_the_owners_day(client, auth_headers, sure):
    body = get(client, auth_headers, months=4)
    assert body["connected"] is True and body["error"] is None and body["stale"] is False
    assert body["today"] == "2026-12-11"
    assert sure.asked[0] == ("2026-09-01", "2026-12-11")
    assert body["open_url"] == "https://sure.example.ts.net:3007/"
    assert body["totals"]["suggested_month_cents"] == 37000


def test_route_caches_per_month_count(client, auth_headers, sure, now):
    get(client, auth_headers, months=4)
    get(client, auth_headers, months=4)
    assert sure.calls == 1
    get(client, auth_headers, months=2)
    assert sure.calls == 2
    now["value"] = NOW + timedelta(minutes=6)
    get(client, auth_headers, months=4)
    assert sure.calls == 3


def test_route_refresh_and_stale(client, auth_headers, sure, now):
    get(client, auth_headers)
    now["value"] = NOW + timedelta(seconds=40)
    get(client, auth_headers, refresh=True)
    assert sure.calls == 2
    sure.fail = SureError("Sure is unreachable: timed out")
    now["value"] = NOW + timedelta(minutes=10)
    body = get(client, auth_headers)
    assert body["stale"] is True and body["error"].startswith("Sure is unreachable")
    assert body["totals"]["spending_cents"] > 0


def test_route_error_with_nothing_cached(client, auth_headers, sure):
    sure.fail = SureError("Sure returned 500")
    body = get(client, auth_headers)
    assert (
        body["connected"] is True
        and body["error"] == "Sure returned 500"
        and body["totals"] is None
    )


def test_route_months_are_bounded(client, auth_headers):
    assert (
        client.get(
            "/api/v1/finance/analytics", headers=auth_headers, params={"months": 0}
        ).status_code
        == 422
    )
    assert (
        client.get(
            "/api/v1/finance/analytics", headers=auth_headers, params={"months": 25}
        ).status_code
        == 422
    )


def test_route_not_connected(settings, engine, session_factory, auth_headers):
    app = create_app(
        settings=settings, engine=engine, session_factory=session_factory, sure_factory=lambda: None
    )
    with TestClient(app) as c:
        body = get(c, auth_headers)
    assert (
        body["connected"] is False
        and body["error"] == "Sure is not connected yet"
        and body["categories"] == []
    )


def test_route_needs_the_owner_token(client):
    assert client.get("/api/v1/finance/analytics").status_code in {401, 403}


# ---- The Sure client's new reads ---------------------------------------------------------------


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def capture(monkeypatch, answers):
    seen = []

    def urlopen(request, timeout):
        seen.append(request)
        return Response(json.dumps(answers.pop(0)).encode())

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    return seen


def test_client_reads_every_page_of_transactions(monkeypatch):
    seen = capture(
        monkeypatch,
        [
            {"transactions": ROWS[:2], "pagination": {"page": 1, "total_pages": 2}},
            {"transactions": ROWS[2:3], "pagination": {"page": 2, "total_pages": 2}},
        ],
    )
    got = SureClient("http://sure-web:3000", KEY).transactions("2026-09-01", "2026-12-11")
    assert len(got) == 3
    assert "start_date=2026-09-01" in seen[0].full_url and "per_page=100" in seen[0].full_url
    assert "page=2" in seen[1].full_url


def test_client_stops_at_the_page_cap(monkeypatch):
    pages = [{"transactions": [], "pagination": {"total_pages": 99}} for _ in range(60)]
    capture(monkeypatch, pages)
    with pytest.raises(SureError, match="choose fewer months"):
        SureClient("http://sure-web:3000", KEY).transactions("2024-01-01", "2026-12-11")


def test_client_history_probe_and_categories(monkeypatch):
    capture(
        monkeypatch,
        [
            {"transactions": [ROWS[0]], "pagination": {}},
            {"categories": CATS, "pagination": {"total_pages": 1}},
        ],
    )
    client = SureClient("http://sure-web:3000", KEY)
    assert client.has_transactions_before("2026-08-31") is True
    assert len(client.categories()) == len(CATS)


def test_client_rejects_odd_shapes(monkeypatch):
    capture(monkeypatch, [{"nope": 1}])
    with pytest.raises(SureError):
        SureClient("http://sure-web:3000", KEY).transactions("2026-09-01", "2026-12-11")
