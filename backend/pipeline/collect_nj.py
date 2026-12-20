#!/usr/bin/env python3
"""Collect New Jersey public court records from free official sample reports.

TURNED OFF. The files below are the Judiciary's *sample* reports: format examples for people
buying its data products, not a dataset. Most are civil, tax and judgment reports, not bail
decisions. Loading them would put example rows on the dashboard as if they were real cases.
For real New Jersey data, use the Judiciary's data reports for sale
(https://www.njcourts.gov/courts/superior-court-clerks-office/data-reps-sale) or a records request.


Live criminal and judgment search portals require registration, and the
Judiciary prohibits bots and screen-scraping. This collector only downloads
the free sample PDFs posted on njcourts.gov and extracts de-identified rows.
"""

from __future__ import annotations

import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import pymupdf

BASE = "https://www.njcourts.gov"
UA = "BailLensBot/0.1 (civic research)"  # identify honestly; never pose as a browser
ROOT = Path(__file__).resolve().parent
RAW_DIR = ROOT / "raw" / "nj"
OUT_DIR = ROOT / "out"

SAMPLE_REPORTS = [
    ("bail_open_lien", "/sites/default/files/attorneys/ecourts/sample-monthly-open-lien-list.pdf"),
    ("bail_forfeiture_report", "/sites/default/files/attorneys/ecourts/sample-bail-forfeiture-report-sections-i-and-iv.pdf"),
    ("bail_forfeiture_bonds", "/sites/default/files/attorneys/ecourts/sample-bail-forfeiture-bonds-sections-i-and-iv.pdf"),
    ("bail_bond_discharge", "/sites/default/files/attorneys/ecourts/sample-monthly-bond-discharge-report.pdf"),
    ("criminal_sentence_by_judge", "/sites/default/files/attorneys/ecourts/sample-sentence-dispositions-judge.pdf"),
    ("criminal_pleas_by_judge", "/sites/default/files/attorneys/ecourts/sample-pleas-guilty-not-guilty-dismissed-judge.pdf"),
    ("criminal_complaints_disposition", "/sites/default/files/attorneys/ecourts/sample-complaints-dispositions-records.pdf"),
    ("criminal_master_defendant_list", "/sites/default/files/attorneys/ecourts/sample-master-defendant-list.pdf"),
    ("criminal_status_complaints", "/sites/default/files/attorneys/ecourts/sample-status-complaints-received.pdf"),
    ("criminal_board_elections", "/sites/default/files/attorneys/ecourts/board-elections-defendants.pdf"),
    ("municipal_complaints_venue", "/sites/default/files/attorneys/ecourts/sample-complaints-issued-pending-venue-group-mc-acs.pdf"),
    ("municipal_complaints_statewide", "/sites/default/files/attorneys/ecourts/sample-complaints-issued-pending-state-wide-mc-acs.pdf"),
    ("municipal_offense_list", "/sites/default/files/attorneys/ecourts/sample-offense-list-mc-acs.pdf"),
    ("municipal_police_disposition", "/sites/default/files/attorneys/ecourts/sample-police-disposition.pdf"),
    ("judgment_closed", "/sites/default/files/attorneys/ecourts/sample-judgment-closed-report.pdf"),
    ("judgment_verification", "/sites/default/files/attorneys/ecourts/sample-judgment-verification-report-new-judgments.pdf"),
    ("civil_entry_date", "/sites/default/files/attorneys/ecourts/sample-civil-case-entry-datecase-type.pdf"),
    ("civil_disposed", "/sites/default/files/attorneys/ecourts/sample-civil-disposed-cases.pdf"),
    ("civil_case_type", "/sites/default/files/attorneys/ecourts/sample-cases-case-type.pdf"),
    ("civil_acms_docket_type", "/sites/default/files/attorneys/ecourts/sample-acms-cases-file-docket-type.pdf"),
    ("civil_foreclosure", "/sites/default/files/attorneys/ecourts/sample-foreclosure-cases-filed-record-layout-included.pdf"),
    ("tax_judgments_assigned", "/sites/default/files/attorneys/ecourts/sample-judgments-assigned-tc.pdf"),
    ("tax_monthly_judgments", "/sites/default/files/courts/tax/tax-courtmonthlyjdgmnts.pdf"),
]

