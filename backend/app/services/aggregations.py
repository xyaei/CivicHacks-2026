"""
MongoDB aggregation-based analytics. Uses pipelines for efficiency (no full scan into Python).
Date filtering uses file_date (YYYY-MM-DD) when present.
"""
import logging
import statistics
from datetime import datetime, timedelta
from typing import Optional

from app.db import bail_collection
from app.services.crime_categories import categorize, CATEGORY_ORDER, normalize_category
from app.services.csv_heatmap import (
    BOSTON_ORDER,
    COUNTIES_ORDER,
    COURT_TO_BOSTON,
    COURT_TO_COUNTY,
)

logger = logging.getLogger(__name__)

# Bond buckets matching frontend labels
DISTRIBUTION_BOUNDS = [0, 2000, 5000, 10000, 25000, 50000, 1_000_000]
DISTRIBUTION_LABELS = [
    "$0-2K", "$2K-5K", "$5K-10K", "$10K-25K", "$25K-50K", "$50K+"
]
SUPPORTED_STATES = {"MA", "NY", "NJ", "PA"}
NATIONAL_STATES = {"US", "ALL", "USA"}
_CATEGORY_CRIMES: dict[str, list[str]] | None = None


def normalize_state(state: Optional[str]) -> str:
    value = (state or "MA").strip().upper()
    if value in NATIONAL_STATES:
        return "US"
    return value if value in SUPPORTED_STATES else "MA"


def _date_range_filter(days: Optional[int]):
    """Return a $match stage for file_date >= (today - days), or None for no filter."""
    if days is None:
        return {}
    start = (datetime.utcnow() - timedelta(days=days)).strftime("%Y-%m-%d")
    return {"file_date": {"$gte": start}}


def state_filter(state: Optional[str] = "MA") -> dict:
    """Massachusetts includes legacy documents that were stored before state existed."""
    code = normalize_state(state)
    if code == "US":
        return {
            "$or": [
                {"state": {"$in": ["MA", "NY", "NJ", "PA"]}},
                {"state": {"$exists": False}},
                {"state": None},
                {"state": ""},
            ]
        }
    if code == "MA":
        return {"$or": [{"state": "MA"}, {"state": {"$exists": False}}, {"state": None}, {"state": ""}]}
    return {"state": code}


def _category_crime_map() -> dict[str, list[str]]:
    """Cache distinct charge strings by dashboard category."""
    global _CATEGORY_CRIMES
    if _CATEGORY_CRIMES is not None:
        return _CATEGORY_CRIMES
    mapping = {cat: [] for cat in CATEGORY_ORDER}
    seen: set[str] = set()
    if bail_collection is not None:
        for field in ("crime_committed", "crime"):
            for value in bail_collection.distinct(field):
                if not value:
                    continue
                text = str(value)
                if text in seen:
                    continue
                seen.add(text)
                mapping[categorize(text)].append(text)
    _CATEGORY_CRIMES = mapping
    return mapping


def crime_clause(crime: Optional[str]) -> Optional[dict]:
    category = normalize_category(crime)
    if not category:
        return None
    values = _category_crime_map().get(category) or []
    clauses: list[dict] = []
    if values:
        clauses.append({"crime_committed": {"$in": values}})
        clauses.append({"crime": {"$in": values}})
    if category == "Other":
        clauses.extend([
            {"crime_committed": {"$in": [None, ""]}},
            {"crime_committed": {"$exists": False}},
        ])
    if not clauses:
        return {"crime_committed": {"$in": []}}
    return {"$or": clauses}


def case_match(
    date_range: str,
    state: Optional[str] = "MA",
    default_days: Optional[int] = 30,
    crime: Optional[str] = None,
) -> dict:
    days_map = {"30d": 30, "90d": 90, "6m": 180, "1y": 365, "2y": 730, "all": None}
    days = days_map.get(date_range, default_days)
    clauses = [state_filter(state)]
    date_match = _date_range_filter(days)
    if date_match:
        clauses.append(date_match)
    crime_match = crime_clause(crime)
    if crime_match:
        clauses.append(crime_match)
    return clauses[0] if len(clauses) == 1 else {"$and": clauses}


