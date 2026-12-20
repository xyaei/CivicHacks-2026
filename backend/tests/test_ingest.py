"""Run from backend/: python -m pytest tests -q"""
import csv
import io

import httpx
import mongomock
import pytest

from ingest import config, pipeline
from ingest.fetch import FetchRefused, PoliteFetcher
from ingest.schema import CaseRecord
from ingest.sources.civera_csv import CiveraCsvSource
from ingest.sources.trial_court_datasets import TrialCourtDatasetsSource
from ingest.store import AlreadyRunning, MongoStore

HEADER = ["id", "case_number", "court_division", "file_date", "date", "judge", "bond", "cash",
          "crime_committed", "case_status", "defendant_name"]
GOOD = ["101", "2511CR000048", "Lowell District Court", "2025-01-06", "01/06/2025", "DeCapua, Pacifico M",
        "25000.0", "2500.0", "A&B ON FAMILY / HOUSEHOLD MEMBER c265 §13M(a)", "Closed", "Doe, Jane"]


def write_csv(path, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(HEADER)
        w.writerows(rows)
    return path


def row(**changes):
    r = dict(zip(HEADER, GOOD))
    r.update(changes)
    return [r[h] for h in HEADER]


@pytest.fixture
def store():
    return MongoStore(mongomock.MongoClient()["bailinfo"])


@pytest.fixture
def dirs(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "ARCHIVE_DIR", tmp_path / "archive")
    inbox = tmp_path / "inbox"
    inbox.mkdir()
    return inbox


def test_new_unchanged_and_changed_records(store, dirs):
    write_csv(dirs / "a.csv", [row(), row(id="102", case_number="X2")])
    r1 = pipeline.run(CiveraCsvSource(dirs), store)
    assert r1["totals"]["new"] == 2

    # Same records in a different file: nothing changes.
    write_csv(dirs / "b.csv", [row(), row(id="102", case_number="X2"), row(id="103", case_number="X3")])
    r2 = pipeline.run(CiveraCsvSource(dirs), store)
    assert (r2["totals"]["new"], r2["totals"]["unchanged"]) == (1, 2)

    # The bond for case 101 changes: old version is kept, record_version goes up.
    write_csv(dirs / "c.csv", [row(bond="30000")])
    r3 = pipeline.run(CiveraCsvSource(dirs), store)
    assert r3["totals"]["updated"] == 1
    doc = store.cases.find_one({"id": 101})
    assert doc["bond"] == 30000 and doc["record_version"] == 2
    old = store.versions.find_one({"record_id": "MA-101"})
    assert old["snapshot"]["bond"] == 25000 and old["record_version"] == 1


def test_same_file_twice_is_skipped_and_files_are_archived(store, dirs):
    write_csv(dirs / "a.csv", [row()])
    pipeline.run(CiveraCsvSource(dirs), store)
    assert (dirs / "processed" / "a.csv").exists()
    assert len(list((config.ARCHIVE_DIR / "civera_csv").iterdir())) == 1

    (dirs / "again.csv").write_bytes((dirs / "processed" / "a.csv").read_bytes())
    r = pipeline.run(CiveraCsvSource(dirs), store)
    assert r["files"] == []
    assert (dirs / "processed" / "again.csv").exists()


def test_invalid_rows_are_reported_not_stored(store, dirs):
    write_csv(dirs / "a.csv", [
        row(id=""),
        row(id="104", file_date="2025-13-45"),
        row(id="105", bond="-5"),
        row(id="106", bond="lots"),
        row(id="107", court_division=""),
        row(id="108", file_date="2999-01-01"),
        row(id="109"),
    ])
    r = pipeline.run(CiveraCsvSource(dirs), store)
    assert r["totals"]["invalid"] == 6 and r["totals"]["new"] == 1
    assert store.cases.count_documents({}) == 1
    assert {e["line"] for e in r["errors"]} == {2, 3, 4, 5, 6, 7}


def test_missing_bond_stays_missing(store, dirs):
    write_csv(dirs / "a.csv", [row(bond=""), row(id="110", bond="nan")])
    pipeline.run(CiveraCsvSource(dirs), store)
    assert store.cases.find_one({"id": 101})["bond"] is None
    assert store.cases.find_one({"id": 110})["bond"] is None


def test_duplicates_in_one_file(store, dirs):
    write_csv(dirs / "a.csv", [row(), row(), row(bond="1")])
    r = pipeline.run(CiveraCsvSource(dirs), store)
    f = r["files"][0]
    assert (f["duplicates"], f["conflicting_duplicates"], f["new"]) == (2, 1, 1)
    assert store.cases.find_one({"id": 101})["bond"] == 1  # last row wins


def test_defendant_names_are_not_written(store, dirs):
    store.cases.insert_one({"id": 999, "defendant_name": "Existing, Name", "case_number": "Z"})
    write_csv(dirs / "a.csv", [row()])
    pipeline.run(CiveraCsvSource(dirs), store)
    assert "defendant_name" not in store.cases.find_one({"id": 101})
    assert store.cases.find_one({"id": 999})["defendant_name"] == "Existing, Name"  # untouched
    assert store.redact_existing_names() == 1
    assert "defendant_name" not in store.cases.find_one({"id": 999})


def test_name_does_not_change_the_hash():
    a = CaseRecord.model_validate(dict(zip(HEADER, GOOD)))
    b = CaseRecord.model_validate({**dict(zip(HEADER, GOOD)), "defendant_name": "Someone Else"})
    assert a.content_hash() == b.content_hash()


def test_lock_blocks_a_second_run(store):
    store.acquire_lock()
    with pytest.raises(AlreadyRunning):
        store.acquire_lock()
    store.release_lock()
    store.acquire_lock()


def fetcher_with(handler):
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return PoliteFetcher(client=client, min_interval=0, sleep=lambda s: None)


def test_fetcher_refuses_masscourts_and_plain_http():
    f = fetcher_with(lambda req: httpx.Response(200))
    with pytest.raises(FetchRefused):
        f.get("https://www.masscourts.org/eservices/search.page")
    with pytest.raises(FetchRefused):
        f.get("http://example.org/data.csv")


def test_fetcher_obeys_robots_txt():
    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /private/")
        return httpx.Response(200, text="ok")

    f = fetcher_with(handler)
    assert f.get("https://example.org/public/data.csv").text == "ok"
    with pytest.raises(FetchRefused):
        f.get("https://example.org/private/data.csv")


def test_fetcher_retries_then_handles_not_modified():
    calls = {"n": 0}

    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(503)
        if req.headers.get("If-None-Match") == '"v1"':
            return httpx.Response(304)
        return httpx.Response(200, text="data", headers={"ETag": '"v1"'})

    f = fetcher_with(handler)
    assert f.get("https://example.org/d.csv").text == "data"
    assert f.get("https://example.org/d.csv", etag='"v1"') is None


def test_official_dataset_is_archived_not_merged_into_cases(store, dirs):
    import pandas as pd

    buf = io.BytesIO()
    pd.DataFrame({"Fiscal Year": [2025, 2025], "Lead Charge": ["A", "B"], "Court": ["X", "Y"]}).to_excel(buf, index=False)
    content = buf.getvalue()

    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, content=content, headers={"ETag": '"abc"', "Content-Type": "application/vnd.ms-excel"})

    src = TrialCourtDatasetsSource(datasets={"criminal_cases_fy2025": "https://www.mass.gov/doc/2025-charge-data/download"},
                                   fetcher=fetcher_with(handler))
    r = pipeline.run(src, store)
    assert r["totals"]["dataset_rows"] == 2
    assert r["files"][0]["columns"] == ["fiscal_year", "lead_charge", "court"]
    assert store.cases.count_documents({}) == 0
    assert len(list((config.ARCHIVE_DIR / "trial_court_datasets").iterdir())) == 1
    assert store.http_cache("https://www.mass.gov/doc/2025-charge-data/download")["etag"] == '"abc"'