COUNTY_CODES = {
    "ATL": "Atlantic", "BER": "Bergen", "BUR": "Burlington", "CAM": "Camden",
    "CAP": "Cape May", "CUM": "Cumberland", "ESS": "Essex", "GLO": "Gloucester",
    "HUD": "Hudson", "HNT": "Hunterdon", "MER": "Mercer", "MID": "Middlesex",
    "MON": "Monmouth", "MRS": "Morris", "OCN": "Ocean", "PAS": "Passaic",
    "SLM": "Salem", "SOM": "Somerset", "SSX": "Sussex", "UNN": "Union",
    "WAR": "Warren",
}

ACCESS_PROBES = [
    ("criminal_public_access_page", "https://www.njcourts.gov/public/find-a-case/criminal-public-access"),
    ("criminal_search_portal", "https://portal.njcourts.gov/webe41/ExternalPGPA/"),
    ("judgment_search_portal", "https://portal.njcourts.gov/webe5/JudgmentWeb/jsp/judgmentDisclaimer.faces"),
    ("data_reports_for_sale", "https://www.njcourts.gov/courts/superior-court-clerks-office/data-reps-sale"),
    ("bot_prohibition_notice", "https://www.njcourts.gov/sites/default/files/notices/2024/03/n240320b.pdf"),
]


def download(url: str, dest: Path) -> dict:
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = resp.read()
            dest.write_bytes(data)
            return {
                "url": url,
                "status": resp.status,
                "bytes": len(data),
                "content_type": resp.headers.get("Content-Type"),
                "path": str(dest),
            }
    except Exception as exc:
        return {"url": url, "status": getattr(exc, "code", None), "error": str(exc)}


def pdf_text(path: Path) -> str:
    doc = pymupdf.open(path)
    try:
        return "\n".join(page.get_text() for page in doc)
    finally:
        doc.close()


def county_from_code(code: str | None) -> str | None:
    if not code:
        return None
    return COUNTY_CODES.get(code.upper())


