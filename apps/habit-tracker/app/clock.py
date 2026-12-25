"""The one clock every request and service reads.

Production reads the system clock. Tests either set ``app.state.clock`` (a callable returning an
aware UTC datetime) on one app, or monkeypatch ``system_now`` to freeze every caller at once.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any


def system_now() -> datetime:
    return datetime.now(UTC)


def request_now(request: Any) -> datetime:
    """Now for this request: ``app.state.clock`` when set, otherwise the system clock."""
    clock = getattr(request.app.state, "clock", None)
    return clock() if clock is not None else system_now()


def app_now(app: Any) -> datetime:
    """Now for background work that has the app but no request."""
    clock = getattr(app.state, "clock", None)
    return clock() if clock is not None else system_now()
