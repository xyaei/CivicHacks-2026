// Answers "can this record be trusted?" by recomputing its hash and comparing with the chain.
const { matchingVersion, hashRecord, recordIdFor } = require("./recordHash");
const { buildTree, rootFromProof } = require("./merkle");
const { explorerTx } = require("./config");
const { certificateFor, isMerkle } = require("./certificate");

const RECORD_ID = /^[A-Za-z]{1,4}-[A-Za-z0-9._-]{1,64}$/;

function isValidRecordId(recordId) {
  return RECORD_ID.test(String(recordId || ""));
}

// Find a case by record id. Legacy Massachusetts rows have no record_id, only a numeric id.
async function findCase(cases, recordId) {
  const byRecordId = await cases.findOne({ record_id: recordId });
  if (byRecordId) return byRecordId;
  const legacy = /^MA-(\d+)$/.exec(recordId);
  if (!legacy) return null;
  return cases.findOne({
    id: Number(legacy[1]),
    $or: [{ state: "MA" }, { state: { $exists: false } }, { state: null }, { state: "" }],
  });
}

async function safeFetch(chain, id) {
  try {
    return await chain.fetchEntry(id);
  } catch (err) {
    if (/seed|max seed length/i.test(err.message)) return null; // id too long to have its own entry
    throw err;
  }
}

// status is one of:
//   verified       record matches its proof on chain, written by our wallet
//   mismatch       record exists but does not match the chain (changed, or bad entry)
//   untrusted      on-chain entry was written by a wallet that is not ours
//   pending        record exists but has not been certified yet
//   not_found      no record and no on-chain entry
//   onchain_only   on-chain entry exists but the database could not be checked
// The record's Merkle proof: stored on the record by the first batch format, otherwise
// rebuilt from the batch's leaves. null if the batch is missing or the record is not in it.
async function proofFor(doc, batches) {
  if (Array.isArray(doc.solana_merkle_proof)) return { proof: doc.solana_merkle_proof, leaf: doc.solana_hash };
  if (!batches) return null;
  const batch = await batches.findOne({ _id: doc.solana_batch_id });
  if (!batch) return null;
  // required here to avoid a circular require (batch.js uses sync.js, which this file does not)
  const { batchLeaves } = require("./batch");
  const leaves = batchLeaves(batch);
  const i = doc.solana_merkle_index;
  if (!Number.isInteger(i) || !leaves[i]) return null;
  if (leaves[i].record_id && leaves[i].record_id !== recordIdFor(doc)) return null;
  return { proof: buildTree(leaves.map((l) => l.hash)).proofs[i], leaf: leaves[i].hash };
}

async function verifyRecord(recordId, { chain, cases, batches }) {
  if (!isValidRecordId(recordId)) return { record_id: recordId, status: "invalid_id" };
  const doc = cases ? await findCase(cases, recordId) : null;
  const base = { record_id: recordId };
  // the transaction is on the record (older and single-mode records) or on its batch
  const cert = doc ? await certificateFor(doc, { batches, recordId }) : null;
  if (cert && cert.transaction) Object.assign(base, { transaction: cert.transaction, explorer: explorerTx(cert.transaction) });

  if (doc && isMerkle(doc) && doc.solana_batch_id) {
    const entry = await safeFetch(chain, doc.solana_batch_id);
    const computed = hashRecord(doc);
    const found = await proofFor(doc, batches);
    const out = {
      ...base,
      mode: "merkle",
      batch_id: doc.solana_batch_id,
      computed_hash: computed,
      proof: found && found.proof,
    };
    if (!entry) return { ...out, status: "pending" };
    Object.assign(out, {
      onchain_root: entry.recordHash,
      certified_at: new Date(entry.timestamp * 1000).toISOString(),
      authority: entry.authority,
    });
    if (entry.authority !== chain.walletKey) return { ...out, status: "untrusted" };
    if (!found) return { ...out, status: "mismatch", detail: "batch record missing from the database" };
    const root = rootFromProof(computed, found.proof);
    return { ...out, status: root === entry.recordHash ? "verified" : "mismatch", hash_version: cert.hash_version };
  }

  const entry = await safeFetch(chain, recordId);
  if (entry) {
    Object.assign(base, {
      mode: "single",
      onchain_hash: entry.recordHash,
      certified_at: new Date(entry.timestamp * 1000).toISOString(),
      authority: entry.authority,
    });
  }
  if (!cases) return { ...base, status: entry ? "onchain_only" : "not_found" };
  if (!doc) {
    return entry ? { ...base, status: "mismatch", detail: "on chain but missing from the database" } : { ...base, status: "not_found" };
  }
  if (!entry) return { ...base, status: "pending", computed_hash: hashRecord(doc) };
  if (entry.authority !== chain.walletKey) return { ...base, status: "untrusted" };
  const version = matchingVersion(doc, entry.recordHash);
  if (version === null) return { ...base, status: "mismatch", computed_hash: hashRecord(doc) };
  return { ...base, status: "verified", hash_version: version };
}

module.exports = { verifyRecord, findCase, isValidRecordId };
