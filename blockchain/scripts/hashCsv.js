// Prints "record_id hash" for every CSV row. Used to check JS and Python agree.
const path = require("path");
const { readCsv } = require("./csv");
const { hashRecord, recordIdFor } = require("../lib/recordHash");

const file = process.argv[2] || path.join(__dirname, "..", "..", "backend", "query_result_cleaned.csv");
for (const row of readCsv(file)) console.log(`${recordIdFor(row)} ${hashRecord(row)}`);
