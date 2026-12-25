"""Money's real numbers for the Sol app: net worth and account balances from Sure.

Read-only. Each answer is built from three Sure reads (balance sheet, accounts, latest sync) and
kept for ``CACHE_SECONDS`` so opening Manage again does not call Sure each time. When Sure fails,
the last good answer is served with ``stale`` set and the error, so the phone keeps its numbers.
Nothing here logs amounts or the key.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from app.services.sure import SureClient, SureError

CACHE_SECONDS = 300
# A pull to refresh may skip the cache, but not more often than this.
MIN_REFRESH_SECONDS = 30
NOT_CONNECTED = "Sure is not connected yet"
HIDDEN_STATUSES = {"disabled", "pending_deletion"}


@dataclass
class FinanceCache:
    lock: threading.Lock = field(default_factory=threading.Lock)
    fetched_at: datetime | None = None
    data: dict[str, Any] | None = None


def _cents(money: Any) -> int:
    """Sure's Money JSON (``{"amount": "12.34", "currency": "USD", "formatted": ...}``) in cents."""
    if not isinstance(money, dict):
        raise SureError("Sure's balance sheet had an unexpected shape")
    try:
        return int((Decimal(str(money["amount"])) * 100).to_integral_value())
    except (KeyError, InvalidOperation, ValueError) as exc:
        raise SureError("Sure's balance sheet had an unexpected shape") from exc


def _account(row: dict[str, Any]) -> dict[str, Any] | None:
    if row.get("status") in HIDDEN_STATUSES:
        return None
    try:
        balance = int(row["balance_cents"])
        name = str(row["name"])
    except (KeyError, TypeError, ValueError) as exc:
        raise SureError("Sure's account list had an unexpected shape") from exc
    classification = row.get("classification")
    return {
        "id": str(row.get("id") or ""),
        "name": name[:120],
        "classification": classification if classification in {"asset", "liability"} else "asset",
        "account_type": row.get("account_type") or None,
        "subtype": row.get("subtype") or None,
        "institution": row.get("institution_name") or None,
        "balance_cents": balance,
        "currency": str(row.get("currency") or "USD"),
    }


def _synced_at(sync: dict[str, Any] | None) -> tuple[str | None, str | None]:
    """The latest sync's finish time and its state (``ok``, ``running`` or ``failed``)."""
    if not sync:
        return None, None
    if sync.get("in_progress"):
        return sync.get("completed_at"), "running"
    if sync.get("status") == "failed" or sync.get("failed_at"):
        return sync.get("failed_at"), "failed"
    return sync.get("completed_at"), "ok"


def _order(account: dict[str, Any]) -> tuple:
    # Assets first, then what is owed; within each, the biggest balance first.
    return (account["classification"] != "asset", -abs(account["balance_cents"]), account["name"])


def build_summary(client: SureClient) -> dict[str, Any]:
    sheet = client.balance_sheet()
    accounts = [a for a in (_account(row) for row in client.accounts()) if a is not None]
    synced_at, sync_state = _synced_at(client.latest_sync())
    return {
        "currency": str(sheet.get("currency") or "USD"),
        "net_worth_cents": _cents(sheet.get("net_worth")),
        "assets_cents": _cents(sheet.get("assets")),
        "liabilities_cents": _cents(sheet.get("liabilities")),
        "accounts": sorted(accounts, key=_order),
        "synced_at": synced_at,
        "sync_state": sync_state,
    }


def _empty() -> dict[str, Any]:
    return {
        "currency": None,
        "net_worth_cents": None,
        "assets_cents": None,
        "liabilities_cents": None,
        "accounts": [],
        "synced_at": None,
        "sync_state": None,
    }


def summary(
    client: SureClient | None,
    cache: FinanceCache,
    *,
    now: datetime,
    refresh: bool = False,
    public_url: str = "",
) -> dict[str, Any]:
    base = {"open_url": public_url or None}
    if client is None:
        return {
            **_empty(),
            **base,
            "connected": False,
            "stale": False,
            "error": NOT_CONNECTED,
            "fetched_at": None,
        }
    with cache.lock:
        age = (now - cache.fetched_at) if cache.fetched_at else None
        limit = timedelta(seconds=MIN_REFRESH_SECONDS if refresh else CACHE_SECONDS)
        if cache.data is not None and age is not None and age < limit:
            return {
                **cache.data,
                **base,
                "connected": True,
                "stale": False,
                "error": None,
                "fetched_at": cache.fetched_at.isoformat(),
            }
        try:
            data = build_summary(client)
        except SureError as exc:
            if cache.data is not None:
                return {
                    **cache.data,
                    **base,
                    "connected": True,
                    "stale": True,
                    "error": str(exc)[:200],
                    "fetched_at": cache.fetched_at.isoformat(),
                }
            return {
                **_empty(),
                **base,
                "connected": True,
                "stale": False,
                "error": str(exc)[:200],
                "fetched_at": None,
            }
        cache.data, cache.fetched_at = data, now
        return {
            **data,
            **base,
            "connected": True,
            "stale": False,
            "error": None,
            "fetched_at": now.isoformat(),
        }
