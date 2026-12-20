// Answers "can this record be trusted?" by recomputing its hash and comparing with the chain.
const { matchingVersion, hashRecord } = require("./recordHash");
const { rootFromProof } = require("./merkle");
const { explorerTx } = require("./config");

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
async function verifyRecord(recordId, { chain, cases }) {
  if (!isValidRecordId(recordId)) return { record_id: recordId, status: "invalid_id" };
  const doc = cases ? await findCase(cases, recordId) : null;
  const base = { record_id: recordId };
  if (doc && doc.solana_tx) Object.assign(base, { transaction: doc.solana_tx, explorer: explorerTx(doc.solana_tx) });

  if (doc && doc.solana_mode === "merkle" && doc.solana_batch_id) {
    const entry = await safeFetch(chain, doc.solana_batch_id);
    const computed = hashRecord(doc);
    const out = {
      ...base,
      mode: "merkle",
      batch_id: doc.solana_batch_id,
      computed_hash: computed,
      proof: doc.solana_merkle_proof,
    };
    if (!entry) return { ...out, status: "pending" };
    Object.assign(out, {
      onchain_root: entry.recordHash,
      certified_at: new Date(entry.timestamp * 1000).toISOString(),
      authority: entry.authority,
    });
    if (entry.authority !== chain.walletKey) return { ...out, status: "untrusted" };
    const root = rootFromProof(computed, doc.solana_merkle_proof);
    return { ...out, status: root === entry.recordHash ? "verified" : "mismatch", hash_version: doc.hash_version };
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
