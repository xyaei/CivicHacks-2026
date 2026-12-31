"""Move the batch-wide parts of each certificate off the cases and onto their Merkle batch.

Shows what it would do and changes nothing unless you pass --apply.

  python pipeline/slim_certificates.py            preview
  python pipeline/slim_certificates.py --apply    do it

Every case certified in a batch used to carry the batch's transaction, its own leaf hash
(already in the batch's leaf list), the mode and the hash version: about 225 bytes a case.
After this, a case keeps its status, batch id, position, record version and certification
time, and the app reads the rest from the batch (blockchain/lib/certificate.js and
app/services/certificates.py). Verification and the transaction shown are unchanged.

Nothing is removed from a case unless all of these hold, so no information is lost:
  * its batch exists, is confirmed, has a transaction and the compact leaf list
  * the case's position points at its own record id in that list
  * the case's stored hash equals the leaf at that position
  * the case's stored transaction equals the batch's transaction
  * every case in the batch has the same hash version, which is then saved on the batch first
Each removal also re-checks the hash and transaction in the same database write, so a case
changed while this runs is left alone. Cases that fail a check are listed and kept as they are.
Safe to run again: cases already done are counted and skipped.
"""
from __future__ import annotations

import argparse
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path

import bson
from pymongo import UpdateOne

MOVED = ("solana_tx", "solana_hash", "solana_mode", "hash_version")
PROJECTION = {"_id": 1, "record_id": 1, "id": 1, "solana_status": 1, "solana_merkle_index": 1, "solana_certified_at": 1, **{f: 1 for f in MOVED}}


def record_id_of(doc: dict) -> str | None:
    if doc.get("record_id"):
        return doc["record_id"]
    return f"MA-{doc['id']}" if doc.get("id") is not None else None


def field_bytes(doc: dict) -> int:
    present = {f: doc[f] for f in MOVED if f in doc}
    return len(bson.encode(present)) - 5 if present else 0


def write_updates(cases, ops: list[tuple[dict, dict]], chunk: int = 1000) -> int:
    """Apply (filter, update) pairs in large unordered batches; returns how many changed."""
    done = 0
    for k in range(0, len(ops), chunk):
        done += cases.bulk_write([UpdateOne(f, u) for f, u in ops[k:k + chunk]], ordered=False).modified_count
    return done


def check_case(doc: dict, batch: dict, ids: list, leaves: str) -> str | None:
    """None if the case's fields can be moved, else the reason it is kept."""
    if doc.get("solana_status") != "certified":
        return "not certified"
    if doc.get("solana_mode") not in (None, "merkle"):
        return "not a batch certificate"
    i = doc.get("solana_merkle_index")
    if not isinstance(i, int) or isinstance(i, bool) or not 0 <= i < len(ids):
        return "position missing or outside the batch"
    if ids[i] != record_id_of(doc):
        return "position points at another record"
    if doc.get("solana_hash") != leaves[i * 64:(i + 1) * 64]:
        return "stored hash differs from the batch leaf"
    if doc.get("solana_tx") != batch["tx"]:
        return "stored transaction differs from the batch's"
    return None


def run(db, apply: bool) -> dict:
    cases, batches = db["cases"], db["merkle_batches"]
    verb = "" if apply else "would "
    totals = Counter()
    kept = defaultdict(list)
    saved = 0

    # Batch ids first, then one batch at a time: a cursor left open while thousands of cases
    # are updated times out on the server (CursorNotFound) after about 10 minutes.
    batch_ids = [b["_id"] for b in batches.find({}, {"_id": 1}).sort("_id", 1)]
    for n, bid in enumerate(batch_ids, 1):
        batch = batches.find_one({"_id": bid}, {"tx": 1, "status": 1, "record_ids": 1, "leaf_hashes": 1, "hash_version": 1})
        if batch is None:
            continue
        print(f"batch {n}/{len(batch_ids)}", end="\r", flush=True)
        ids, leaves = batch.get("record_ids"), batch.get("leaf_hashes")
        n_cases = cases.count_documents({"solana_batch_id": bid})
        problem = None
        if batch.get("status") != "confirmed" or not batch.get("tx"):
            problem = "batch not confirmed or has no transaction"
        elif not isinstance(ids, list) or not isinstance(leaves, str) or len(leaves) != 64 * len(ids):
            problem = "batch is not in the compact format"
        if problem:
            totals["kept"] += n_cases
            kept[problem].append(bid)
            continue

        movable, versions = [], set()
        for doc in cases.find({"solana_batch_id": bid}, PROJECTION):
            if not any(f in doc for f in MOVED):
                totals["already_done"] += 1
                continue
            reason = check_case(doc, batch, ids, leaves)
            if reason:
                totals["kept"] += 1
                kept[reason].append(record_id_of(doc) or str(doc["_id"]))
                continue
            versions.add(doc.get("hash_version"))
            movable.append(doc)
        if not movable:
            continue
        versions.discard(None)
        if len(versions) > 1 or (versions and batch.get("hash_version") not in (None, *versions)):
            totals["kept"] += len(movable)
            kept["hash versions differ within the batch"].append(bid)
            continue
        version = next(iter(versions), batch.get("hash_version") or 1)

        if apply:
            # the batch gets its hash version before any case loses its copy
            batches.update_one({"_id": bid}, {"$set": {"hash_version": version}})
            ops = [
                ({"_id": d["_id"], "solana_batch_id": bid, "solana_hash": d["solana_hash"], "solana_tx": batch["tx"]},
                 {"$unset": {f: "" for f in MOVED}})
                for d in movable
            ]
            done = write_updates(cases, ops)
            totals["changed_while_running"] += len(movable) - done
            totals["moved"] += done
        else:
            totals["moved"] += len(movable)
        saved += sum(field_bytes(d) for d in movable)

    print(" " * 30, end="\r")
    unbatched = cases.count_documents({"solana_status": "certified", "solana_batch_id": {"$exists": False}})
    print(f"{verb}slim {totals['moved']} cases, saving about {saved / 1e6:.1f} MB of data")
    print(f"already slim: {totals['already_done']}; kept as they are: {totals['kept']}; certified outside a batch (untouched): {unbatched}")
    if totals["changed_while_running"]:
        print(f"left alone because they changed while this ran: {totals['changed_while_running']}")
    for reason, examples in kept.items():
        print(f"  kept, {reason}: {len(examples)} (for example {', '.join(map(str, examples[:5]))})")
    if not apply:
        print("Preview only. Nothing changed. Run again with --apply to do it.")
    return {"moved": totals["moved"], "already_done": totals["already_done"], "kept": dict((r, len(e)) for r, e in kept.items()),
            "kept_total": totals["kept"], "bytes_saved": saved, "changed_while_running": totals["changed_while_running"]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="make the changes (default: preview only)")
    args = parser.parse_args()

    from dotenv import load_dotenv
    from pymongo import MongoClient
    import certifi

    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    uri = os.getenv("MONGODB_URI")
    if not uri:
        sys.exit("Set MONGODB_URI in backend/.env first.")
    client = MongoClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=10000)
    run(client[os.getenv("MONGODB_DB", "bailinfo")], args.apply)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
