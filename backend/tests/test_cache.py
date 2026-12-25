"""Caching of public data: CDN headers, the in-memory cache, and fallbacks that must not be kept."""
from fastapi.testclient import TestClient

from app.cache import ttl_cache
from app.main import app
from app.routes import analytics

client = TestClient(app)


def test_public_data_can_be_kept_by_the_cdn():
    r = client.get("/api/analytics/categories")
    assert r.status_code == 200
    assert "s-maxage=3600" in r.headers["cache-control"]


def test_certification_feed_is_kept_only_briefly(monkeypatch):
    monkeypatch.setattr(analytics, "get_recent_record_ids", lambda limit=10: [], raising=False)
    r = client.get("/api/analytics/audit-feed?limit=1")
    assert r.status_code == 200
    assert "s-maxage=60" in r.headers["cache-control"]


def test_account_routes_are_never_cached_publicly():
    r = client.get("/api/auth/config")
    assert "public" not in (r.headers.get("cache-control") or "")


def test_states_fallback_is_not_kept(monkeypatch):
    def down(*a, **k):
        raise RuntimeError("database down")

    monkeypatch.setattr(analytics, "get_state_summaries", down)
    r = client.get("/api/analytics/states?date_range=all")
    assert r.status_code == 200
    assert r.headers["cache-control"] == "no-store"


def test_ttl_cache_reuses_answers_and_hands_out_copies(monkeypatch):
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    calls = []

    @ttl_cache(60)
    def answer(x):
        calls.append(x)
        return {"rows": [x]}

    first = answer(1)
    first["rows"].append("changed by the caller")
    assert answer(1) == {"rows": [1]}
    assert calls == [1]
    answer(2)
    assert calls == [1, 2]
