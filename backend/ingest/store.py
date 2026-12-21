"""Where cleaned records go: MongoDB, or a local folder for dry runs."""
import json
import socket
from datetime import datetime, timedelta, timezone

from app.record_hash import hash_record

# Fields the blockchain worker owns. Never copied into version snapshots' "changed" view
# and never overwritten by ingestion.
SYNC_PREFIXES = ("solana_", "hash_version")


def _now():
    return datetime.now(timezone.utc)


class AlreadyRunning(Exception):
    pass


class MongoStore:
    def __init__(self, db):
        self.db = db
        self.cases = db["cases"]
        self.versions = db["case_versions"]
        self.runs = db["ingest_runs"]
        self.files = db["ingest_files"]
        self.locks = db["ingest_locks"]
        self.datasets = db["trial_court_datasets"]

    # ---- run lock, so two runs never write at the same time ----
    def acquire_lock(self, minutes: int = 60):
        from pymongo.errors import DuplicateKeyError

        now = _now()
        try:
            self.locks.find_one_and_update(
                {"_id": "ingest", "$or": [{"until": {"$lt": now}}, {"until": {"$exists": False}}]},
                {"$set": {"until": now + timedelta(minutes=minutes), "holder": socket.gethostname()}},
                upsert=True,
            )
        except DuplicateKeyError:
            raise AlreadyRunning("another ingest run holds the lock")

    def release_lock(self):
        self.locks.delete_one({"_id": "ingest"})

    # ---- file registry ----
    def file_seen(self, source: str, sha: str) -> bool:
        return self.files.count_documents({"_id": f"{source}:{sha}"}, limit=1) > 0

    def mark_file(self, batch, counts: dict):
        meta = {k: v for k, v in batch.meta.items() if k != "columns"}
        self.files.update_one(
            {"_id": f"{batch.source}:{batch.sha256}"},
            {"$set": {"source": batch.source, "ref": batch.ref, "sha256": batch.sha256, "processed_at": _now(),
                      "counts": counts, "columns": batch.meta.get("columns"), **meta}},
            upsert=True,
        )
        if batch.meta.get("url"):
            self.remember_http_cache(batch.meta["url"], batch.meta)

    def http_cache(self, url: str) -> dict:
        return self.db["ingest_http_cache"].find_one({"_id": url}) or {}

    def remember_http_cache(self, url: str, meta: dict):
        self.db["ingest_http_cache"].update_one(
            {"_id": url}, {"$set": {"etag": meta.get("etag"), "last_modified": meta.get("last_modified"), "checked_at": _now()}}, upsert=True
        )

    # ---- cases ----
    def upsert_case(self, doc: dict, content_hash: str, provenance: dict) -> str:
        """Insert or update one case. Returns "new", "updated" or "unchanged".

        A changed record keeps its old version in case_versions. The blockchain worker
        sees the change through its change stream and certifies or flags it.
        """
        now = _now()
        meta = {
            "ingest_source": provenance["source"],
            "ingest_ref": provenance["ref"],
            "ingest_file_sha256": provenance["sha256"],
            "ingest_content_hash": content_hash,
            "ingest_last_seen_at": now,
        }
        existing = self.cases.find_one({"record_id": doc["record_id"]})
        if existing is None and doc["state"] == "MA" and doc.get("id") is not None:
            # Massachusetts rows stored before record_id existed
            existing = self.cases.find_one({
                "id": doc["id"],
                "$or": [{"state": "MA"}, {"state": {"$exists": False}}, {"state": None}, {"state": ""}],
            })
        if existing is None:
            self.cases.insert_one({**doc, **meta, "ingest_first_seen_at": now, "record_version": 1})
            return "new"

        current_hash = existing.get("ingest_content_hash") or hash_record(existing)
        if current_hash == content_hash:
            self.cases.update_one({"_id": existing["_id"]}, {"$set": meta})
            return "unchanged"

        version = int(existing.get("record_version") or 1)
        snapshot = {k: v for k, v in existing.items() if k != "_id"}
        self.versions.insert_one({
            "record_id": doc["record_id"],
            "record_version": version,
            "content_hash": current_hash,
            "snapshot": snapshot,
            "replaced_at": now,
            "replaced_by_hash": content_hash,
            "replaced_by_ref": provenance["ref"],
        })
        self.cases.update_one({"_id": existing["_id"]}, {"$set": {**doc, **meta, "record_version": version + 1}})
        return "updated"

    def redact_existing_names(self) -> int:
        # case_title holds the name too ("Commonwealth v. Name"), so it goes as well
        query = {"$or": [{"defendant_name": {"$exists": True}}, {"case_title": {"$exists": True}}]}
        return self.cases.update_many(query, {"$unset": {"defendant_name": "", "case_title": ""}}).modified_count

    # ---- official datasets ----
    def save_dataset(self, batch) -> int:
        rows = list(batch.rows)
        if batch.meta.get("load_to_db"):
            key = batch.meta["dataset"]
            self.datasets.delete_many({"dataset": key})
            for i in range(0, len(rows), 5000):
                self.datasets.insert_many([{"dataset": key, "row": i + j, **r} for j, r in enumerate(rows[i:i + 5000])])
        return len(rows)

    # ---- run reports ----
    def save_run(self, report: dict):
        self.runs.insert_one(dict(report))

    def recent_runs(self, n: int = 5) -> list:
        return list(self.runs.find({}, {"_id": 0, "errors": 0}).sort("started_at", -1).limit(n))


class DryRunStore:
    """Validates and reports without touching MongoDB. Writes results to a local folder."""

    dry_run = True  # the pipeline leaves source files where they are

    def __init__(self, out_dir, existing: dict | None = None):
        self.out_dir = out_dir
        self.cases = dict(existing or {})
        self.accepted = []

    def acquire_lock(self, minutes: int = 60):
        pass

    def release_lock(self):
        pass

    def file_seen(self, source, sha):
        return False

    def mark_file(self, batch, counts):
        pass

    def http_cache(self, url):
        return {}

    def remember_http_cache(self, url, meta):
        pass

    def upsert_case(self, doc, content_hash, provenance):
        old = self.cases.get(doc["record_id"])
        self.cases[doc["record_id"]] = content_hash
        self.accepted.append({**doc, "ingest_content_hash": content_hash})
        if old is None:
            return "new"
        return "unchanged" if old == content_hash else "updated"

    def redact_existing_names(self):
        return 0

    def save_dataset(self, batch):
        return sum(1 for _ in batch.rows)

    def save_run(self, report):
        self.out_dir.mkdir(parents=True, exist_ok=True)
        stamp = report["started_at"].strftime("%Y%m%dT%H%M%SZ")
        (self.out_dir / f"run_{stamp}.json").write_text(json.dumps(report, default=str, indent=2))
        with open(self.out_dir / f"accepted_{stamp}.jsonl", "w") as f:
            for row in self.accepted:
                f.write(json.dumps(row, default=str) + "\n")

    def recent_runs(self, n=5):
        return []
