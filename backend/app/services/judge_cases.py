"""A judge's case history for the public lookup. Never includes defendant names."""
from __future__ import annotations

from app.services import csv_heatmap
from app.services.aggregations import _require_collection, case_match, normalize_state, record_id_of

PUBLIC_FIELDS = {
    "_id": 0,
    "record_id": 1,
    "id": 1,
    "state": 1,
    "case_number": 1,
    "file_date": 1,
    "court_division": 1,
    "crime_committed": 1,
    "charge_description": 1,
    "bond": 1,
    "cash": 1,
    "case_status": 1,
    "release_decision": 1,
    "solana_status": 1,
    "solana_batch_id": 1,
    "solana_tx": 1,
}


def _money(v):
    try:
        f = float(str(v).replace("$", "").replace(",", ""))
    except (TypeError, ValueError):
        return None
    return f if f == f and f >= 0 else None  # drops NaN and negatives


def _row(d: dict) -> dict:
    return {
        "record_id": d.get("record_id") or record_id_of(d),
        "case_number": d.get("case_number"),
        "file_date": d.get("file_date"),
        "court": d.get("court_division"),
        "charge": d.get("charge_description") or d.get("crime_committed"),
        "bond": _money(d.get("bond")),
        "cash": _money(d.get("cash")),
        "status": d.get("case_status"),
        "release_decision": d.get("release_decision"),
        "certified": d.get("solana_status") == "certified",
        "transaction": d.get("solana_tx"),
    }


def judge_cases(judge: str, state: str = "MA", date_range: str = "all", page: int = 1, page_size: int = 25) -> dict:
    state = normalize_state(state)
    page, page_size = max(1, page), min(max(1, page_size), 100)
    try:
        coll = _require_collection()
        match = {"$and": [case_match(date_range, state, default_days=None), {"judge": judge}]}
        total = coll.count_documents(match)
        docs = coll.find(match, PUBLIC_FIELDS).sort("file_date", -1).skip((page - 1) * page_size).limit(page_size)
        return {"judge": judge, "state": state, "total": total, "page": page, "page_size": page_size, "cases": [_row(d) for d in docs], "source": "database"}
    except Exception:
        if state != "MA":
            return {"judge": judge, "state": state, "total": 0, "page": page, "page_size": page_size, "cases": [], "source": "unavailable"}
    raw = csv_heatmap._filter_rows_by_date(csv_heatmap._load_csv(), date_range)
    rows = [dict(r) for r in raw if " ".join((r.get("judge") or "").split()) == " ".join(judge.split())]
    rows.sort(key=lambda r: r.get("file_date") or "", reverse=True)
    part = rows[(page - 1) * page_size : page * page_size]
    for r in part:
        r.setdefault("state", "MA")
    return {"judge": judge, "state": state, "total": len(rows), "page": page, "page_size": page_size, "cases": [_row(r) for r in part], "source": "csv"}
