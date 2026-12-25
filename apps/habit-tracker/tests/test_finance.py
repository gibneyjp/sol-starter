"""Money's real numbers from Sure: the route, the cache and the Sure client."""

from __future__ import annotations

import io
import json
import urllib.error
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import clock
from app.factory import create_app
from app.services import finance
from app.services.sure import SureClient, SureError, SureForbidden

NOW = datetime(2026, 12, 10, 20, 0, tzinfo=UTC)
KEY = "sure-read-key-for-tests"

SHEET = {
    "currency": "USD",
    "net_worth": {"amount": "3897.90", "currency": "USD", "formatted": "$3,897.90"},
    "assets": {"amount": "4310.40", "currency": "USD", "formatted": "$4,310.40"},
    "liabilities": {"amount": "412.5", "currency": "USD", "formatted": "$412.50"},
}
ACCOUNTS = [
    {
        "id": "00000000-0000-4000-8000-000000000001",
        "name": "Everyday Checking",
        "balance_cents": 86040,
        "currency": "USD",
        "classification": "asset",
        "account_type": "depository",
        "subtype": "checking",
        "status": "active",
        "institution_name": "Example Bank",
    },
    {
        "id": "00000000-0000-4000-8000-000000000002",
        "name": "Rainy Day Savings",
        "balance_cents": 345000,
        "currency": "USD",
        "classification": "asset",
        "account_type": "depository",
        "subtype": "savings",
        "status": "active",
        "institution_name": "Example Bank",
    },
    {
        "id": "00000000-0000-4000-8000-000000000003",
        "name": "Cash Back Card",
        "balance_cents": 41250,
        "currency": "USD",
        "classification": "liability",
        "account_type": "credit_card",
        "subtype": None,
        "status": "active",
        "institution_name": "Example Bank",
    },
    {
        "id": "00000000-0000-4000-8000-000000000004",
        "name": "Old card",
        "balance_cents": 0,
        "currency": "USD",
        "classification": "liability",
        "account_type": "credit_card",
        "status": "pending_deletion",
    },
]
SYNC = {
    "id": "s1",
    "status": "completed",
    "in_progress": False,
    "completed_at": "2026-12-10T19:48:34Z",
    "failed_at": None,
}


class FakeSure:
    def __init__(self):
        self.fail: Exception | None = None
        self.calls = 0
        self.sheet = dict(SHEET)
        self.rows = list(ACCOUNTS)
        self.sync = dict(SYNC)

    def balance_sheet(self):
        self.calls += 1
        if self.fail:
            raise self.fail
        return self.sheet

    def accounts(self):
        return self.rows

    def latest_sync(self):
        return self.sync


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
    response = client.get("/api/v1/finance", headers=auth_headers, params=params)
    assert response.status_code == 200
    return response.json()


def test_summary_from_sure(client, auth_headers):
    body = get(client, auth_headers)

    assert body["connected"] is True and body["stale"] is False and body["error"] is None
    assert body["currency"] == "USD"
    assert (body["net_worth_cents"], body["assets_cents"], body["liabilities_cents"]) == (
        389790,
        431040,
        41250,
    )
    assert [a["name"] for a in body["accounts"]] == [
        "Rainy Day Savings",
        "Everyday Checking",
        "Cash Back Card",
    ]
    assert body["accounts"][2]["classification"] == "liability"
    assert body["accounts"][0]["institution"] == "Example Bank"
    assert body["synced_at"].startswith("2026-12-10T19:48:34")
    assert body["sync_state"] == "ok"
    assert body["open_url"] == "https://sure.example.ts.net:3007/"


def test_answers_are_cached_for_five_minutes(client, auth_headers, sure, now):
    get(client, auth_headers)
    now["value"] = NOW + timedelta(minutes=4)
    get(client, auth_headers)
    assert sure.calls == 1
    now["value"] = NOW + timedelta(minutes=6)
    get(client, auth_headers)
    assert sure.calls == 2


def test_refresh_skips_the_cache_but_not_within_thirty_seconds(client, auth_headers, sure, now):
    get(client, auth_headers)
    now["value"] = NOW + timedelta(seconds=10)
    get(client, auth_headers, refresh="true")
    assert sure.calls == 1
    now["value"] = NOW + timedelta(seconds=45)
    get(client, auth_headers, refresh="true")
    assert sure.calls == 2


def test_sure_down_after_a_good_answer_serves_stale_numbers(client, auth_headers, sure, now):
    get(client, auth_headers)
    sure.fail = SureError("Sure is unreachable: timed out")
    now["value"] = NOW + timedelta(minutes=10)

    body = get(client, auth_headers)

    assert body["stale"] is True
    assert body["error"] == "Sure is unreachable: timed out"
    assert body["net_worth_cents"] == 389790


