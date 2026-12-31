// Where a record's certificate lives.
//
// A record certified in a Merkle batch keeps only what is unique to it: its status, batch
// id, position in the batch, record version and certification time. The transaction, the
// record's leaf hash and the hash version are the same for the whole batch or are already
// in the batch's leaf list, so they are read from merkle_batches instead of being copied
// onto every record (about 225 bytes each, roughly 80 MB over the whole collection).
//
// Records written before this change still carry those fields, and single-mode records
// have no batch, so the record's own fields always win when present.
const { HASH_VERSION, recordIdFor } = require("./recordHash");

function isMerkle(doc) {
  return Boolean(doc && (doc.solana_mode === "merkle" || (doc.solana_batch_id && Number.isInteger(doc.solana_merkle_index))));
}

// The leaf hash at a position in a batch (compact format or the first format), or null.
function leafHash(batch, index, recordId) {
  if (!batch || !Number.isInteger(index) || index < 0) return null;
  if (typeof batch.leaf_hashes === "string") {
    const ids = batch.record_ids || [];
    if (index >= ids.length) return null;
    if (recordId && ids[index] !== recordId) return null;
    return batch.leaf_hashes.slice(index * 64, index * 64 + 64) || null;
  }
  const r = (batch.records || [])[index];
  if (!r || (recordId && r.record_id && r.record_id !== recordId)) return null;
  return r.hash || null;
}

// { mode, transaction, hash, hash_version, certified_at, batch_id, index } for a record.
// batch may be passed in when the caller already has it; otherwise it is read once.
async function certificateFor(doc, { batches, batch, recordId } = {}) {
  if (!doc) return null;
  if (!isMerkle(doc)) {
    return {
      mode: doc.solana_tx || doc.solana_hash ? "single" : null,
      transaction: doc.solana_tx || null,
      hash: doc.solana_hash || null,
      hash_version: doc.hash_version ?? null,
      certified_at: doc.solana_certified_at || null,
      batch_id: null,
      index: null,
    };
  }
  const needBatch = !doc.solana_tx || !doc.solana_hash || doc.hash_version == null || !doc.solana_certified_at;
  const b = batch || (needBatch && batches ? await batches.findOne({ _id: doc.solana_batch_id }, { projection: { records: 0 } }) : null);
  return {
    mode: "merkle",
    transaction: doc.solana_tx || (b && b.tx) || null,
    hash: doc.solana_hash || leafHash(b, doc.solana_merkle_index, recordId || recordIdFor(doc)) || null,
    // batches made before hash_version was stored on them all used version 1 (the only one so far)
    hash_version: doc.hash_version ?? (b && b.hash_version) ?? (b ? HASH_VERSION : null),
    certified_at: doc.solana_certified_at || (b && b.certified_at) || null,
    batch_id: doc.solana_batch_id,
    index: doc.solana_merkle_index ?? null,
  };
}

// Fields a Merkle-certified record no longer needs to carry.
const BATCH_LEVEL_FIELDS = ["solana_tx", "solana_hash", "solana_mode", "hash_version"];

module.exports = { isMerkle, leafHash, certificateFor, BATCH_LEVEL_FIELDS };
