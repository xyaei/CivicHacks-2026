// Certify many records with ONE Solana entry using a Merkle tree.
//
// Each batch is written to chain as an ordinary audit entry whose "record id" is the
// batch id (for example B20261220T2104-3fa9c1) and whose hash is the Merkle root, so the
// deployed program does not change.
//
// Storage: the batch keeps its leaf hashes, in order, as one hex string, plus the record
// ids, transaction and hash version. A record keeps only its batch id, position, record
// version and certification time. Proofs are rebuilt from the leaves
// when someone verifies (a few milliseconds), so they cost no storage per record.
//
// Crash safety: the batch (its leaves) is saved in MongoDB BEFORE the chain
// write. On the next run an unfinished batch is checked against the chain and either
// finished or written again; nothing is ever written twice.
const crypto = require("crypto");
const { HASH_VERSION, hashRecord, recordIdFor } = require("./recordHash");
const { buildTree } = require("./merkle");
const { STATUS, isAlreadyInUse, pendingFilter } = require("./sync");
const { findCase } = require("./verify");
const { BATCH_LEVEL_FIELDS } = require("./certificate");

const MAX_LEAVES = Number(process.env.MERKLE_BATCH_SIZE || 4096);

function newBatchId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 13); // 20261220T2104
  return `B${stamp}-${crypto.randomBytes(3).toString("hex")}`; // 22 bytes, under the 32-byte seed limit
}

// The batch's records as [{ record_id, hash }] in leaf order. Reads the compact format and
// the first format, which listed records (with _id) and stored every proof.
function batchLeaves(batch) {
  if (typeof batch.leaf_hashes === "string") {
    const ids = batch.record_ids || [];
    const out = [];
    for (let i = 0; i < ids.length; i++) out.push({ record_id: ids[i], hash: batch.leaf_hashes.slice(i * 64, i * 64 + 64) });
    return out;
  }
  return (batch.records || []).map((r) => ({ _id: r._id, record_id: r.record_id, hash: r.hash }));
}

// The current document for each leaf, in leaf order (null if gone). Fetched in a few large
// queries instead of one round trip per record, which matters with thousands per batch.
async function loadBatchDocs(cases, leaves, chunk = 1000) {
  const docs = new Array(leaves.length).fill(null);
  const byId = new Map();
  const byRecordId = new Map();
  leaves.forEach((l, i) => (l._id !== undefined ? byId : byRecordId).set(l._id !== undefined ? l._id : l.record_id, i));
  const fetchIn = async (field, map) => {
    const keys = [...map.keys()];
    for (let k = 0; k < keys.length; k += chunk) {
      for (const doc of await cases.find({ [field]: { $in: keys.slice(k, k + chunk) } }).toArray()) {
        const i = map.get(doc[field]);
        if (i !== undefined) docs[i] = doc;
      }
    }
  };
  await fetchIn("_id", byId);
  await fetchIn("record_id", byRecordId);
  // legacy Massachusetts rows have no record_id field, only a numeric id
  for (const [recordId, i] of byRecordId) {
    if (!docs[i]) docs[i] = await findCase(cases, recordId);
  }
  return docs;
}

// Many updates in one round trip where the driver supports it.
async function applyUpdates(cases, updates, chunk = 1000) {
  for (let k = 0; k < updates.length; k += chunk) {
    const part = updates.slice(k, k + chunk);
    if (typeof cases.bulkWrite === "function") {
      await cases.bulkWrite(part.map(([filter, update]) => ({ updateOne: { filter, update } })), { ordered: false });
    } else {
      for (const [filter, update] of part) await cases.updateOne(filter, update);
    }
  }
}

