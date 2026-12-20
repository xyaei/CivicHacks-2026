// Thin wrapper around the BailLens Solana program. The sync code only talks to this,
// which keeps it easy to test without a real chain.
const fs = require("fs");
const anchor = require("@coral-xyz/anchor");
const { config } = require("./config");

function loadJson(file, what) {
  if (!fs.existsSync(file)) throw new Error(`${what} not found at ${file}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function createChain() {
  const secret = loadJson(config.keypairPath, "Solana keypair (SOLANA_KEYPAIR_PATH)");
  const keypair = anchor.web3.Keypair.fromSecretKey(Uint8Array.from(secret));
  const connection = new anchor.web3.Connection(config.rpcUrl, "confirmed");
  const wallet = new anchor.Wallet(keypair);
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  anchor.setProvider(provider);

  const idl = loadJson(config.idlPath, "Program IDL (run anchor build, or set BAILLENS_IDL_PATH)");
  idl.address = config.programId;
  const program = new anchor.Program(idl, provider);
  const programId = new anchor.web3.PublicKey(config.programId);

  function pdaFor(seed, ...parts) {
    const seeds = [Buffer.from(seed), ...parts.map((p) => Buffer.from(p))];
    return anchor.web3.PublicKey.findProgramAddressSync(seeds, programId)[0];
  }

  async function fetchEntry(recordId) {
    const account = await program.account.auditEntry.fetchNullable(pdaFor("audit", recordId));
    if (!account) return null;
    return {
      recordId: account.recordId,
      recordHash: account.recordHash,
      timestamp: Number(account.timestamp.toString()),
      authority: account.authority.toBase58(),
    };
  }

  async function logRecord(recordId, recordHash) {
    return program.methods
      .logRecord(recordId, recordHash)
      .accounts({
        auditEntry: pdaFor("audit", recordId),
        authority: wallet.publicKey,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc({ commitment: "confirmed" });
  }

  // An audit entry is written once, so its oldest transaction is the one that created it.
  async function findCreationTx(recordId) {
    const sigs = await connection.getSignaturesForAddress(pdaFor("audit", recordId), { limit: 1000 });
    const ok = sigs.filter((s) => !s.err);
    return ok.length ? ok[ok.length - 1].signature : null;
  }

  return {
    anchor,
    program,
    connection,
    wallet,
    programId,
    pdaFor,
    walletKey: wallet.publicKey.toBase58(),
    fetchEntry,
    logRecord,
    findCreationTx,
  };
}

module.exports = { createChain };
