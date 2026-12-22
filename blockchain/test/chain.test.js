// The raw chain client: instruction bytes, account decoding and read-only mode.
process.env.SOLANA_KEYPAIR_PATH = "/nonexistent/id.json";
process.env.SOLANA_KEYPAIR_JSON = "";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const web3 = require("@solana/web3.js");

const AUTHORITY = web3.Keypair.generate().publicKey;
process.env.BAILLENS_AUTHORITY = AUTHORITY.toBase58();
const { createChain, encodeLogRecord, decodeAuditEntry, LOG_RECORD, AUDIT_ENTRY } = require("../lib/chain");
const { config } = require("../lib/config");

const sha8 = (s) => crypto.createHash("sha256").update(s).digest().subarray(0, 8);
const str = (s) => {
  const b = Buffer.from(s);
  const n = Buffer.alloc(4);
  n.writeUInt32LE(b.length);
  return Buffer.concat([n, b]);
};
const HASH = "a".repeat(64);

function auditAccount(recordId, hash, ts, authority) {
  const t = Buffer.alloc(8);
  t.writeBigInt64LE(BigInt(ts));
  return Buffer.concat([AUDIT_ENTRY, str(recordId), str(hash), t, authority.toBuffer()]);
}

test("discriminators follow Anchor's defaults", () => {
  assert.deepStrictEqual(LOG_RECORD, sha8("global:log_record"));
  assert.deepStrictEqual(AUDIT_ENTRY, sha8("account:AuditEntry"));
});

test("log_record data is discriminator + two borsh strings", () => {
  const data = encodeLogRecord("B20261222T2112-793dbb", HASH);
  assert.deepStrictEqual(data.subarray(0, 8), LOG_RECORD);
  assert.strictEqual(data.readUInt32LE(8), 21);
  assert.strictEqual(data.subarray(12, 33).toString(), "B20261222T2112-793dbb");
  assert.strictEqual(data.readUInt32LE(33), 64);
  assert.strictEqual(data.length, 8 + 4 + 21 + 4 + 64);
});

test("an AuditEntry decodes, and other accounts do not", () => {
  const buf = auditAccount("MA-12650277", HASH, 1700000000, AUTHORITY);
  assert.deepStrictEqual(decodeAuditEntry(buf), {
    recordId: "MA-12650277",
    recordHash: HASH,
    timestamp: 1700000000,
    authority: AUTHORITY.toBase58(),
  });
  assert.strictEqual(decodeAuditEntry(Buffer.concat([Buffer.alloc(8), buf.subarray(8)])), null);
});

test("ids we write fit the account space the program allocates (8+64+64+8+32)", () => {
  for (const id of ["MA-12650277", "NY-1234567890", "B20261222T2112-793dbb"]) {
    assert.ok(auditAccount(id, HASH, 0, AUTHORITY).length <= 176, id);
  }
});

test("read-only client: reads entries owned by the program, refuses to write", async () => {
  const programId = new web3.PublicKey(config.programId);
  const accounts = new Map();
  const connection = { getAccountInfo: async (key) => accounts.get(key.toBase58()) || null };
  const chain = createChain({ connection });
  assert.strictEqual(chain.canWrite, false);
  assert.strictEqual(chain.walletKey, AUTHORITY.toBase58());

  const pda = chain.pdaFor("audit", "B1").toBase58();
  accounts.set(pda, { owner: programId, data: auditAccount("B1", HASH, 5, AUTHORITY) });
  assert.strictEqual((await chain.fetchEntry("B1")).recordHash, HASH);

  accounts.set(pda, { owner: web3.Keypair.generate().publicKey, data: auditAccount("B1", HASH, 5, AUTHORITY) });
  assert.strictEqual(await chain.fetchEntry("B1"), null, "an account owned by another program is ignored");

  await assert.rejects(chain.logRecord("B1", HASH), /no signing keypair/);
});
