"""
MongoDB aggregation-based analytics. Uses pipelines for efficiency (no full scan into Python).
Date filtering uses file_date (YYYY-MM-DD) when present.
"""
import logging
import statistics
import time
from typing import Optional

from app.services.certificates import fill_transactions
from app.cache import ttl_cache
from app.db import bail_collection
from app.services.common import MIN_CASES_FOR_MEDIAN, days_for, window_start
from app.services.stats import judge_stats, normalize_row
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
# New Jersey is not loaded: the only NJ files available were sample reports, not case data.
SUPPORTED_STATES = {"MA", "NY", "PA"}
NATIONAL_STATES = {"US", "ALL", "USA"}
_CATEGORY_CRIMES: dict[str, list[str]] | None = None


def normalize_state(state: Optional[str]) -> str:
    value = (state or "MA").strip().upper()
    if value in NATIONAL_STATES:
        return "US"
    return value if value in SUPPORTED_STATES else "MA"


_LATEST: dict[str, tuple[float, Optional[str]]] = {}


def latest_file_date(state: Optional[str] = "MA") -> Optional[str]:
    """Newest file_date for a state (cached 5 minutes). Date windows count back from it."""
    code = normalize_state(state)
    hit = _LATEST.get(code)
    if hit and time.time() - hit[0] < 300:
        return hit[1]
    doc = None
    if bail_collection is not None:
        doc = bail_collection.find_one(
            {"$and": [state_filter(code), {"file_date": {"$type": "string", "$ne": ""}}]},
            {"file_date": 1},
            sort=[("file_date", -1)],
        )
    value = (doc or {}).get("file_date")
    _LATEST[code] = (time.time(), value)
    return value


def _date_range_filter(days: Optional[int], state: Optional[str] = "MA"):
    """file_date within the last N days of the state's data (not of today), or {} for all.

    The data can lag months behind today; counting back from today made "Last 30 days" empty.
    """
    start = window_start(days, latest_file_date(state) if days is not None else None)
    return {"file_date": {"$gte": start}} if start else {}


