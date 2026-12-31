"""Moving the batch-wide certificate parts onto the batch keeps every answer the same."""
import copy
from datetime import datetime, timezone

import mongomock
import pytest

from app.services import aggregations as agg
from app.services import judge_cases as jc
from pipeline import slim_certificates as slim

TX = "5Xq" + "a" * 85
WHEN = datetime(2026, 12, 23, 20, 5, tzinfo=timezone.utc)


def leaf(n: int) -> str:
    return f"{n:064x}"


def build(db, n=5, batch_id="B20261223T2005-abc123", tx=TX, start=0):
    """Cases and a batch exactly as the first certifier wrote them."""
    ids = [f"NY-{start + i}" for i in range(n)]
    db.merkle_batches.insert_one({"_id": batch_id, "record_ids": ids, "leaf_hashes": "".join(leaf(start + i) for i in range(n)),
                                  "size": n, "status": "confirmed", "tx": tx, "certified_at": WHEN, "root": "r"})
    for i, rid in enumerate(ids):
        db.cases.insert_one({"record_id": rid, "state": "NY", "judge": "Doe, Jane", "file_date": "2025-01-0%d" % (i % 9 + 1),
                             "solana_status": "certified", "solana_mode": "merkle", "solana_batch_id": batch_id,
                             "solana_merkle_index": i, "solana_hash": leaf(start + i), "hash_version": 1, "solana_tx": tx,
                             "solana_certified_at": WHEN, "solana_record_version": 1})


def one_by_one(cases, ops, chunk=1000):
    """mongomock cannot run the newest driver's bulk writes; the same updates, one at a time."""
    return sum(cases.update_one(f, u).modified_count for f, u in ops)


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(slim, "write_updates", one_by_one)
    db = mongomock.MongoClient().db
    monkeypatch.setattr(agg, "_require_collection", lambda: db.cases)
    monkeypatch.setattr(jc, "_require_collection", lambda: db.cases)
    return db


def answers():
    return {
        "lookup": [agg.lookup_case(f"NY-{i}") for i in range(7)],
        "feed": agg.get_audit_feed(10),
        "judge": jc.judge_cases("Doe, Jane", "NY", "all", 1, 25)["cases"],
    }


def test_preview_changes_nothing(db):
    build(db)
    before = copy.deepcopy(list(db.cases.find()))
    report = slim.run(db, apply=False)
    assert report["moved"] == 5
    assert list(db.cases.find()) == before


def test_apply_moves_fields_and_every_answer_stays_the_same(db):
    build(db, n=5)
    build(db, n=2, batch_id="B2-def456", tx="7Yz" + "b" * 85, start=5)
    before = answers()
    assert before["lookup"][0]["solana_tx"] == TX and before["feed"] and all(c["transaction"] for c in before["judge"])

    report = slim.run(db, apply=True)
    assert report["moved"] == 7 and report["kept_total"] == 0 and report["bytes_saved"] > 7 * 150
    for doc in db.cases.find():
        for f in slim.MOVED:
            assert f not in doc, f
        assert doc["solana_batch_id"] and isinstance(doc["solana_merkle_index"], int) and doc["solana_certified_at"]
    assert all(b["hash_version"] == 1 for b in db.merkle_batches.find())
    assert answers() == before


def test_running_again_does_nothing(db):
    build(db)
    slim.run(db, apply=True)
    report = slim.run(db, apply=True)
    assert report["moved"] == 0 and report["already_done"] == 5


@pytest.mark.parametrize("break_it,reason", [
    (lambda db: db.cases.update_one({"record_id": "NY-1"}, {"$set": {"solana_hash": "f" * 64}}), "stored hash differs from the batch leaf"),
    (lambda db: db.cases.update_one({"record_id": "NY-1"}, {"$set": {"solana_tx": "other"}}), "stored transaction differs from the batch's"),
    (lambda db: db.cases.update_one({"record_id": "NY-1"}, {"$set": {"solana_merkle_index": 3}}), "position points at another record"),
    (lambda db: db.cases.update_one({"record_id": "NY-1"}, {"$set": {"solana_merkle_index": 99}}), "position missing or outside the batch"),
])
def test_a_case_that_does_not_match_its_batch_keeps_its_fields(db, break_it, reason):
    build(db)
    break_it(db)
    report = slim.run(db, apply=True)
    assert report["kept"] == {reason: 1} and report["moved"] == 4
    odd = db.cases.find_one({"record_id": "NY-1"})
    assert all(f in odd for f in ("solana_tx", "solana_hash", "hash_version"))


def test_an_unconfirmed_batch_is_left_alone(db):
    build(db)
    db.merkle_batches.update_one({}, {"$set": {"status": "pending"}})
    report = slim.run(db, apply=True)
    assert report["moved"] == 0 and report["kept_total"] == 5
    assert all("solana_tx" in d for d in db.cases.find())


def test_mixed_hash_versions_keep_the_batch_as_it_is(db):
    build(db)
    db.cases.update_one({"record_id": "NY-2"}, {"$set": {"hash_version": 2}})
    report = slim.run(db, apply=True)
    assert report["moved"] == 0 and "hash versions differ within the batch" in report["kept"]


def test_a_case_changed_during_the_run_is_left_alone(db, monkeypatch):
    build(db)
    def change_then_write(cases, ops, chunk=1000):
        cases.update_one({"record_id": "NY-0"}, {"$set": {"solana_hash": "e" * 64}})  # someone edits it mid-run
        return one_by_one(cases, ops)

    monkeypatch.setattr(slim, "write_updates", change_then_write)
    report = slim.run(db, apply=True)
    assert report["moved"] == 4 and report["changed_while_running"] == 1
    assert db.cases.find_one({"record_id": "NY-0"})["solana_tx"] == TX


def test_readers_never_guess_a_transaction(db):
    build(db, n=2)
    slim.run(db, apply=True)
    db.merkle_batches.delete_many({})  # batch gone: no transaction rather than a wrong one
    assert agg.lookup_case("NY-0").get("solana_tx") is None
    assert agg.get_audit_feed(10) == []
    assert all(c["transaction"] is None for c in jc.judge_cases("Doe, Jane", "NY", "all", 1, 25)["cases"])
