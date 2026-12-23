// Certify many records with ONE Solana entry using a Merkle tree.
//
// Each batch is written to chain as an ordinary audit entry whose "record id" is the
// batch id (for example B20261220T2104-3fa9c1) and whose hash is the Merkle root, so the
// deployed program does not change.
//
// Storage: the batch keeps its leaf hashes, in order, as one hex string, plus the record
// ids. A record keeps only its batch id and position. Proofs are rebuilt from the leaves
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
  for (let i = 0; i < leaves.length; i++) {
    const { _id, record_id, hash } = leaves[i];
    const doc = _id !== undefined ? await cases.findOne({ _id }) : await findCase(cases, record_id);
    // Only mark it certified if the record still has the content that went into the tree.
    if (!doc || hashRecord(doc) !== hash) continue;
    await cases.updateOne(
      { _id: doc._id },
      {
        $set: {
          solana_status: STATUS.CERTIFIED,
          solana_mode: "merkle",
          solana_batch_id: batch._id,
          solana_merkle_index: i,
          solana_hash: hash,
          hash_version: HASH_VERSION,
          solana_tx: tx,
          solana_certified_at: certifiedAt,
          solana_record_version: doc.record_version || 1,
        },
        $unset: {
          solana_error: "",
          solana_onchain_hash: "",
          solana_merkle_proof: "",
          solana_merkle_root: "",
          solana_authority: "",
          solana_checked_at: "",
        },
      }
    );
    certified++;
  }
  return { batch: batch._id, status: "confirmed", certified };
}

// Certify everything pending, up to maxBatches batches of maxLeaves records each.
async function certifyPending({ chain, cases, batches, maxLeaves = MAX_LEAVES, maxBatches = Infinity, now }) {
  const results = [];
  for await (const unfinished of batches.find({ status: "pending" })) {
    results.push(await finishBatch(unfinished, { chain, cases, batches }));
  }
  while (results.length < maxBatches) {
    const docs = await cases.find(pendingFilter()).sort({ _id: 1 }).limit(maxLeaves).toArray();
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
      status: "pending",
      created_at: new Date(),
    };
    await batches.insertOne(batch);
    results.push(await finishBatch(batch, { chain, cases, batches }));
    if (docs.length < maxLeaves) break;
  }
  return results;
}

module.exports = { certifyPending, finishBatch, newBatchId, batchLeaves, MAX_LEAVES };
