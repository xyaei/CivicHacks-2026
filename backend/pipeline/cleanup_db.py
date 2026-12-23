"""Shrink the BailLens database so it fits a free Atlas cluster (512 MB).

Shows what it would do and changes nothing unless you pass --apply.

  python pipeline/cleanup_db.py                     preview
  python pipeline/cleanup_db.py --apply             do it
  python pipeline/cleanup_db.py --keep-from 2023-01-01 --keep-to 2025-12-31

Steps, in this order (an over-quota cluster still allows deletes and dropped indexes,
which frees room for the updates after them):

1. Delete New York cases filed outside the kept years, or with no filing date.
2. Drop indexes the app does not use (see app/indexes.py). Kept: record_id, state+file_date,
   solana_status+solana_certified_at.
3. Remove defendant names and case titles from every case, and the leftover row number and
   source file name from New York cases. None of these are part of the certified hash, so
   certified records still verify.
4. Store Merkle batches compactly: one string of leaf hashes per batch instead of a proof on
   every record. Certified records still verify; proofs are rebuilt when needed.
5. Create the three indexes the app uses.

Deleting cases is permanent. Agree on it with the team before running --apply.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.indexes import WANTED, ensure_indexes  # noqa: E402

NAME_FIELDS = {"defendant_name": "", "case_title": ""}
NY_EXTRA_FIELDS = {"id": "", "source_file": ""}
PROOF_FIELDS = {"solana_merkle_proof": "", "solana_merkle_root": "", "solana_authority": "", "solana_checked_at": ""}


def mb(n) -> str:
    return f"{(n or 0) / 1e6:.1f} MB"


def sizes(db, collection: str) -> str:
    try:
        s = db.command("collstats", collection)
        return f"{s.get('count', 0)} docs, data {mb(s.get('size'))}, indexes {mb(s.get('totalIndexSize'))}"
    except Exception:
        return f"{db[collection].estimated_document_count()} docs"


def ny_out_of_range(keep_from: str, keep_to: str) -> dict:
    return {
        "state": "NY",
        "$or": [
            {"file_date": {"$lt": keep_from}},
            {"file_date": {"$gt": keep_to}},
            {"file_date": None},
            {"file_date": {"$exists": False}},
        ],
    }


def duplicate_record_ids(cases) -> int:
    pipeline = [
        {"$match": {"record_id": {"$type": "string"}}},
        {"$group": {"_id": "$record_id", "n": {"$sum": 1}}},
        {"$match": {"n": {"$gt": 1}}},
        {"$count": "dupes"},
    ]
    try:
        rows = list(cases.aggregate(pipeline, allowDiskUse=True))
    except TypeError:  # mongomock
        rows = list(cases.aggregate(pipeline))
    return rows[0]["dupes"] if rows else 0


def plan_indexes(cases) -> tuple[list[str], list[str]]:
    """(indexes to drop, notes). A non-unique record_id index is dropped so the unique
    one can replace it, unless duplicate record_ids would make the unique one fail."""
    wanted = {name: (keys, opts) for name, keys, opts in WANTED}
    info = cases.index_information()
    drop, notes = [], []
    for name, spec in info.items():
        if name == "_id_":
            continue
        if name not in wanted:
            drop.append(name)
            continue
        if name == "record_id_1" and not spec.get("unique"):
            dupes = duplicate_record_ids(cases)
            if dupes:
                notes.append(f"record_id_1 stays non-unique: {dupes} record_ids appear more than once")
            else:
                drop.append(name)
                notes.append("record_id_1 is rebuilt as a unique index")
    return drop, notes


def convert_batches(batches, apply: bool) -> int:
    n = 0
    for batch in batches.find({"records": {"$exists": True}}):
        records = batch.get("records") or []
        update = {
            "$set": {
                "record_ids": [r.get("record_id") for r in records],
                "leaf_hashes": "".join(r.get("hash", "") for r in records),
                "size": len(records),
            },
            "$unset": {"records": "", "proofs": ""},
        }
        if any(len(r.get("hash", "")) != 64 or not r.get("record_id") for r in records):
            print(f"  skipped batch {batch['_id']}: a record is missing its id or hash")
            continue
        if apply:
            batches.update_one({"_id": batch["_id"]}, update)
        n += 1
    return n


def run(db, keep_from: str, keep_to: str, apply: bool) -> dict:
    cases, batches = db["cases"], db["merkle_batches"]
    verb = "" if apply else "would "
    print(f"before: cases {sizes(db, 'cases')}; merkle_batches {sizes(db, 'merkle_batches')}")
    report = {}

    q = ny_out_of_range(keep_from, keep_to)
    n = cases.count_documents(q)
    kept = cases.count_documents({"state": "NY"}) - n
    print(f"1. {verb}delete {n} New York cases outside {keep_from} to {keep_to} (keeping {kept})")
    if apply and n:
        cases.delete_many(q)
    report["ny_deleted"] = n

    drop, notes = plan_indexes(cases)
    print(f"2. {verb}drop {len(drop)} unused indexes: {', '.join(drop) or 'none'}")
    for note in notes:
        print(f"   {note}")
    if apply:
        for name in drop:
            cases.drop_index(name)
    report["indexes_dropped"] = drop

    n_names = cases.count_documents({"$or": [{k: {"$exists": True}} for k in NAME_FIELDS]})
    n_ny = cases.count_documents({"state": "NY", "$or": [{k: {"$exists": True}} for k in NY_EXTRA_FIELDS]})
    print(f"3. {verb}remove names and case titles from {n_names} cases, and row numbers/source files from {n_ny} NY cases")
    if apply:
        cases.update_many({"$or": [{k: {"$exists": True}} for k in NAME_FIELDS]}, {"$unset": NAME_FIELDS})
        cases.update_many({"state": "NY"}, {"$unset": NY_EXTRA_FIELDS})
    report["names_removed"] = n_names

    n_batches = convert_batches(batches, apply)
    proof_q = {"$or": [{k: {"$exists": True}} for k in PROOF_FIELDS]}
    n_proofs = cases.count_documents(proof_q)
    print(f"4. {verb}store {n_batches} Merkle batches compactly and remove stored proofs from {n_proofs} cases")
    if apply:
        # proofs come off the records only once every batch is in the compact format
        if batches.count_documents({"records": {"$exists": True}}) == 0:
            cases.update_many(proof_q, {"$unset": PROOF_FIELDS})
        else:
            print("   kept proofs on records: some batches could not be converted")
    report["batches_converted"] = n_batches

    print(f"5. {verb}create indexes: {', '.join(name for name, _, _ in WANTED)}")
    if apply:
        for problem in ensure_indexes(cases):
            print(f"   not created: {problem}")
        print(f"after: cases {sizes(db, 'cases')}; merkle_batches {sizes(db, 'merkle_batches')}")
    else:
        print("Preview only. Nothing changed. Run again with --apply to do it.")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="make the changes (default: preview only)")
    parser.add_argument("--keep-from", default="2023-01-01", help="earliest New York filing date to keep")
    parser.add_argument("--keep-to", default="2025-12-31", help="latest New York filing date to keep")
    args = parser.parse_args()

    from dotenv import load_dotenv
    from pymongo import MongoClient
    import certifi

    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    uri = os.getenv("MONGODB_URI")
    if not uri:
        sys.exit("Set MONGODB_URI in backend/.env first.")
    client = MongoClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=10000)
    db = client[os.getenv("MONGODB_DB", "bailinfo")]
    run(db, args.keep_from, args.keep_to, args.apply)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
