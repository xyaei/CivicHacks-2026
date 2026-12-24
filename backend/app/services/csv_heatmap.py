"""
Heatmap data from query_result_cleaned.csv with cleaned, consistent court → county
and court → Boston neighborhood mapping. Supports date_range filtering (30d, 90d, 6m, 1y, 2y, all).
"""
import csv
import statistics
from collections import defaultdict
from pathlib import Path

from app.services.common import MIN_CASES_FOR_MEDIAN, days_for, window_start
from app.services.crime_categories import categorize, CATEGORY_ORDER
from app.services.stats import judge_stats, normalize_row

# Canonical court_division (normalized) → Massachusetts county
COURT_TO_COUNTY = {
    "northern berkshire district court": "Berkshire",
    "southern berkshire district court": "Berkshire",
    "pittsfield district court": "Berkshire",
    "greenfield district court": "Franklin",
    "orange district court": "Franklin",
    "eastern hampshire district court": "Hampshire",
    "northampton district court": "Hampshire",
    "palmer district court": "Hampden",
    "springfield district court": "Hampden",
    "chicopee district court": "Hampden",
    "holyoke district court": "Hampden",
    "westfield district court": "Hampden",
    "worcester district court": "Worcester",
    "fitchburg district court": "Worcester",
    "dudley district court": "Worcester",
    "westborough district court": "Worcester",
    "milford district court": "Worcester",
    "winchendon district court": "Worcester",
    "leominster district court": "Worcester",
    "east brookfield district court": "Worcester",
    "clinton district court": "Worcester",
    "gardner district court": "Worcester",
    "uxbridge district court": "Worcester",
    "lowell district court": "Middlesex",
    "cambridge district court": "Middlesex",
    "woburn district court": "Middlesex",
    "framingham district court": "Middlesex",
    "somerville district court": "Middlesex",
    "marlborough district court": "Middlesex",
    "natick district court": "Middlesex",
    "malden district court": "Middlesex",
    "waltham district court": "Middlesex",
    "newton district court": "Middlesex",
    "ayer district court": "Middlesex",
    "salem district court": "Essex",
    "lynn district court": "Essex",
    "newburyport district court": "Essex",
    "lawrence district court": "Essex",
    "peabody district court": "Essex",
    "gloucester district court": "Essex",
    "ipswich district court": "Essex",
    "chelsea district court": "Suffolk",
    "dedham district court": "Norfolk",
    "quincy district court": "Norfolk",
    "stoughton district court": "Norfolk",
    "wrentham district court": "Norfolk",
    "brookline district court": "Norfolk",
    "hingham district court": "Norfolk",
    "fall river district court": "Bristol",
    "new bedford district court": "Bristol",
    "taunton district court": "Bristol",
    "attleboro district court": "Bristol",
    "wareham district court": "Plymouth",
    "brockton district court": "Plymouth",
    "plymouth district court": "Plymouth",
    "barnstable district court": "Barnstable",
    "orleans district court": "Barnstable",
    "falmouth district court": "Barnstable",
    "edgartown district court": "Dukes",
    "nantucket district court": "Nantucket",
}

# BMC courts → Boston neighborhood (display names matching BostonMapInteractive)
COURT_TO_BOSTON = {
    "bmc brighton": "Allston-Brighton",
    "bmc central": "Central",
    "bmc charlestown": "Charlestown",
    "bmc dorchester": "North Dorchester",
    "bmc east boston": "East Boston",
    "bmc roxbury": "Roxbury",
    "bmc south boston": "South Boston",
    "bmc west roxbury": "West Roxbury",
}

# MA counties in display order
COUNTIES_ORDER = [
    "Berkshire", "Franklin", "Hampshire", "Hampden", "Worcester",
    "Middlesex", "Essex", "Suffolk", "Norfolk", "Bristol", "Plymouth",
    "Barnstable", "Dukes", "Nantucket",
]