def _numeric_bonds(bonds):
    """Filter to numeric bond values (handle string or int from MongoDB)."""
    out = []
    for b in bonds:
        if b is None:
            continue
        try:
            n = float(b) if not isinstance(b, (int, float)) else b
            if n >= 0:
                out.append(n)
        except (TypeError, ValueError):
            continue
    return out


def get_summary(date_range: str, state: str = "MA", crime: Optional[str] = None):
    """
    Total cases, median bond, mean bond, most common crime.
    date_range: "30d" | "90d" | "6m" | "1y" | "2y" | "all".
    """
    try:
        match = case_match(date_range, state, default_days=30, crime=crime)
        out = {"total_cases": 0, "median_bond": 0, "mean_bond": 0, "most_common_crime": ""}
        out["total_cases"] = bail_collection.count_documents(match)
        pipeline = [
            {"$match": match},
            {"$match": {"bond": {"$ne": None}}},
            {"$addFields": {
                "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
            }},
            {"$match": {"bondNum": {"$gte": 0}}},
            {"$group": {
                "_id": None,
                "median": {"$median": {"input": "$bondNum", "method": "approximate"}},
                "mean": {"$avg": "$bondNum"},
            }},
        ]
        stats = next(bail_collection.aggregate(pipeline), None)
        if stats:
            if stats.get("median") is not None:
                out["median_bond"] = round(float(stats["median"]), 2)
            if stats.get("mean") is not None:
                out["mean_bond"] = round(float(stats["mean"]), 2)
        _add_most_common_crime(bail_collection, match, out)
        return out
    except Exception as e:
        logger.exception("get_summary failed")
        return {"total_cases": 0, "median_bond": 0, "mean_bond": 0, "most_common_crime": ""}


def _add_most_common_crime(coll, match_filter, out: dict):
    """Set out['most_common_crime'] from top crime by count in filtered cases."""
    try:
        pipeline = [{"$match": match_filter}] if match_filter else []
        pipeline.extend([
            {"$match": {"crime_committed": {"$exists": True, "$nin": [None, ""]}}},
            {"$group": {"_id": "$crime_committed", "n": {"$sum": 1}}},
            {"$sort": {"n": -1}},
            {"$limit": 1},
        ])
        cur = coll.aggregate(pipeline)
        top = next(cur, None)
        if top and top.get("_id"):
            out["most_common_crime"] = (top["_id"] or "").strip() or ""
    except Exception:
        pass


def _distribution_default():
    """Default distribution response (all zeros) when aggregation fails."""
    bound_to_label = {
        0: "$0-2K", 2000: "$2K-5K", 5000: "$5K-10K",
        10000: "$10K-25K", 25000: "$25K-50K", 50000: "$50K+",
    }
    return [{"range": bound_to_label[b], "count": 0} for b in [0, 2000, 5000, 10000, 25000, 50000]]


def get_distribution(date_range: str, state: str = "MA", crime: Optional[str] = None):
    """
    Count of cases per bond bucket. Returns list of { range, count }.
    Uses $convert so string bonds are coerced to double; on error returns zeros.
    """
    bound_to_label = {
        0: "$0-2K", 2000: "$2K-5K", 5000: "$5K-10K",
        10000: "$10K-25K", 25000: "$25K-50K", 50000: "$50K+",
    }
    try:
        match = case_match(date_range, state, default_days=30, crime=crime)
        pipeline = [{"$match": match}]
        # Coerce bond to double so string/number mix doesn't break $bucket
        pipeline.append({
            "$match": {"bond": {"$ne": None}},
        })
        pipeline.append({
            "$addFields": {
                "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
            }
        })
        pipeline.append({
            "$match": {"bondNum": {"$gte": 0}},
        })
        pipeline.append({
            "$bucket": {
                "groupBy": "$bondNum",
                "boundaries": DISTRIBUTION_BOUNDS,
                # Must be >= highest boundary; fold overflow into the $50K+ label.
                "default": 1_000_000,
                "output": {"count": {"$sum": 1}},
            }
        })
        cur = bail_collection.aggregate(pipeline)
        buckets = {}
        for r in cur:
            buckets[r["_id"]] = buckets.get(r["_id"], 0) + r["count"]
        buckets[50000] = buckets.get(50000, 0) + buckets.pop(1_000_000, 0)
        return [
            {"range": bound_to_label[b], "count": buckets.get(b, 0)}
            for b in [0, 2000, 5000, 10000, 25000, 50000]
        ]
    except Exception as e:
        logger.exception("get_distribution failed: %s", e)
        return _distribution_default()


