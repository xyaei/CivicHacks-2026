const test = require("node:test");
const assert = require("node:assert/strict");
const { certifyPending } = require("../lib/batch");
const { reviewChangedRecord } = require("../lib/sync");
const { verifyRecord } = require("../lib/verify");
const { hashRecord, recordIdFor } = require("../lib/recordHash");
const { fakeCollection, fakeChain } = require("./fakes");
const { certificateFor } = require("../lib/certificate");

const ma = (id, extra = {}) => ({ id, case_number: `C${id}`, court_division: "Lowell District Court", bond: 1000 * id, file_date: "2025-01-06", ...extra });
const ny = (caseId, extra = {}) => ({ record_id: `NY-${caseId}`, state: "NY", case_number: caseId, bond: 5000, file_date: "2025-03-01", ...extra });

function setup(docs) {
  return { chain: fakeChain(), cases: fakeCollection(docs), batches: fakeCollection() };
}

test("records from every state go into one batch with one chain write", async () => {
  const env = setup([ma(1), ma(2), ny("A1"), ny("B2"), { record_id: "PA-CP-51-CR-0001234-2024", state: "PA", bond: 1 }]);
  const [result] = await certifyPending(env);
  assert.equal(result.status, "confirmed");
  assert.equal(result.certified, 5);
  assert.equal(env.chain.sends, 1);
  for (const doc of env.cases.store) {
    assert.equal(doc.solana_status, "certified");
    assert.equal((await certificateFor(doc, env)).mode, "merkle");
    const v = await verifyRecord(recordIdFor(doc), env);
    assert.equal(v.status, "verified", recordIdFor(doc));
  }
});

test("on-chain labels come from record_id, not the numeric id", () => {
  assert.equal(recordIdFor(ma(12650277)), "MA-12650277");
  assert.equal(recordIdFor(ny("ABC", { id: 10000001 })), "NY-ABC");
});

test("large batches are split", async () => {
  const env = setup(Array.from({ length: 25 }, (_, i) => ma(i + 1)));
  const results = await certifyPending({ ...env, maxLeaves: 10 });
  assert.deepEqual(results.map((r) => r.certified), [10, 10, 5]);
  assert.equal(env.chain.sends, 3);
});

test("a crash after saving the batch but before the chain write is finished on the next run", async () => {
  const env = setup([ma(1), ma(2)]);
  const real = env.chain.logRecord.bind(env.chain);
  let down = true;
  env.chain.logRecord = async (id, root) => {
    if (down) throw new Error("network down");
    return real(id, root);
  };
  await assert.rejects(certifyPending(env));
  assert.equal(env.batches.store[0].status, "pending");
  down = false;
  const results = await certifyPending(env);
  assert.equal(results[0].status, "confirmed");
  assert.equal(results[0].batch, env.batches.store[0]._id); // the same batch, not a new one
  assert.equal(env.cases.store.every((d) => d.solana_status === "certified"), true);
});

test("a crash after the chain write is finished without writing again", async () => {
  const env = setup([ma(1)]);
  const real = env.chain.logRecord.bind(env.chain);
  let calls = 0;
  env.chain.logRecord = async (id, root) => {
    calls++;
    await real(id, root);
    throw new Error("connection reset after send");
  };
  await assert.rejects(certifyPending(env));
  const results = await certifyPending(env);
  assert.equal(calls, 1);
  assert.equal(results[0].status, "confirmed");
});

test("a record edited directly in the database is flagged, not re-certified", async () => {
  const env = setup([ma(1)]);
  await certifyPending(env);
  await env.cases.updateOne({ id: 1 }, { $set: { bond: 999999 } });
  const doc = await env.cases.findOne({ id: 1 });
  assert.equal(await reviewChangedRecord(doc, { cases: env.cases, batches: env.batches, mode: "batch" }), "mismatch");
  assert.equal((await verifyRecord("MA-1", env)).status, "mismatch");
});

test("a revised record (new record_version) gets a new proof and keeps the old one", async () => {
  const env = setup([ma(1)]);
  await certifyPending(env);
  const firstBatch = env.cases.store[0].solana_batch_id;
  await env.cases.updateOne({ id: 1 }, { $set: { bond: 7000, record_version: 2 } });
  const doc = await env.cases.findOne({ id: 1 });
  assert.equal(await reviewChangedRecord(doc, { cases: env.cases, batches: env.batches, mode: "batch" }), "pending");
  await certifyPending(env);
  const after = env.cases.store[0];
  assert.notEqual(after.solana_batch_id, firstBatch);
  assert.equal(after.solana_history[0].solana_batch_id, firstBatch);
  assert.equal(after.solana_record_version, 2);
  assert.equal((await verifyRecord("MA-1", env)).status, "verified");
});

