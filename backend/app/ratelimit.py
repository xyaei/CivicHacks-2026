"""Simple per-IP rate limit for routes that cost money (Gemini, ElevenLabs).

In-memory, so it resets on restart and is per process. Good enough for one server.
"""
import os
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request

_hits = defaultdict(deque)


def limit(max_calls: int = int(os.getenv("AI_RATE_LIMIT_PER_MINUTE", "10")), window: int = 60):
    def dependency(request: Request):
        key = (request.url.path, request.client.host if request.client else "unknown")
        now = time.time()
        q = _hits[key]
        while q and now - q[0] > window:
            q.popleft()
        if len(q) >= max_calls:
            raise HTTPException(status_code=429, detail="Too many requests. Try again in a minute.")
        q.append(now)

    return dependency
