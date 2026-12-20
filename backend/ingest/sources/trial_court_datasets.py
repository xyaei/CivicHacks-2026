"""Official yearly criminal case datasets published by the Massachusetts Trial Court.

Source page: https://www.mass.gov/info-details/criminal-court-reports-and-dashboards
These are public downloads meant for reuse. They describe cases and lead charges
(no judge or bail amount per case), so they are archived and summarized here for
context and statistics, not merged into the cases collection.

Files are only downloaded again when the server reports a change (ETag / Last-Modified).
Set INGEST_LOAD_DATASETS_TO_DB=true to also load the rows into MongoDB
(about 140,000 rows per year, which can fill a free Atlas cluster).
"""
import hashlib
import io
import os

from ingest import config
from ingest.fetch import PoliteFetcher
from ingest.sources.base import RawBatch

DATASETS = {
    f"criminal_cases_fy{year}": f"https://www.mass.gov/doc/{year}-charge-data/download"
    for year in range(2019, 2026)
}


def parse_table(content: bytes, content_type: str = "") -> list[dict]:
    """Read an xlsx or csv file into rows with snake_case column names."""
    import pandas as pd

    is_excel = content[:2] == b"PK" or "spreadsheet" in content_type or "excel" in content_type
    df = pd.read_excel(io.BytesIO(content)) if is_excel else pd.read_csv(io.BytesIO(content))
    df.columns = [str(c).strip().lower().replace(" ", "_").replace("/", "_") for c in df.columns]
    return df.where(df.notna(), None).to_dict(orient="records")


class TrialCourtDatasetsSource:
    name = "trial_court_datasets"
    description = "Official Massachusetts Trial Court yearly criminal case datasets (mass.gov)"

    def __init__(self, datasets: dict | None = None, fetcher: PoliteFetcher | None = None):
        self.datasets = datasets or DATASETS
        self.fetcher = fetcher or PoliteFetcher()
        self.load_to_db = os.getenv("INGEST_LOAD_DATASETS_TO_DB", "false").lower() == "true"

    def collect(self, store):
        for key, url in self.datasets.items():
            cache = store.http_cache(url)
            response = self.fetcher.get(url, etag=cache.get("etag"), last_modified=cache.get("last_modified"))
            if response is None:
                continue  # not modified since last time
            content = response.content
            sha = hashlib.sha256(content).hexdigest()
            meta = {
                "dataset": key,
                "url": url,
                "etag": response.headers.get("ETag"),
                "last_modified": response.headers.get("Last-Modified"),
                "content_type": response.headers.get("Content-Type", ""),
                "load_to_db": self.load_to_db,
            }
            if store.file_seen(self.name, sha):
                store.remember_http_cache(url, meta)
                continue
            self._archive(key, sha, content, meta["content_type"])
            rows = parse_table(content, meta["content_type"])
            meta["columns"] = list(rows[0].keys()) if rows else []
            yield RawBatch(source=self.name, ref=url, sha256=sha, rows=rows, kind="dataset", meta=meta)

    def _archive(self, key: str, sha: str, content: bytes, content_type: str):
        folder = config.ARCHIVE_DIR / self.name
        folder.mkdir(parents=True, exist_ok=True)
        ext = ".xlsx" if content[:2] == b"PK" else ".csv"
        (folder / f"{key}_{sha[:12]}{ext}").write_bytes(content)

    def done(self, batch: RawBatch):
        pass