test("a batch written by another wallet is not trusted", async () => {
  const env = setup([ma(1)]);
  await certifyPending(env);
  const batchId = env.cases.store[0].solana_batch_id;
  env.chain.entries.get(batchId).authority = "Attacker999";
  assert.equal((await verifyRecord("MA-1", env)).status, "untrusted");
});

test("record changed between tree build and chain write is left pending, then certified", async () => {
  const env = setup([ma(1), ma(2)]);
  const real = env.chain.logRecord.bind(env.chain);
  env.chain.logRecord = async (id, root) => {
    await env.cases.updateOne({ id: 2 }, { $set: { bond: 42, record_version: 2 } });
    return real(id, root);
  };
  const [first] = await certifyPending(env);
  assert.equal(first.certified, 1);
  assert.equal(env.cases.store[1].solana_status, undefined);
  env.chain.logRecord = real;
  const [second] = await certifyPending(env);
  assert.equal(second.certified, 1);
  assert.equal(hashRecord(env.cases.store[1]), (await certificateFor(env.cases.store[1], env)).hash);
});

test("compact storage: no proof on records, leaves stored once per batch", async () => {
  const docs = Array.from({ length: 300 }, (_, i) => ny(`S${i}`, { bond: 100 + i }));
  const env = setup(docs);
  await certifyPending(env);
  const batch = env.batches.store[0];
  assert.equal(batch.leaf_hashes.length, 300 * 64);
  assert.equal(batch.record_ids.length, 300);
  assert.equal(batch.proofs, undefined);
  for (const doc of env.cases.store) {
    assert.equal(doc.solana_merkle_proof, undefined);
    assert.equal(doc.solana_merkle_root, undefined);
  }
  for (const id of ["NY-S0", "NY-S150", "NY-S299"]) assert.equal((await verifyRecord(id, env)).status, "verified", id);
});

test("verification needs the batch: without it a record is not reported as verified", async () => {
  const env = setup([ny("A1"), ny("A2")]);
  await certifyPending(env);
  const v = await verifyRecord("NY-A1", { chain: env.chain, cases: env.cases, batches: fakeCollection() });
  assert.equal(v.status, "mismatch");
});

test("first-format batches (records + stored proofs) still verify and finish", async () => {
  const { buildTree } = require("../lib/merkle");
  const docs = [ny("OLD1"), ny("OLD2"), ny("OLD3")];
  const env = setup(docs);
  const store = env.cases.store;
  const records = store.map((d) => ({ _id: d._id, record_id: d.record_id, hash: hashRecord(d), record_version: 1 }));
  const { root, proofs } = buildTree(records.map((r) => r.hash));
  await env.batches.insertOne({ _id: "B20261222T2306-aaaaaa", root, records, proofs, size: 3, status: "pending" });
  const [r] = await certifyPending(env);
  assert.equal(r.certified, 3);
  // a record certified before this change, with its proof still stored on it
  const legacy = store[0];
  legacy.solana_merkle_proof = proofs[0];
  assert.equal((await verifyRecord("NY-OLD1", env)).status, "verified");
  assert.equal((await verifyRecord("NY-OLD2", env)).status, "verified");
});

test("legacy Massachusetts rows with only a numeric id are certified and verify", async () => {
  const env = setup([ma(7), ma(8)]);
  const [r] = await certifyPending(env);
  assert.equal(r.certified, 2);
  assert.equal((await verifyRecord("MA-7", env)).status, "verified");
});

test("many batches: each picks up where the last ended, and progress is reported per batch", async () => {
  const docs = Array.from({ length: 25 }, (_, i) => ny(`M${String(i).padStart(2, "0")}`, { _id: i + 1, bond: i }));
  const env = setup(docs);
  const seen = [];
  const results = await certifyPending({ ...env, maxLeaves: 10, onBatch: (r) => seen.push(r.certified) });
  assert.deepEqual(seen, [10, 10, 5]);
  assert.equal(results.length, 3);
  assert.equal(env.chain.sends, 3);
  assert.ok(env.cases.store.every((d) => d.solana_status === "certified"));
  for (const id of ["NY-M00", "NY-M14", "NY-M24"]) assert.equal((await verifyRecord(id, env)).status, "verified", id);
});

test("records are updated in bulk when the driver supports it", async () => {
  const env = setup(Array.from({ length: 50 }, (_, i) => ny(`K${i}`, { bond: i })));
  let bulkCalls = 0;
  let singleCalls = 0;
  const realUpdate = env.cases.updateOne;
  env.cases.updateOne = async (...a) => {
    singleCalls++;
    return realUpdate(...a);
  };
  env.cases.bulkWrite = async (ops) => {
    bulkCalls++;
    for (const op of ops) await realUpdate(op.updateOne.filter, op.updateOne.update);
  };
  const [r] = await certifyPending(env);
  assert.equal(r.certified, 50);
  assert.equal(bulkCalls, 1);
  assert.equal(singleCalls, 0);
  assert.equal((await verifyRecord("NY-K7", env)).status, "verified");
});
