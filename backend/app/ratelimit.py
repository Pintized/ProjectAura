"""A small in-memory sliding-window limiter for sign-in and registration.

Enough for a single server process. With several processes or machines, move the counters to Redis
(or put a rate limit in the reverse proxy).
"""

import threading
import time
from collections import deque

from fastapi import Request

from app.errors import rate_limited

_SWEEP_EVERY = 1_000  # attempts between sweeps of keys whose window has passed


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = {}
        self._windows: dict[str, float] = {}
        self._lock = threading.Lock()
        self._since_sweep = 0

    def acquire(self, key: str, limit: int, window_s: float) -> int | None:
        """Counts an attempt for `key` and returns None, or, when `key` is already at the limit, counts nothing and
        returns the seconds until it may try again. Check and count happen under one lock, so requests that arrive
        together can't all slip in under the limit."""
        now = time.monotonic()
        with self._lock:
            self._maybe_sweep(now)
            hits = self._hits.setdefault(key, deque())
            self._windows[key] = window_s
            while hits and hits[0] <= now - window_s:
                hits.popleft()
            if len(hits) >= limit:
                return max(1, int(hits[0] + window_s - now) + 1)
            hits.append(now)
            return None

    def release(self, key: str) -> None:
        """Takes back the most recent attempt for `key` (it turned out not to count, e.g. a correct password)."""
        with self._lock:
            hits = self._hits.get(key)
            if hits:
                hits.pop()
                if not hits:
                    self._forget(key)

    def reset(self, key: str) -> None:
        with self._lock:
            self._forget(key)

    def clear(self) -> None:
        with self._lock:
            self._hits.clear()
            self._windows.clear()
            self._since_sweep = 0

    def __len__(self) -> int:
        return len(self._hits)

    def _forget(self, key: str) -> None:
        self._hits.pop(key, None)
        self._windows.pop(key, None)

    def _maybe_sweep(self, now: float) -> None:
        """Drops keys whose newest attempt has left their window, so memory stays bounded."""
        self._since_sweep += 1
        if self._since_sweep < _SWEEP_EVERY:
            return
        self._since_sweep = 0
        for key in [k for k, hits in self._hits.items() if not hits or hits[-1] <= now - self._windows[k]]:
            self._forget(key)


limiter = SlidingWindowLimiter()


def check_usage(key: str, limit: int, window_s: float, what: str) -> None:
    """Counts one use of a costly feature for a user; raises 429 rate_limited once they are over the limit."""
    wait = limiter.acquire(key, limit, window_s)
    if wait:
        raise rate_limited(wait, what)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"
