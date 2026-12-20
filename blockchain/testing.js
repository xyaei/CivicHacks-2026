// Prints one record from the cases collection, with the defendant's name hidden.
const { connectDb, disconnectDb } = require("./lib/db");
const { canonicalJson, hashRecord } = require("./lib/recordHash");

async function main() {
  const { cases } = await connectDb();
  const sample = await cases.findOne();
  if (!sample) return console.log("no records found");
  if (sample.defendant_name) sample.defendant_name = "[hidden]";
  console.log(JSON.stringify(sample, null, 2));
  console.log(`canonical: ${canonicalJson(sample)}`);
  console.log(`hash v1: ${hashRecord(sample)}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(disconnectDb);
