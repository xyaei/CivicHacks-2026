from fastapi import APIRouter, Query, HTTPException
from pydantic import BaseModel
from typing import Any

from app.services import bias, outliers
from app.services.aggregations import (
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
    get_recent_record_ids,
)
from app.services.ai_briefs import generate_outlier_brief

router = APIRouter(prefix="/analytics")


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
    return {"total_cases": 0, "median_bond": 0, "mean_bond": 0, "most_common_crime": ""}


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
def bias_summary():
    return bias.compute_bias_metrics()


@router.get("/outliers")
def judge_outliers():
    return outliers.detect_judge_outliers()


class JudgeRequest(BaseModel):
    judge: str


@router.post("/ai_briefs")
def ai_brief(req: JudgeRequest):
    """
    Given a judge name, return an AI-generated brief for one of their high-outlier cases.
    """
    outliers_list: list[dict[str, Any]] = outliers.detect_judge_outliers()  # type: ignore
    judge_outliers = [o for o in outliers_list if o.get("judge") == req.judge]
    if not judge_outliers:
        raise HTTPException(status_code=404, detail="No outlier found for this judge.")
    case = judge_outliers[0]
    brief = generate_outlier_brief(
        judge=case.get("judge", "Unknown"),
        crime=case.get("crime_committed", "Unknown"),
        judge_median=case.get("judge_median", 0),
        court_median=case.get("court_median", 0)
    )
    return brief


@router.get("/outlier-brief")
def get_outlier_brief(
    judge: str,
    crime: str,
    judge_median: float,
    court_median: float,
    language: str = Query("en", description="en, es, pt, zh"),
):
    return generate_outlier_brief(
        judge, crime, judge_median, court_median, language=language
    )


@router.get("/categories")
def categories():
    return {"categories": CATEGORY_ORDER}


@router.get("/summary")
def summary(
    date_range: str = Query("30d", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | NJ | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _summary(date_range, state, crime)


@router.get("/distribution")
def distribution(
    date_range: str = Query("30d", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | NJ | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _distribution(date_range, state, crime)


@router.get("/distribution-by-category")
def distribution_by_category(
    date_range: str = Query("30d", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | NJ | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _distribution_by_category(date_range, state, crime)


@router.get("/judges")
def judges(
    state: str = Query("MA", description="MA | NY | NJ | PA"),
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _judges(state, date_range, crime)


@router.get("/states")
def states(date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all")):
    try:
        return {"states": get_state_summaries(date_range)}
    except Exception:
        return {"states": []}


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
def top_judge(state: str = Query("MA", description="MA | NY | NJ | PA")):
    return {"name": _top_judge(state)}


@router.get("/judge-stats")
def judge_stats(
    judge: str = Query(..., description="Judge full name"),
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | NJ | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _judge_stats(judge, date_range, state, crime)


def _heatmap(date_range: str, state: str = "MA", crime: str | None = None):
    """MongoDB first; fall back to CSV when MongoDB fails or returns no regions."""
    state = normalize_state(state)
    try:
        out = get_heatmap(date_range, state, crime)
        regions = (out.get("counties") or []) + (out.get("massachusetts") or []) + (out.get("boston") or [])
        if any(r.get("medianBail", 0) > 0 for r in regions):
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
    state: str = Query("MA", description="MA | NY | NJ | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    return _heatmap(date_range, state, crime)


@router.get("/grid")
def grid(
    date_range: str = Query("all", description="30d | 90d | 6m | 1y | 2y | all"),
    state: str = Query("MA", description="MA | NY | NJ | PA"),
    crime: str | None = Query(None, description="Crime category"),
):
    try:
        return get_grid(date_range, normalize_state(state), crime)
    except Exception:
        return {"state": normalize_state(state), "locations": [], "categories": [], "cells": []}


@router.get("/recent-record-ids")
def recent_record_ids(limit: int = Query(10, ge=1, le=20)):
    """Last N record IDs (MA-{id}) for blockchain sidebar."""
    try:
        ids = get_recent_record_ids_from_mongo(limit)
        if ids:
            return {"record_ids": ids}
    except Exception:
        pass
    return {"record_ids": get_recent_record_ids(limit)}


@router.get("/audit-feed")
def audit_feed(limit: int = Query(10, ge=1, le=20)):
    """Recent cases plus stored Solana signatures, Mongo first."""
    try:
        records = get_audit_feed(limit)
        if records:
            return {"records": records, "record_ids": [r["record_id"] for r in records]}
    except Exception:
        pass
    ids = get_recent_record_ids(limit)
    return {
        "record_ids": ids,
        "records": [{"record_id": record_id, "signature": "", "timestamp": ""} for record_id in ids],
    }
