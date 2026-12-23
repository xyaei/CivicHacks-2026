"""The indexes the app and the certification job actually use.

Every index costs storage (on a free Atlas cluster, part of the same 512 MB as the data),
so only these three are kept:

* record_id (unique)                      lookups, verification, ingestion upserts
* state + file_date                       every dashboard query filters on both
* solana_status + solana_certified_at     pending records for certification, audit feed
"""

WANTED = [
    ("record_id_1", [("record_id", 1)], {"unique": True, "partialFilterExpression": {"record_id": {"$type": "string"}}}),
    ("state_1_file_date_1", [("state", 1), ("file_date", 1)], {}),
    ("solana_status_1_solana_certified_at_-1", [("solana_status", 1), ("solana_certified_at", -1)], {}),
]


def ensure_indexes(collection) -> list[str]:
    """Create the wanted indexes. Failures are reported, never raised."""
    problems = []
    for name, keys, options in WANTED:
        try:
            collection.create_index(keys, name=name, **options)
        except Exception as exc:  # for example a non-unique index already named record_id_1
            problems.append(f"{name}: {exc}")
    return problems


def extra_indexes(collection) -> list[str]:
    """Indexes on the collection that are not in WANTED (never _id_)."""
    wanted = {name for name, _, _ in WANTED}
    return [name for name in collection.index_information() if name != "_id_" and name not in wanted]
