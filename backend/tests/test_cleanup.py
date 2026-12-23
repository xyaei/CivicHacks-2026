import mongomock

from pipeline.cleanup_db import run


def make_db():
    db = mongomock.MongoClient()["bailinfo"]
    c = db["cases"]
    c.insert_many([
        {"record_id": "MA-1", "state": "MA", "id": 1, "defendant_name": "X", "case_title": "C v. X", "file_date": "2019-01-01"},
        {"record_id": "NY-old", "state": "NY", "id": 10000001, "file_date": "2021-05-01"},
        {"record_id": "NY-new", "state": "NY", "id": 10000002, "source_file": "f.csv", "file_date": "2024-05-01",
         "solana_mode": "merkle", "solana_merkle_proof": [{"hash": "aa", "side": "R"}], "solana_merkle_root": "r"},
        {"record_id": "NY-last", "state": "NY", "file_date": "2025-12-31"},
        {"record_id": "NY-nodate", "state": "NY"},
    ])
    for field in ("judge", "crime_committed", "record_id"):
        c.create_index(field)
    db["merkle_batches"].insert_one({"_id": "B1", "root": "r", "records": [{"_id": 3, "record_id": "NY-new", "hash": "a" * 64}], "proofs": [[]]})
    return db


def test_preview_changes_nothing():
    db = make_db()
    report = run(db, "2023-01-01", "2025-12-31", apply=False)
    assert report["ny_deleted"] == 2
    assert db["cases"].count_documents({}) == 5
    assert "judge_1" in db["cases"].index_information()
    assert db["cases"].find_one({"record_id": "MA-1"})["defendant_name"] == "X"


def test_apply():
    db = make_db()
    run(db, "2023-01-01", "2025-12-31", apply=True)
    c = db["cases"]
    assert sorted(d["record_id"] for d in c.find()) == ["MA-1", "NY-last", "NY-new"]  # MA untouched by the year filter
    ma = c.find_one({"record_id": "MA-1"})
    assert "defendant_name" not in ma and "case_title" not in ma and ma["id"] == 1  # MA keeps its id
    ny = c.find_one({"record_id": "NY-new"})
    assert "id" not in ny and "source_file" not in ny and "solana_merkle_proof" not in ny
    batch = db["merkle_batches"].find_one({"_id": "B1"})
    assert batch["leaf_hashes"] == "a" * 64 and batch["record_ids"] == ["NY-new"] and "records" not in batch
    idx = c.index_information()
    assert "judge_1" not in idx and "crime_committed_1" not in idx
    assert idx["record_id_1"].get("unique")
    assert "state_1_file_date_1" in idx