def state_filter(state: Optional[str] = "MA") -> dict:
    """Massachusetts includes legacy documents that were stored before state existed."""
    code = normalize_state(state)
    if code == "US":
        return {
            "$or": [
                {"state": {"$in": sorted(SUPPORTED_STATES)}},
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


def crime_categories(crime: Optional[str]) -> list[str]:
    """One category, or several separated by commas ("Assault,Robbery"); unknown names are ignored."""
    if not crime:
        return []
    out: list[str] = []
    for part in str(crime).split(","):
        category = normalize_category(part)
        if category and category not in out:
            out.append(category)
    return out


def crime_clause(crime: Optional[str]) -> Optional[dict]:
    categories = crime_categories(crime)
    if not categories:
        return None
    mapping = _category_crime_map()
    values = sorted({v for c in categories for v in (mapping.get(c) or [])})
    clauses: list[dict] = []
    if values:
        clauses.append({"crime_committed": {"$in": values}})
        clauses.append({"crime": {"$in": values}})
    if "Other" in categories:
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
    date_match = _date_range_filter(days, state)
    if date_match:
        clauses.append(date_match)
    crime_match = crime_clause(crime)
    if crime_match:
        clauses.append(crime_match)
    return clauses[0] if len(clauses) == 1 else {"$and": clauses}


def _numeric_bonds(bonds):
    """Keep real amounts only. None, NaN, blanks and junk are missing, not $0."""
    out = []
    for b in bonds:
        if b is None or isinstance(b, bool):
            continue
        try:
            n = float(b)
        except (TypeError, ValueError):
            continue
        if n == n and n >= 0:  # n == n is False for NaN
            out.append(n)
    return out


def _median_or_none(values: list, minimum: int = 1):
    return round(statistics.median(values), 2) if len(values) >= minimum else None


def empty_summary(source: str, state: str = "MA") -> dict:
    return {
        "state": state,
        "total_cases": 0,
        "cases_with_bond": 0,
        "median_bond": None,
        "mean_bond": None,
        "median_cash": None,
        "most_common_charge": "",
        "most_common_crime": "",
        "data_through": None,
        "source": source,
    }


def get_summary(date_range: str, state: str = "MA", crime: Optional[str] = None):
    """Total cases, cases with a recorded bond, median and mean bond, median cash, most common charge.

    Bond figures use only cases with a recorded bond; a missing bond is never counted as $0.
    """
    code = normalize_state(state)
    try:
        coll = _require_collection()
        match = case_match(date_range, code, default_days=None, crime=crime)
        out = empty_summary("database", code)
        out["data_through"] = latest_file_date(code)
        out["total_cases"] = coll.count_documents(match)
        money = lambda field: [
            {"$match": match},
            {"$addFields": {"v": {"$convert": {"input": f"${field}", "to": "double", "onError": -1, "onNull": -1}}}},
            {"$match": {"v": {"$gte": 0}}},
            {"$group": {"_id": None, "n": {"$sum": 1}, "values": {"$push": "$v"}, "mean": {"$avg": "$v"}}},
        ]
        bond = next(coll.aggregate(money("bond")), None)
        if bond:
            out["cases_with_bond"] = bond["n"]
            out["median_bond"] = _median_or_none(bond["values"])
            out["mean_bond"] = round(bond["mean"], 2) if bond.get("mean") is not None else None
        cash = next(coll.aggregate(money("cash")), None)
        if cash:
            out["median_cash"] = _median_or_none(cash["values"])
        _add_most_common_crime(coll, match, out)
        out["most_common_charge"] = out["most_common_crime"]
        return out
    except Exception:
        logger.exception("get_summary failed")
        return empty_summary("database", code)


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
            bond = doc.get("bondNum")
            if bond is None or bond != bond or bond < 0:
                continue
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
                "medianBail": _median_or_none(bonds, MIN_CASES_FOR_MEDIAN),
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


_ROW_FIELDS = {"judge": 1, "crime_committed": 1, "charge_description": 1, "bond": 1, "file_date": 1, "_id": 0}


def load_rows(date_range: str = "all", state: str = "MA", crime: Optional[str] = None) -> list:
    """Cases as normalized rows for the shared stats code (judge comparisons, patterns)."""
    coll = _require_collection()
    match = case_match(date_range, state, default_days=None, crime=crime)
    return [normalize_row(d) for d in coll.find(match, _ROW_FIELDS)]


def get_judge_stats(judge: str, date_range: str = "all", state: str = "MA", crime: Optional[str] = None):
    """One judge's median bond per charge next to other judges and all cases, with case counts."""
    if not judge or not str(judge).strip():
        return {"bailComparison": [], "trendData": [], "judge": judge or ""}
    out = judge_stats(load_rows(date_range, state, crime), judge)
    out.update(state=normalize_state(state), source="database")
    return out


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
            {"$match": {"canonical_county": {"$nin": [None, ""]}}},
            {"$addFields": {
                "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
            }},
            {"$group": {
                "_id": "$canonical_county",
                "n": {"$sum": 1},
                "bonds": {"$push": "$bondNum"},  # -1 marks no amount; dropped below
            }},
        ]
        counties = []
        for row in coll.aggregate(pipeline):
            bonds = _numeric_bonds(row.get("bonds") or [])
            counties.append({"name": row.get("_id"), **_cell(bonds, row.get("n", 0))})
        counties.sort(key=lambda item: item["name"] or "")
        return {"state": code, "counties": counties, "massachusetts": [], "boston": [], **_meta(code)}

    pipeline = [{"$match": match}]
    pipeline.extend([
        {"$addFields": {
            "bondNum": {"$convert": {"input": "$bond", "to": "double", "onError": -1, "onNull": -1}},
            "court": {"$ifNull": ["$court_division", {"$ifNull": ["$court_location", ""]}]},
        }},
        {"$group": {
            "_id": "$court",
            "n": {"$sum": 1},
            "bonds": {"$push": "$bondNum"},  # -1 marks no amount; dropped below
        }},
    ])
    by_county: dict[str, list] = {name: [] for name in COUNTIES_ORDER}
    by_boston: dict[str, list] = {name: [] for name in BOSTON_ORDER}
    n_county = {name: 0 for name in COUNTIES_ORDER}
    n_boston = {name: 0 for name in BOSTON_ORDER}
    for row in coll.aggregate(pipeline):
        court = row.get("_id") or ""
        bonds = _numeric_bonds(row.get("bonds") or [])
        county = _map_court(court, COURT_TO_COUNTY)
        if county in by_county:
            by_county[county].extend(bonds)
            n_county[county] += row.get("n", 0)
        boston = _map_court(court, COURT_TO_BOSTON)
        if boston in by_boston:
            by_boston[boston].extend(bonds)
            n_boston[boston] += row.get("n", 0)

    massachusetts = [{"name": name, **_cell(by_county[name], n_county[name])} for name in COUNTIES_ORDER]
    return {
        "state": "MA",
        "massachusetts": massachusetts,
        "boston": [{"name": name, **_cell(by_boston[name], n_boston[name])} for name in BOSTON_ORDER],
        "counties": massachusetts,
        **_meta("MA"),
    }


def _cell(bonds: list, total: int | None = None) -> dict:
    """Median of the bail amounts, only with enough of them.

    cases counts every case in the area; withBail counts the cases where bail was set, which
    is what the median is taken over.
    """
    enough = len(bonds) >= MIN_CASES_FOR_MEDIAN
    return {
        "medianBail": _median_or_none(bonds) if enough else None,
        "cases": total if total is not None else len(bonds),
        "withBail": len(bonds),
        "enoughData": enough,
    }


def _meta(code: str) -> dict:
    return {"minCases": MIN_CASES_FOR_MEDIAN, "data_through": latest_file_date(code), "source": "database"}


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
    wanted_set = set(crime_categories(crime))
    for row in coll.aggregate(pipeline):
        raw_loc = (row.get("_id") or {}).get("loc") or ""
        location = raw_loc.strip() if code != "MA" else (
            raw_loc.strip() if raw_loc.strip() in COUNTIES_ORDER else _map_court(raw_loc, COURT_TO_COUNTY)
        )
        if not location:
            continue
        category = categorize((row.get("_id") or {}).get("crime") or "")
        if wanted_set and category not in wanted_set:
            continue
        bonds = _numeric_bonds(row.get("bonds") or [])
        if not bonds:
            continue
        buckets.setdefault((location, category), []).extend(bonds)
        locations.add(location)
        categories.add(category)
    cells = []
    for (location, category), bonds in buckets.items():
        cell = _cell(bonds)
        cells.append({"location": location, "category": category, **cell, "count": cell["cases"]})
    ordered_locations = [name for name in COUNTIES_ORDER if name in locations] if code == "MA" else sorted(locations)
    if code == "MA":
        ordered_locations.extend(sorted(locations - set(ordered_locations)))
    ordered_categories = [name for name in CATEGORY_ORDER if name in categories]
    return {
        "state": code,
        "locations": ordered_locations,
        "categories": ordered_categories,
        "cells": cells,
        **_meta(code),
    }


@ttl_cache(600)
def get_state_summaries(date_range: str = "all", crime: Optional[str] = None) -> list[dict]:
    """Median bail and case counts for each loaded state, optionally for one charge category."""
    out = []
    for code in ("MA", "NY", "PA"):
        summary = get_summary(date_range, code, crime)
        out.append({
            "state": code,
            "total_cases": summary.get("total_cases", 0),
            "median_bond": summary.get("median_bond", 0),
            "cases_with_bond": summary.get("cases_with_bond", 0),
            "data_through": summary.get("data_through"),
        })
    return out


@ttl_cache(600)
def count_certified() -> int:
    """How many records have their fingerprint on Solana (uses the solana_status index)."""
    return _require_collection().count_documents({"solana_status": "certified"})


_LEGACY_MA = {"$or": [{"state": "MA"}, {"state": {"$exists": False}}, {"state": None}, {"state": ""}]}


def record_id_of(doc: dict) -> str:
    """"MA-12650277", "NY-<case id>", ...; legacy Massachusetts rows have only a numeric id."""
    return doc.get("record_id") or f"MA-{doc['id']}"


def get_recent_record_ids(limit: int = 10) -> list[str]:
    """Most recently certified records (any state), newest first. Uncertified records are not listed."""
    coll = _require_collection()
    docs = (
        coll.find({"solana_status": "certified"}, {"_id": 0, "id": 1, "record_id": 1})
        .sort([("solana_certified_at", -1)])
        .limit(limit)
    )
    return [record_id_of(d) for d in docs if d.get("record_id") or d.get("id") is not None]


def lookup_case(record_id: str) -> dict | None:
    coll = _require_collection()
    projection = {"_id": 0, "id": 1, "record_id": 1, "solana_tx": 1, "solana_batch_id": 1, "solana_status": 1, "file_date": 1}
    doc = coll.find_one({"record_id": record_id}, projection)
    if not doc and str(record_id).startswith("MA-"):
        try:
            doc = coll.find_one({"$and": [_LEGACY_MA, {"id": int(str(record_id)[3:])}]}, projection)
        except ValueError:
            doc = None
    return fill_transactions(coll, [doc])[0] if doc else None


def get_audit_feed(limit: int = 10) -> list[dict]:
    """Newest certified records. Only real transactions are returned; never a hash in their place."""
    coll = _require_collection()
    # the transaction is on the record (older records) or on its batch; a few extra rows cover
    # any whose batch cannot be read, so the feed is still never padded with a guess
    docs = list(
        coll.find(
            {"solana_status": "certified"},
            {"_id": 0, "id": 1, "record_id": 1, "solana_tx": 1, "solana_certified_at": 1, "solana_batch_id": 1},
        )
        .sort([("solana_certified_at", -1)])
        .limit(limit * 2 + 5)
    )
    docs = [d for d in fill_transactions(coll, docs) if d.get("solana_tx")][:limit]
    return [
        {
            "record_id": record_id_of(d),
            "transaction": d["solana_tx"],
            "certified_at": d.get("solana_certified_at"),
            "batch_id": d.get("solana_batch_id"),
        }
        for d in docs
    ]


BAIL_BUCKETS = [1000, 2500, 5000, 7500, 10000, 25000, float("inf")]


def _county_report(total: int, bonds: list, cash: list, charges, courts, judges) -> dict:
    buckets = [0] * len(BAIL_BUCKETS)
    for b in bonds:
        buckets[next(i for i, m in enumerate(BAIL_BUCKETS) if b < m)] += 1

    def ranked(rows, key):
        out = []
        for name, n, bs in rows:
            bs = _numeric_bonds(bs)
            out.append({key: name, "cases": n, "withBail": len(bs), "median": _median_or_none(bs, MIN_CASES_FOR_MEDIAN)})
        return out

    return {
        "total_cases": total,
        "with_bail": len(bonds),
        "median_bond": _median_or_none(bonds, MIN_CASES_FOR_MEDIAN),
        "median_cash": _median_or_none(cash, MIN_CASES_FOR_MEDIAN),
        "buckets": buckets,
        "charges": ranked(charges, "charge"),
        "courts": [{"court": c, "cases": n} for c, n in courts],
        "judges": ranked(judges, "judge"),
        "minCases": MIN_CASES_FOR_MEDIAN,
    }


def get_county_detail(state: str, county: str, date_range: str = "all", crime: Optional[str] = None) -> dict:
    """Everything about one county: totals, how bail amounts spread, top charges, courts and judges."""
    coll = _require_collection()
    code = normalize_state(state)
    match = case_match(date_range, code, default_days=None, crime=crime)
    if code == "MA":
        courts = [c for c in coll.distinct("court_division", state_filter(code)) if _map_court(c or "", COURT_TO_COUNTY) == county]
        area = {"court_division": {"$in": courts}}
    else:
        area = {"canonical_county": county}
    num = lambda f: {"$convert": {"input": f"${f}", "to": "double", "onError": -1, "onNull": -1}}  # noqa: E731
    pipeline = [
        {"$match": {"$and": [match, area]}},
        {"$project": {"b": num("bond"), "c": num("cash"), "charge": "$crime_committed", "court": "$court_division", "judge": "$judge"}},
        {"$facet": {
            "total": [{"$count": "n"}],
            "bail": [{"$match": {"b": {"$gte": 0}}}, {"$group": {"_id": None, "b": {"$push": "$b"}, "c": {"$push": "$c"}}}],
            "charges": [{"$match": {"charge": {"$nin": [None, ""]}}}, {"$group": {"_id": "$charge", "n": {"$sum": 1}, "b": {"$push": "$b"}}}, {"$sort": {"n": -1}}, {"$limit": 5}],
            "courts": [{"$match": {"court": {"$nin": [None, ""]}}}, {"$group": {"_id": "$court", "n": {"$sum": 1}}}, {"$sort": {"n": -1}}, {"$limit": 6}],
            "judges": [{"$match": {"judge": {"$nin": [None, ""]}}}, {"$group": {"_id": "$judge", "n": {"$sum": 1}, "b": {"$push": "$b"}}}, {"$sort": {"n": -1}}, {"$limit": 6}],
        }},
    ]
    f = next(coll.aggregate(pipeline), {})
    total = (f.get("total") or [{"n": 0}])[0].get("n", 0)
    bail = (f.get("bail") or [{}])[0]
    out = _county_report(
        total,
        _numeric_bonds(bail.get("b", [])),
        _numeric_bonds(bail.get("c", [])),
        [(r["_id"], r["n"], r.get("b", [])) for r in f.get("charges", [])],
        [(r["_id"], r["n"]) for r in f.get("courts", [])],
        [(r["_id"], r["n"], r.get("b", [])) for r in f.get("judges", [])],
    )
    out.update(state=code, county=county, source="database")
    return out