def _bond_to_bucket(bond_num: float) -> int:
    """Map numeric bond to bucket key (left edge)."""
    for i in range(len(DISTRIBUTION_BOUNDS) - 1):
        if DISTRIBUTION_BOUNDS[i] <= bond_num < DISTRIBUTION_BOUNDS[i + 1]:
            return DISTRIBUTION_BOUNDS[i]
    return 50000


def get_distribution_by_category(date_range: str, state: str = "MA", crime: Optional[str] = None) -> list:
    """
    Bail distribution grouped by crime category. Returns list of
    { category, count, histogram: [ { range, count } ] } in CATEGORY_ORDER.
    Uses crime_committed (or crime) and bond; categorizes in Python.
    """
    bound_to_label = {
        0: "$0-2K", 2000: "$2K-5K", 5000: "$5K-10K",
        10000: "$10K-25K", 25000: "$25K-50K", 50000: "$50K+",
    }
    bucket_keys = [0, 2000, 5000, 10000, 25000, 50000]
    try:
        match = case_match(date_range, state, default_days=30, crime=crime)
        pipeline = [{"$match": match}]
        pipeline.extend([
            {"$match": {"bond": {"$ne": None}}},
            {"$addFields": {
                "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
                "crime": {"$ifNull": ["$crime_committed", {"$ifNull": ["$crime", ""]}]},
            }},
            {"$match": {"bondNum": {"$gte": 0}}},
            {"$project": {"crime": 1, "bondNum": 1, "crime_category": 1}},
        ])
        by_category = {}
        for doc in bail_collection.aggregate(pipeline):
            crime_text = (doc.get("crime") or "").strip()
            bond = doc.get("bondNum", 0)
            cat = categorize(crime_text)
            if cat not in by_category:
                by_category[cat] = {"count": 0, "buckets": {k: 0 for k in bucket_keys}, "bonds": []}
            by_category[cat]["count"] += 1
            by_category[cat]["bonds"].append(bond)
            b = _bond_to_bucket(bond)
            by_category[cat]["buckets"][b] = by_category[cat]["buckets"].get(b, 0) + 1
        out = []
        for cat in CATEGORY_ORDER:
            data = by_category.get(cat, {"count": 0, "buckets": {k: 0 for k in bucket_keys}, "bonds": []})
            bonds = data.get("bonds") or []
            out.append({
                "category": cat,
                "count": data["count"],
                "medianBail": int(round(statistics.median(bonds), 2)) if bonds else 0,
                "histogram": [{"range": bound_to_label[k], "count": data["buckets"].get(k, 0)} for k in bucket_keys],
            })
        return out
    except Exception as e:
        logger.exception("get_distribution_by_category failed: %s", e)
        return [{"category": c, "count": 0, "histogram": [{"range": bound_to_label[b], "count": 0} for b in bucket_keys]} for c in CATEGORY_ORDER]


def get_judges_list(state: str = "MA", date_range: str = "all", crime: Optional[str] = None):
    """Distinct judge names, sorted. Returns empty list on error or if no judges."""
    try:
        match = case_match(date_range, state, default_days=None, crime=crime)
        pipeline = [
            {"$match": {"$and": [match, {"judge": {"$exists": True, "$nin": [None, ""]}}]}},
            {"$group": {"_id": "$judge"}},
            {"$sort": {"_id": 1}},
            {"$project": {"_id": 0, "name": "$_id"}},
        ]
        names = []
        for r in bail_collection.aggregate(pipeline):
            n = r.get("name") or r.get("_id")
            if n and str(n).strip():
                names.append(n if isinstance(n, str) else str(n))
        return names
    except Exception:
        logger.exception("get_judges_list failed")
        return []


