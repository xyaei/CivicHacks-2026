// Puts one record's hash on chain and records the proof in MongoDB.
// Safe to run again on the same record: it checks the chain before writing,
// so a record that was written but never saved to MongoDB gets repaired, not stuck.
const { HASH_VERSION, hashRecord, matchingVersion, recordIdFor } = require("./recordHash");
const { certificateFor } = require("./certificate");

const STATUS = {
  PENDING: "pending",
  CERTIFIED: "certified",
  MISMATCH: "mismatch",
  CONFLICT: "conflict",
  FAILED: "failed",
  INVALID: "invalid",
};

// Bookkeeping fields. Updates that only touch these are ignored by the watcher:
// solana_* and hash_version are written by this code, ingest_* by the crawler
// (for example "last seen" timestamps on records that did not change).
const SYNC_FIELD_PREFIXES = ["solana_", "hash_version", "ingest_"];

function isAlreadyInUse(err) {
  const text = `${err && err.message} ${err && err.logs ? err.logs.join(" ") : ""}`;
  return /already in use/i.test(text);
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function markRecord(cases, doc, status, fields = {}) {
  const filter = doc._id !== undefined ? { _id: doc._id } : { id: doc.id };
  const update = { $set: { ...fields, solana_status: status, solana_checked_at: new Date() } };
  if (status === STATUS.CERTIFIED) update.$unset = { solana_error: "", solana_onchain_hash: "" };
  await cases.updateOne(filter, update);
}

async function settleExisting(doc, entry, { chain, cases }) {
  if (entry.authority !== chain.walletKey) {
    await markRecord(cases, doc, STATUS.CONFLICT, {
      solana_onchain_hash: entry.recordHash,
      solana_error: `on-chain entry was written by another wallet (${entry.authority})`,
    });
    return STATUS.CONFLICT;
  }
  const version = matchingVersion(doc, entry.recordHash);
  if (version === null) {
    await markRecord(cases, doc, STATUS.MISMATCH, {
      solana_onchain_hash: entry.recordHash,
      solana_error: "record no longer matches the hash on chain",
    });
    return STATUS.MISMATCH;
  }
  const tx = doc.solana_tx || (await chain.findCreationTx(doc._recordId));
  await markRecord(cases, doc, STATUS.CERTIFIED, {
    solana_hash: entry.recordHash,
    hash_version: version,
    solana_tx: tx,
    solana_authority: entry.authority,
    solana_certified_at: new Date(entry.timestamp * 1000),
  });
  return STATUS.CERTIFIED;
}

async function syncRecord(doc, { chain, cases, retries = 3, sleep = defaultSleep }) {
  const recordId = recordIdFor(doc);
  if (!recordId) {
    await markRecord(cases, doc, STATUS.INVALID, { solana_error: "record has no id" });
    return STATUS.INVALID;
  }
  const work = { ...doc, _recordId: recordId };

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const entry = await chain.fetchEntry(recordId);
      if (entry) return await settleExisting(work, entry, { chain, cases });

      const hash = hashRecord(doc);
      const tx = await chain.logRecord(recordId, hash);
      await markRecord(cases, doc, STATUS.CERTIFIED, {
        solana_hash: hash,
        hash_version: HASH_VERSION,
        solana_tx: tx,
        solana_authority: chain.walletKey,
        solana_certified_at: new Date(),
      });
      return STATUS.CERTIFIED;
    } catch (err) {
      if (isAlreadyInUse(err)) continue; // someone else wrote it first; the next loop reads it
      if (attempt === retries) {
        await markRecord(cases, doc, STATUS.FAILED, { solana_error: String(err.message || err).slice(0, 500) });
        return STATUS.FAILED;
      }
      await sleep(1000 * 2 ** attempt);
    }
  }
  await markRecord(cases, doc, STATUS.FAILED, { solana_error: "gave up after repeated conflicts" });
  return STATUS.FAILED;
}

// Records that still need work. Mismatches and conflicts need a person, so they are skipped
// unless recheck is true.
function pendingFilter({ recheck = false } = {}) {
  if (recheck) return {};
  return { solana_status: { $nin: [STATUS.CERTIFIED, STATUS.MISMATCH, STATUS.CONFLICT, STATUS.INVALID] } };
}

async function syncPending({ chain, cases, recheck = false, limit = 0, delayMs = 400, sleep = defaultSleep, onResult }) {
  const counts = {};
  let cursor = cases.find(pendingFilter({ recheck })).sort({ id: 1 });
  if (limit) cursor = cursor.limit(limit);
  for await (const doc of cursor) {
    const status = await syncRecord(doc, { chain, cases, sleep });
    counts[status] = (counts[status] || 0) + 1;
    if (onResult) onResult(recordIdFor(doc), status);
    if (delayMs) await sleep(delayMs);
  }
  return counts;
}

function onlySyncFieldsChanged(updateDescription) {
  if (!updateDescription) return false;
  const keys = [
    ...Object.keys(updateDescription.updatedFields || {}),
    ...(updateDescription.removedFields || []),
  ];
  return keys.length > 0 && keys.every((k) => SYNC_FIELD_PREFIXES.some((p) => k.startsWith(p)));
}

// What to do when a certified record's content changes.
// A new record_version (set by the ingestion pipeline) is a legitimate revision: in batch
// mode it is queued for a new proof and the old one is kept in solana_history. A change
// without a new version, or any change in single mode, is flagged as a mismatch.
async function reviewChangedRecord(doc, { cases, batches, mode }) {
  if (doc.solana_status !== STATUS.CERTIFIED) return null;
  // the certified hash is on the record (older and single-mode records) or in its batch
  const cert = await certificateFor(doc, { batches });
  if (!cert || !cert.hash) return null;
  if (matchingVersion(doc, cert.hash) !== null) return null; // content unchanged
  const revised = (doc.record_version || 1) > (doc.solana_record_version || 1);
  if (mode === "batch" && revised) {
    const previous = {};
    for (const [k, v] of Object.entries(doc)) if (k.startsWith("solana_") && k !== "solana_history") previous[k] = v;
    // keep the full old certificate in the history, wherever its parts were stored
    Object.assign(previous, { solana_tx: cert.transaction, solana_hash: cert.hash, hash_version: cert.hash_version, solana_mode: cert.mode });
    await cases.updateOne(
      { _id: doc._id },
      { $set: { solana_status: STATUS.PENDING, solana_checked_at: new Date() }, $push: { solana_history: previous } }
    );
    return STATUS.PENDING;
  }
  await cases.updateOne(
    { _id: doc._id },
    { $set: { solana_status: STATUS.MISMATCH, solana_error: "record changed without a new record_version", solana_checked_at: new Date() } }
  );
  return STATUS.MISMATCH;
}

module.exports = {
  STATUS,
  syncRecord,
  syncPending,
  pendingFilter,
  onlySyncFieldsChanged,
  isAlreadyInUse,
  reviewChangedRecord,
};
