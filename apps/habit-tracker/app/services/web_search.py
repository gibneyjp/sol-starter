"""Web search for foods the databases could not match, via Sol's private SearXNG.

Only result links, titles, and snippets are returned. The PC fetches and reads the pages, so the
Pi never downloads arbitrary web content.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


class WebSearchError(RuntimeError):
    pass


def search_web(
    base_url: str, query: str, limit: int = 8, timeout: float = 15
) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({"q": query, "format": "json", "safesearch": 1})
    request = urllib.request.Request(
        f"{base_url.rstrip('/')}/search?{params}",
        # SearXNG's bot detection expects a client address header even with the limiter off.
        headers={"Accept": "application/json", "X-Real-IP": "127.0.0.1"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            data = json.loads(response.read())
    except (urllib.error.URLError, json.JSONDecodeError) as exc:
        raise WebSearchError(f"web search is unavailable: {exc}") from exc
    results = []
    for row in data.get("results") or []:
        url = str(row.get("url") or "")
        if not url.startswith(("https://", "http://")):
            continue
        results.append(
            {
                "url": url[:500],
                "title": str(row.get("title") or "")[:200],
                "snippet": str(row.get("content") or "")[:400],
            }
        )
        if len(results) >= limit:
            break
    return results