def parse_bail(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    pattern = re.compile(
        r"(?P<num>\d{7})-(?P<county>[A-Z]{3})\s+.+?"
        r"(?P<post>\d{2}/\d{2}/\d{4})\s+(?P<status_date>\d{2}/\d{2}/\d{4})"
        r"(?:\s+[A-Z /]+)?\s+(?P<amount>[\d,]+\.\d{2})\s+(?P<bail_type>[A-Z0-9]+)",
        re.S,
    )
    # Line-oriented fallback is more reliable on these reports.
    line_pat = re.compile(
        r"^(?P<num>\d{7})-(?P<county>[A-Z]{3})\b.*?"
        r"(?P<post>\d{2}/\d{2}/\d{4})\s+(?P<status_date>\d{2}/\d{2}/\d{4}).*?"
        r"(?P<amount>[\d,]+\.\d{2})\s+(?P<bail_type>[A-Z0-9]+)\s*$"
    )
    discharge_pat = re.compile(
        r"^(?P<county>[A-Z]{3})-(?P<num>\d{7})\s+.+?\s+(?P<amount>[\d,]+\.\d{2})\s+"
        r"(?P<post>\d{2}/\d{2}/\d{4})\s+(?P<status_date>\d{2}/\d{2}/\d{4})"
    )
    forfeiture_pat = re.compile(
        r"^(?P<county>[A-Z]{3})-(?P<num>\d{7})\s+.+?\s+(?P<amount>[\d,]+\.\d{2})\s+"
        r"(?P<bail_type>[A-Z0-9]+)\s+(?P<status_date>\d{2}/\d{2}/\d{4})\s+(?P<forfeit>[\d,]+\.\d{2})"
    )
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        match = line_pat.search(line) or discharge_pat.search(line) or forfeiture_pat.search(line)
        if not match:
            continue
        county_code = match.group("county")
        if match.re is line_pat:
            bail_no = f"{match.group('num')}-{county_code}"
        else:
            bail_no = f"{county_code}-{match.group('num')}"
        amount = float(match.group("amount").replace(",", ""))
        post = match.groupdict().get("post")
        status_date = match.groupdict().get("status_date")
        rows.append({
            "record_id": f"NJ-BAIL-{bail_no}",
            "state": "NJ",
            "case_number": bail_no,
            "court_division": county_from_code(county_code),
            "canonical_county": county_from_code(county_code),
            "case_type": "Bail",
            "file_date": _mdy(post) if post else (_mdy(status_date) if status_date else None),
            "bond": amount,
            "cash": None,
            "bail_type": match.groupdict().get("bail_type"),
            "judge": None,
            "crime_committed": None,
            "defendant_name": None,
            "source": source,
            "source_url": source_url,
        })
    return rows


def parse_judgments(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    pat = re.compile(
        r"^(?P<id>\d{12})(?P<kind>DJ|J)\s*(?P<debt>\d{3})(?P<party>\d{3})"
        r"(?P<status>\d{2})(?P<status_date>\d{8})"
    )
    venue_pat = re.compile(r"\b(?P<venue>[A-Z]{3})(?:DC|SC|CV|DJ)?\d{6,}")
    for raw_line in text.splitlines():
        line = raw_line.strip()
        match = pat.search(line)
        if not match:
            continue
        judgment = f"{match.group('id')}{match.group('kind')}"
        venue = None
        venue_match = venue_pat.search(line)
        if venue_match:
            venue = county_from_code(venue_match.group("venue"))
        rows.append({
            "record_id": f"NJ-JUDG-{judgment}-{match.group('debt')}-{match.group('party')}",
            "state": "NJ",
            "case_number": judgment,
            "court_division": venue,
            "canonical_county": venue,
            "case_type": "Judgment",
            "case_status": "Closed" if source == "judgment_closed" else None,
            "file_date": _ymd(match.group("status_date")),
            "bond": None,
            "cash": None,
            "judge": None,
            "crime_committed": None,
            "defendant_name": None,
            "source": source,
            "source_url": source_url,
        })
    return rows


def parse_criminal_pleas(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    judge = None
    county = "Atlantic" if " ATL " in f" {text[:400]} " or "ATLANTIC" in text[:800].upper() else None
    case_pat = re.compile(
        r"^(?P<case>\d{9})\s+(?P<defno>\d{3})\s+.+\s+(?P<munic>\d{4})\s+(?P<jailbail>JAIL|BAIL|000)\s+"
    )
    charge_pat = re.compile(r"^(?:GUILTY PLEA|DEFN PLEAD|TO BE DISMISS|DISMISS|N GUILTY|PTI ADMISSION|PLEA TO)\s+(.*)$")
    pending = None
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        if line.startswith("JUDGE:"):
            judge = line.split(":", 1)[1].strip() or judge
            continue
        match = case_pat.search(line)
        if match:
            if pending:
                rows.append(pending)
            pending = {
                "record_id": f"NJ-CR-{match.group('case')}-{match.group('defno')}",
                "state": "NJ",
                "case_number": match.group("case"),
                "court_division": county,
                "canonical_county": county,
                "case_type": "Criminal",
                "file_date": None,
                "bond": None,
                "cash": None,
                "bail_type": None if match.group("jailbail") == "000" else match.group("jailbail"),
                "judge": judge,
                "crime_committed": None,
                "defendant_name": None,
                "source": source,
                "source_url": source_url,
            }
            continue
        if pending and not pending.get("crime_committed"):
            charge = charge_pat.search(line)
            if charge:
                pending["crime_committed"] = charge.group(1).strip() or line
    if pending:
        rows.append(pending)
    return rows


def parse_sentence_dispositions(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    county = None
    judge = None
    current = None
    county_pat = re.compile(r"COUNTY\s*:\s*(?P<code>[A-Z]{3})")
    case_pat = re.compile(r"\b(?P<case>\d{8})\s+(?P<defno>\d{3})\b")
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        county_match = county_pat.search(line)
        if county_match:
            county = county_from_code(county_match.group("code")) or county
        if line.startswith("JUDGE:"):
            judge = line.split(":", 1)[1].strip()
            if current:
                current["judge"] = judge
        case_match = case_pat.search(line)
        if case_match and "INDICTMENT-NUMBER" not in line and "PROGRAM" not in line:
            if current:
                rows.append(current)
            current = {
                "record_id": f"NJ-SENT-{case_match.group('case')}-{case_match.group('defno')}",
                "state": "NJ",
                "case_number": case_match.group("case"),
                "court_division": county,
                "canonical_county": county,
                "case_type": "Criminal",
                "file_date": None,
                "bond": None,
                "cash": None,
                "judge": judge,
                "crime_committed": None,
                "defendant_name": None,
                "source": source,
                "source_url": source_url,
            }
            continue
        if current and line.startswith("INDICTMENT-NUMBER:") and "STATUTE DESCR:" in line:
            current["crime_committed"] = line.split("STATUTE DESCR:", 1)[1].strip()
        if current and line.startswith("SENTENCE DATE:"):
            date_match = re.search(r"(\d{2}/\d{2}/\d{2})", line)
            if date_match:
                current["file_date"] = _mdy2(date_match.group(1))
    if current:
        rows.append(current)
    return rows


def parse_municipal(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    court = None
    court_pat = re.compile(r"MUNICIPAL COURT\s*:\s*(?P<code>\d{4})\s+(?P<name>.+)")
    case_pat = re.compile(
        r"^0?(?P<prefix>[A-Z]{1,4})\s+(?P<year>\d{4})\s+(?P<num>\d{6})\s+"
        r"(?P<offense>\d{2}/\d{2}/\d{4})\s+(?P<issued>\d{2}/\d{2}/\d{4}).*?"
        r"(?P<status>ACTI|DISP|WARN|COMP)\s+(?P<seq>\d{2})\s+(?P<statute>\S+)"
    )
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        court_match = court_pat.search(line)
        if court_match:
            court = court_match.group("name").strip()
            continue
        match = case_pat.search(line)
        if not match:
            continue
        complaint = f"{match.group('prefix')}{match.group('year')}{match.group('num')}"
        rows.append({
            "record_id": f"NJ-MUNI-{complaint}-{match.group('seq')}",
            "state": "NJ",
            "case_number": complaint,
            "court_division": court,
            "canonical_county": None,
            "case_type": "Municipal",
            "case_status": match.group("status"),
            "file_date": _mdy(match.group("issued")),
            "bond": None,
            "cash": None,
            "judge": None,
            "crime_committed": match.group("statute"),
            "defendant_name": None,
            "source": source,
            "source_url": source_url,
        })
    return rows


def parse_master_defendant_list(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    county = "Atlantic" if "COUNTY" in text[:600].upper() and "ATL" in text[:600].upper() else None
    pat = re.compile(
        r"(?P<case>\d{8})\s+(?P<defno>\d{3})\s+(?P<dob>\d{2}/\d{2}/\d{4})\s+"
        r"(?P<filed>\d{2}/\d{2}/\d{4})\s+(?P<indictment>\d{2}-\d{2}-\d{5}-[IA])"
    )
    for raw_line in text.splitlines():
        line = " ".join(raw_line.replace("\xa0", " ").split())
        match = pat.search(line)
        if not match:
            continue
        rows.append({
            "record_id": f"NJ-MDL-{match.group('case')}-{match.group('defno')}",
            "state": "NJ",
            "case_number": match.group("case"),
            "court_division": county,
            "canonical_county": county,
            "case_type": "Criminal",
            "file_date": _mdy(match.group("filed")),
            "bond": None,
            "cash": None,
            "judge": None,
            "crime_committed": match.group("indictment"),
            "defendant_name": None,
            "source": source,
            "source_url": source_url,
        })
    return rows


def parse_complaint_dispositions(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    county = "Atlantic" if " ATL " in f" {text[:300]} " else None
    pat = re.compile(
        r"^(?P<case>\d{8})\s+(?P<defno>\d{3})\s+.+\s+(?P<date>\d{2}/\d{2}/\d{2})\s+(?P<reason>.+)$"
    )
    statute_pat = re.compile(r"\b(?P<statute>2C:[0-9A-Z:.-]+|\d{2}-\d{2}-\d{5}-[IA])\b")
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        match = pat.search(line)
        if not match:
            continue
        statute = None
        statute_match = statute_pat.search(line)
        if statute_match:
            statute = statute_match.group("statute")
        rows.append({
            "record_id": f"NJ-DISP-{match.group('case')}-{match.group('defno')}",
            "state": "NJ",
            "case_number": match.group("case"),
            "court_division": county,
            "canonical_county": county,
            "case_type": "Criminal",
            "case_status": match.group("reason").strip(),
            "file_date": _mdy2(match.group("date")),
            "bond": None,
            "cash": None,
            "judge": None,
            "crime_committed": statute,
            "defendant_name": None,
            "source": source,
            "source_url": source_url,
        })
    return rows


def parse_civil_dockets(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    county = None
    venue_pat = re.compile(r"VENUE:\s*(?P<code>[A-Z]{3})\s+(?P<name>[A-Z ]+)")
    docket_pat = re.compile(
        r"(?P<docket>[A-Z]\s*-\s*\d{6}-\d{2})\s+.+\s+(?P<filed>\d{2}/\d{2}/\d{2})"
    )
    seen = set()
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        venue = venue_pat.search(line)
        if venue:
            county = venue.group("name").title().strip()
            continue
        match = docket_pat.search(line)
        if not match:
            continue
        docket = re.sub(r"\s+", "", match.group("docket"))
        if docket in seen:
            continue
        seen.add(docket)
        rows.append({
            "record_id": f"NJ-CIV-{docket}",
            "state": "NJ",
            "case_number": docket,
            "court_division": county,
            "canonical_county": county,
            "case_type": "Civil",
            "file_date": _mdy2(match.group("filed")),
            "bond": None,
            "cash": None,
            "judge": None,
            "crime_committed": None,
            "defendant_name": None,
            "source": source,
            "source_url": source_url,
        })
    return rows


def parse_generic_dockets(text: str, source: str, source_url: str) -> list[dict]:
    rows = []
    pats = [
        re.compile(r"\b(?P<docket>[A-Z]{3}[- ]?(?:DC|SC|L|C|DJ|CV)[- ]?\d{6}-\d{2})\b"),
        re.compile(r"\b(?P<docket>\d{4}-\d{2}-\d{5}-[IA])\b"),
        re.compile(r"\b(?P<docket>[SWCT]{1,3}\s+\d{4}\s+\d{6})\b"),
        re.compile(r"\b(?P<docket>[A-Z]\s*-\s*\d{6}-\d{2})\b"),
        re.compile(r"\b(?P<docket>[A-Z]{3}-\d{7})\b"),
    ]
    seen = set()
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        for pat in pats:
            for match in pat.finditer(line):
                docket = match.group("docket")
                if docket in seen:
                    continue
                seen.add(docket)
                rows.append({
                    "record_id": f"NJ-DOC-{source}-{docket}",
                    "state": "NJ",
                    "case_number": docket,
                    "court_division": None,
                    "canonical_county": None,
                    "case_type": source,
                    "file_date": None,
                    "bond": None,
                    "cash": None,
                    "judge": None,
                    "crime_committed": None,
                    "defendant_name": None,
                    "source": source,
                    "source_url": source_url,
                })
    return rows


def _mdy(value: str) -> str:
    month, day, year = value.split("/")
    return f"{year}-{month}-{day}"


def _mdy2(value: str) -> str:
    month, day, year = value.split("/")
    year = f"20{year}" if len(year) == 2 else year
    return f"{year}-{month}-{day}"


def _ymd(value: str) -> str | None:
    if len(value) != 8 or not value.isdigit():
        return None
    return f"{value[:4]}-{value[4:6]}-{value[6:]}"


def extract_report(name: str, text: str, url: str) -> list[dict]:
    if name.startswith("bail_"):
        rows = parse_bail(text, name, url)
        return rows or parse_generic_dockets(text, name, url)
    if name.startswith("judgment_"):
        rows = parse_judgments(text, name, url)
        return rows or parse_generic_dockets(text, name, url)
    if name == "criminal_pleas_by_judge":
        return parse_criminal_pleas(text, name, url) or parse_generic_dockets(text, name, url)
    if name == "criminal_sentence_by_judge":
        return parse_sentence_dispositions(text, name, url) or parse_generic_dockets(text, name, url)
    if name == "criminal_master_defendant_list":
        return parse_master_defendant_list(text, name, url) or parse_generic_dockets(text, name, url)
    if name == "criminal_complaints_disposition":
        return parse_complaint_dispositions(text, name, url) or parse_generic_dockets(text, name, url)
    if name.startswith("municipal_complaints"):
        return parse_municipal(text, name, url) or parse_generic_dockets(text, name, url)
    if name.startswith("civil_"):
        return parse_civil_dockets(text, name, url) or parse_generic_dockets(text, name, url)
    return parse_generic_dockets(text, name, url)


def probe_access() -> list[dict]:
    results = []
    for name, url in ACCESS_PROBES:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                body = resp.read(4000).decode("utf-8", "replace")
                results.append({
                    "name": name,
                    "url": url,
                    "status": resp.status,
                    "login_wall": "NJCourts Online: Login" in body or "must register" in body.lower(),
                    "snippet": " ".join(body.split())[:240],
                })
        except Exception as exc:
            results.append({
                "name": name,
                "url": url,
                "status": getattr(exc, "code", None),
                "error": str(exc),
            })
    return results


def main() -> None:
    raise SystemExit(
        "collect_nj.py is turned off: it only reaches the Judiciary's sample report PDFs, which are\n"
        "format examples rather than real case data. See the note at the top of this file."
    )
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    downloads = []
    records = []
    seen = set()
    per_source = {}

    for name, path in SAMPLE_REPORTS:
        url = BASE + path
        dest = RAW_DIR / Path(path).name
        if dest.exists() and dest.stat().st_size > 0:
            info = {"url": url, "status": 200, "bytes": dest.stat().st_size, "path": str(dest), "cached": True}
        else:
            info = download(url, dest)
        downloads.append({"name": name, **info})
        if info.get("status") != 200 or not dest.exists():
            per_source[name] = 0
            print(f"download failed {name}: {info}")
            continue
        text = pdf_text(dest)
        extracted = extract_report(name, text, url)
        kept = 0
        for row in extracted:
            key = row["record_id"]
            if key in seen:
                continue
            seen.add(key)
            records.append(row)
            kept += 1
        per_source[name] = kept
        print(f"{name}: extracted {kept}")

    out_path = OUT_DIR / "nj_records.jsonl"
    with out_path.open("w") as fh:
        for idx, row in enumerate(records, start=1):
            row = {"id": idx, **row}
            fh.write(json.dumps(row) + "\n")

    summary = {
        "state": "NJ",
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "records": len(records),
        "floor_is_zero": len(records) == 0,
        "reached_1000": len(records) >= 1000,
        "with_judge": sum(1 for row in records if row.get("judge")),
        "with_charge": sum(1 for row in records if row.get("crime_committed")),
        "with_bond": sum(1 for row in records if row.get("bond") is not None),
        "per_source": per_source,
        "downloads": downloads,
        "access_probes": probe_access(),
        "notes": [
            "Criminal Public Access requires registration.",
            "Judgment and criminal search portals return a login wall.",
            "Judiciary notice n240320b prohibits bots and screen-scraping of Judiciary systems.",
            "Full PROMIS/Gavel and CABS reports are sold by the Superior Court Clerk; this collector uses only the free public sample PDFs.",
            "Defendant names, dates of birth, and addresses are omitted from the extract.",
        ],
        "output": str(out_path),
    }
    (OUT_DIR / "nj_summary.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps({k: summary[k] for k in ("records", "floor_is_zero", "reached_1000", "with_judge", "with_charge", "with_bond", "per_source")}, indent=2))


if __name__ == "__main__":
    main()
