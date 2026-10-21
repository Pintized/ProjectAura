"""
A small in-memory sliding-window limiter for login and registration.

Enough for a single-process capstone deployment. With several server processes
or machines, move the counters to Redis (or put a rate limit in the reverse proxy).
"""
import threading
import time
from collections import defaultdict, deque


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str, window_s: float, now: float) -> deque[float]:
        hits = self._hits[key]
        while hits and hits[0] <= now - window_s:
            hits.popleft()
        return hits

    def retry_after(self, key: str, limit: int, window_s: float) -> int | None:
        """Seconds until `key` may try again, or None if it's under the limit."""
        now = time.monotonic()
        with self._lock:
            hits = self._prune(key, window_s, now)
            if len(hits) < limit:
                return None
            return max(1, int(hits[0] + window_s - now) + 1)

    def hit(self, key: str, window_s: float) -> None:
        now = time.monotonic()
        with self._lock:
            self._prune(key, window_s, now).append(now)

    def reset(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = SlidingWindowLimiter()
