from fastapi import APIRouter, Depends, Query, HTTPException, Response
from pydantic import BaseModel

from app.ratelimit import limit
from app.cache import ttl_cache

from app.services import bias, outliers
from app.services.aggregations import (
    get_county_detail,
    count_certified,
    get_summary,
    get_distribution,
    get_distribution_by_category,
    get_judges_list,
    get_judge_stats,
    get_top_judge,
    get_heatmap,
    get_grid,
    get_recent_record_ids as get_recent_record_ids_from_mongo,
    get_audit_feed,
    get_state_summaries,
    normalize_state,
    empty_summary,
)
from app.services.crime_categories import CATEGORY_ORDER
from app.services.csv_heatmap import (
    get_heatmap_from_csv,
    get_summary_from_csv,
    get_distribution_from_csv,
    get_distribution_by_category_from_csv,
    get_judges_list_from_csv,
    get_judge_stats_from_csv,
    get_top_judge_from_csv,
    get_heatmap_grid_from_csv,
)
from app.services.ai_briefs import generate_comparison_brief

router = APIRouter(prefix="/analytics")


@ttl_cache(600)
def _summary(date_range: str, state: str = "MA", crime: str | None = None):
    """MongoDB first; fall back to CSV when MongoDB fails or returns no data."""
    state = normalize_state(state)
    try:
        out = get_summary(date_range, state, crime)
        if out.get("total_cases", 0) > 0:
            return out
    except Exception:
        pass
    if state == "MA" and not crime:
        return get_summary_from_csv(date_range)
    return empty_summary("unavailable", state)


@ttl_cache(600)
def _distribution(date_range: str, state: str = "MA", crime: str | None = None):
    """MongoDB first; fall back to CSV when MongoDB fails or returns all zeros."""
    state = normalize_state(state)
    try:
        out = get_distribution(date_range, state, crime)
        if any(r.get("count", 0) > 0 for r in out):
            return out
    except Exception:
        pass
    if state == "MA" and not crime:
        return get_distribution_from_csv(date_range)
    return out if "out" in locals() else []


@ttl_cache(600)
def _distribution_by_category(date_range: str, state: str = "MA", crime: str | None = None):
    """MongoDB first; fall back to CSV when MongoDB fails or all categories empty."""
    state = normalize_state(state)
    try:
        out = get_distribution_by_category(date_range, state, crime)
        if any(c.get("count", 0) > 0 for c in out):
            return out
    except Exception:
        pass
    if state == "MA" and not crime:
        return get_distribution_by_category_from_csv(date_range)
    return out if "out" in locals() else []


@ttl_cache(600)
def _judges(state: str = "MA", date_range: str = "all", crime: str | None = None):
    """MongoDB first; fall back to CSV when MongoDB fails or returns empty list."""
    state = normalize_state(state)
    try:
        out = get_judges_list(state, date_range, crime)
        if out:
            return out
    except Exception:
        pass
    if state == "MA" and not crime:
        return get_judges_list_from_csv()
    return []


@ttl_cache(600)
def _judge_stats(judge: str, date_range: str = "all", state: str = "MA", crime: str | None = None):
    """MongoDB first; fall back to CSV when MongoDB fails or returns no comparison."""
    state = normalize_state(state)
    try:
        out = get_judge_stats(judge, date_range, state, crime)
        if out.get("bailComparison") or out.get("trendData"):
            return out
    except Exception:
        pass
    if state == "MA" and not crime:
        return get_judge_stats_from_csv(judge, date_range)
    return {"bailComparison": [], "trendData": [], "judge": judge}


@router.get("/bias-summary")
def bias_summary(state: str = Query("MA", description="MA | NY | PA")):
    """Median bond per judge and charge, with the number of cases behind each."""
    return bias.compute_bias_metrics(normalize_state(state))


@router.get("/outliers")
def judge_outliers(state: str = Query("MA", description="MA | NY | PA")):
    """Judge and charge pairs far from other judges (10+ cases each side). Patterns, not findings of bias."""
    return outliers.detect_judge_outliers(normalize_state(state))


def _brief(judge: str, charge: str, language: str, state: str = "MA"):
    """AI brief for one judge and charge. Every number is computed here, never taken from the request."""
    stats = _judge_stats(judge, "all", state)
    row = next((r for r in stats.get("bailComparison", []) if r["category"] == charge), None)
    if row is None:
        raise HTTPException(status_code=404, detail="No cases found for this judge and charge.")
    if not row.get("enoughData") or not row.get("peers"):
        raise HTTPException(
            status_code=422,
            detail=f"Not enough cases for a fair comparison (needs {stats.get('minCases', 10)} for the judge and for other judges).",
        )
    try:
        return generate_comparison_brief(stats["judge"], row, language)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))


class BriefRequest(BaseModel):
    judge: str
    charge: str
    language: str = "en"
    state: str = "MA"


@router.post("/ai_briefs", dependencies=[Depends(limit())])
def ai_brief(req: BriefRequest):
    return _brief(req.judge, req.charge, req.language, normalize_state(req.state))


@router.get("/outlier-brief", dependencies=[Depends(limit())])
def get_outlier_brief(
    judge: str,
    charge: str,
    language: str = Query("en", description="en, es, pt, zh"),
    state: str = Query("MA", description="MA | NY | PA"),
):
    return _brief(judge, charge, language, normalize_state(state))


@router.get("/categories")
def categories():
    return {"categories": CATEGORY_ORDER}