# ---- multi-state ----
import json as _json

from ingest.sources.state_extracts import StateExtractsSource

NY_ROW = {"id": 1, "record_id": "NY-ABC123", "state": "NY", "case_number": "ABC123", "court_division": "Bronx Criminal Court",
          "file_date": "2025-03-01", "judge": "Judge X", "bond": 5000, "cash": 1000, "crime_committed": "PL 120.00",
          "defense_lawyer": "Legal Aid Society", "canonical_county": "Bronx", "release_decision": "Bail Set"}


def test_ny_extract_uses_its_own_case_id_and_drops_sequence_numbers(store, tmp_path):
    (tmp_path / "ny_cases.jsonl").write_text(_json.dumps(NY_ROW) + "\n" + _json.dumps({**NY_ROW, "id": 2, "record_id": "NY-DEF456", "case_number": "DEF456"}) + "\n")
    r = pipeline.run(StateExtractsSource(tmp_path, ["NY"]), store)
    assert r["totals"]["new"] == 2
    doc = store.cases.find_one({"record_id": "NY-ABC123"})
    assert "id" not in doc and doc["state"] == "NY"
    assert doc["representation_type"] == "Legal Aid Society" and doc["defense_lawyer"] is None
    assert doc["release_decision"] == "Bail Set"


def test_ny_record_never_collides_with_a_massachusetts_id(store, dirs, tmp_path):
    write_csv(dirs / "a.csv", [row(id="10000001")])
    pipeline.run(CiveraCsvSource(dirs), store)
    (tmp_path / "ny_cases.jsonl").write_text(_json.dumps({**NY_ROW, "id": 10000001}) + "\n")
    pipeline.run(StateExtractsSource(tmp_path, ["NY"]), store)
    assert store.cases.count_documents({}) == 2
    assert store.cases.find_one({"record_id": "MA-10000001"})["bond"] == 25000


def test_reloading_a_state_updates_in_place(store, tmp_path):
    f = tmp_path / "ny_cases.jsonl"
    f.write_text(_json.dumps(NY_ROW) + "\n")
    pipeline.run(StateExtractsSource(tmp_path, ["NY"]), store)
    f.write_text(_json.dumps({**NY_ROW, "id": 99, "bond": 7500}) + "\n")  # new run, new sequence number
    r = pipeline.run(StateExtractsSource(tmp_path, ["NY"]), store)
    assert r["totals"]["updated"] == 1 and store.cases.count_documents({}) == 1
    assert store.cases.find_one({"record_id": "NY-ABC123"})["record_version"] == 2


def test_legacy_massachusetts_rows_without_record_id_are_matched(store, dirs):
    store.cases.insert_one({"id": 101, "case_number": "2511CR000048", "bond": 1})
    write_csv(dirs / "a.csv", [row()])
    r = pipeline.run(CiveraCsvSource(dirs), store)
    assert r["totals"]["updated"] == 1 and store.cases.count_documents({}) == 1
    assert store.cases.find_one({"id": 101})["record_id"] == "MA-101"


def test_new_jersey_is_refused():
    with pytest.raises(ValueError, match="not loaded"):
        StateExtractsSource(states=["NJ"])


def test_record_id_must_match_its_state():
    from ingest.schema import CaseRecord

    with pytest.raises(Exception, match="does not match state"):
        CaseRecord.model_validate({**NY_ROW, "record_id": "PA-ABC123"})
