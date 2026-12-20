"""A careful HTTP client for collecting files from sites that allow it.

* refuses blocked domains (see config.BLOCKED_DOMAINS)
* obeys robots.txt
* waits between requests to the same host
* retries temporary errors with backoff
* sends If-None-Match / If-Modified-Since so unchanged files are not downloaded again
"""
import time
import urllib.robotparser
from urllib.parse import urlparse

import httpx

from ingest import config


class FetchRefused(Exception):
    """The URL must not be fetched (blocked domain or robots.txt)."""


class PoliteFetcher:
    def __init__(self, client: httpx.Client | None = None, min_interval: float | None = None, sleep=time.sleep):
        ua = config.USER_AGENT + (f" {config.CONTACT_EMAIL}" if config.CONTACT_EMAIL else "")
        self.client = client or httpx.Client(timeout=config.HTTP_TIMEOUT, follow_redirects=True, headers={"User-Agent": ua})
        self.user_agent = ua
        self.min_interval = config.MIN_SECONDS_BETWEEN_REQUESTS if min_interval is None else min_interval
        self.sleep = sleep
        self._last_hit: dict[str, float] = {}
        self._robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}

    @staticmethod
    def _host(url: str) -> str:
        return (urlparse(url).hostname or "").lower()

    def check_allowed(self, url: str):
        host = self._host(url)
        if urlparse(url).scheme != "https":
            raise FetchRefused(f"only https is allowed: {url}")
        if any(host == d or host.endswith("." + d) for d in config.BLOCKED_DOMAINS):
            raise FetchRefused(f"{host} does not allow automated collection")
        robots = self._robots_for(url)
        if robots is not None and not robots.can_fetch(self.user_agent, url):
            raise FetchRefused(f"robots.txt disallows {url}")

    def _robots_for(self, url: str):
        parts = urlparse(url)
        base = f"{parts.scheme}://{parts.netloc}"
        if base not in self._robots:
            parser = urllib.robotparser.RobotFileParser()
            try:
                r = self.client.get(base + "/robots.txt")
                if r.status_code == 200:
                    parser.parse(r.text.splitlines())
                    self._robots[base] = parser
                elif r.status_code in (401, 403):
                    parser.parse(["User-agent: *", "Disallow: /"])
                    self._robots[base] = parser
                else:
                    self._robots[base] = None  # no robots.txt: no restrictions declared
            except httpx.HTTPError:
                self._robots[base] = None
        return self._robots[base]

    def _wait_turn(self, host: str):
        last = self._last_hit.get(host)
        if last is not None:
            wait = self.min_interval - (time.monotonic() - last)
            if wait > 0:
                self.sleep(wait)
        self._last_hit[host] = time.monotonic()

    def get(self, url: str, etag: str | None = None, last_modified: str | None = None, retries: int = 3) -> httpx.Response | None:
        """GET a URL. Returns None when the server says the file has not changed (304)."""
        self.check_allowed(url)
        headers = {}
        if etag:
            headers["If-None-Match"] = etag
        if last_modified:
            headers["If-Modified-Since"] = last_modified
        for attempt in range(retries + 1):
            self._wait_turn(self._host(url))
            try:
                r = self.client.get(url, headers=headers)
            except httpx.HTTPError:
                if attempt == retries:
                    raise
                self.sleep(2 ** attempt * 5)
                continue
            if r.status_code == 304:
                return None
            if r.status_code in (429, 500, 502, 503, 504) and attempt < retries:
                retry_after = r.headers.get("Retry-After", "")
                self.sleep(float(retry_after) if retry_after.isdigit() else 2 ** attempt * 5)
                continue
            r.raise_for_status()
            return r
        return None