async function finishBatch(batch, { chain, cases, batches }) {
  const entry = await chain.fetchEntry(batch._id);
  let tx = batch.tx || null;
  if (!entry) {
    try {
      tx = await chain.logRecord(batch._id, batch.root);
    } catch (err) {
      if (!isAlreadyInUse(err)) throw err;
    }
  }
  const onchain = entry || (await chain.fetchEntry(batch._id));
  if (!onchain || onchain.recordHash !== batch.root || onchain.authority !== chain.walletKey) {
    await batches.updateOne({ _id: batch._id }, { $set: { status: "conflict", checked_at: new Date() } });
    return { batch: batch._id, status: "conflict", certified: 0 };
  }
  tx = tx || (await chain.findCreationTx(batch._id));
  const certifiedAt = new Date(onchain.timestamp * 1000);
  await batches.updateOne({ _id: batch._id }, { $set: { status: "confirmed", tx, certified_at: certifiedAt } });

  let certified = 0;
  const leaves = batchLeaves(batch);
  const docs = await loadBatchDocs(cases, leaves);
  const updates = [];
  for (let i = 0; i < leaves.length; i++) {
    const { hash } = leaves[i];
    const doc = docs[i];
    // Only mark it certified if the record still has the content that went into the tree.
    if (!doc || hashRecord(doc) !== hash) continue;
    updates.push([
      { _id: doc._id },
      {
        // The transaction, leaf hash and hash version live on the batch (see certificate.js).
        $set: {
          solana_status: STATUS.CERTIFIED,
          solana_batch_id: batch._id,
          solana_merkle_index: i,
          solana_certified_at: certifiedAt,
          solana_record_version: doc.record_version || 1,
        },
        $unset: {
          ...Object.fromEntries(BATCH_LEVEL_FIELDS.map((f) => [f, ""])),
          solana_error: "",
          solana_onchain_hash: "",
          solana_merkle_proof: "",
          solana_merkle_root: "",
          solana_authority: "",
          solana_checked_at: "",
        },
      },
    ]);
    certified++;
  }
  await applyUpdates(cases, updates);
  return { batch: batch._id, status: "confirmed", certified };
}

// Certify everything pending, up to maxBatches batches of maxLeaves records each.
// onBatch(result) is called after each batch, so long runs show progress as they go.
async function certifyPending({ chain, cases, batches, maxLeaves = MAX_LEAVES, maxBatches = Infinity, now, onBatch = () => {} }) {
  const results = [];
  const done = (r) => {
    results.push(r);
    onBatch(r);
  };
  for await (const unfinished of batches.find({ status: "pending" })) {
    done(await finishBatch(unfinished, { chain, cases, batches }));
  }
  // Walk the collection forward by _id, so each batch starts where the last one ended
  // instead of scanning certified records again from the start.
  let lastId = null;
  while (results.length < maxBatches) {
    const filter = lastId === null ? pendingFilter() : { ...pendingFilter(), _id: { $gt: lastId } };
    const docs = await cases.find(filter).sort({ _id: 1 }).limit(maxLeaves).toArray();
    if (docs.length) lastId = docs[docs.length - 1]._id;
    const records = [];
    for (const doc of docs) {
      const recordId = recordIdFor(doc);
      if (!recordId) {
        await cases.updateOne({ _id: doc._id }, { $set: { solana_status: STATUS.INVALID, solana_error: "record has no id" } });
        continue;
      }
      records.push({ record_id: recordId, hash: hashRecord(doc) });
    }
    if (!records.length) break;
    const { root } = buildTree(records.map((r) => r.hash));
    const batch = {
      _id: newBatchId(now),
      root,
      record_ids: records.map((r) => r.record_id),
      leaf_hashes: records.map((r) => r.hash).join(""),
      size: records.length,
      hash_version: HASH_VERSION,
      status: "pending",
      created_at: new Date(),
    };
    await batches.insertOne(batch);
    done(await finishBatch(batch, { chain, cases, batches }));
    if (docs.length < maxLeaves) break;
  }
  return results;
}

module.exports = { certifyPending, finishBatch, newBatchId, batchLeaves, MAX_LEAVES };