def get_top_judge(state: str = "MA") -> str:
    """Judge with the most cases (for demo sign-in). Returns empty string if none."""
    try:
        pipeline = [
            {"$match": {"$and": [state_filter(state), {"judge": {"$exists": True, "$nin": [None, ""]}}]}},
            {"$group": {"_id": "$judge", "n": {"$sum": 1}}},
            {"$sort": {"n": -1}},
            {"$limit": 1},
        ]
        r = next(bail_collection.aggregate(pipeline), None)
        if r and r.get("_id"):
            return (r["_id"] or "").strip() or ""
    except Exception:
        logger.exception("get_top_judge failed")
    return ""


def _norm(s: str) -> str:
    """Normalize for comparison: strip and collapse internal whitespace."""
    if s is None:
        return ""
    return " ".join(str(s).strip().split())


def get_judge_stats(judge: str, date_range: str = "all", state: str = "MA", crime: Optional[str] = None):
    """
    For one judge: median bail by crime (your), court median by crime (court_avg),
    and trend (your vs court median by month). Optional date_range: 30d, 90d, 6m, 1y, 2y, all.
    """
    if not judge or not str(judge).strip():
        return {"bailComparison": [], "trendData": [], "judge": judge or ""}
    judge = str(judge).strip()
    judge_norm = _norm(judge)
    date_match = case_match(date_range, state, default_days=None, crime=crime)
    base_match = {"$and": [date_match, {"judge": {"$exists": True, "$nin": [None, ""]}, "bond": {"$exists": True}}]}
    try:
        # Normalize crime field (DB may use crime_committed or crime)
        pipeline = [
            {"$match": base_match},
            {"$addFields": {"_crime": {"$ifNull": ["$crime_committed", {"$ifNull": ["$crime", ""]}]}}},
            {"$match": {"_crime": {"$nin": [None, ""]}}},
            {"$group": {
                "_id": {"crime": "$_crime", "judge": "$judge"},
                "bonds": {"$push": "$bond"},
            }},
        ]
        cur = bail_collection.aggregate(pipeline)
        # (crime, judge) -> list of bonds; compare using normalized judge name
        by_crime_judge = {}
        for r in cur:
            c, j = r["_id"].get("crime"), r["_id"].get("judge")
            if c is None and j is None:
                continue
            if c not in by_crime_judge:
                by_crime_judge[c] = {}
            by_crime_judge[c][j] = r["bonds"]

        def med(bonds):
            nums = _numeric_bonds(bonds) if bonds else []
            return round(statistics.median(nums), 2) if nums else 0

        crime_judge_median = {}
        for crime, judges in by_crime_judge.items():
            for j, bonds in judges.items():
                crime_judge_median[(crime, j)] = med(bonds)

        court_median_by_crime = {}
        for crime, judges in by_crime_judge.items():
            all_bonds = []
            for bonds in judges.values():
                all_bonds.extend(bonds)
            court_median_by_crime[crime] = med(all_bonds)

        your_bonds_by_cat: dict[str, list] = {}
        court_bonds_by_cat: dict[str, list] = {}
        peer_medians_by_cat: dict[str, list] = {}
        for crime_name, judges in by_crime_judge.items():
            category = categorize(crime_name)
            for j, bonds in judges.items():
                nums = _numeric_bonds(bonds)
                if not nums:
                    continue
                court_bonds_by_cat.setdefault(category, []).extend(nums)
                if _norm(j) == judge_norm:
                    your_bonds_by_cat.setdefault(category, []).extend(nums)
                else:
                    peer_medians_by_cat.setdefault(category, []).append(med(nums))

        bail_comparison = []
        for category in CATEGORY_ORDER:
            yours = your_bonds_by_cat.get(category) or []
            if not yours:
                continue
            court_bonds = court_bonds_by_cat.get(category) or []
            peers = peer_medians_by_cat.get(category) or []
            bail_comparison.append({
                "category": category,
                "your": med(yours),
                "peers": round(statistics.median(peers), 2) if peers else med(court_bonds),
                "courtAvg": med(court_bonds),
            })

        # If no per-crime data (e.g. no crime_committed in DB), fall back to overall judge vs court median
        if not bail_comparison and by_crime_judge:
            all_bonds_judge = []
            all_bonds_court = []
            for judges in by_crime_judge.values():
                for j, bonds in judges.items():
                    all_bonds_court.extend(bonds)
                    if _norm(j) == judge_norm:
                        all_bonds_judge.extend(bonds)
            if all_bonds_judge:
                bail_comparison = [{
                    "category": "All charges",
                    "your": med(all_bonds_judge),
                    "peers": med(all_bonds_court) if all_bonds_court else 0,
                    "courtAvg": med(all_bonds_court) if all_bonds_court else 0,
                }]
        elif not bail_comparison:
            # Still empty: try simple group by judge only (no crime)
            try:
                pipe_judge = [{"$match": {"$and": [state_filter(state), {"judge": {"$exists": True}}]}}, {"$group": {"_id": "$judge", "bonds": {"$push": "$bond"}}}]
                for r in bail_collection.aggregate(pipe_judge):
                    j = r.get("_id")
                    if j and _norm(j) == judge_norm:
                        bonds = _numeric_bonds(r.get("bonds") or [])
                        pipe_court = [{"$match": {"$and": [state_filter(state), {"bond": {"$exists": True}}]}}, {"$group": {"_id": None, "bonds": {"$push": "$bond"}}}]
                        court_doc = next(bail_collection.aggregate(pipe_court), None)
                        court_bonds = _numeric_bonds(court_doc.get("bonds", []) or []) if court_doc else []
                        bail_comparison = [{
                            "category": "All charges",
                            "your": round(statistics.median(bonds), 2) if bonds else 0,
                            "peers": round(statistics.median(court_bonds), 2) if court_bonds else 0,
                            "courtAvg": round(statistics.median(court_bonds), 2) if court_bonds else 0,
                        }]
                        break
            except Exception:
                pass

        # Use exact judge string as stored in DB for trend (in case of spacing differences)
        judge_db = next((j for (c, j) in crime_judge_median if _norm(j) == judge_norm), judge)
        trend_match_judge = {"$and": [date_match, {"judge": judge_db, "file_date": {"$exists": True}}]}
        pipeline_trend = [
            {"$match": trend_match_judge},
            {"$addFields": {"month": {"$substr": ["$file_date", 0, 7]}}},
            {"$group": {"_id": "$month", "bonds": {"$push": "$bond"}}},
            {"$sort": {"_id": 1}},
            {"$limit": 24},
        ]
        your_trend = {}
        for r in bail_collection.aggregate(pipeline_trend):
            nums = _numeric_bonds(r.get("bonds") or [])
            your_trend[r["_id"]] = round(statistics.median(nums), 2) if nums else 0

        court_trend_match = {"$and": [date_match, {"file_date": {"$exists": True}}]}
        pipeline_court = [
            {"$match": court_trend_match},
            {"$addFields": {"month": {"$substr": ["$file_date", 0, 7]}}},
            {"$group": {"_id": "$month", "bonds": {"$push": "$bond"}}},
            {"$sort": {"_id": 1}},
        ]
        court_trend = {}
        for r in bail_collection.aggregate(pipeline_court):
            nums = _numeric_bonds(r.get("bonds") or [])
            court_trend[r["_id"]] = round(statistics.median(nums), 2) if nums else 0

        months = sorted(set(your_trend) | set(court_trend))[-24:]
        trend_data = [
            {
                "label": m[5:7] if len(m) >= 7 else m,
                "your": your_trend.get(m, 0),
                "peers": court_trend.get(m, 0),
            }
            for m in months
        ]

        return {
            "bailComparison": bail_comparison,
            "trendData": trend_data,
            "judge": judge,
        }
    except Exception:
        logger.exception("get_judge_stats failed")
        return {"bailComparison": [], "trendData": [], "judge": judge}