def test_sure_down_with_nothing_cached(client, auth_headers, sure):
    sure.fail = SureForbidden("Sure refused the API key (401)")

    body = get(client, auth_headers)

    assert body["connected"] is True and body["stale"] is False
    assert body["error"] == "Sure refused the API key (401)"
    assert body["net_worth_cents"] is None and body["accounts"] == []


def test_bad_payload_is_an_error_not_a_crash(client, auth_headers, sure):
    sure.sheet = {"currency": "USD", "net_worth": "lots"}

    body = get(client, auth_headers)

    assert body["error"] == "Sure's balance sheet had an unexpected shape"


def test_running_and_failed_syncs(client, auth_headers, sure, now):
    sure.sync = {"status": "syncing", "in_progress": True, "completed_at": None}
    assert get(client, auth_headers)["sync_state"] == "running"
    sure.sync = {"status": "failed", "in_progress": False, "failed_at": "2026-12-10T19:00:00Z"}
    now["value"] = NOW + timedelta(minutes=6)
    assert get(client, auth_headers)["sync_state"] == "failed"


def test_not_connected(settings, engine, session_factory, auth_headers):
    app = create_app(
        settings=settings, engine=engine, session_factory=session_factory, sure_factory=lambda: None
    )
    with TestClient(app) as unconnected:
        body = unconnected.get("/api/v1/finance", headers=auth_headers).json()

    assert body["connected"] is False
    assert body["error"] == "Sure is not connected yet"
    assert body["accounts"] == []


def test_default_factory_without_a_key_is_not_connected(
    settings, engine, session_factory, auth_headers
):
    app = create_app(settings=settings, engine=engine, session_factory=session_factory)
    with TestClient(app) as default:
        assert default.get("/api/v1/finance", headers=auth_headers).json()["connected"] is False


def test_needs_the_owner_token(client):
    assert client.get("/api/v1/finance").status_code == 401


# --- The Sure client -------------------------------------------------------------------------


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def capture(monkeypatch, answers):
    seen = []

    def urlopen(request, timeout):
        seen.append(request)
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return Response(json.dumps(answer).encode())

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    return seen


def test_client_sends_key_and_host(monkeypatch):
    seen = capture(monkeypatch, [SHEET])
    client = SureClient("http://sure-web:3000/", KEY, host="sure.example.ts.net")

    assert client.balance_sheet() == SHEET
    request = seen[0]
    assert request.full_url == "http://sure-web:3000/api/v1/balance_sheet"
    assert request.get_header("X-api-key") == KEY
    assert request.get_header("Host") == "sure.example.ts.net"


def test_client_reads_every_page_of_accounts(monkeypatch):
    page = {"accounts": ACCOUNTS[:2], "pagination": {"page": 1, "total_pages": 2}}
    last = {"accounts": ACCOUNTS[2:], "pagination": {"page": 2, "total_pages": 2}}
    seen = capture(monkeypatch, [page, last])

    rows = SureClient("http://sure-web:3000", KEY).accounts()

    assert len(rows) == 4 and len(seen) == 2
    assert "page=2" in seen[1].full_url and "per_page=100" in seen[1].full_url


def test_client_latest_sync_shapes(monkeypatch):
    capture(monkeypatch, [{"data": None}, {"data": SYNC}])
    client = SureClient("http://sure-web:3000", KEY)
    assert client.latest_sync() is None
    assert client.latest_sync() == SYNC


@pytest.mark.parametrize(
    ("error", "kind", "message"),
    [
        (
            urllib.error.HTTPError("u", 401, "no", {}, io.BytesIO(b"{}")),
            SureForbidden,
            "Sure refused the API key (401)",
        ),
        (
            urllib.error.HTTPError("u", 500, "x", {}, io.BytesIO(b"secret detail")),
            SureError,
            "Sure returned 500",
        ),
        (
            urllib.error.URLError("Name or service not known"),
            SureError,
            "Sure is unreachable: Name or service not known",
        ),
    ],
)
def test_client_errors_never_carry_the_key(monkeypatch, error, kind, message):
    capture(monkeypatch, [error])
    with pytest.raises(kind) as raised:
        SureClient("http://sure-web:3000", KEY).balance_sheet()
    assert str(raised.value) == message
    assert KEY not in str(raised.value)


def test_client_needs_a_key():
    with pytest.raises(SureError):
        SureClient("http://sure-web:3000", "")


def test_cents_rounds_decimal_amounts():
    assert finance._cents({"amount": "0.1"}) == 10
    assert finance._cents({"amount": "-12.345"}) == -1234
