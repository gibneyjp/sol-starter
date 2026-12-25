"""Read-only client for the user's Sure finance app.

Sure keeps the bank links (Plaid), balances and transactions; Sol only reads summaries through
Sure's own API with a key that has the ``read`` scope. The response shapes pinned here are those
of Sure 2026.11.30 (``app/controllers/api/v1/balance_sheet_controller.rb``,
``app/views/api/v1/accounts/_account.json.jbuilder``, ``app/views/api/v1/syncs/_sync.json``,
``app/views/api/v1/transactions/_transaction.json.jbuilder`` and the categories views).
Error messages never carry the key or any amount.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

# Accounts come in pages of at most 100; five pages is far more than one person's accounts.
MAX_PAGES = 5
# Transactions come 100 a page; 40 pages (4,000 rows) covers two years of one person's banking.
MAX_TRANSACTION_PAGES = 40


class SureError(RuntimeError):
    pass


class SureForbidden(SureError):
    """Sure refused the key (wrong, revoked, or without the read scope)."""


class SureClient:
    def __init__(
        self, base_url: str, api_key: str, *, host: str = "", timeout_seconds: float = 8
    ) -> None:
        if not api_key:
            raise SureError("Sure is not connected (no API key configured)")
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.host = host.strip()
        self.timeout_seconds = timeout_seconds

    def _get(self, path: str, query: dict[str, Any] | None = None) -> Any:
        url = f"{self.base_url}/api/v1{path}"
        if query:
            url = f"{url}?{urllib.parse.urlencode(query)}"
        headers = {"X-Api-Key": self.api_key, "Accept": "application/json"}
        if self.host:
            headers["Host"] = self.host
            # TLS ends at the reverse proxy; Sure trusts this header (RAILS_ASSUME_SSL).
            headers["X-Forwarded-Proto"] = "https"
        request = urllib.request.Request(url, method="GET", headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_seconds) as response:
                payload = response.read()
        except urllib.error.HTTPError as exc:
            if exc.code in {401, 403}:
                raise SureForbidden(f"Sure refused the API key ({exc.code})") from exc
            if exc.code == 429:
                raise SureError("Sure is rate limiting the API key; try again shortly") from exc
            raise SureError(f"Sure returned {exc.code}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise SureError(f"Sure is unreachable: {reason}") from exc
        try:
            return json.loads(payload) if payload else None
        except ValueError as exc:
            raise SureError("Sure answered with something that is not JSON") from exc

    def balance_sheet(self) -> dict[str, Any]:
        result = self._get("/balance_sheet")
        if not isinstance(result, dict):
            raise SureError("Sure's balance sheet had an unexpected shape")
        return result

    def accounts(self) -> list[dict[str, Any]]:
        accounts: list[dict[str, Any]] = []
        for page in range(1, MAX_PAGES + 1):
            result = self._get("/accounts", {"page": page, "per_page": 100})
            if not isinstance(result, dict) or not isinstance(result.get("accounts"), list):
                raise SureError("Sure's account list had an unexpected shape")
            accounts.extend(result["accounts"])
            pagination = result.get("pagination") or {}
            if page >= int(pagination.get("total_pages") or 1):
                break
        return accounts

    def transactions(self, start_date: str, end_date: str) -> list[dict[str, Any]]:
        """Every transaction dated start_date..end_date (ISO days, inclusive), newest first.

        Shape pinned from Sure 2026.11.30 (``api/v1/transactions/_transaction.json.jbuilder``):
        ``amount_decimal`` (string, positive = money out), ``date``, ``kind``, ``excluded``,
        ``split_parent``, ``name``, ``currency``, ``classification``, ``category`` ({id, name} or
        null), ``merchant`` ({id, name} or null), ``account`` ({id, name, account_type}).
        """
        rows: list[dict[str, Any]] = []
        query = {"start_date": start_date, "end_date": end_date, "per_page": 100}
        for page in range(1, MAX_TRANSACTION_PAGES + 1):
            result = self._get("/transactions", {**query, "page": page})
            if not isinstance(result, dict) or not isinstance(result.get("transactions"), list):
                raise SureError("Sure's transaction list had an unexpected shape")
            rows.extend(result["transactions"])
            pagination = result.get("pagination") or {}
            if page >= int(pagination.get("total_pages") or 1):
                return rows
        raise SureError("Sure has more transactions than Sol reads at once; choose fewer months")

    def has_transactions_before(self, day: str) -> bool:
        """Whether any transaction is dated on or before ``day`` (one row asked for)."""
        result = self._get("/transactions", {"end_date": day, "per_page": 1, "page": 1})
        if not isinstance(result, dict) or not isinstance(result.get("transactions"), list):
            raise SureError("Sure's transaction list had an unexpected shape")
        return bool(result["transactions"])

    def categories(self) -> list[dict[str, Any]]:
        """Every category: ``id``, ``name``, ``color``, ``parent`` ({id, name} or null)."""
        rows: list[dict[str, Any]] = []
        for page in range(1, MAX_PAGES + 1):
            result = self._get("/categories", {"page": page, "per_page": 100})
            if not isinstance(result, dict) or not isinstance(result.get("categories"), list):
                raise SureError("Sure's category list had an unexpected shape")
            rows.extend(result["categories"])
            pagination = result.get("pagination") or {}
            if page >= int(pagination.get("total_pages") or 1):
                break
        return rows

    def latest_sync(self) -> dict[str, Any] | None:
        # ``{"data": null}`` before the first sync, else ``{"data": {...}}``.
        result = self._get("/syncs/latest")
        data = result.get("data") if isinstance(result, dict) else None
        return data if isinstance(data, dict) else None