def _normalize_court(value: str) -> str:
    return (value or "").strip().lower()


def _map_court(court: str, mapping: dict[str, str]) -> str:
    court = _normalize_court(court)
    if not court:
        return ""
    for key, name in sorted(mapping.items(), key=lambda item: -len(item[0])):
        if key in court:
            return name
    return ""


def _require_collection():
    if bail_collection is None:
        raise RuntimeError("MongoDB is unavailable")
    return bail_collection


def get_heatmap(date_range: str, state: str = "MA", crime: Optional[str] = None) -> dict:
    """Median bail by county and Boston neighborhood from Mongo court fields."""
    coll = _require_collection()
    code = normalize_state(state)
    match = case_match(date_range, code, default_days=None, crime=crime)
    if code != "MA":
        pipeline = [
            {"$match": match},
            {"$match": {"bond": {"$ne": None}, "canonical_county": {"$nin": [None, ""]}}},
            {"$addFields": {
                "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
            }},
            {"$match": {"bondNum": {"$gte": 0}}},
            {"$group": {"_id": "$canonical_county", "bonds": {"$push": "$bondNum"}}},
        ]
        counties = []
        for row in coll.aggregate(pipeline):
            bonds = _numeric_bonds(row.get("bonds") or [])
            if not bonds:
                continue
            counties.append({
                "name": row.get("_id"),
                "medianBail": int(round(statistics.median(bonds), 2)),
            })
        counties.sort(key=lambda item: item["name"] or "")
        return {"state": code, "counties": counties, "massachusetts": [], "boston": []}

    pipeline = [{"$match": match}]
    pipeline.extend([
        {"$match": {"bond": {"$ne": None}}},
        {"$addFields": {
            "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
            "court": {"$ifNull": ["$court_division", {"$ifNull": ["$court_location", ""]}]},
        }},
        {"$match": {"bondNum": {"$gte": 0}}},
        {"$group": {"_id": "$court", "bonds": {"$push": "$bondNum"}}},
    ])
    by_county: dict[str, list] = {name: [] for name in COUNTIES_ORDER}
    by_boston: dict[str, list] = {name: [] for name in BOSTON_ORDER}
    for row in coll.aggregate(pipeline):
        court = row.get("_id") or ""
        bonds = _numeric_bonds(row.get("bonds") or [])
        if not bonds:
            continue
        county = _map_court(court, COURT_TO_COUNTY)
        if county in by_county:
            by_county[county].extend(bonds)
        boston = _map_court(court, COURT_TO_BOSTON)
        if boston in by_boston:
            by_boston[boston].extend(bonds)

    def med(vals):
        return int(round(statistics.median(vals), 2)) if vals else 0

    massachusetts = [{"name": name, "medianBail": med(by_county[name])} for name in COUNTIES_ORDER]
    return {
        "state": "MA",
        "massachusetts": massachusetts,
        "boston": [{"name": name, "medianBail": med(by_boston[name])} for name in BOSTON_ORDER],
        "counties": massachusetts,
    }


