"""Records from other states, produced by the collectors in backend/pipeline/.

  NY  collect_ny.py  official, de-identified UCS pretrial release CSVs (downloaded by hand from
                     nycourts.gov) -> pipeline/out/ny_cases.jsonl
  PA  collect_pa.py  turned off until the AOPC grants access, or loads files the AOPC sends
                     in response to a "Request for court data" -> pipeline/out/pa_cases.jsonl

New Jersey is not loaded: the only files collect_nj.py can get are the Judiciary's *sample*
report PDFs (format examples for buyers of data products), and they are mostly civil, tax
and judgment records rather than bail decisions.

Each row keeps its state's own stable case identity as record_id (NY-<Internal_Case_ID>,
PA-<docket number>). The collectors' sequence numbers are dropped, because they change from
one run to the next and collide with Massachusetts ids.
"""
import hashlib
import json
from pathlib import Path

from ingest.sources.base import RawBatch

PIPELINE_OUT = Path(__file__).resolve().parents[2] / "pipeline" / "out"
EXTRACTS = {"NY": "ny_cases.jsonl", "PA": "pa_cases.jsonl"}
EXCLUDED = {"NJ": "sample report PDFs are format examples, not real case data (see this module's docstring)"}


def map_row(row: dict, state: str) -> dict:
    row = dict(row)
    row.pop("id", None)
    row["state"] = state
    if state == "NY":
        # collect_ny.py puts the representation type ("Public Defender", ...) in defense_lawyer
        row["representation_type"] = row.pop("defense_lawyer", None)
    if "crime_committed" in row and "charge_description" not in row:
        row["charge_description"] = row.pop("crime_committed")
    return row


class StateExtractsSource:
    name = "state_extracts"
    description = "NY (and PA, once authorized) extracts from backend/pipeline/out"

    def __init__(self, path: Path | None = None, states: list[str] | None = None):
        self.dir = Path(path) if path else PIPELINE_OUT
        self.states = [s.upper() for s in (states or EXTRACTS)]
        for s in self.states:
            if s in EXCLUDED:
                raise ValueError(f"{s} is not loaded: {EXCLUDED[s]}")

    def collect(self, store):
        for state in self.states:
            file = self.dir / EXTRACTS[state]
            if not file.exists():
                continue
            raw = file.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()
            if store.file_seen(self.name, sha):
                continue
            rows = (map_row(json.loads(line), state) for line in raw.decode("utf-8").splitlines() if line.strip())
            yield RawBatch(source=self.name, ref=str(file), sha256=sha, rows=rows, meta={"state": state})

    def done(self, batch):
        pass
