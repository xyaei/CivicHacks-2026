// BailLens audit server.
// Public routes only read. Anything that writes to the chain needs the x-api-key header.
// The bail fund, NFT and extra logging routes are off unless ENABLE_EXPERIMENTAL_ROUTES=true.
const express = require("express");
const { config, explorerTx } = require("./lib/config");
const { createChain } = require("./lib/chain");
const { connectDb } = require("./lib/db");
const { syncRecord, STATUS } = require("./lib/sync");
const { verifyRecord, findCase, isValidRecordId } = require("./lib/verify");
const { startWatcher } = require("./lib/watcher");
const { requireApiKey, requireExperimental } = require("./lib/auth");
const experimental = require("./lib/experimentalRoutes");

const chain = createChain();
let dbHandles = null; // stays null if MONGODB_URI is not set or the database is unreachable
let watcher = null;

const app = express();
app.use(express.json({ limit: "100kb" }));

const route = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    console.error(err.message);
    const rpcDown = /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|429/i.test(err.message);
    res.status(rpcDown ? 502 : 500).json({ error: rpcDown ? "could not reach Solana RPC" : "internal error" });
  });

function needDb(res) {
  if (dbHandles) return true;
  res.status(503).json({ error: "database is not connected" });
  return false;
}

app.get("/health", (req, res) => {
  res.json({ ok: true, database: Boolean(dbHandles), wallet: chain.walletKey, cluster: config.cluster, mode: config.syncMode });
});

// GET /verify/MA-12650277 (or NY-..., PA-...)
//   -> { status: verified | mismatch | pending | untrusted | not_found | onchain_only, mode, ... }
app.get(
  "/verify/:record_id",
  route(async (req, res) => {
    const result = await verifyRecord(req.params.record_id, { chain, cases: dbHandles && dbHandles.cases });
    res.status(result.status === "invalid_id" ? 400 : 200).json(result);
  })
);

// GET /tx/MA-12650277 -> the transaction that certified the record (or its batch)
app.get(
  "/tx/:record_id",
  route(async (req, res) => {
    const recordId = req.params.record_id;
    if (!isValidRecordId(recordId)) return res.status(400).json({ error: "record id must look like MA-12345 or NY-..." });
    const doc = dbHandles ? await findCase(dbHandles.cases, recordId) : null;
    let tx = doc && doc.solana_tx;
    if (!tx && !(doc && doc.solana_mode === "merkle")) {
      try {
        if (await chain.fetchEntry(recordId)) tx = await chain.findCreationTx(recordId);
      } catch (_) {}
    }
    if (!tx) return res.status(404).json({ error: "no transaction found for this record" });
    res.json({ record_id: recordId, transaction: tx, explorer: explorerTx(tx), batch_id: doc && doc.solana_batch_id });
  })
);

// GET /batch/B20261220T2104-3fa9c1 -> a Merkle batch: its root, size and transaction
app.get(
  "/batch/:batch_id",
  route(async (req, res) => {
    if (!needDb(res)) return;
    const batch = await dbHandles.batches.findOne({ _id: req.params.batch_id }, { projection: { records: 0, proofs: 0 } });
    if (!batch) return res.status(404).json({ error: "batch not found" });
    res.json({ ...batch, batch_id: batch._id, explorer: batch.tx ? explorerTx(batch.tx) : undefined });
  })
);

// POST /log-record { record_id: "MA-12650277" }
// Certifies a record that is already in the database. The hash is always computed here
// from the stored record, never taken from the request. In batch mode the record joins
// the next batch, which is written right away.
app.post(
  "/log-record",
  requireApiKey,
  route(async (req, res) => {
    if (!needDb(res)) return;
    const recordId = req.body && req.body.record_id;
    if (!isValidRecordId(recordId)) return res.status(400).json({ error: "record_id must look like MA-12345 or NY-..." });
    const doc = await findCase(dbHandles.cases, recordId);
    if (!doc) return res.status(404).json({ error: "record not found in the database" });
    if (config.syncMode === "batch") {
      if (doc.solana_status !== STATUS.CERTIFIED) {
        await dbHandles.cases.updateOne({ _id: doc._id }, { $set: { solana_status: STATUS.PENDING } });
      }
      if (watcher) await watcher.flush();
      return res.json({ record_id: recordId, ...(await verifyRecord(recordId, { chain, cases: dbHandles.cases })) });
    }
    const status = await syncRecord(doc, { chain, cases: dbHandles.cases });
    const fresh = await dbHandles.cases.findOne({ _id: doc._id }, { projection: { solana_hash: 1, solana_tx: 1, solana_error: 1 } });
    res.json({
      record_id: recordId,
      status,
      hash: fresh.solana_hash,
      transaction: fresh.solana_tx,
      explorer: fresh.solana_tx ? explorerTx(fresh.solana_tx) : undefined,
      error: fresh.solana_error,
    });
  })
);

app.use(experimental.PATHS, requireExperimental);
app.use(experimental.router({ chain, requireApiKey, route }));

async function start() {
  if (config.mongoUri) {
    try {
      dbHandles = await connectDb();
      console.log(`MongoDB connected (${config.mongoDb}.${config.casesCollection})`);
      if (config.watchCases) {
        watcher = await startWatcher({ chain, ...dbHandles, mode: config.syncMode, flushSeconds: config.batchFlushSeconds });
      }
    } catch (err) {
      console.error(`MongoDB unavailable: ${err.message}`);
    }
  } else {
    console.log("MONGODB_URI not set: running with on-chain reads only");
  }
  if (!config.apiKey) console.log("BLOCKCHAIN_API_KEY not set: all write routes are disabled");
  app.listen(config.port, () => console.log(`BailLens audit server on port ${config.port}`));
}

start();
