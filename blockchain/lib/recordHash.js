// One canonical way to hash a court record.
// backend/app/record_hash.py implements the exact same recipe. Keep them in sync,
// and bump HASH_VERSION (never edit v1 in place) if the recipe ever changes.
const crypto = require("crypto");

const HASH_VERSION = 1;

// Spelled out (instead of \s) so Python can use the exact same set of characters.
const WHITESPACE = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+/g;
const MONEY_PATTERN = /^-?\d+(\.\d+)?$/;

function cleanText(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const text = String(value).normalize("NFC").replace(WHITESPACE, " ").replace(/^ +| +$/g, "");
  return text === "" ? null : text;
}

// Money is stored as whole cents so 25000, 25000.0 and "25,000" all hash the same.
// Missing stays null. It is never turned into 0.
function cleanMoney(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  let n = value;
  if (typeof n === "object" && !(n instanceof Date)) n = String(n); // Mongo Long / Decimal128
  if (typeof n === "string") {
    const stripped = n.replace(/[$,]/g, "").replace(WHITESPACE, "");
    if (!MONEY_PATTERN.test(stripped)) return null;
    n = Number(stripped);
  }
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

// Accepts YYYY-MM-DD, MM/DD/YYYY or a Date. Returns YYYY-MM-DD or null.
function cleanDate(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const text = cleanText(value);
  if (!text) return null;
  let m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return text;
}

// A record's identity across states: "MA-12650277", "NY-<case id>", "PA-CP-51-CR-0001234-2024".
// Documents without record_id are legacy Massachusetts rows keyed by their numeric id.
function recordIdFor(doc) {
  if (doc === null || doc === undefined) return null;
  const explicit = cleanText(doc.record_id);
  if (explicit) return explicit;
  if (doc.id === null || doc.id === undefined || doc.id === "") return null;
  return `MA-${String(doc.id).trim()}`;
}

// The fields that make up the certified version of a record.
// The defendant's name is left out on purpose.
function canonicalFields(doc) {
  return {
    v: HASH_VERSION,
    record_id: recordIdFor(doc),
    case_number: cleanText(doc.case_number),
    court_division: cleanText(doc.court_division),
    judge: cleanText(doc.judge),
    charge_description: cleanText(doc.charge_description ?? doc.crime_committed),
    bond_cents: cleanMoney(doc.bond),
    cash_cents: cleanMoney(doc.cash),
    file_date: cleanDate(doc.file_date),
    bail_date: cleanDate(doc.date),
    case_status: cleanText(doc.case_status),
  };
}

function canonicalJson(doc) {
  const fields = canonicalFields(doc);
  const sorted = {};
  for (const key of Object.keys(fields).sort()) sorted[key] = fields[key];
  return JSON.stringify(sorted);
}

function hashRecord(doc) {
  return crypto.createHash("sha256").update(canonicalJson(doc), "utf8").digest("hex");
}

// The recipe the hackathon version used (syncToSolana.js and the old watcher).
// Kept only so records already on chain can still be verified. Never use it for new writes.
function hashRecordLegacyV0(doc) {
  const data = {
    case_number: doc.case_number,
    charge: doc.crime_committed,
    bond: doc.bond,
    cash: doc.cash,
    judge: doc.judge,
    court: doc.court_division,
    date: doc.date,
    status: doc.case_status,
  };
  return crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

// Returns which recipe produced onchainHash for this doc: 1, 0, or null for no match.
function matchingVersion(doc, onchainHash) {
  if (!onchainHash) return null;
  if (hashRecord(doc) === onchainHash) return HASH_VERSION;
  if (hashRecordLegacyV0(doc) === onchainHash) return 0;
  return null;
}

module.exports = {
  HASH_VERSION,
  canonicalFields,
  canonicalJson,
  hashRecord,
  hashRecordLegacyV0,
  matchingVersion,
  recordIdFor,
};