@router.get("/summary")
def summary(
    date_range: str = Query("30d", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _summary(date_range, state, crime)


@router.get("/distribution")
def distribution(
    date_range: str = Query("30d", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _distribution(date_range, state, crime)


@router.get("/distribution-by-category")
def distribution_by_category(
    date_range: str = Query("30d", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _distribution_by_category(date_range, state, crime)


@router.get("/judges")
def judges(
    state: str = Query("MA", description="MA | NY | PA"),
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _judges(state, date_range, crime)


@router.get("/states")
def states(
    response: Response,
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    crime: str | None = Query(None, description="Crime category"),
):
    try:
        states = get_state_summaries(date_range, crime)
    except Exception:
        # The database is down: answer from what we have, but don't let the CDN keep it.
        response.headers["Cache-Control"] = "no-store"
        states = [{"state": code, "total_cases": 0, "median_bond": None} for code in ("MA", "NY", "PA")]
    # Massachusetts has a CSV snapshot, so it still shows when the database is unavailable.
    for row in states:
        if row["state"] == "MA" and not row.get("total_cases") and not crime:
            csv_summary = get_summary_from_csv(date_range)
            row.update(
                total_cases=csv_summary.get("total_cases", 0),
                median_bond=csv_summary.get("median_bond"),
                cases_with_bond=csv_summary.get("cases_with_bond", 0),
                data_through=csv_summary.get("data_through"),
            )
    try:
        certified = count_certified()
    except Exception:
        certified = None
    return {"states": states, "certified": certified}


@ttl_cache(600)
def _county(state: str, county: str, date_range: str, crime: str | None):
    state = normalize_state(state)
    try:
        out = get_county_detail(state, county, date_range, crime)
        if out["total_cases"] > 0:
            return out
    except Exception:
        pass
    if state == "MA" and not crime:
        from app.services.csv_heatmap import get_county_detail_from_csv

        return get_county_detail_from_csv(county, date_range)
    return {"state": state, "county": county, "total_cases": 0, "with_bail": 0, "median_bond": None, "median_cash": None,
            "buckets": [], "charges": [], "courts": [], "judges": [], "source": "unavailable"}


@router.get("/county")
def county_detail(
    county: str = Query(..., min_length=2, max_length=60),
    state: str = Query("MA", description="MA | NY | PA"),
    date_range: str = Query("all"),
    crime: str | None = Query(None),
):
    """One county in depth: case totals, how bail amounts spread, top charges, courts and judges."""
    return _county(state, county, date_range, crime)


def _top_judge(state: str = "MA"):
    state = normalize_state(state)
    try:
        name = get_top_judge(state)
        if name:
            return name
    except Exception:
        pass
    if state == "MA":
        return get_top_judge_from_csv() or ""
    return ""


@router.get("/top-judge")
def top_judge(state: str = Query("MA", description="MA | NY | PA")):
    return {"name": _top_judge(state)}


@router.get("/judge-stats")
def judge_stats(
    judge: str = Query(..., description="Judge full name"),
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _judge_stats(judge, date_range, state, crime)


@ttl_cache(600)
def _heatmap(date_range: str, state: str = "MA", crime: str | None = None):
    """MongoDB first; fall back to CSV when MongoDB fails or returns no regions."""
    state = normalize_state(state)
    try:
        out = get_heatmap(date_range, state, crime)
        regions = (out.get("counties") or []) + (out.get("massachusetts") or []) + (out.get("boston") or [])
        if any(r.get("cases", 0) > 0 for r in regions):
            return out
        if state != "MA":
            return out
    except Exception:
        pass
    if state == "MA" and not crime:
        return get_heatmap_from_csv(date_range)
    return {"state": state, "counties": [], "massachusetts": [], "boston": []}


@router.get("/heatmap")
def heatmap(
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _heatmap(date_range, state, crime)


@router.get("/grid")
def grid(
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    code = normalize_state(state)
    try:
        out = get_grid(date_range, code, crime)
        if out.get("cells") or code != "MA":
            return out
    except Exception:
        pass
    if code == "MA" and not crime:
        csv = get_heatmap_grid_from_csv(date_range)
        cells = [{**c, "count": c["cases"]} for c in csv["massachusetts"] if c["cases"]]
        locations = list(dict.fromkeys(c["location"] for c in cells))
        return {"state": "MA", "locations": locations, "categories": csv["categories"], "cells": cells,
                "minCases": csv["minCases"], "source": "csv_snapshot"}
    return {"state": code, "locations": [], "categories": [], "cells": []}


@router.get("/recent-record-ids")
def recent_record_ids(limit: int = Query(10, ge=1, le=20)):
    """Most recently certified record IDs (any state), newest first. Empty if the database is down."""
    try:
        return {"record_ids": get_recent_record_ids_from_mongo(limit), "source": "database"}
    except Exception:
        return {"record_ids": [], "source": "unavailable"}


@router.get("/audit-feed")
def audit_feed(limit: int = Query(10, ge=1, le=20)):
    """Newest certified records with their real Solana transactions. Never padded with uncertified ones."""
    try:
        records = get_audit_feed(limit)
        return {"records": records, "record_ids": [r["record_id"] for r in records], "source": "database"}
    except Exception:
        return {"records": [], "record_ids": [], "source": "unavailable"}


@router.get("/data-status")
def data_status():
    """When the data was last collected, for a "last updated" line on the site."""
    try:
        from app.db import db

        run = db["ingest_runs"].find_one({"status": "ok"}, {"_id": 0, "errors": 0}, sort=[("finished_at", -1)])
        if not run:
            return {"last_ingest": None, "source": "database"}
        return {"last_ingest": run["finished_at"], "ingest_source": run["source"], "totals": run["totals"], "source": "database"}
    except Exception:
        return {"last_ingest": None, "source": "unavailable"}
