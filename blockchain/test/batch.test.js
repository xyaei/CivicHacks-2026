const test = require("node:test");
const assert = require("node:assert/strict");
const { certifyPending } = require("../lib/batch");
const { reviewChangedRecord } = require("../lib/sync");
const { verifyRecord } = require("../lib/verify");
const { hashRecord, recordIdFor } = require("../lib/recordHash");
const { fakeCollection, fakeChain } = require("./fakes");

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
    assert.equal(doc.solana_mode, "merkle");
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
  assert.equal(await reviewChangedRecord(doc, { cases: env.cases, mode: "batch" }), "mismatch");
  assert.equal((await verifyRecord("MA-1", env)).status, "mismatch");
});

test("a revised record (new record_version) gets a new proof and keeps the old one", async () => {
  const env = setup([ma(1)]);
  await certifyPending(env);
  const firstBatch = env.cases.store[0].solana_batch_id;
  await env.cases.updateOne({ id: 1 }, { $set: { bond: 7000, record_version: 2 } });
  const doc = await env.cases.findOne({ id: 1 });
  assert.equal(await reviewChangedRecord(doc, { cases: env.cases, mode: "batch" }), "pending");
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
  assert.equal(hashRecord(env.cases.store[1]), env.cases.store[1].solana_hash);
});
