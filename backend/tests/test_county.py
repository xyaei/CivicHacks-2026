"""County numbers must add up: every case is counted, and the details match the map."""
import csv
import statistics
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app
from app.services.csv_heatmap import get_county_detail_from_csv, get_heatmap_from_csv

client = TestClient(app)
CSV = Path(__file__).resolve().parents[1] / "query_result_cleaned.csv"


def _rows():
    with open(CSV, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def test_counties_count_every_case_not_only_cases_with_bail():
    rows = _rows()
    no_county = sum(1 for r in rows if not (r.get("canonical_county") or "").strip())
    counties = get_heatmap_from_csv("all")["massachusetts"]
    assert sum(c["cases"] for c in counties) == len(rows) - no_county
    assert all(c["withBail"] <= c["cases"] for c in counties)


def test_county_detail_matches_the_map():
    counties = {c["name"]: c for c in get_heatmap_from_csv("all")["massachusetts"]}
    for name in ("Worcester", "Middlesex", "Hampden"):
        d = get_county_detail_from_csv(name)
        assert d["total_cases"] == counties[name]["cases"]
        assert d["with_bail"] == counties[name]["withBail"]
        assert d["median_bond"] == counties[name]["medianBail"]
        assert sum(d["buckets"]) == d["with_bail"]


def test_county_median_matches_a_direct_count():
    rows = [r for r in _rows() if (r.get("canonical_county") or "").strip() == "Worcester"]
    bonds = []
    for r in rows:
        try:
            v = float((r.get("bond") or "").strip())
        except ValueError:
            continue
        if v >= 0:
            bonds.append(v)
    d = get_county_detail_from_csv("Worcester")
    assert d["total_cases"] == len(rows)
    assert d["median_bond"] == statistics.median(bonds)


def test_county_route_answers_from_the_csv_without_a_database():
    r = client.get("/api/analytics/county?state=MA&county=Worcester")
    assert r.status_code == 200
    body = r.json()
    assert body["county"] == "Worcester" and body["total_cases"] > 0
    assert len(body["charges"]) <= 5 and len(body["judges"]) <= 6
