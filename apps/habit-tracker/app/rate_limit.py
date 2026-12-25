from __future__ import annotations

import asyncio
import time
from collections import OrderedDict, deque


class SlidingWindowLimiter:
    def __init__(self, *, limit: int, window_seconds: float = 60.0, max_keys: int = 1024) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = asyncio.Lock()

    async def allow(self, key: str) -> bool:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        async with self._lock:
            bucket = self._buckets.setdefault(key, deque())
            self._buckets.move_to_end(key)
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.limit:
                return False
            bucket.append(now)
            while len(self._buckets) > self.max_keys:
                self._buckets.popitem(last=False)
            return True
