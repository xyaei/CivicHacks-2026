// Certify every record that is not certified yet.
//
// Batch mode (default, SYNC_MODE=batch): records go into Merkle batches, one Solana entry
// per batch of up to MERKLE_BATCH_SIZE records.
// Single mode (SYNC_MODE=single): one Solana entry per record, and records that are on
// chain but whose proof never reached MongoDB get repaired.
//
//   node syncToSolana.js              pending records only
//   node syncToSolana.js --recheck    single mode: re-check every record
//   node syncToSolana.js --limit 50   single mode: stop after 50 records
const { createChain } = require("./lib/chain");
const { connectDb, disconnectDb } = require("./lib/db");
const { syncPending } = require("./lib/sync");
const { certifyPending } = require("./lib/batch");
const { config } = require("./lib/config");

async function main() {
  const args = process.argv.slice(2);
  const recheck = args.includes("--recheck");
  const limitAt = args.indexOf("--limit");
  const limit = limitAt >= 0 ? Number(args[limitAt + 1]) : 0;

  const chain = createChain();
  const { cases, batches } = await connectDb();
  if (config.syncMode === "batch") {
    for (const r of await certifyPending({ chain, cases, batches })) {
      console.log(`batch ${r.batch}: ${r.status}, ${r.certified} records`);
    }
    return;
  }
  const counts = await syncPending({
    chain,
    cases,
    recheck,
    limit,
    onResult: (id, status) => {
      if (status !== "certified") console.log(`${id}: ${status}`);
    },
  });
  console.log(`done: ${JSON.stringify(counts)}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(disconnectDb);
