"""CSV exports from Civera CourtDocs (or any CSV with the same columns).

How to use: download an export from CourtDocs and drop it into the inbox folder
(INGEST_INBOX_DIR, default backend/ingest_data/inbox). Each run picks up new files,
and processed files move to inbox/processed. A file that was already processed
(same bytes) is skipped even if it is dropped in again.
"""
import csv
import hashlib
import io
import shutil
from datetime import datetime, timezone
from pathlib import Path

from ingest import config
from ingest.sources.base import RawBatch

# Civera column -> CaseRecord field. Columns not listed keep their own name.
COLUMN_MAP = {"crime_committed": "charge_description", "charge": "charge_description"}


def map_row(row: dict) -> dict:
    return {COLUMN_MAP.get(k.strip().lower(), k.strip().lower()): v for k, v in row.items() if k}


class CiveraCsvSource:
    name = "civera_csv"
    description = "Civera CourtDocs CSV exports dropped into the inbox folder"

    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else config.INBOX_DIR

    def _files(self):
        if self.path.is_file():
            return [self.path]
        self.path.mkdir(parents=True, exist_ok=True)
        return sorted(p for p in self.path.iterdir() if p.suffix.lower() == ".csv" and p.is_file())

    def collect(self, store):
        for file in self._files():
            raw = file.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()
            if store.file_seen(self.name, sha):
                self._move_processed(file)
                continue
            text = raw.decode("utf-8-sig")
            rows = (map_row(r) for r in csv.DictReader(io.StringIO(text)))
            yield RawBatch(source=self.name, ref=str(file), sha256=sha, rows=rows, meta={"filename": file.name})

    def done(self, batch: RawBatch):
        file = Path(batch.ref)
        archive = config.ARCHIVE_DIR / self.name
        archive.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        shutil.copy2(file, archive / f"{stamp}_{batch.sha256[:12]}_{file.name}")
        self._move_processed(file)

    def _move_processed(self, file: Path):
        if file.parent == self.path:  # only move files that live in the inbox
            processed = self.path / "processed"
            processed.mkdir(exist_ok=True)
            shutil.move(str(file), processed / file.name)
