#!/usr/bin/env python3
"""Load extracted NY, NJ, and PA public records into MongoDB bailinfo.cases.

Existing Massachusetts documents are tagged with state=MA and record_id=MA-{id}.
New rows keep the BailLens field template and add state plus record_id.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import certifi
from dotenv import load_dotenv
from pymongo import MongoClient, UpdateOne

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = Path(__file__).resolve().parent / "out"
load_dotenv(ROOT / ".env")

STATE_FILES = {
    "NY": OUT_DIR / "ny_cases.jsonl",
    "NJ": OUT_DIR / "nj_records.jsonl",
    "PA": OUT_DIR / "pa_cases.jsonl",
}
ID_OFFSET = {"NY": 10_000_000, "NJ": 20_000_000, "PA": 30_000_000}
BATCH = 1000


def connect():
    uri = os.getenv("MONGODB_URI")
    if not uri:
        raise SystemExit("MONGODB_URI is missing from backend/.env")
    client = MongoClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=8000)
    client.admin.command("ping")
    return client["bailinfo"]["cases"]


def backfill_massachusetts(coll) -> int:
    result = coll.update_many(
        {"$or": [{"state": {"$exists": False}}, {"state": None}, {"state": ""}]},
        {"$set": {"state": "MA"}},
    )
    tagged = 0
    for doc in coll.find({"state": "MA", "id": {"$exists": True}}, {"_id": 1, "id": 1, "record_id": 1}):
        record_id = f"MA-{doc['id']}"
        if doc.get("record_id") != record_id:
            coll.update_one({"_id": doc["_id"]}, {"$set": {"record_id": record_id}})
            tagged += 1
    return result.modified_count + tagged


def _clean(row: dict, state: str, seq: int) -> dict:
    record_id = row.get("record_id") or f"{state}-{row.get('case_number') or seq}"
    return {
        "id": ID_OFFSET[state] + seq,
        "record_id": record_id,
        "state": state,
        "case_number": row.get("case_number"),
        "case_title": row.get("case_title") or record_id,
        "court_department": row.get("court_department"),
        "court_division": row.get("court_division") or row.get("canonical_county"),
        "court_location": row.get("court_location") or row.get("court_division"),
        "case_type": row.get("case_type") or "Criminal",
        "case_status": row.get("case_status"),
        "file_date": row.get("file_date"),
        "defendant_name": None,
        "judge": row.get("judge"),
        "bond": row.get("bond"),
        "cash": row.get("cash"),
        "crime_committed": row.get("crime_committed"),
        "defense_lawyer": row.get("defense_lawyer"),
        "date": row.get("date") or row.get("file_date"),
        "canonical_county": row.get("canonical_county"),
        "source": row.get("source"),
    }


def load_state(coll, state: str, path: Path) -> int:
    if not path.exists():
        raise SystemExit(f"missing extract: {path}")
    coll.delete_many({"state": state})
    batch = []
    loaded = 0
    with path.open() as fh:
        for line in fh:
            row = json.loads(line)
            loaded += 1
            batch.append(_clean(row, state, loaded))
            if len(batch) >= BATCH:
                coll.insert_many(batch, ordered=False)
                batch.clear()
                if loaded % 20000 == 0:
                    print(f"{state}: inserted {loaded}", flush=True)
    if batch:
        coll.insert_many(batch, ordered=False)
    return loaded


def main() -> None:
    coll = connect()
    coll.create_index("state")
    coll.create_index("record_id")
    coll.create_index("canonical_county")
    ma = backfill_massachusetts(coll)
    print(f"MA tagged updates: {ma}")
    summary = {"MA": coll.count_documents({"state": "MA"})}
    for state, path in STATE_FILES.items():
        summary[state] = load_state(coll, state, path)
        print(f"{state}: loaded {summary[state]}")
    summary["total"] = coll.count_documents({})
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
