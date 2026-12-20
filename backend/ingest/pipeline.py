"""collect -> parse -> normalize -> redact -> validate -> deduplicate -> store -> report"""
from datetime import datetime, timezone

from pydantic import ValidationError

from ingest import config
from ingest.schema import CaseRecord

MAX_ERRORS_KEPT = 200


def _problems(err: ValidationError) -> list[str]:
    return [f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in err.errors()]


def process_case_rows(rows, redact: bool = config.REDACT_DEFENDANT_NAMES):
    """Validate and deduplicate raw rows. Returns (records by id, counts, errors)."""
    counts = {"rows": 0, "invalid": 0, "duplicates": 0, "conflicting_duplicates": 0}
    errors, by_id = [], {}
    for line, raw in enumerate(rows, start=2):  # line 1 is the CSV header
        counts["rows"] += 1
        try:
            record = CaseRecord.model_validate(raw)
        except ValidationError as e:
            counts["invalid"] += 1
            if len(errors) < MAX_ERRORS_KEPT:
                errors.append({"line": line, "id": raw.get("record_id") or raw.get("id"), "problems": _problems(e)})
            continue
        if redact:
            record.defendant_name = None
        key = record.record_id
        if key in by_id:
            counts["duplicates"] += 1
            if by_id[key].content_hash() != record.content_hash():
                counts["conflicting_duplicates"] += 1
        by_id[key] = record  # the last row for a record_id wins
    return by_id, counts, errors


def run(source, store, redact: bool = config.REDACT_DEFENDANT_NAMES) -> dict:
    report = {
        "source": source.name,
        "started_at": datetime.now(timezone.utc),
        "files": [],
        "totals": {"new": 0, "updated": 0, "unchanged": 0, "invalid": 0, "duplicates": 0, "dataset_rows": 0},
        "errors": [],
        "status": "ok",
    }
    store.acquire_lock()
    try:
        for batch in source.collect(store):
            file_report = {"ref": batch.ref, "sha256": batch.sha256, "kind": batch.kind}
            if batch.kind == "dataset":
                n = store.save_dataset(batch)
                file_report["rows"] = n
                file_report["columns"] = batch.meta.get("columns")
                report["totals"]["dataset_rows"] += n
                store.mark_file(batch, {"rows": n})
            else:
                records, counts, errors = process_case_rows(batch.rows, redact=redact)
                outcome = {"new": 0, "updated": 0, "unchanged": 0}
                provenance = {"source": batch.source, "ref": batch.ref, "sha256": batch.sha256}
                for record in records.values():
                    doc = record.to_document()
                    if redact:
                        doc.pop("defendant_name", None)  # never written, so existing data is untouched
                    outcome[store.upsert_case(doc, record.content_hash(), provenance)] += 1
                file_report.update(counts, **outcome)
                for k in ("new", "updated", "unchanged", "invalid", "duplicates"):
                    report["totals"][k] += file_report.get(k, 0)
                report["errors"].extend({"ref": batch.ref, **e} for e in errors)
                store.mark_file(batch, {**counts, **outcome})
            if not getattr(store, "dry_run", False):
                source.done(batch)
            report["files"].append(file_report)
    except Exception as e:
        report["status"] = "failed"
        report["failure"] = f"{type(e).__name__}: {e}"
        raise
    finally:
        report["finished_at"] = datetime.now(timezone.utc)
        report["errors"] = report["errors"][:MAX_ERRORS_KEPT]
        store.save_run(report)
        store.release_lock()
    return report
