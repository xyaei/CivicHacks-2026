"""Judge comparisons and pattern detection, shared by the MongoDB and CSV data sources.

Rules that keep the numbers honest:
  * a missing bond is left out, never counted as $0
  * a judge is compared on a charge only with MIN_CASES_FOR_COMPARISON cases of their own,
    and only against at least that many cases from other judges
  * results are "patterns worth a closer look", not findings of bias: case details
    (prior record, flight risk, the defendant's situation) are not in this data
"""
import statistics
from collections import defaultdict

from app.services.common import MIN_CASES_FOR_COMPARISON, OUTLIER_RATIO


def _money(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        n = float(str(value).replace(",", "").replace("$", "")) if isinstance(value, str) else float(value)
    except (TypeError, ValueError):
        return None
    return n if n == n and n >= 0 else None


def _text(value):
    return " ".join(str(value).split()) if value not in (None, "") and value == value else ""


def normalize_row(doc: dict) -> dict:
    return {
        "judge": _text(doc.get("judge")),
        "charge": _text(doc.get("charge_description") or doc.get("crime_committed") or doc.get("crime")),
        "bond": _money(doc.get("bond")),
        "file_date": _text(doc.get("file_date"))[:10] or None,
    }


def _median(values):
    return round(statistics.median(values), 2) if values else None


def judge_stats(rows: list, judge: str, max_charges: int = 8) -> dict:
    """Judge vs other judges vs all cases, per charge, plus a monthly trend.

    Every number comes with the case count behind it. Medians are None when there is no data.
    """
    target = _text(judge)
    by_charge = defaultdict(lambda: {"mine": [], "others": []})
    trend_mine, trend_all = defaultdict(list), defaultdict(list)

    for r in rows:
        if r["bond"] is None:
            continue
        mine = r["judge"] == target
        if r["charge"]:
            by_charge[r["charge"]]["mine" if mine else "others"].append(r["bond"])
        month = (r["file_date"] or "")[:7]
        if len(month) == 7:
            trend_all[month].append(r["bond"])
            if mine:
                trend_mine[month].append(r["bond"])

    charges = sorted((c for c, v in by_charge.items() if v["mine"]), key=lambda c: -len(by_charge[c]["mine"]))
    comparison = []
    for charge in charges[:max_charges]:
        mine, others = by_charge[charge]["mine"], by_charge[charge]["others"]
        comparison.append({
            "category": charge,
            "your": _median(mine),
            "peers": _median(others),
            "courtAvg": _median(mine + others),
            "yourCount": len(mine),
            "peerCount": len(others),
            "enoughData": len(mine) >= MIN_CASES_FOR_COMPARISON and len(others) >= MIN_CASES_FOR_COMPARISON,
        })

    months = sorted(set(trend_mine) | set(trend_all))[-24:]
    trend = [
        {
            "label": m,
            "your": _median(trend_mine.get(m, [])),
            "peers": _median(trend_all.get(m, [])),
            "yourCount": len(trend_mine.get(m, [])),
        }
        for m in months
    ]
    return {
        "judge": target,
        "bailComparison": comparison,
        "trendData": trend,
        "minCases": MIN_CASES_FOR_COMPARISON,
    }


def find_patterns(rows: list, min_cases: int = MIN_CASES_FOR_COMPARISON, ratio: float = OUTLIER_RATIO) -> list:
    """Judge and charge pairs whose median bond is far above or below other judges' median."""
    by_charge = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r["bond"] is not None and r["judge"] and r["charge"]:
            by_charge[r["charge"]][r["judge"]].append(r["bond"])

    out = []
    for charge, judges in by_charge.items():
        for judge, mine in judges.items():
            if len(mine) < min_cases:
                continue
            others = [b for j, bonds in judges.items() if j != judge for b in bonds]
            if len(others) < min_cases:
                continue
            judge_median, peer_median = statistics.median(mine), statistics.median(others)
            if peer_median <= 0:
                continue
            r = judge_median / peer_median
            if r >= ratio or r <= 1 / ratio:
                out.append({
                    "judge": judge,
                    "charge": charge,
                    "judge_median": round(judge_median, 2),
                    "peer_median": round(peer_median, 2),
                    "ratio": round(r, 2),
                    "judge_cases": len(mine),
                    "peer_cases": len(others),
                    "direction": "higher" if r > 1 else "lower",
                    "status": "Pattern worth a closer look",
                })
    return sorted(out, key=lambda p: (-abs(p["ratio"] - 1), p["judge"]))