def _location_for_grid(doc: dict, state: str) -> str:
    if state != "MA":
        return (doc.get("canonical_county") or "").strip()
    county = (doc.get("canonical_county") or "").strip()
    if county:
        return county
    court = doc.get("court_division") or doc.get("court_location") or ""
    return _map_court(court, COURT_TO_COUNTY)


def get_grid(date_range: str, state: str = "MA", crime: Optional[str] = None) -> dict:
    """Real median bail by location and crime category."""
    coll = _require_collection()
    code = normalize_state(state)
    match = case_match(date_range, code, default_days=None, crime=crime)
    loc_expr = (
        {"$ifNull": ["$canonical_county", ""]}
        if code != "MA"
        else {"$ifNull": ["$court_division", {"$ifNull": ["$court_location", ""]}]}
    )
    pipeline = [
        {"$match": match},
        {"$match": {"bond": {"$ne": None}}},
        {"$addFields": {
            "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
            "crimeText": {"$ifNull": ["$crime_committed", {"$ifNull": ["$crime", ""]}]},
            "locRaw": loc_expr,
        }},
        {"$match": {"bondNum": {"$gte": 0}, "locRaw": {"$nin": [None, ""]}}},
        {"$group": {
            "_id": {"loc": "$locRaw", "crime": "$crimeText"},
            "bonds": {"$push": "$bondNum"},
        }},
    ]
    buckets: dict[tuple[str, str], list[float]] = {}
    locations: set[str] = set()
    categories: set[str] = set()
    wanted = normalize_category(crime)
    for row in coll.aggregate(pipeline):
        raw_loc = (row.get("_id") or {}).get("loc") or ""
        location = raw_loc.strip() if code != "MA" else (
            raw_loc.strip() if raw_loc.strip() in COUNTIES_ORDER else _map_court(raw_loc, COURT_TO_COUNTY)
        )
        if not location:
            continue
        category = categorize((row.get("_id") or {}).get("crime") or "")
        if wanted and category != wanted:
            continue
        bonds = _numeric_bonds(row.get("bonds") or [])
        if not bonds:
            continue
        buckets.setdefault((location, category), []).extend(bonds)
        locations.add(location)
        categories.add(category)
    cells = []
    for (location, category), bonds in buckets.items():
        cells.append({
            "location": location,
            "category": category,
            "medianBail": int(round(statistics.median(bonds), 2)),
            "count": len(bonds),
        })
    ordered_locations = [name for name in COUNTIES_ORDER if name in locations] if code == "MA" else sorted(locations)
    if code == "MA":
        ordered_locations.extend(sorted(locations - set(ordered_locations)))
    ordered_categories = [name for name in CATEGORY_ORDER if name in categories]
    return {
        "state": code,
        "locations": ordered_locations,
        "categories": ordered_categories,
        "cells": cells,
    }


