#!/usr/bin/env python3
"""Load the NY (and, once authorized, PA) extracts into MongoDB bailinfo.cases.

This now goes through the ingestion pipeline (backend/ingest) instead of writing directly:

* records are matched by their own stable id (record_id: NY-<case id>, PA-<docket>), so
  reloading a state updates records in place instead of deleting and re-inserting them
* no numeric id offsets (NY used to get 10,000,000 + row number, which collided with 215
  Massachusetts ids and changed on every run)
* every row is validated, defendant names are never written, and changed records keep their
  previous version in case_versions
* the blockchain worker picks up new and changed records and certifies them in Merkle batches

New Jersey is not loaded (see ingest/sources/state_extracts.py).

Usage, from backend/:
    python pipeline/load_mongo.py            # NY and PA extracts that exist in pipeline/out
    python pipeline/load_mongo.py --dry-run  # validate only
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ingest import config, pipeline  # noqa: E402
from ingest.sources.state_extracts import StateExtractsSource  # noqa: E402
from ingest.store import DryRunStore, MongoStore  # noqa: E402


def backfill_massachusetts(db) -> int:
    """Tag rows stored before multi-state support with state=MA and record_id=MA-{id}."""
    cases = db["cases"]
    legacy = {"$or": [{"state": {"$exists": False}}, {"state": None}, {"state": ""}]}
    tagged = cases.update_many(legacy, {"$set": {"state": "MA"}}).modified_count
    for doc in cases.find({"state": "MA", "id": {"$exists": True}, "record_id": {"$exists": False}}, {"_id": 1, "id": 1}):
        cases.update_one({"_id": doc["_id"]}, {"$set": {"record_id": f"MA-{doc['id']}"}})
        tagged += 1
    cases.create_index("record_id", unique=True, partialFilterExpression={"record_id": {"$type": "string"}})
    for field in ("state", "canonical_county", "solana_status"):
        cases.create_index(field)
    return tagged


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--states", default="NY,PA")
    args = parser.parse_args()

    source = StateExtractsSource(states=args.states.split(","))
    if args.dry_run:
        store = DryRunStore(config.DRY_RUN_DIR)
    else:
        from app.db import db

        if db is None:
            sys.exit("MONGODB_URI is not set in backend/.env (or MongoDB is unreachable).")
        print(f"MA rows tagged: {backfill_massachusetts(db)}")
        store = MongoStore(db)
    report = pipeline.run(source, store)
    for f in report["files"]:
        print(f"{Path(f['ref']).name}: {f.get('new', 0)} new, {f.get('updated', 0)} updated, "
              f"{f.get('unchanged', 0)} unchanged, {f.get('invalid', 0)} invalid")
    return 0


if __name__ == "__main__":
    sys.exit(main())
