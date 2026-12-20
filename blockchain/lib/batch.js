// Certify many records with ONE Solana entry using a Merkle tree.
//
// Each batch is written to chain as an ordinary audit entry whose "record id" is the
// batch id (for example B20261220T2104-3fa9c1) and whose hash is the Merkle root, so the
// deployed program does not change. Every record stores its proof, so anyone can
// recompute: record -> canonical hash -> proof -> root -> compare with the chain.
//
// Crash safety: the batch (its leaves and proofs) is saved in MongoDB BEFORE the chain
// write. On the next run an unfinished batch is checked against the chain and either
// finished or written again; nothing is ever written twice.
const crypto = require("crypto");
const { HASH_VERSION, hashRecord, recordIdFor } = require("./recordHash");
const { buildTree } = require("./merkle");
const { STATUS, isAlreadyInUse, pendingFilter } = require("./sync");

const MAX_LEAVES = Number(process.env.MERKLE_BATCH_SIZE || 4096);

function newBatchId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 13); // 20261220T2104
  return `B${stamp}-${crypto.randomBytes(3).toString("hex")}`; // 22 bytes, under the 32-byte seed limit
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
  for (let i = 0; i < batch.records.length; i++) {
    const { _id, record_id, hash, record_version } = batch.records[i];
    const doc = await cases.findOne({ _id });
    // Only stamp the proof if the record still has the content that went into the tree.
    if (!doc || hashRecord(doc) !== hash) continue;
    await cases.updateOne(
      { _id },
      {
        $set: {
          solana_status: STATUS.CERTIFIED,
          solana_mode: "merkle",
          solana_batch_id: batch._id,
          solana_merkle_index: i,
          solana_merkle_proof: batch.proofs[i],
          solana_merkle_root: batch.root,
          solana_hash: hash,
          hash_version: HASH_VERSION,
          solana_tx: tx,
          solana_authority: onchain.authority,
          solana_certified_at: certifiedAt,
          solana_record_version: record_version || 1,
          solana_checked_at: new Date(),
        },
        $unset: { solana_error: "", solana_onchain_hash: "" },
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
      records.push({ _id: doc._id, record_id: recordId, hash: hashRecord(doc), record_version: doc.record_version || 1 });
    }
    if (!records.length) break;
    const { root, proofs } = buildTree(records.map((r) => r.hash));
    const batch = { _id: newBatchId(now), root, records, proofs, size: records.length, status: "pending", created_at: new Date() };
    await batches.insertOne(batch);
    results.push(await finishBatch(batch, { chain, cases, batches }));
    if (docs.length < maxLeaves) break;
  }
  return results;
}

module.exports = { certifyPending, finishBatch, newBatchId, MAX_LEAVES };
