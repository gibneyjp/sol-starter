"""One JSON object per line on stdout, which is what Docker's log driver collects."""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime


def log_event(event: str, **values: object) -> None:
    record = {"event": event, "timestamp": datetime.now(UTC).isoformat(), **values}
    sys.stdout.write(json.dumps(record, default=str) + "\n")
    sys.stdout.flush()
