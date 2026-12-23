// Sync report: counts by status, then spot-checks a random sample against the chain.
//
//   node checkSync.js              check 20 random certified records
//   node checkSync.js --sample 100
const { createChain } = require("./lib/chain");
const { connectDb, disconnectDb } = require("./lib/db");
const { recordIdFor } = require("./lib/recordHash");
const { verifyRecord } = require("./lib/verify");

async function main() {
  const at = process.argv.indexOf("--sample");
  const sampleSize = at >= 0 ? Number(process.argv[at + 1]) : 20;
  const { cases, batches } = await connectDb();

  const total = await cases.countDocuments();
  const byStatus = await cases.aggregate([{ $group: { _id: "$solana_status", n: { $sum: 1 } } }]).toArray();
  console.log(`total records: ${total}`);
  for (const row of byStatus) console.log(`  ${row._id || "never synced"}: ${row.n}`);

  const chain = createChain();
  const sample = await cases.aggregate([{ $match: { solana_status: "certified" } }, { $sample: { size: sampleSize } }]).toArray();
  let good = 0;
  for (const doc of sample) {
    const id = recordIdFor(doc);
    const result = await verifyRecord(id, { chain, cases, batches });
    if (result.status === "verified") good++;
    else console.log(`  ${id}: FAILED spot check (${result.status})`);
  }
  console.log(`spot check: ${good}/${sample.length} verified on chain`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(disconnectDb);
