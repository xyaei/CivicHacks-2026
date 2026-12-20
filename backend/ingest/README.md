# BailLens data ingestion

Collects court records from **authorized sources only**, cleans and validates them, keeps a
version history, and stores them in MongoDB. The blockchain worker (`blockchain/server.js`)
watches the `cases` collection and certifies new or changed records by itself.

```
source -> parse -> normalize -> redact -> validate -> deduplicate -> MongoDB -> (worker) -> Solana
```

## Sources

| Source | What it is | Goes into |
|---|---|---|
| `civera_csv` | CSV exports from Civera CourtDocs dropped into the inbox folder | `cases` |
| `trial_court_datasets` | Official yearly criminal case datasets from mass.gov (FY2019 to FY2025) | archive (and `trial_court_datasets` if `INGEST_LOAD_DATASETS_TO_DB=true`) |
| `api_json` | Any JSON API you have permission to use (configure `INGEST_API_*`) | `cases` |

### Not a source: MassCourts.org
The fetcher refuses `masscourts.org` on purpose. It is protected by a CAPTCHA, Trial Court
Rule XIV (Rule 4) says bulk distribution of court records is not granted, and the portal
terms prohibit data scraping. For case-level data the Trial Court does not publish,
use a **compiled data request** under Rule 3 (to the Court Administrator, stating what data
you want and why), or ask Civera for an API or a recurring export.

### Other states (`state_extracts`)

Reads the files the state collectors write to `pipeline/out/` (`ny_cases.jsonl`, `pa_cases.jsonl`).
Records are keyed by `record_id` (`NY-<court case id>`), never by a row number, so reloading
updates records in place. New Jersey is refused: the files found were sample reports, not data.
Pennsylvania stays empty until AOPC approves a data request (`PA_UJS_API_PERMISSION=granted`).

## Commands (run from `backend/`)

```bash
pip install -r requirements.txt -r requirements-dev.txt

python -m ingest sources
python -m ingest run civera_csv --dry-run          # validate the inbox, write nothing
python -m ingest run civera_csv                    # load new exports into MongoDB
python -m ingest run civera_csv --path export.csv  # load one file
python -m ingest run trial_court_datasets          # download official datasets that changed
python -m ingest status
python -m ingest redact-existing --yes             # remove names already in MongoDB (permanent)
python -m pytest tests -q
```

Schedule with cron (one run at a time is enforced by a lock in MongoDB):
```
15 2 * * * cd /path/to/backend && .venv/bin/python -m ingest run civera_csv >> ingest.log 2>&1
30 3 * * 1 cd /path/to/backend && .venv/bin/python -m ingest run trial_court_datasets >> ingest.log 2>&1
```

## What each step does

- **Validate** (`schema.py`): every record needs an id, case number, court and filing date;
  dates must be real and not in the future; bond and cash must be amounts of $0 or more.
  A blank amount stays blank; it is never turned into $0. Bad rows are listed in the run
  report with the line number and the reason, and are not stored.
- **Redact**: defendant names are never written (`REDACT_DEFENDANT_NAMES=true`). Names
  already in the database are only removed by `redact-existing`.
- **Deduplicate**: a file that was already processed (same bytes) is skipped. Inside a file,
  the last row for an id wins and duplicates are counted.
- **Version**: a record is matched by `id`. If its content hash changed, the old document is
  copied to `case_versions` and `record_version` goes up.
- **Trace**: every record carries `ingest_source`, `ingest_ref`, `ingest_file_sha256` and
  `ingest_content_hash`, and raw files are copied to the archive folder, so any number on the
  site can be traced back to the file it came from.
- **Report**: each run is saved in `ingest_runs` (counts, errors, timing). The site can read
  the latest one from `/analytics/data-status`.

## Hand-off to the blockchain

`ingest_content_hash` is the same canonical v1 hash the worker certifies (tested on all
5,871 records). Updates that only touch `ingest_*` fields are ignored by the worker, so a
nightly run that finds nothing new causes no chain traffic.

In batch mode (the default) a record whose `record_version` went up is certified again in
the next Merkle batch; its old proof moves to `solana_history`. A record that changed without
a new version shows as **mismatch**. Earlier versions are always in `case_versions`.

## Collections

| Collection | Contents |
|---|---|
| `cases` | current version of each record |
| `case_versions` | every replaced version, with its hash and the file that replaced it |
| `ingest_runs` | one report per run |
| `ingest_files` | every processed file (source, hash, counts) |
| `ingest_http_cache` | ETag / Last-Modified per URL, so unchanged files are not downloaded again |
| `ingest_locks` | prevents two runs at once |
