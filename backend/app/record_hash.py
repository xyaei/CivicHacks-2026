"""Canonical record hashing, the Python twin of blockchain/lib/recordHash.js.

Both files must produce the same hash for the same record. Run
`python -m app.record_hash query_result_cleaned.csv` from backend/ together with
`node blockchain/scripts/hashCsv.js` to compare them. Never edit version 1 in place;
add a new version instead.
"""
import datetime as _dt
import hashlib
import json
import math
import re
import unicodedata

HASH_VERSION = 1

# Same character set as WHITESPACE in recordHash.js.
_WHITESPACE = re.compile("[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+")
_MONEY = re.compile(r"^-?\d+(\.\d+)?$")
_ISO = re.compile(r"^(\d{4})-(\d{2})-(\d{2})")
_US = re.compile(r"^(\d{1,2})/(\d{1,2})/(\d{4})$")


def _js_string(value):
    """Turn a value into a string the way JavaScript's String() would for our data."""
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return None
        if value.is_integer():
            return str(int(value))
    return str(value)


def clean_text(value):
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
        return None
    text = unicodedata.normalize("NFC", _js_string(value))
    text = _WHITESPACE.sub(" ", text).strip(" ")
    return text or None


def clean_money(value):
    """Whole cents as an int. Missing stays None; it is never turned into 0."""
    if value is None or isinstance(value, bool):
        return None
    if not isinstance(value, (int, float)):
        stripped = _WHITESPACE.sub("", str(value).replace("$", "").replace(",", ""))
        if not _MONEY.match(stripped):
            return None
        value = float(stripped)
    value = float(value)
    if math.isnan(value) or math.isinf(value):
        return None
    return int(math.floor(value * 100 + 0.5))  # same as JavaScript Math.round


def clean_date(value):
    if value is None:
        return None
    if isinstance(value, _dt.datetime):
        if value.tzinfo is not None:
            value = value.astimezone(_dt.timezone.utc)
        return value.strftime("%Y-%m-%d")
    if isinstance(value, _dt.date):
        return value.strftime("%Y-%m-%d")
    text = clean_text(value)
    if not text:
        return None
    m = _ISO.match(text)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    m = _US.match(text)
    if m:
        return f"{m.group(3)}-{m.group(1).zfill(2)}-{m.group(2).zfill(2)}"
    return text


def record_id_for(doc):
    """"MA-12650277", "NY-<case id>", ...; legacy Massachusetts rows have only a numeric id."""
    explicit = clean_text(doc.get("record_id"))
    if explicit:
        return explicit
    raw = doc.get("id")
    if raw is None or raw == "" or (isinstance(raw, float) and math.isnan(raw)):
        return None
    return "MA-" + _js_string(raw).strip()


def canonical_fields(doc):
    charge = doc.get("charge_description")
    if charge is None:
        charge = doc.get("crime_committed")
    return {
        "v": HASH_VERSION,
        "record_id": record_id_for(doc),
        "case_number": clean_text(doc.get("case_number")),
        "court_division": clean_text(doc.get("court_division")),
        "judge": clean_text(doc.get("judge")),
        "charge_description": clean_text(charge),
        "bond_cents": clean_money(doc.get("bond")),
        "cash_cents": clean_money(doc.get("cash")),
        "file_date": clean_date(doc.get("file_date")),
        "bail_date": clean_date(doc.get("date")),
        "case_status": clean_text(doc.get("case_status")),
    }


def canonical_json(doc):
    return json.dumps(canonical_fields(doc), sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def hash_record(doc):
    return hashlib.sha256(canonical_json(doc).encode("utf-8")).hexdigest()


if __name__ == "__main__":
    import csv
    import sys

    with open(sys.argv[1], newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            print(f"{record_id_for(row)} {hash_record(row)}")
