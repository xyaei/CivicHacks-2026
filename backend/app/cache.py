"""Small helpers that make the public data fast.

- ttl_cache keeps a function's answer in memory for a few minutes, so a warm server
  answers repeat questions without asking the database again.
- CacheHeaders tells Vercel's CDN it may keep public GET answers, so most visitors get
  them from the edge in milliseconds and the database is asked about once per period.
"""
import copy
import functools
import os
import time

from starlette.types import ASGIApp, Message, Receive, Scope, Send


def ttl_cache(seconds: int = 600, maxsize: int = 256):
    def wrap(fn):
        store: dict = {}

        @functools.wraps(fn)
        def inner(*args, **kwargs):
            # Tests change the data between calls, so they always get a fresh answer.
            if "PYTEST_CURRENT_TEST" in os.environ or os.getenv("BAILLENS_NO_CACHE"):
                return fn(*args, **kwargs)
            key = (args, tuple(sorted(kwargs.items())))
            now = time.monotonic()
            hit = store.get(key)
            if hit and now - hit[0] < seconds:
                return copy.deepcopy(hit[1])
            value = fn(*args, **kwargs)
            if len(store) >= maxsize:
                store.pop(next(iter(store)))
            store[key] = (now, value)
            return copy.deepcopy(value)

        inner.cache_clear = store.clear  # type: ignore[attr-defined]
        return inner

    return wrap


# Paths (after the /api prefix is stripped) whose GET answers are public and the same for everyone.
_SHORT = ("/analytics/audit-feed", "/analytics/recent-record-ids", "/analytics/data-status")
_PUBLIC = ("/analytics/",)


class CacheHeaders:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http" or scope.get("method") != "GET":
            await self.app(scope, receive, send)
            return
        path = scope.get("path", "")
        if path.startswith("/api/"):
            path = path[4:]
        if not path.startswith(_PUBLIC):
            await self.app(scope, receive, send)
            return
        value = (
            b"public, max-age=0, s-maxage=60, stale-while-revalidate=600"
            if path.startswith(_SHORT)
            else b"public, max-age=300, s-maxage=3600, stale-while-revalidate=604800"
        )

        async def send_with_header(message: Message):
            if message["type"] == "http.response.start" and message.get("status") == 200:
                old = [v for k, v in message.get("headers", []) if k.lower() == b"cache-control"]
                if any(b"no-store" in v for v in old):  # a fallback answer the route asked not to keep
                    await send(message)
                    return
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"cache-control"]
                headers.append((b"cache-control", value))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_header)
