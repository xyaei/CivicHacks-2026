// Records keep only their batch id and position; the rest of the certificate is read from the batch.
const test = require("node:test");
const assert = require("node:assert/strict");
const { certifyPending } = require("../lib/batch");
const { reviewChangedRecord } = require("../lib/sync");
const { verifyRecord } = require("../lib/verify");
const { hashRecord, HASH_VERSION } = require("../lib/recordHash");
const { certificateFor, leafHash, BATCH_LEVEL_FIELDS } = require("../lib/certificate");
const { fakeCollection, fakeChain } = require("./fakes");

const ny = (caseId, extra = {}) => ({ record_id: `NY-${caseId}`, state: "NY", case_number: caseId, bond: 5000, file_date: "2025-03-01", ...extra });
const ma = (id) => ({ id, case_number: `C${id}`, bond: 1000 * id, file_date: "2025-01-06" });
const setup = (docs) => ({ chain: fakeChain(), cases: fakeCollection(docs), batches: fakeCollection() });

// What the first version of the certifier wrote on every record, for comparison.
function asOldRecord(doc, batch, i) {
  return { ...doc, solana_mode: "merkle", solana_tx: batch.tx, solana_hash: batch.leaf_hashes.slice(i * 64, i * 64 + 64), hash_version: HASH_VERSION };
}

test("new certificates store the batch-wide parts once, on the batch", async () => {
  const env = setup([ny("A1"), ny("A2"), ma(7)]);
  await certifyPending(env);
  const batch = env.batches.store[0];
  assert.ok(batch.tx);
  assert.equal(batch.hash_version, HASH_VERSION);
  for (const doc of env.cases.store) {
    for (const f of BATCH_LEVEL_FIELDS) assert.equal(doc[f], undefined, f);
    assert.equal(doc.solana_batch_id, batch._id);
    assert.ok(Number.isInteger(doc.solana_merkle_index));
    assert.ok(doc.solana_certified_at instanceof Date);
  }
});

test("the certificate read from the batch is exactly what the record used to carry", async () => {
  const env = setup([ny("A1"), ny("A2"), ma(7)]);
  await certifyPending(env);
  const batch = env.batches.store[0];
  for (const doc of env.cases.store) {
    const slim = await certificateFor(doc, env);
    const old = await certificateFor(asOldRecord(doc, batch, doc.solana_merkle_index), {}); // no batch access needed
    assert.deepEqual(slim, old);
    assert.equal(slim.hash, hashRecord(doc));
    assert.equal(slim.transaction, batch.tx);
    assert.equal(slim.hash_version, HASH_VERSION);
  }
});

test("Verify gives the same answer for slim and old-style records", async () => {
  const env = setup([ny("A1"), ny("A2")]);
  await certifyPending(env);
  const slim = await verifyRecord("NY-A2", env);
  const batch = env.batches.store[0];
  const doc = env.cases.store.find((d) => d.record_id === "NY-A2");
  const oldEnv = { ...env, cases: fakeCollection([asOldRecord(doc, batch, doc.solana_merkle_index)]) };
  const old = await verifyRecord("NY-A2", oldEnv);
  assert.equal(slim.status, "verified");
  assert.deepEqual(slim, old);
  assert.equal(slim.transaction, batch.tx);
  assert.ok(slim.explorer.includes(batch.tx));
});

test("a leaf is only read for the record it belongs to", () => {
  const batch = { record_ids: ["NY-A", "NY-B"], leaf_hashes: "a".repeat(64) + "b".repeat(64) };
  assert.equal(leafHash(batch, 1, "NY-B"), "b".repeat(64));
  assert.equal(leafHash(batch, 1, "NY-A"), null);
  assert.equal(leafHash(batch, 2, "NY-C"), null);
  assert.equal(leafHash(batch, -1), null);
});

test("an edited record is still caught when its hash lives on the batch", async () => {
  const env = setup([ny("A1")]);
  await certifyPending(env);
  await env.cases.updateOne({ record_id: "NY-A1" }, { $set: { bond: 1 } });
  const doc = await env.cases.findOne({ record_id: "NY-A1" });
  assert.equal(await reviewChangedRecord(doc, { cases: env.cases, batches: env.batches, mode: "batch" }), "mismatch");
});

test("a revised record keeps its whole old certificate in its history", async () => {
  const env = setup([ny("A1")]);
  await certifyPending(env);
  const firstBatch = env.batches.store[0];
  await env.cases.updateOne({ record_id: "NY-A1" }, { $set: { bond: 2, record_version: 2 } });
  const doc = await env.cases.findOne({ record_id: "NY-A1" });
  await reviewChangedRecord(doc, { cases: env.cases, batches: env.batches, mode: "batch" });
  const old = env.cases.store[0].solana_history[0];
  assert.equal(old.solana_tx, firstBatch.tx);
  assert.equal(old.solana_hash, firstBatch.leaf_hashes.slice(0, 64));
  assert.equal(old.solana_batch_id, firstBatch._id);
});

test("single-mode records are read from the record itself", async () => {
  const doc = { record_id: "MA-1", solana_status: "certified", solana_tx: "tx1", solana_hash: "h".repeat(64), hash_version: 1, solana_certified_at: new Date(0) };
  const cert = await certificateFor(doc, { batches: fakeCollection() });
  assert.deepEqual(cert, { mode: "single", transaction: "tx1", hash: "h".repeat(64), hash_version: 1, certified_at: new Date(0), batch_id: null, index: null });
});
