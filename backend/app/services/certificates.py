"""Where a record's certificate lives (the Python side of blockchain/lib/certificate.js).

A record certified in a Merkle batch keeps only its status, batch id, position, record
version and certification time. The transaction, its leaf hash and the hash version are the
same for the whole batch or already in the batch's leaf list, so they are read from
merkle_batches. Records written before that change still carry them, and single-mode
records have no batch, so a record's own fields always win.
"""
from __future__ import annotations

BATCHES = "merkle_batches"


def fill_transactions(coll, docs: list[dict]) -> list[dict]:
    """Give every batch-certified doc its solana_tx, reading each batch once. (Certification
    times stay on the records, where the audit feed sorts by them.)

    coll is the cases collection (its database holds merkle_batches). Docs are changed in place
    and returned. A doc whose batch cannot be found keeps no transaction rather than a guess.
    """
    need = {d.get("solana_batch_id") for d in docs if d.get("solana_batch_id") and not d.get("solana_tx")}
    need.discard(None)
    if not need:
        return docs
    batches = {
        b["_id"]: b
        for b in coll.database[BATCHES].find({"_id": {"$in": list(need)}}, {"tx": 1, "status": 1})
    }
    for d in docs:
        b = batches.get(d.get("solana_batch_id"))
        if not b or d.get("solana_tx") or b.get("status") != "confirmed":
            continue
        d["solana_tx"] = b.get("tx")
    return docs
