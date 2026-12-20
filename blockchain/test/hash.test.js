// Checks the JavaScript and Python hash functions agree. Needs python3 on the PATH.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { execFileSync } = require("child_process");
const { hashRecord } = require("../lib/recordHash");
const { readCsv } = require("../scripts/csv");

const backend = path.join(__dirname, "..", "..", "backend");

function pythonHashes(jsonDocs) {
  const code = "import json,sys\nfrom app.record_hash import hash_record\nfor d in json.load(sys.stdin): print(hash_record(d))";
  return execFileSync("python3", ["-c", code], { cwd: backend, input: JSON.stringify(jsonDocs) })
    .toString()
    .trim()
    .split("\n");
}

test("JS and Python agree on tricky values", () => {
  const cases = require("./hash-cases.json");
  assert.deepEqual(pythonHashes(cases), cases.map(hashRecord));
});

test("JS and Python agree on every CSV row", () => {
  const rows = readCsv(path.join(backend, "query_result_cleaned.csv"));
  assert.deepEqual(pythonHashes(rows), rows.map(hashRecord));
});

test("formatting differences do not change the hash", () => {
  const [clean, messy] = require("./hash-cases.json");
  assert.equal(hashRecord(clean), hashRecord(messy));
});

test("missing bond is not the same as a $0 bond", () => {
  assert.notEqual(hashRecord({ id: 1, bond: null }), hashRecord({ id: 1, bond: 0 }));
});
