#!/usr/bin/env python3
"""Extract New York public pretrial records from the official UCS CSV files.

Source page: https://www.nycourts.gov/legacypdfs/court-research/Pretrial-Release-Data/
The published extracts are de-identified. This script still drops demographic
columns and writes BailLens-shaped rows: judge, county, charge, and bail.
"""

from __future__ import annotations

import argparse
import csv
import json
from datetime import datetime, timezone
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parent / "out"
DEFAULT_INPUTS = [
    Path.home() / "Downloads" / "NYS for Web 2026.csv",
    Path.home() / "Downloads" / "NYS for Web 2025.csv",
]

BAIL_AMOUNT_FIELDS = [
    "First_Bail_Set_Cash",
    "First_Bail_Set_Credit",
    "First_Insurance_Company_Bail_Bond",
    "First_Secured_Surety_Bond",
    "First_Secured_App_Bond",
    "First_Unsecured_Surety_Bond",
    "First_Unsecured_App_Bond",
    "First_Partially_Secured_Surety_Bond",
    "First_Partially_Secured_App_Bond",
]


def _blank(value: str | None) -> bool:
    return value is None or str(value).strip() in {"", "NULL", "NA", "N/A"}


def _money(value: str | None) -> float | None:
    if _blank(value):
        return None
    try:
        amount = float(str(value).replace(",", "").replace("$", ""))
    except ValueError:
        return None
    return amount if amount > 0 else None


def _date(value: str | None) -> str | None:
    if _blank(value):
        return None
    text = str(value).strip()
    for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y"):
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def _bond_and_cash(row: dict) -> tuple[float | None, float | None]:
    cash = _money(row.get("First_Bail_Set_Cash"))
    amounts = [_money(row.get(field)) for field in BAIL_AMOUNT_FIELDS]
    present = [amount for amount in amounts if amount is not None]
    bond = max(present) if present else None
    return bond, cash


def to_record(row: dict, seq: int, source_file: str) -> dict | None:
    case_id = (row.get("Internal_Case_ID") or "").strip()
    if not case_id:
        return None
    county = (row.get("County_Name") or "").strip() or None
    court = (row.get("Court_Name") or "").strip() or None
    judge = (row.get("Judge_Name") or "").strip() or None
    charge = (row.get("Top_Charge_at_Arraign") or row.get("Top_Charge_at_Arrest") or "").strip() or None
    file_date = _date(row.get("First_Arraign_Date"))
    bond, cash = _bond_and_cash(row)
    status = (row.get("Docket_Status") or "").strip() or None
    return {
        "id": seq,
        "record_id": f"NY-{case_id}",
        "state": "NY",
        "case_number": case_id,
        "case_title": f"NY pretrial case {case_id}",
        "court_department": (row.get("Court_Type") or "").strip() or None,
        "court_division": court,
        "court_location": court,
        "case_type": (row.get("Case_Type") or "Criminal").strip() or "Criminal",
        "case_status": status,
        "file_date": file_date,
        "defendant_name": None,
        "judge": judge,
        "bond": bond,
        "cash": cash,
        "crime_committed": charge,
        "defense_lawyer": (row.get("Representation_Type") or "").strip() or None,
        "date": file_date,
        "canonical_county": county,
        "release_decision": (row.get("Release Decision at Arraign") or "").strip() or None,
        "source": "New York UCS pretrial release extract",
        "source_file": source_file,
    }


def extract(inputs: list[Path], limit: int | None = None) -> dict:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "ny_cases.jsonl"
    records = 0
    skipped = 0
    with_judge = with_charge = with_bond = 0
    counties: set[str] = set()
    used_files = []

    with out_path.open("w") as out:
        for path in inputs:
            if not path.exists():
                print(f"missing {path}")
                continue
            used_files.append(str(path))
            with path.open(newline="", encoding="utf-8-sig") as fh:
                reader = csv.DictReader(fh)
                for row in reader:
                    rec = to_record(row, records + 1, path.name)
                    if rec is None:
                        skipped += 1
                        continue
                    out.write(json.dumps(rec) + "\n")
                    records += 1
                    with_judge += int(bool(rec["judge"]))
                    with_charge += int(bool(rec["crime_committed"]))
                    with_bond += int(rec["bond"] is not None)
                    if rec["canonical_county"]:
                        counties.add(rec["canonical_county"])
                    if limit is not None and records >= limit:
                        break
            if limit is not None and records >= limit:
                break

    summary = {
        "state": "NY",
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "records": records,
        "skipped": skipped,
        "with_judge": with_judge,
        "with_charge": with_charge,
        "with_bond": with_bond,
        "counties": sorted(counties),
        "inputs": used_files,
        "output": str(out_path),
    }
    (OUT_DIR / "ny_summary.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps({k: summary[k] for k in ("records", "with_judge", "with_charge", "with_bond", "inputs")}, indent=2))
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", action="append", type=Path, help="UCS pretrial CSV path; repeatable")
    parser.add_argument("--limit", type=int, default=None, help="Stop after this many records")
    args = parser.parse_args()
    inputs = args.input or DEFAULT_INPUTS
    extract(inputs, args.limit)


if __name__ == "__main__":
    main()