# Boston neighborhoods in display order (for consistent response)
BOSTON_ORDER = [
    "Allston-Brighton", "Central", "Charlestown", "East Boston", "Roxbury",
    "North Dorchester", "South Boston", "West Roxbury",
]


def _normalize(s: str) -> str:
    return (s or "").strip().lower()


def _parse_date(s: str):
    if not s:
        return None
    s = s.strip()
    for fmt in ("%Y-%m-%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(s[:10], fmt)
        except ValueError:
            continue
    return None


_CSV_ROWS: list[dict] | None = None


def _load_csv():
    """Parse the CSV once per process; the file is static in this repo."""
    global _CSV_ROWS
    if _CSV_ROWS is not None:
        return _CSV_ROWS
    path = Path(__file__).resolve().parent.parent.parent / "query_result_cleaned.csv"
    if not path.exists():
        _CSV_ROWS = []
        return _CSV_ROWS
    with open(path, newline="", encoding="utf-8") as f:
        _CSV_ROWS = list(csv.DictReader(f))
    return _CSV_ROWS


# Buckets for distribution (match backend aggregations)
_DIST_BOUNDS = [0, 2000, 5000, 10000, 25000, 50000, 1_000_000]
_DIST_LABELS = {"0": "$0-2K", "2000": "$2K-5K", "5000": "$5K-10K", "10000": "$10K-25K", "25000": "$25K-50K", "50000": "$50K+"}


def latest_file_date_csv(rows=None):
    rows = rows if rows is not None else _load_csv()
    dates = [(r.get("file_date") or "")[:10] for r in rows if (r.get("file_date") or "").strip()]
    return max(dates) if dates else None


def _filter_rows_by_date(rows: list, date_range: str) -> list:
    """Rows filed in the last N days of the data (the window ends at the newest file_date)."""
    start = window_start(days_for(date_range), latest_file_date_csv(rows))
    if not start:
        return rows
    return [r for r in rows if (r.get("file_date") or "")[:10] >= start]


def load_rows_from_csv(date_range: str = "all") -> list:
    return [normalize_row(r) for r in _filter_rows_by_date(_load_csv(), date_range)]


def _bond_val(r: dict) -> float | None:
    raw = (r.get("bond") or "").strip()
    if not raw:
        return None
    try:
        v = float(raw)
        return v if v >= 0 else None
    except ValueError:
        return None


def get_summary_from_csv(date_range: str) -> dict:
    """Summary from CSV when MongoDB is unavailable or empty."""
    rows = _load_csv()
    filtered = _filter_rows_by_date(rows, date_range)
    bonds, cash, charges = [], [], {}
    for r in filtered:
        b = _bond_val(r)
        if b is not None:
            bonds.append(b)
        c = _bond_val({"bond": r.get("cash")})
        if c is not None:
            cash.append(c)
        charge = (r.get("crime_committed") or r.get("crime") or "").strip()
        if charge:
            charges[charge] = charges.get(charge, 0) + 1
    return {
        "total_cases": len(filtered),
        "cases_with_bond": len(bonds),
        "median_bond": round(statistics.median(bonds), 2) if bonds else None,
        "mean_bond": round(statistics.mean(bonds), 2) if bonds else None,
        "median_cash": round(statistics.median(cash), 2) if cash else None,
        "most_common_charge": max(charges, key=charges.get) if charges else "",
        "data_through": latest_file_date_csv(rows),
        "source": "csv_snapshot",
    }


def get_distribution_from_csv(date_range: str) -> list:
    """Bond bucket counts from CSV."""
    rows = _load_csv()
    filtered = _filter_rows_by_date(rows, date_range)
    buckets = {0: 0, 2000: 0, 5000: 0, 10000: 0, 25000: 0, 50000: 0}
    for r in filtered:
        b = _bond_val(r)
        if b is None:
            continue
        for i in range(len(_DIST_BOUNDS) - 1):
            if _DIST_BOUNDS[i] <= b < _DIST_BOUNDS[i + 1]:
                buckets[_DIST_BOUNDS[i]] = buckets.get(_DIST_BOUNDS[i], 0) + 1
                break
        else:
            buckets[50000] = buckets.get(50000, 0) + 1
    return [{"range": _DIST_LABELS[str(k)], "count": buckets[k]} for k in [0, 2000, 5000, 10000, 25000, 50000]]


def _bond_to_bucket(bond_num: float) -> int:
    for i in range(len(_DIST_BOUNDS) - 1):
        if _DIST_BOUNDS[i] <= bond_num < _DIST_BOUNDS[i + 1]:
            return _DIST_BOUNDS[i]
    return 50000


def get_distribution_by_category_from_csv(date_range: str) -> list:
    """Bail distribution by crime category from CSV. Same shape as get_distribution_by_category."""
    bucket_keys = [0, 2000, 5000, 10000, 25000, 50000]
    rows = _load_csv()
    filtered = _filter_rows_by_date(rows, date_range)
    by_category = {}
    for r in filtered:
        b = _bond_val(r)
        if b is None:
            continue
        crime = (r.get("crime_committed") or r.get("crime") or "").strip()
        cat = categorize(crime)
        if cat not in by_category:
            by_category[cat] = {"count": 0, "buckets": {k: 0 for k in bucket_keys}, "bonds": []}
        by_category[cat]["count"] += 1
        by_category[cat]["bonds"].append(b)
        bk = _bond_to_bucket(b)
        by_category[cat]["buckets"][bk] = by_category[cat]["buckets"].get(bk, 0) + 1
    out = []
    for cat in CATEGORY_ORDER:
        data = by_category.get(cat, {"count": 0, "buckets": {k: 0 for k in bucket_keys}, "bonds": []})
        bonds = data["bonds"]
        out.append({
            "category": cat,
            "count": data["count"],
            "medianBail": round(statistics.median(bonds), 2) if len(bonds) >= MIN_CASES_FOR_MEDIAN else None,
            "histogram": [{"range": _DIST_LABELS[str(k)], "count": data["buckets"].get(k, 0)} for k in bucket_keys],
        })
    return out


def get_judges_list_from_csv() -> list:
    """Distinct judges from CSV."""
    rows = _load_csv()
    seen = set()
    out = []
    for r in rows:
        j = (r.get("judge") or "").strip()
        if j and j not in seen:
            seen.add(j)
            out.append(j)
    return sorted(out)


def get_top_judge_from_csv() -> str:
    """Judge with the most cases from CSV. For demo sign-in."""
    rows = _load_csv()
    counts = {}
    for r in rows:
        j = (r.get("judge") or "").strip()
        if j:
            counts[j] = counts.get(j, 0) + 1
    if not counts:
        return ""
    return max(counts, key=counts.get)


def _norm_judge(s: str) -> str:
    return " ".join((s or "").strip().split())


def get_judge_stats_from_csv(judge: str, date_range: str = "all") -> dict:
    """Per-judge comparison from the CSV snapshot. Same rules as the database version."""
    if not (judge or "").strip():
        return {"bailComparison": [], "trendData": [], "judge": judge or ""}
    out = judge_stats(load_rows_from_csv(date_range), judge)
    out["source"] = "csv_snapshot"
    return out


def _area_for(r: dict, canonical_key: str, mapping: dict) -> str:
    area = (r.get(canonical_key) or "").strip()
    if area:
        return area
    court = _normalize(r.get("court_division") or r.get("court_location") or "")
    for key, name in sorted(mapping.items(), key=lambda x: -len(x[0])):
        if key in court:
            return name
    return ""


def _cell(bonds: list, total: int | None = None) -> dict:
    """Median of the bail amounts, only when there are enough; cases counts every case."""
    enough = len(bonds) >= MIN_CASES_FOR_MEDIAN
    return {
        "medianBail": round(statistics.median(bonds), 2) if bonds and enough else None,
        "cases": total if total is not None else len(bonds),
        "withBail": len(bonds),
        "enoughData": enough,
    }


def get_heatmap_from_csv(date_range: str) -> dict:
    """Median bond by county and by Boston court area, grouped by the court that heard the case.

    Each entry: { name, medianBail (None when fewer than MIN_CASES_FOR_MEDIAN cases), cases, enoughData }.
    """
    rows = _filter_rows_by_date(_load_csv(), date_range)
    by_county, by_boston = defaultdict(list), defaultdict(list)
    n_county, n_boston = defaultdict(int), defaultdict(int)
    for r in rows:
        bond = _bond_val(r)
        county = _area_for(r, "canonical_county", COURT_TO_COUNTY)
        boston = _area_for(r, "canonical_boston", COURT_TO_BOSTON)
        if county:
            n_county[county] += 1
        if boston:
            n_boston[boston] += 1
        if bond is None:
            continue
        if county:
            by_county[county].append(bond)
        if boston:
            by_boston[boston].append(bond)
    return {
        "massachusetts": [{"name": c, **_cell(by_county.get(c, []), n_county.get(c, 0))} for c in COUNTIES_ORDER],
        "boston": [{"name": n, **_cell(by_boston.get(n, []), n_boston.get(n, 0))} for n in BOSTON_ORDER],
        "minCases": MIN_CASES_FOR_MEDIAN,
        "data_through": latest_file_date_csv(),
        "source": "csv_snapshot",
    }


def get_heatmap_grid_from_csv(date_range: str) -> dict:
    """Median bond for each area and charge category, from real cases only."""
    rows = _filter_rows_by_date(_load_csv(), date_range)
    grid = {"massachusetts": defaultdict(list), "boston": defaultdict(list)}
    for r in rows:
        bond = _bond_val(r)
        if bond is None:
            continue
        category = categorize((r.get("crime_committed") or r.get("crime") or "").strip())
        county = _area_for(r, "canonical_county", COURT_TO_COUNTY)
        if county:
            grid["massachusetts"][(county, category)].append(bond)
        boston = _area_for(r, "canonical_boston", COURT_TO_BOSTON)
        if boston:
            grid["boston"][(boston, category)].append(bond)

    def build(region: str, areas: list) -> list:
        return [
            {"location": a, "category": c, **_cell(grid[region].get((a, c), []))}
            for a in areas
            for c in CATEGORY_ORDER
        ]

    return {
        "categories": CATEGORY_ORDER,
        "massachusetts": build("massachusetts", COUNTIES_ORDER),
        "boston": build("boston", BOSTON_ORDER),
        "minCases": MIN_CASES_FOR_MEDIAN,
        "source": "csv_snapshot",
    }


def get_county_detail_from_csv(county: str, date_range: str = "all") -> dict:
    """The county report from the Massachusetts CSV, when the database is unavailable."""
    from app.services.aggregations import _county_report  # same shape as the database answer

    rows = [r for r in _filter_rows_by_date(_load_csv(), date_range) if _area_for(r, "canonical_county", COURT_TO_COUNTY) == county]
    bonds, cash = [], []
    charges, courts, judges = defaultdict(list), defaultdict(int), defaultdict(list)
    for r in rows:
        b = _bond_val(r)
        if b is not None:
            bonds.append(b)
            try:
                c = float((r.get("cash") or "").strip())
                if c >= 0:
                    cash.append(c)
            except ValueError:
                pass
        ch = (r.get("crime_committed") or "").strip()
        if ch:
            charges[ch].append(b if b is not None else -1)
        ct = (r.get("court_division") or "").strip()
        if ct:
            courts[ct] += 1
        jd = " ".join((r.get("judge") or "").split())
        if jd:
            judges[jd].append(b if b is not None else -1)
    top = lambda d: sorted(((k, len(v), v) for k, v in d.items()), key=lambda x: -x[1])  # noqa: E731
    out = _county_report(len(rows), bonds, cash, top(charges)[:5], sorted(courts.items(), key=lambda x: -x[1])[:6], top(judges)[:6])
    out.update(state="MA", county=county, source="csv_snapshot")
    return out
