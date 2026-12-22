// Talks to the BailLens Solana program directly, with no IDL file, so it also runs where
// `anchor build` can't (Vercel, GitHub Actions). Only the audit log is handled here:
// reading an AuditEntry account and sending log_record. The sync code only talks to this,
// which keeps it easy to test without a real chain.
//
// Layouts follow Anchor 0.32 defaults:
//   instruction data = sha256("global:log_record")[0..8] + borsh(record_id) + borsh(record_hash)
//   AuditEntry       = sha256("account:AuditEntry")[0..8] + borsh(record_id) + borsh(record_hash)
//                      + i64 timestamp + 32-byte authority
const crypto = require("crypto");
const fs = require("fs");
const web3 = require("@solana/web3.js");
const { config } = require("./config");

const discriminator = (kind, name) => crypto.createHash("sha256").update(`${kind}:${name}`).digest().subarray(0, 8);
const LOG_RECORD = discriminator("global", "log_record");
const AUDIT_ENTRY = discriminator("account", "AuditEntry");

function borshString(value) {
  const bytes = Buffer.from(String(value), "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(bytes.length);
  return Buffer.concat([len, bytes]);
}

function encodeLogRecord(recordId, recordHash) {
  return Buffer.concat([LOG_RECORD, borshString(recordId), borshString(recordHash)]);
}

// Returns { recordId, recordHash, timestamp, authority } or null if the bytes are not an AuditEntry.
function decodeAuditEntry(data) {
  const buf = Buffer.from(data);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(AUDIT_ENTRY)) return null;
  let at = 8;
  const readString = () => {
    const len = buf.readUInt32LE(at);
    at += 4;
    const s = buf.subarray(at, at + len).toString("utf8");
    at += len;
    return s;
  };
  const recordId = readString();
  const recordHash = readString();
  const timestamp = Number(buf.readBigInt64LE(at));
  at += 8;
  const authority = new web3.PublicKey(buf.subarray(at, at + 32)).toBase58();
  return { recordId, recordHash, timestamp, authority };
}

// The wallet that signs certifications. SOLANA_KEYPAIR_JSON (the contents of id.json) is
// used where there are no files, such as GitHub Actions or Vercel; otherwise the file at
// SOLANA_KEYPAIR_PATH. With neither, the client is read-only.
function loadKeypair() {
  const raw = config.keypairJson || (fs.existsSync(config.keypairPath) ? fs.readFileSync(config.keypairPath, "utf8") : "");
  if (!raw) return null;
  return web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
}

function createChain({ connection: given } = {}) {
  const keypair = loadKeypair();
  const connection = given || new web3.Connection(config.rpcUrl, "confirmed");
  const programId = new web3.PublicKey(config.programId);
  // Entries count as ours only if this wallet wrote them. A read-only deployment has no
  // keypair, so it names the wallet in BAILLENS_AUTHORITY instead.
  const walletKey = config.trustedAuthority || (keypair ? keypair.publicKey.toBase58() : null);
  if (keypair && config.trustedAuthority && keypair.publicKey.toBase58() !== config.trustedAuthority) {
    throw new Error("BAILLENS_AUTHORITY does not match the signing keypair");
  }

  function pdaFor(seed, ...parts) {
    const seeds = [Buffer.from(seed), ...parts.map((p) => Buffer.from(p))];
    return web3.PublicKey.findProgramAddressSync(seeds, programId)[0];
  }

  async function fetchEntry(recordId) {
    const info = await connection.getAccountInfo(pdaFor("audit", recordId), "confirmed");
    if (!info || !info.owner.equals(programId)) return null;
    return decodeAuditEntry(info.data);
  }

  async function logRecord(recordId, recordHash) {
    if (!keypair) throw new Error("no signing keypair: set SOLANA_KEYPAIR_JSON or SOLANA_KEYPAIR_PATH");
    const ix = new web3.TransactionInstruction({
      programId,
      keys: [
        { pubkey: pdaFor("audit", recordId), isSigner: false, isWritable: true },
        { pubkey: keypair.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3.SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: encodeLogRecord(recordId, recordHash),
    });
    return web3.sendAndConfirmTransaction(connection, new web3.Transaction().add(ix), [keypair], { commitment: "confirmed" });
  }

  // An audit entry is written once, so its oldest transaction is the one that created it.
  async function findCreationTx(recordId) {
    const sigs = await connection.getSignaturesForAddress(pdaFor("audit", recordId), { limit: 1000 });
    const ok = sigs.filter((s) => !s.err);
    return ok.length ? ok[ok.length - 1].signature : null;
  }

  // Bail fund, NFT and extra logging routes still use Anchor and need the IDL from
  // `anchor build`. They are off by default, so this only loads when they are turned on.
  function anchorParts() {
    const anchor = require("@coral-xyz/anchor");
    if (!keypair) throw new Error("experimental routes need a signing keypair");
    if (!fs.existsSync(config.idlPath)) throw new Error(`Program IDL not found at ${config.idlPath} (run anchor build)`);
    const wallet = new anchor.Wallet(keypair);
    const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
    const idl = JSON.parse(fs.readFileSync(config.idlPath, "utf8"));
    idl.address = config.programId;
    return { anchor, program: new anchor.Program(idl, provider), connection, wallet, pdaFor };
  }

  return { connection, programId, pdaFor, walletKey, canWrite: Boolean(keypair), fetchEntry, logRecord, findCreationTx, anchorParts };
}

module.exports = { createChain, encodeLogRecord, decodeAuditEntry, LOG_RECORD, AUDIT_ENTRY };
