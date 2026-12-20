"""Judge and charge pairs whose bail is far from other judges' bail for the same charge.

These are patterns worth a closer look, not proof of bias. See services/stats.py for the rules.
"""
import logging

from app.services.stats import find_patterns

logger = logging.getLogger(__name__)


def detect_judge_outliers(state: str = "MA"):
    try:
        from app.services.aggregations import load_rows

        rows = load_rows("all", state)
        if rows:
            return find_patterns(rows)
    except Exception:
        logger.exception("pattern detection on MongoDB failed")
    if state != "MA":
        return []
    from app.services.csv_heatmap import load_rows_from_csv

    return find_patterns(load_rows_from_csv("all"))


def find_pattern(judge: str, charge: str, state: str = "MA"):
    """The flagged pattern for this judge and charge, or None if there is none."""
    for p in detect_judge_outliers(state):
        if p["judge"] == judge and p["charge"] == charge:
            return p
    return None
