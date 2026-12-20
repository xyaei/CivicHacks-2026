"""Generic adapter for an authorized JSON API (for example, if Civera grants API access).

Configure it with environment variables:
  INGEST_API_URL          first page URL (https only)
  INGEST_API_TOKEN        sent as "Authorization: Bearer <token>"
  INGEST_API_RECORDS_KEY  key holding the list of records in each response (default "results")
  INGEST_API_NEXT_KEY     key holding the next page URL (default "next"); empty or null ends paging
  INGEST_API_FIELD_MAP    JSON object mapping API field names to CaseRecord fields, e.g.
                          {"caseId": "id", "bailAmount": "bond", "judgeName": "judge"}
Only use this with an API whose terms allow this use.
"""
import hashlib
import json
import os

from ingest.fetch import PoliteFetcher
from ingest.sources.base import RawBatch


class ApiJsonSource:
    name = "api_json"
    description = "Authorized JSON API configured with INGEST_API_* settings"

    def __init__(self, fetcher: PoliteFetcher | None = None):
        self.url = os.getenv("INGEST_API_URL", "")
        self.token = os.getenv("INGEST_API_TOKEN", "")
        self.records_key = os.getenv("INGEST_API_RECORDS_KEY", "results")
        self.next_key = os.getenv("INGEST_API_NEXT_KEY", "next")
        self.field_map = json.loads(os.getenv("INGEST_API_FIELD_MAP", "{}") or "{}")
        self.fetcher = fetcher or PoliteFetcher()
        if self.token:
            self.fetcher.client.headers["Authorization"] = f"Bearer {self.token}"

    def collect(self, store):
        if not self.url:
            raise RuntimeError("INGEST_API_URL is not set")
        url, pages = self.url, 0
        while url and pages < int(os.getenv("INGEST_API_MAX_PAGES", "1000")):
            response = self.fetcher.get(url)
            if response is None:
                break
            body = response.json()
            records = body.get(self.records_key, []) if isinstance(body, dict) else body
            sha = hashlib.sha256(response.content).hexdigest()
            if not store.file_seen(self.name, sha):
                rows = [{self.field_map.get(k, k): v for k, v in r.items()} for r in records]
                yield RawBatch(source=self.name, ref=url, sha256=sha, rows=rows, meta={"page": pages})
            url = body.get(self.next_key) if isinstance(body, dict) else None
            pages += 1

    def done(self, batch: RawBatch):
        pass