def get_state_summaries(date_range: str = "all") -> list[dict]:
    """Median bail and case counts for each loaded state."""
    out = []
    for code in ("MA", "NY", "NJ", "PA"):
        summary = get_summary(date_range, code)
        out.append({
            "state": code,
            "total_cases": summary.get("total_cases", 0),
            "median_bond": summary.get("median_bond", 0),
        })
    return out


def _record_id_value(raw_id) -> str:
    return f"MA-{raw_id}"


def parse_record_id(record_id: str):
    text = str(record_id or "").strip()
    if text.upper().startswith("MA-"):
        text = text[3:]
    try:
        return int(text)
    except (TypeError, ValueError):
        return text


def get_recent_record_ids(limit: int = 10) -> list[str]:
    """Most recent case ids from Mongo, newest first."""
    coll = _require_collection()
    docs = coll.find(
        {"$and": [state_filter("MA"), {"id": {"$exists": True}}]},
        {"_id": 0, "id": 1, "record_id": 1},
    ).sort([("file_date", -1), ("id", -1)]).limit(limit)
    return [doc.get("record_id") or _record_id_value(doc["id"]) for doc in docs if doc.get("id") is not None]


def lookup_case(record_id: str) -> dict | None:
    coll = _require_collection()
    parsed = parse_record_id(record_id)
    query = {"$or": [{"id": parsed}, {"record_id": record_id}, {"record_id": f"MA-{parsed}"}]}
    return coll.find_one(query, {"_id": 0, "id": 1, "solana_tx": 1, "solana_hash": 1, "file_date": 1, "record_id": 1})


def get_audit_feed(limit: int = 10) -> list[dict]:
    """Newest certified cases first; fill with recent cases if needed."""
    coll = _require_collection()
    projection = {"_id": 0, "id": 1, "solana_tx": 1, "solana_hash": 1, "file_date": 1}
    signed = list(
        coll.find(
            {"$and": [state_filter("MA"), {"id": {"$exists": True}, "solana_tx": {"$nin": [None, ""]}}]},
            projection,
        ).sort([("file_date", -1), ("id", -1)]).limit(limit)
    )
    docs = signed
    if len(docs) < limit:
        seen = {doc.get("id") for doc in docs}
        extra = coll.find(
            {"$and": [state_filter("MA"), {"id": {"$exists": True}}]},
            projection,
        ).sort([("file_date", -1), ("id", -1)]).limit(limit * 3)
        for doc in extra:
            if doc.get("id") in seen:
                continue
            docs.append(doc)
            seen.add(doc.get("id"))
            if len(docs) >= limit:
                break
    out = []
    for doc in docs[:limit]:
        signature = (doc.get("solana_tx") or doc.get("solana_hash") or "").strip()
        out.append({
            "record_id": _record_id_value(doc["id"]),
            "signature": signature,
            "timestamp": doc.get("file_date") or "",
        })
    return out
