// Run with: node --test test/
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { syncRecord, syncPending, onlySyncFieldsChanged, STATUS } = require("../lib/sync");
const { hashRecord, hashRecordLegacyV0 } = require("../lib/recordHash");
const { readCsv } = require("../scripts/csv");

const WALLET = "OurWallet111";
const noSleep = async () => {};

function fakeChain({ failSends = 0 } = {}) {
  const entries = new Map();
  let sends = 0;
  return {
    entries,
    walletKey: WALLET,
    get sends() {
      return sends;
    },
    async fetchEntry(id) {
      return entries.get(id) || null;
    },
    async logRecord(id, hash) {
      sends++;
      if (failSends > 0) {
        failSends--;
        throw new Error("blockhash not found");
      }
      if (entries.has(id)) throw new Error(`Allocate: account ${id} already in use`);
      entries.set(id, { recordId: id, recordHash: hash, timestamp: 1700000000, authority: WALLET });
      return `tx-${id}`;
    },
    async findCreationTx(id) {
      return `recovered-tx-${id}`;
    },
  };
}

function fakeCases(docs) {
  const store = docs.map((d, i) => ({ _id: i + 1, ...d }));
  const matches = (doc, filter) => {
    const cond = filter.solana_status;
    if (!cond) return true;
    return !cond.$nin.includes(doc.solana_status);
  };
  return {
    store,
    async updateOne(filter, update) {
      const doc = store.find((d) => d._id === filter._id);
      Object.assign(doc, update.$set);
      for (const key of Object.keys(update.$unset || {})) delete doc[key];
    },
    find(filter) {
      let rows = store.filter((d) => matches(d, filter));
      const cursor = {
        sort: () => cursor,
        limit: (n) => {
          rows = rows.slice(0, n);
          return cursor;
        },
        async *[Symbol.asyncIterator]() {
          for (const r of rows) yield { ...r };
        },
      };
      return cursor;
    },
  };
}

const sampleRows = readCsv(path.join(__dirname, "..", "..", "backend", "query_result_cleaned.csv")).slice(0, 5);
const record = (i = 0) => ({ ...sampleRows[i], id: Number(sampleRows[i].id), bond: sampleRows[i].bond ? Number(sampleRows[i].bond) : null });

test("new record is written and its proof saved", async () => {
  const chain = fakeChain();
  const cases = fakeCases([record()]);
  const status = await syncRecord(cases.store[0], { chain, cases, sleep: noSleep });
  assert.equal(status, STATUS.CERTIFIED);
  assert.equal(cases.store[0].solana_hash, hashRecord(record()));
  assert.equal(cases.store[0].hash_version, 1);
  assert.equal(cases.store[0].solana_tx, `tx-MA-${record().id}`);
});

test("record already on chain but missing from MongoDB is repaired, not retried forever", async () => {
  const chain = fakeChain();
  const doc = record();
  chain.entries.set(`MA-${doc.id}`, { recordHash: hashRecord(doc), timestamp: 1700000000, authority: WALLET });
  const cases = fakeCases([doc]);
  const status = await syncRecord(cases.store[0], { chain, cases, sleep: noSleep });
  assert.equal(status, STATUS.CERTIFIED);
  assert.equal(chain.sends, 0, "should not send a second transaction");
  assert.equal(cases.store[0].solana_tx, `recovered-tx-MA-${doc.id}`);
});

test("records synced with the old hackathon hash still verify as version 0", async () => {
  const chain = fakeChain();
  const doc = record(1);
  chain.entries.set(`MA-${doc.id}`, { recordHash: hashRecordLegacyV0(doc), timestamp: 1700000000, authority: WALLET });
  const cases = fakeCases([doc]);
  assert.equal(await syncRecord(cases.store[0], { chain, cases, sleep: noSleep }), STATUS.CERTIFIED);
  assert.equal(cases.store[0].hash_version, 0);
});

test("a changed record is flagged as a mismatch", async () => {
  const chain = fakeChain();
  const doc = record(2);
  chain.entries.set(`MA-${doc.id}`, { recordHash: hashRecord({ ...doc, bond: 999 }), timestamp: 1, authority: WALLET });
  const cases = fakeCases([doc]);
  assert.equal(await syncRecord(cases.store[0], { chain, cases, sleep: noSleep }), STATUS.MISMATCH);
  assert.ok(cases.store[0].solana_onchain_hash);
});

test("an entry written by another wallet is flagged as a conflict", async () => {
  const chain = fakeChain();
  const doc = record(3);
  chain.entries.set(`MA-${doc.id}`, { recordHash: hashRecord(doc), timestamp: 1, authority: "Attacker999" });
  const cases = fakeCases([doc]);
  assert.equal(await syncRecord(cases.store[0], { chain, cases, sleep: noSleep }), STATUS.CONFLICT);
});

test("temporary network errors are retried", async () => {
  const chain = fakeChain({ failSends: 2 });
  const cases = fakeCases([record()]);
  assert.equal(await syncRecord(cases.store[0], { chain, cases, sleep: noSleep }), STATUS.CERTIFIED);
  assert.equal(chain.sends, 3);
});

test("gives up after too many errors and marks the record failed", async () => {
  const chain = fakeChain({ failSends: 10 });
  const cases = fakeCases([record()]);
  assert.equal(await syncRecord(cases.store[0], { chain, cases, sleep: noSleep, retries: 2 }), STATUS.FAILED);
  assert.match(cases.store[0].solana_error, /blockhash/);
});

test("record without an id is marked invalid", async () => {
  const cases = fakeCases([{ case_number: "X" }]);
  assert.equal(await syncRecord(cases.store[0], { chain: fakeChain(), cases, sleep: noSleep }), STATUS.INVALID);
});

test("a full pass certifies everything and a second pass does nothing", async () => {
  const chain = fakeChain();
  const cases = fakeCases([0, 1, 2, 3, 4].map(record));
  const first = await syncPending({ chain, cases, sleep: noSleep, delayMs: 0 });
  assert.deepEqual(first, { certified: 5 });
  const second = await syncPending({ chain, cases, sleep: noSleep, delayMs: 0 });
  assert.deepEqual(second, {});
});

test("watcher ignores updates that only touch sync fields", () => {
  assert.equal(onlySyncFieldsChanged({ updatedFields: { solana_tx: "x", hash_version: 1 } }), true);
  assert.equal(onlySyncFieldsChanged({ updatedFields: { bond: 5000, solana_tx: "x" } }), false);
  assert.equal(onlySyncFieldsChanged({ updatedFields: { ingest_last_seen_at: new Date(), ingest_ref: "a.csv" } }), true);
  assert.equal(onlySyncFieldsChanged({ updatedFields: { judge: "X", record_version: 2, ingest_content_hash: "h" } }), false);
});
