"""Shared rules for every analytics number the site shows."""
import os
from datetime import datetime, timedelta

DAYS_MAP = {"30d": 30, "90d": 90, "6m": 180, "1y": 365, "2y": 730, "all": None}

# A judge is only compared with others when they have at least this many cases for the charge.
MIN_CASES_FOR_COMPARISON = int(os.getenv("MIN_CASES_FOR_COMPARISON", "10"))
# A map area or grid cell shows a median only with at least this many cases.
MIN_CASES_FOR_MEDIAN = int(os.getenv("MIN_CASES_FOR_MEDIAN", "10"))
# A judge's median has to be at least this many times the median of other judges to be flagged.
OUTLIER_RATIO = float(os.getenv("OUTLIER_RATIO", "1.5"))


def days_for(date_range: str):
    return DAYS_MAP.get(date_range, None)


def window_start(days, latest: str | None):
    """Start date (YYYY-MM-DD) for a 'last N days' filter.

    The window ends at the newest record in the data, not today, so "Last 30 days"
    means the last 30 days the data covers. The response says which date that is.
    """
    if days is None or not latest:
        return None
    end = datetime.strptime(latest[:10], "%Y-%m-%d")
    return (end - timedelta(days=days)).strftime("%Y-%m-%d")
