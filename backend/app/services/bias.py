"""Median bond for every judge and charge, with the number of cases behind each median."""
import statistics
from collections import defaultdict

from app.services.aggregations import load_rows


def compute_bias_metrics(state: str = "MA"):
    groups = defaultdict(list)
    for r in load_rows("all", state):
        if r["bond"] is not None and r["judge"] and r["charge"]:
            groups[(r["charge"], r["judge"])].append(r["bond"])
    if not groups:
        return {"message": "No data found in the database."}
    return [
        {"charge": c, "judge": j, "median_bond": round(statistics.median(b), 2), "cases": len(b)}
        for (c, j), b in sorted(groups.items())
    ]
