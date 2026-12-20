#!/usr/bin/env python3
"""Collect Pennsylvania public criminal case records from the UJS case service.

TURNED OFF BY DEFAULT. services.pacourts.us is not a published API: it has no public
documentation or terms of use, and this script finds cases by guessing docket numbers.
Pennsylvania has an official way to get this data instead: a "Request for court data"
(one-time or recurring) to AOPC Information Technology, ediin@pacourts.us,
https://www.pacourts.us/page/1624. Use this script only if the AOPC confirms in writing
that automated use of this service is allowed, then set PA_UJS_API_PERMISSION=granted.


Sources:
- https://services.pacourts.us/public/v1/cases/search  (POST docketNumber)
- https://services.pacourts.us/public/v1/cases/{docketNumber}

Each hit is a public docket JSON document. Defendant names, dates of birth,
addresses, and other participant identifiers are dropped before write.
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

API = "https://services.pacourts.us/public/v1/cases/{docket}"
SEARCH_API = "https://services.pacourts.us/public/v1/cases/search"
UA = "Mozilla/5.0 BailLens public-record collector"
OUT_DIR = Path(__file__).resolve().parent / "out"

# High-volume Common Pleas counties first, then the rest of 01-67.
COUNTY_ORDER = [
    "51", "02", "46", "23", "09", "15", "36", "06", "45", "22",
    "01", "03", "04", "05", "07", "08", "10", "11", "12", "13",
    "14", "16", "17", "18", "19", "20", "21", "24", "25", "26",
    "27", "28", "29", "30", "31", "32", "33", "34", "35", "37",
    "38", "39", "40", "41", "42", "43", "44", "47", "48", "49",
    "50", "52", "53", "54", "55", "56", "57", "58", "59", "60",
    "61", "62", "63", "64", "65", "66", "67",
]


def _read_http_error(exc: urllib.error.HTTPError) -> str:
    try:
        return exc.read().decode("utf-8", "replace")
    finally:
        exc.close()


def fetch_case(docket: str, timeout: float = 25.0, retries: int = 12) -> dict | None:
    """Fetch one public case. Prefer docket search POST; fall back to GET by docket."""
    delay = 30.0
    for attempt in range(retries):
        req = urllib.request.Request(
            SEARCH_API,
            data=json.dumps({"docketNumber": docket}).encode(),
            headers={
                "User-Agent": UA,
                "Accept": "application/json",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.load(resp)
                if isinstance(data, dict) and data.get("docketNumber"):
                    return data
                return None
        except urllib.error.HTTPError as exc:
            body = _read_http_error(exc)
            if exc.code == 404:
                return None
            if exc.code == 429 and attempt < retries - 1:
                print(f"rate limited on {docket}; sleeping {delay:.0f}s", flush=True)
                time.sleep(delay)
                delay = min(delay * 1.5, 180.0)
                continue
            if exc.code >= 500 and attempt < retries - 1:
                time.sleep(delay)
                delay = min(delay * 2, 90.0)
                continue
            # GET remains the documented case-retrieval URL when search rejects the docket.
            if exc.code in {400, 405}:
                return _fetch_case_get(docket, timeout)
            raise RuntimeError(f"{exc.code} {body[:180]}") from exc
        except TimeoutError:
            if attempt < retries - 1:
                time.sleep(delay)
                delay = min(delay * 2, 90.0)
                continue
            raise
    return None


def _fetch_case_get(docket: str, timeout: float) -> dict | None:
    req = urllib.request.Request(
        API.format(docket=docket),
        headers={"User-Agent": UA, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as exc:
        _read_http_error(exc)
        if exc.code == 404:
            return None
        raise


def _date(value: str | None) -> str | None:
    if not value:
        return None
    return value[:10]


def _lead_charge(offenses: list) -> str | None:
    if not offenses:
        return None
    lead = next((item for item in offenses if item.get("isLead")), offenses[0])
    return lead.get("statuteDescription") or lead.get("description") or lead.get("statuteName")


def _bail_amounts(case_bails: list) -> tuple[float | None, float | None, str | None]:
    bond = None
    cash = None
    bail_type = None
    for group in case_bails or []:
        for record in group.get("bailRecords") or []:
            amount = record.get("totalAmount")
            if amount is None:
                continue
            action = (record.get("actionTypeName") or "").lower()
            kind = record.get("typeName")
            if bond is None or action == "set":
                bond = float(amount)
                bail_type = kind
                pct = record.get("percentage")
                if pct:
                    cash = round(float(amount) * float(pct) / 100.0, 2)
            if action == "set":
                break
    return bond, cash, bail_type


def _defense_lawyer(attorneys: list) -> str | None:
    for item in attorneys or []:
        role = ((item.get("caseParticipantRole") or {}).get("name") or "").lower()
        if "defend" in role or "defense" in role:
            name = (item.get("participantName") or {}).get("displayName")
            if name:
                return name
    return None


def to_record(raw: dict, seq: int) -> dict | None:
    if raw.get("isSealedRecord"):
        return None
    docket = raw.get("docketNumber")
    if not docket:
        return None
    county = ((raw.get("county") or {}).get("name")) or None
    judge = ((raw.get("nameOfAssignedJudge") or {}).get("displayName")) or None
    bond, cash, bail_type = _bail_amounts(raw.get("caseBails") or [])
    file_date = _date(raw.get("filingDate") or raw.get("initiationDate"))
    court_office = raw.get("courtOffice") or {}
    return {
        "id": seq,
        "record_id": f"PA-{docket}",
        "state": "PA",
        "case_number": docket,
        "case_title": f"Commonwealth v. [redacted] ({docket})",
        "court_department": "Court of Common Pleas" if docket.startswith("CP-") else "Municipal / Magisterial",
        "court_division": f"{county} County" if county else court_office.get("displayName"),
        "court_location": court_office.get("displayName") or court_office.get("name"),
        "case_type": ((raw.get("caseCategory") or {}).get("name")) or "Criminal",
        "case_status": raw.get("statusName"),
        "file_date": file_date,
        "defendant_name": None,
        "judge": judge,
        "bond": bond,
        "cash": cash,
        "bail_type": bail_type,
        "crime_committed": _lead_charge(raw.get("offenses") or []),
        "defense_lawyer": _defense_lawyer(raw.get("caseParticipantAttorneys") or []),
        "date": file_date,
        "canonical_county": county,
        "source_url": API.format(docket=docket),
        "source": "Pennsylvania UJS public case search API",
    }


def docket_id(court: str, county: str, number: int, year: int) -> str:
    return f"{court}-{county}-CR-{number:07d}-{year}"


def collect(target: int, workers: int, years: list[int], courts: list[str]) -> dict:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "pa_cases.jsonl"
    seen: set[str] = set()
    records: list[dict] = []
    stats = {"attempted": 0, "hits": 0, "misses": 0, "errors": 0, "sealed": 0}

    if out_path.exists():
        with out_path.open() as fh:
            for line in fh:
                row = json.loads(line)
                seen.add(row["case_number"])
                records.append(row)
        print(f"resuming with {len(records)} existing Pennsylvania records", flush=True)

    def handle_batch(dockets: list[str]) -> None:
        nonlocal records
        pending = [docket for docket in dockets if docket not in seen]
        if not pending:
            return
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(fetch_case, docket): docket for docket in pending}
            for fut in as_completed(futures):
                docket = futures[fut]
                stats["attempted"] += 1
                try:
                    raw = fut.result()
                except Exception as exc:
                    stats["errors"] += 1
                    print(f"error {docket}: {exc}", flush=True)
                    time.sleep(2.0)
                    continue
                if raw is None:
                    stats["misses"] += 1
                    continue
                stats["hits"] += 1
                if docket in seen:
                    continue
                rec = to_record(raw, len(records) + 1)
                if rec is None:
                    stats["sealed"] += 1
                    continue
                seen.add(docket)
                records.append(rec)
                with out_path.open("a") as fh:
                    fh.write(json.dumps(rec) + "\n")
                time.sleep(1.25)

    for court in courts:
        for year in years:
            for county in COUNTY_ORDER:
                if len(records) >= target:
                    break
                consecutive_misses = 0
                prefix = f"{court}-{county}-CR-"
                suffix = f"-{year}"
                collected_nums = [
                    int(case[len(prefix):-len(suffix)])
                    for case in seen
                    if case.startswith(prefix) and case.endswith(suffix)
                ]
                number = (max(collected_nums) + 1) if collected_nums else 1
                print(f"scanning {court}-{county}-CR-*-{year} from {number} have={len(records)}", flush=True)
                while len(records) < target and consecutive_misses < 40:
                    batch = [docket_id(court, county, n, year) for n in range(number, number + max(workers, 1) * 2)]
                    before = len(records)
                    handle_batch(batch)
                    gained = len(records) - before
                    if gained == 0:
                        consecutive_misses += len(batch)
                    else:
                        consecutive_misses = 0
                    number += len(batch)
                    if stats["attempted"] and stats["attempted"] % 40 == 0:
                        print(
                            f"progress records={len(records)} attempted={stats['attempted']} "
                            f"hits={stats['hits']} misses={stats['misses']} errors={stats['errors']}",
                            flush=True,
                        )
            if len(records) >= target:
                break
        if len(records) >= target:
            break

    summary = {
        "state": "PA",
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "source": SEARCH_API,
        "records": len(records),
        "with_judge": sum(1 for row in records if row.get("judge")),
        "with_charge": sum(1 for row in records if row.get("crime_committed")),
        "with_bond": sum(1 for row in records if row.get("bond") is not None),
        "counties": sorted({row.get("canonical_county") for row in records if row.get("canonical_county")}),
        "stats": stats,
        "output": str(out_path),
    }
    (OUT_DIR / "pa_summary.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary, indent=2))
    return summary


def main() -> None:
    import os

    if os.getenv("PA_UJS_API_PERMISSION") != "granted":
        raise SystemExit(
            "collect_pa.py is turned off: services.pacourts.us is not a published API.\n"
            "Request the data from the AOPC instead (https://www.pacourts.us/page/1624, ediin@pacourts.us).\n"
            "If the AOPC confirms automated use is allowed, set PA_UJS_API_PERMISSION=granted."
        )
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", type=int, default=1000)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--years", default="2024,2025,2023")
    parser.add_argument("--courts", default="CP,MC")
    args = parser.parse_args()
    years = [int(part) for part in args.years.split(",") if part]
    courts = [part.strip() for part in args.courts.split(",") if part.strip()]
    collect(args.target, args.workers, years, courts)


if __name__ == "__main__":
    main()
