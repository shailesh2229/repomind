"""Request helpers: anonymous visitor identity and per-visitor rate limits."""

from __future__ import annotations

import re
import threading
import time
from collections import defaultdict, deque

from fastapi import Header, HTTPException, Query

_VISITOR = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


def visitor_id(
    x_visitor_id: str | None = Header(default=None),
    visitor: str | None = Query(default=None, description="For EventSource, which can't send headers"),
) -> str:
    vid = x_visitor_id or visitor
    if not vid or not _VISITOR.match(vid):
        raise HTTPException(400, "Missing or malformed visitor id (X-Visitor-Id header).")
    return vid


class RateLimiter:
    """Sliding-window limiter in memory. Fine for one process; use Redis when running several."""

    def __init__(self, limit: int, window_s: int):
        self.limit, self.window = limit, window_s
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str) -> None:
        now = time.time()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > self.window:
                q.popleft()
            if len(q) >= self.limit:
                retry = int(self.window - (now - q[0])) + 1
                raise HTTPException(429, f"Rate limit reached. Try again in {max(1, retry // 60)} min.",
                                    headers={"Retry-After": str(retry)})
            q.append(now)
