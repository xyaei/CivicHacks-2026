# BailLens tri-state court-records research

Research date: 2026-12-19. Scope: how the current Massachusetts BailLens data path works; where official criminal/bail/pretrial records live for New Jersey, New York, and Pennsylvania; and the best practical way to load those records into MongoDB `bailinfo.cases`. This document is research. No application code was changed. No scrapers, crawlers, or access-control bypasses were written or used.

Primary sources: this repository’s source, the on-disk CSV header and aggregate stats, a live MongoDB `bailinfo.cases` collection, official judiciary / court / statute / records-policy pages, official bulk-data dictionaries and request forms, and first-party terms of use. Third-party aggregators are labeled unofficial and are not recommended as a feed.

Defendant names and other PII from the Massachusetts CSV are omitted. Secrets from `.env` files are omitted.

---

## 1. Scope and date

BailLens is a public bail-accountability dashboard. The product identity that any expansion must preserve is: public bail patterns, maps, judge lookup, bail distributions, and a Solana audit feed (`README.md` lines 48–55; `docs/optimization-research.md` lines 50–62).

The user asked three questions:

1. How does the current Massachusetts setup work, end to end?
2. Where do official court-record documents live for NJ, NY, and PA?
3. What is the best approach to get those records into MongoDB?

This note answers those questions from primary sources only.

---

## 2. Current Massachusetts architecture

### 2.1 Live data path

The running system reads two stores. There is no ingest, cleaning, or Civera client in the repository.

```
backend/query_result_cleaned.csv          MongoDB bailinfo.cases
        │                                          │
        │  CSV fallback                            │  Mongo first
        └──────────────────┬───────────────────────┘
                           ▼
                 FastAPI /analytics/*
                           ▼
              React dashboard (maps, judges, distributions)
                           │
                           ▼
              blockchain/ sync writes solana_hash / solana_tx
              record IDs are MA-{id}
```

Facts re-verified on 2026-12-19:

- CSV: 5,871 data rows, 1,778,089 bytes, `file_date` range `2023-01-02` through `2026-02-04`. Header (`backend/query_result_cleaned.csv` line 1):

  `id`, `case_number`, `case_title`, `court_department`, `court_division`, `court_location`, `case_type`, `case_status`, `file_date`, `defendant_name`, `judge`, `bond`, `cash`, `crime_committed`, `defense_lawyer`, `date`, `canonical_county`, `canonical_boston`.

- CSV aggregates (no PII printed): 4,385 numeric `bond` values and 1,486 empty/non-numeric; 5,490 rows with `canonical_county`; 381 with `canonical_boston`; 303 distinct judges; 68 distinct `court_division` values; every row is `case_type=Criminal` and `case_status=Closed`; departments are `BMC` and `District Court`.
- MongoDB `bailinfo.cases`: 5,871 documents. Connection and collection names are in `backend/app/db.py` lines 12–27. Indexes exist on `file_date`, `judge`, `crime_committed`, `id`, `solana_tx`, and `court_division` (`backend/app/db.py` lines 28–29).
- Live Mongo keys match the CSV except: **no** `canonical_county`, **no** `canonical_boston`. 1,184 documents have `solana_hash` and `solana_tx`. Zero documents have `record_id` or `state`. `file_date` is a string on every document. `id` is an integer. `bond` is numeric on 4,385 documents and `null` on 1,486.
- If Mongo is unreachable, `db.py` sets `bail_collection = None` and analytics fall back to CSV (`backend/app/db.py` lines 30–34).

`README.md` says the source is 5,871 Massachusetts records from Civera (`README.md` lines 108, 150–152) and lists `backend/pipeline/ingest.py` (`README.md` lines 263–266). Those pipeline files are not in the repo. Civera (`https://www.civera.com`) is an unofficial third-party aggregator. The official Massachusetts Trial Court public portal is MassCourts (`https://www.masscourts.org`; search instructions at `https://www.mass.gov/info-details/how-to-search-court-dockets`). Uniform Rules on Public Access to Court Records Rule 5 limits remote criminal search to case number (`https://www.mass.gov/trial-court-rules/uniform-rules-on-public-access-to-court-records-rule-5-remote-access-to-electronic-court-records`). The current BailLens dataset is a static cleaned extract already in CSV/Mongo, not a live MassCourts pull.

### 2.2 README vs code

| Claim in README | Actual code |
|---|---|
| Mapbox, Chart.js (`README.md` line 101) | Interactive SVG maps (`frontend/src/app/components/MassachusettsMapInteractive.tsx`, `BostonMapInteractive.tsx`) |
| Python ingest pipeline (`README.md` lines 117, 264) | No ingest/cleaning scripts |
| `solana/` directory (`README.md` lines 201, 272) | `blockchain/` |
| Multi-state rollout “straightforward” (`README.md` line 348) | Maps, counties, BMC neighborhoods, `MA-` IDs, and crime regexes are Massachusetts-specific |
| Civera as data source (`README.md` lines 108, 152) | Static CSV + Mongo; no Civera client |

`docs/optimization-research.md` is still useful for measured product facts, but some of its heatmap notes are stale: heatmap is now Mongo-first (`backend/app/routes/analytics.py` lines 176–185), CSV rows are cached (`backend/app/services/csv_heatmap.py` lines 129–143), and the `$bucket` default is `1_000_000` (`backend/app/services/aggregations.py` lines 133–139).

### 2.3 Analytics, heatmap, judges, audit feed, CSV fallback

Every public analytics route tries Mongo first and falls back to CSV when Mongo fails or returns empty (`backend/app/routes/analytics.py` lines 32–84, 176–185, 193–218).

| Feature | Mongo path | CSV path | Fields used |
|---|---|---|---|
| Summary metrics | `get_summary` | `get_summary_from_csv` | `file_date`, `bond`, `crime_committed` |
| Bail histogram | `get_distribution` | `get_distribution_from_csv` | `file_date`, `bond` |
| Category histogram | `get_distribution_by_category` | CSV equivalent | `bond`, `crime_committed` |
| Judge list / stats | `get_judges_list`, `get_judge_stats` | CSV equivalents | `judge`, `bond`, `crime_committed`, `file_date` |
| Heatmap | `get_heatmap` | `get_heatmap_from_csv` | Mongo: `court_division` / `court_location`, `bond`. CSV: `canonical_county`, `canonical_boston`, then court maps |
| Audit IDs | `get_recent_record_ids`, `get_audit_feed` | CSV `MA-{id}` | `id`, `file_date`, `solana_tx` |

Heatmap geography:

- Mongo heatmap ignores `canonical_*` (those fields are absent) and maps `court_division` through `COURT_TO_COUNTY` and `COURT_TO_BOSTON` (`backend/app/services/aggregations.py` lines 449–485).
- CSV heatmap prefers `canonical_county` / `canonical_boston`, then the same court-name maps (`backend/app/services/csv_heatmap.py` lines 387–407).
- County list is the 14 Massachusetts counties (`backend/app/services/csv_heatmap.py` lines 90–94). Boston list is 8 BMC neighborhoods (`backend/app/services/csv_heatmap.py` lines 97–100).
- API heatmap payload keys are `massachusetts` and `boston` (`backend/app/services/aggregations.py` lines 482–485; `frontend/src/app/components/BailHeatmap.tsx` lines 481–484).
- Frontend region toggle is Massachusetts vs Boston (`frontend/src/app/App.tsx` lines 33, 104–118). The MA SVG hardcodes the 14 counties (`frontend/src/app/components/MassachusettsMapInteractive.tsx` lines 13–28).

Crime categories use Massachusetts statute cites such as `c265 § 13` and `c94C` (`backend/app/services/crime_categories.py` lines 21–29). Unmatched charges fall into `Other`.

Record IDs are always `MA-{id}` (`backend/app/services/aggregations.py` lines 488–489; `backend/app/services/csv_heatmap.py` lines 146–157; `blockchain/syncToSolana.js` line 59; `blockchain/server.js` lines 406, 497). The verify UI placeholder is `MA-12650277` (`frontend/src/app/components/SolanaAuditFeed.tsx` line 225). Known-signature maps are keyed `MA-...` (`backend/app/routes/blockchain.py` lines 17–21).

### 2.4 Existing ingest, cleaning, and blockchain sync

- No `backend/pipeline/`, no CSV cleaner, no Mongo loader for new court extracts.
- `blockchain/syncToSolana.js` reads Mongo `cases`, hashes a subset of fields, and writes Solana proofs. Its schema lists the CSV fields except `canonical_county` / `canonical_boston` (`blockchain/syncToSolana.js` lines 11–30).
- `blockchain/server.js` watches inserts on `cases` and also exposes `POST /load-csv`, which expects a different payload (`bail_amount`, `defendant`) and writes a different document shape (`blockchain/server.js` lines 399–453). That route is not the live analytics schema.
- `blockchain/mongo.js` only connects with `MONGODB_URI` (`blockchain/mongo.js` lines 6–17).

### 2.5 Gaps that block other states

These are current-code constraints, not product wishes:

1. Heatmap response keys and UI tabs are `massachusetts` / `boston` (`aggregations.py` lines 482–485; `App.tsx` lines 104–118).
2. County order, BMC neighborhood maps, and SVG maps are Massachusetts-only (`csv_heatmap.py` lines 13–100; `MassachusettsMapInteractive.tsx`).
3. Record IDs, Solana PDAs, and verify maps assume `MA-{numeric id}`.
4. Mongo documents have integer `id` and no `state` or `record_id`. NY Internal IDs and PA docket numbers will collide or fail `parse_record_id` (`aggregations.py` lines 492–499).
5. Crime categorizer is tuned to Massachusetts charge language and chapter cites.
6. Date filters require `file_date` as `YYYY-MM-DD` (`aggregations.py` lines 28–33). NY public extracts publish month-level arraignment dates.
7. CSV fallback is a single Massachusetts file. A multi-state fallback needs either per-state files or a combined cleaned CSV with a `state` column.
8. Current MA records include `defendant_name`. NY’s official bulk extract is de-identified. New-state ingest should not require defendant names.
9. Analytics currently mix all Mongo documents. Without a `state` filter, NY/PA rows would pollute Massachusetts medians.

---

## 3. Required BailLens fields

The dashboard can run without defendant names. It cannot run the current product without the fields below.

| Product surface | Required stored fields | Notes |
|---|---|---|
| Summary / distributions | `file_date`, `bond`, `crime_committed` | `bond` may be null; medians skip nulls (`aggregations.py` lines 36–48) |
| Judge lookup | `judge`, `bond`, `crime_committed`, `file_date` | Judge stats group by exact crime string (`aggregations.py` lines 258–337) |
| County map | geography + `bond` | Mongo today derives county from `court_division`; CSV uses `canonical_county` |
| Boston neighborhood map | BMC court or `canonical_boston` + `bond` | Only Massachusetts has this layer today |
| Audit feed | stable `id` or `record_id`, `file_date`, optional `solana_tx` | Displayed as `MA-{id}` today |
| CSV fallback | same analytics fields as Mongo | Fallback file is `backend/query_result_cleaned.csv` |

Useful but not required for current charts: `cash`, `case_number`, `court_location`, `case_status`. `defendant_name` is in the MA extract and README field list (`README.md` lines 154–160) but is not used by the public metrics, maps, or judge charts.

Minimum viable record for a new state:

- `state`
- stable `record_id` (`NY-...`, `PA-...`, `NJ-...`)
- `file_date` (`YYYY-MM-DD`)
- `bond` (numeric or null)
- `judge`
- `crime_committed`
- `court_division` or `court_location`
- `canonical_county`

Neighborhood maps should be added only where the source publishes a sub-county court geography that can be mapped without inventing neighborhoods.

---

## 4. New Jersey findings

### 4.1 Are criminal / bail records public?

Yes, with Rule 1:38 exclusions. Criminal division and municipal court records are listed as available for public inspection, with exceptions in Court Rule 1:38 (`https://www.njcourts.gov/courts/superior-court-clerks-office/copies-court-records`). The criminal search disclaimer says confidential records are omitted and that interfering with Judiciary systems is prohibited (`https://www.njcourts.gov/public/find-a-case/criminal-public-access`).

Since 1 January 2017, New Jersey moved from a system that relied principally on monetary bail to a risk-based pretrial system (`https://www.njcourts.gov/public/concerns/criminal-justice-reform`). A Massachusetts-style “median bail by county” dashboard will therefore see far fewer monetary-bail events. Remaining CABS bail activity is still published as monthly bail reports, but those reports are financial/surety reports, not judge-and-charge extracts.

### 4.2 Official search portals

| Portal | URL | Access |
|---|---|---|
| Find a Case hub | `https://www.njcourts.gov/public/find-a-case` | Public landing page |
| Criminal Public Access | `https://www.njcourts.gov/public/find-a-case/criminal-public-access` | First-time users must register; existing eCourts / JEDS credentials required |
| Municipal Public Access | `https://www.njcourts.gov/public/find-a-case/municipal-public-access` | Registration required; search by ticket, complaint, license, or name |
| Electronic Access Program (EAP) | `https://www.njcourts.gov/courts/superior-court-clerks-office/electronic-access` | Paid subscriber inquiry system |

EAP costs $4 per minute, shows one screen at a time, does not allow downloads, and “does not support screen-scraping” (same EAP page). PROMIS/Gavel on EAP covers indictable criminal cases from arrest through appellate review.

### 4.3 Bulk downloads, open data, official APIs

There is no free statewide criminal/bail CSV comparable to New York’s pretrial extract.

The Judiciary sells public-access reports (`https://www.njcourts.gov/courts/superior-court-clerks-office/data-reps-sale`):

- OPRA does **not** apply to the NJ Judiciary. Requests are governed by Court Rule 1:38 (same page).
- Criminal reports come from PROMIS/Gavel, which holds Superior Court criminal cases back to 1980.
- Bail reports come from CABS, “which contains all bail written for criminal cases.”
- Municipal ACS reports cover complaints issued and pending.

Official record layouts:

- PROMIS/Gavel criminal layouts: `https://www.njcourts.gov/sites/default/files/attorneys/ecourts/criminal-report-descripts-record-layout.pdf`
- CABS bail layouts: `https://www.njcourts.gov/sites/default/files/attorneys/ecourts/bailreports.pdf`
- Municipal ACS layouts: `https://www.njcourts.gov/sites/default/files/attorneys/ecourts/municipal-court-acs-reports.pdf`

Each of those PDFs states: “Electronic information is made available only in the form in which it is maintained or used by the Judiciary, pursuant to Court Rule 1:38. The Judiciary does not engage in custom programming for private interests.”

No official public criminal-case API was found. EAP is an inquiry subscription, not a bulk API.

### 4.4 Fields available vs missing

PROMIS/Gavel purchasable reports include some of: venue/county, case number, statute description, judge name (sentence / plea reports), jail-or-bail indicator. They do **not** publish a combined case-level extract with judge + charge + bail amount + arraignment date. Several reports include defendant name, address, and date of birth; those fields should not be loaded into a public dashboard.

CABS bail reports include bail number (county prefix), post date, amount, bail type, posted amount, forfeiture fields. They do **not** include judge name or charge. CBC0630 is a cumulative open-lien list, not a historical case file.

Municipal ACS reports include municipal court, complaint number, offense/issue dates, statute number, status. They do **not** include judge or bail amount.

Criminal Justice Reform statistics on the CJR page are aggregate reports, not case-level feeds (`https://www.njcourts.gov/public/concerns/criminal-justice-reform`).

### 4.5 Geography for maps

- County / venue: PROMIS/Gavel “Venue” is “County in which the court is located.”
- Municipality: ACS “Municipal Court” is the municipality or city.
- CABS bail numbers are prefixed by a three-character county code (example in the layout: `ATL1234`).

County maps are feasible if a future official extract includes venue. Neighborhood maps are not supported by the published layouts.

### 4.6 Access constraints

- Criminal and municipal search require registration (`criminal-public-access` and `municipal-public-access` pages).
- EAP: $4/minute, no download, no screen-scraping.
- 19 March 2024 notice: screen-scraping or bulk data transmission scripts violate Judiciary user agreements; from 25 March 2024, automated bots or scraping cause immediate revocation of access to all Judiciary systems (`https://www.njcourts.gov/sites/default/files/notices/2024/03/n240320b.pdf`).
- `https://www.njcourts.gov/robots.txt` disallows `/search`, `/user/login`, and related Drupal paths. `portal.njcourts.gov/robots.txt` returned login HTML in earlier research; do not treat that portal as an unauthenticated crawl target.
- Rule 1:38-13, as restated in Directive #03-11: court records are available only in the form maintained by the Judiciary; requests for programming, searching, or compilation in another form “will not be granted” (`https://www.njcourts.gov/sites/default/files/administrative-directives/2011/07/dir_03_11.pdf`).

### 4.7 Public-records request path

OPRA (N.J.S.A. 47:1A-1 et seq.) does not apply to the Judiciary (`data-reps-sale` page). Use:

1. Buy the existing PROMIS/Gavel, CABS, or ACS reports from the Superior Court Clerk’s Office.
2. Request copies of specific case records under Rule 1:38 via `https://www.njcourts.gov/courts/superior-court-clerks-office/copies-court-records`.
3. Ask the Clerk whether an existing report can be purchased that is closer to BailLens needs. Do not expect a custom compilation (Rule 1:38-13).

The GRC OPRA citizen guide is an executive-branch source and does not override Rule 1:38 for Judiciary records (`https://www.nj.gov/grc/` materials; Judiciary page above is controlling).

### 4.8 NJ feasibility for BailLens

Hardest of the three states. Official bulk reports exist, but they split the fields BailLens needs: PROMIS has judge/charge without bail amount; CABS has bail amounts without judge/charge; ACS has municipality/statute without judge/bail. After 2017, monetary bail is no longer the principal release mechanism. HTML search scraping is prohibited.

---

## 5. New York findings

### 5.1 Are criminal / bail / pretrial records public?

Yes, in two official forms:

1. Case-level public search for pending criminal cases in listed courts via WebCriminal (`https://www.nycourts.gov/help/criminal/criminal-records-basics`; eCourts hub `https://www.nycourts.gov/e-courts`).
2. De-identified statewide pretrial-release extracts published under Judiciary Law 216(5) / Executive Law 837-U (`https://www.nycourts.gov/legacypdfs/court-research/Pretrial-Release-Data/Pretrial%20Release%20Data%20documentation-%20for%20website.pdf`).

The documentation PDF quotes Judiciary Law 216(5): UCS and DCJS must collect and publish pretrial data every six months, aggregated by county, court, and judge, and “disaggregated in order to protect the identity of individual defendants.”

### 5.2 Official search portals

- eCourts: `https://www.nycourts.gov/e-courts`
- WebCriminal: `https://iapps.courts.state.ny.us/webcrim_attorney/AttorneyWelcome`
- CourtHelp: WebCriminal covers current criminal cases in NYC, Nassau, Suffolk, Ninth District county courts, Erie County Court, and Buffalo City Court; other courts may be added (`criminal-records-basics`).
- `https://iapps.courts.state.ny.us/robots.txt` is `User-agent: *` / `Disallow: /`. Do not crawl WebCriminal.

WebCriminal is a pending-case lookup, not a bulk historical bail feed.

### 5.3 Bulk downloads, open data, official APIs

This is the strongest official bulk source in the tri-state set.

UCS pretrial page: `https://www.nycourts.gov/division-technology-court-research/pretrial-release-data`

- State-paid court CSVs by arraignment year, 2020–2026, including city, district, and superior courts.
- Example files:
  - `https://www.nycourts.gov/legacypdfs/court-research/Pretrial-Release-Data/NYS%20for%20Web%202026.csv`
  - earlier years through `NYS for Web 2020.csv`
- Town and Village extract: `https://www.nycourts.gov/legacypdfs/court-research/Pretrial-Release-Data/TV%20for%20Web.csv` (arraignments beginning 1 July 2023; reduced fields).
- Dictionaries:
  - State-paid: `https://www.nycourts.gov/LegacyPDFS/court-research/Pretrial-Release-Data/PretrialReleaseDataDictionaryWeb.xlsx`
  - Town & Village: `https://www.nycourts.gov/LegacyPDFS/court-research/Pretrial-Release-Data/PretrialReleaseDataDictionaryT%26VWeb.xlsx`
- HTML dictionary currently served at `https://www.nycourts.gov/division-technology-court-research/pretrial-release-data-dictionary` matches the Town & Village field set, including the bail note “Only available for dockets arraigned after 11/19/2024.”
- DCJS mirror / description: `https://www.criminaljustice.ny.gov/pretrial-release` — extracts posted every January and July; coverage through 30 June 2026 as of that page.

On 2026-12-19 the 2026 state-paid CSV was downloaded through a normal browser session from the UCS page (74,006,528 bytes after download completed). Automated `curl`/library fetches of the same CSV URL received a Cloudflare challenge. Do not bypass that control. Download from the official page in a normal browser, or ask UCS/DCJS for the file.

`https://data.ny.gov` was unavailable on 2026-12-19 (“Site Currently Unavailable”). The first-party UCS/DCJS pages remain the source of record.

Universal Criminal Extract (UCE): `https://portal.nycourts.gov/UCE/`

- XML feed of docket activity.
- “Only available to select agencies which work directly with the court.”
- Files go by SFTP to approved organizations with a legal agreement (`https://portal.nycourts.gov/UCE/UCE-FAQ`).
- UCE portal terms prohibit automated devices, scripts, bots, spiders, crawlers, or scrapers (`https://portal.nycourts.gov/UCE/UCE-PortalTermsofUse`).

UCE is not a public BailLens feed unless UCS approves an application.

No official public REST API for case-level criminal/bail records was found.

### 5.4 Fields available vs missing

State-paid dictionary and the 2026 CSV header confirm these BailLens-relevant fields:

| BailLens need | NY field | Present? |
|---|---|---|
| Stable id | `Internal_Case_ID` / Internal ID | Yes; dictionary says it cannot identify a person |
| Court | `Court_Name`, `Court_ORI`, `Court_Type` | Yes |
| County | `County_Name` | Yes |
| Judge | `Judge_Name` (arraignment judge) | Yes |
| Charge | `Top_Charge_at_Arraign` and related law/section fields | Yes |
| Date | `First_Arraign_Date` | Yes, but month-level |
| Bail amount | `First_Bail_Set_Cash` and other first-bail-set amount fields | Yes, with limits |
| Case number | — | **Missing** |
| Defendant name | — | **Missing** (by design) |
| Full calendar day | — | **Missing** on the public extract |

Dictionary notes:

- State-paid Excel: `First Arraign Date` is `MM/YY` (`PretrialReleaseDataDictionaryWeb.xlsx`).
- Town & Village Excel: field type `MM-DD-YYYY`, description still says month and year only. Treat T&V dates as month-level until a file inspection shows otherwise.
- HTML dictionary: dollar bail amounts “Only available for dockets arraigned after 11/19/2024.”

2026 state-paid CSV inspection (headers and aggregates only):

- 175,520 rows; 131 columns.
- 62 counties; 170 courts; 832 judges.
- `Court_Type`: Local 154,801; Superior 20,719.
- `Region`: NYC 102,889; ONYC 72,631.
- `First_Arraign_Date` populated on every row; every value has day `1` and month in January–June 2026. That matches “most current complete six-month period” and month-level dates encoded as the first of the month.
- `First_Bail_Set_Cash` nonempty on 22,745 rows; `Release Decision at Arraign = Bail-set` on 22,065 rows.
- Release mix includes ROR, nonmonetary release, remand, disposed at arraign, and unknown. Many rows will have `bond = null`, which BailLens already supports.

Coverage limits from the documentation PDF:

- Only dockets whose top arraignment charge is a felony or misdemeanor.
- State-paid city and district courts from 1 January 2020.
- Superior courts complete only after each court’s `UCMSLiveDate`.
- Town and Village from 1 July 2023, with more unknown values.
- Each row is a de-identified defendant-docket. Co-defendants and multi-docket defendants cannot be linked except through `arr_cycle_id` when DCJS matches the arrest.
- Refresh every six months; prior rows are updated when cases dispose.

### 5.5 Geography for maps

- County: `County_Name` (62 counties in the 2026 file, including the five NYC counties).
- Court: `Court_Name`.
- Region: NYC vs outside NYC.
- District: judicial district.

County maps are directly supported. NYC borough maps can use the five county names (Bronx, Kings, New York, Queens, Richmond). Neighborhood maps are not in the extract.

### 5.6 Access constraints

- Public CSVs are posted for download on nycourts.gov. `https://www.nycourts.gov/robots.txt` does not disallow those `/legacypdfs/` paths.
- WebCriminal host robots.txt disallows the entire `iapps.courts.state.ny.us` site.
- UCE is restricted and anti-scrape.
- Extracts are de-identified. Do not try to re-identify defendants.
- Dollar bail amounts on the public extract start after 19 November 2024. Earlier years can support release-decision counts, not BailLens median-bail charts.

### 5.7 Public-records request path

FOIL does not cover court records. OCA FOIL page: court records are disclosed under Judiciary Law § 255, from the clerk who holds the file; requests must be for specific records (`https://www.nycourts.gov/about-us/freedom-information-law-foil`). FOIL can reach OCA administrative records via `foil@nycourts.gov`, and FOIL does not require the agency to create or compile records (Public Officers Law § 89(3), cited on that page).

For BailLens, the first request is unnecessary for 2020–present felony/misdemeanor arraignments: the CSV extracts already exist. A Judiciary Law 255 request is the path for a **specific** docket, not a statewide dump. A UCS bulk-data / outside-data-sharing application is the path if UCE or a richer extract is needed (`https://forms.nycourts.gov/Forms/External-Information-Sharing/Outside-Data-Sharing-Request`; UCE bulk application linked from the UCE FAQ).

### 5.8 NY feasibility for BailLens

Highest of the three states. Official, free, documented, case-level, includes judge, county, court, top charge, release decision, and (after 19 November 2024) bail amounts. Gaps: no case number, no defendant name, month-level dates, biannual refresh, town/village file is thinner, and pre-19 November 2024 rows lack dollar bail.

---

## 6. Pennsylvania findings

### 6.1 Are criminal / bail records public?

Yes. The UJS public portal provides docket sheets for Criminal Courts of Common Pleas, Magisterial District Courts, and Philadelphia Municipal Court (`https://ujsportal.pacourts.us/Home/CaseInformation`). Electronic case records are public except for listed exclusions in the Electronic Case Record Public Access Policy effective 1 January 2022 (`https://wwwsecure.pacourts.us/Storage/media/pdfs/20211119/145411-amendedecrpolicyeffective1.1.22.pdf`; policy index `https://www.pacourts.us/public-record-policies`).

AOPC’s public-records page says individual docket sheets are free on the UJS portal (`https://www.pacourts.us/public-records`).

Public Common Pleas and MDJ criminal docket sheets published by the UJS portal include case information such as judge assigned, county, township, file date, charges, and a bail-information block with bail type and amount set. Those docket sheets also contain defendant names and other identifiers; a BailLens ingest should drop defendant identifiers even if the public docket shows them.

### 6.2 Official search portals

- Case information: `https://ujsportal.pacourts.us/Home/CaseInformation`
- Case search: `https://ujsportal.pacourts.us/CaseSearch` (participant name, docket number, and related fields)
- Terms: `https://ujsportal.pacourts.us/Home/Terms` — UJS disclaims accuracy/completeness; recent entries may lag; limited-access cases are not publicly visible.
- `https://ujsportal.pacourts.us/robots.txt` returned 404 on 2026-12-19. Absence of robots.txt is not permission to scrape.

### 6.3 Bulk downloads, open data, official APIs

There is no free statewide case-level criminal/bail CSV.

Official bulk path:

- Policy §3.10: bulk distribution “shall be permitted” for data not excluded from public access, “to the extent that adequate resources and technical capabilities exist” (ECR policy PDF above).
- Forms index: `https://www.pacourts.us/public-records/public-records-forms`
- Recurring request form: `https://www.pacourts.us/Storage/media/pdfs/20210508/210129-file-266.pdf`
- Nonrecurring request form: `https://www.pacourts.us/Storage/media/pdfs/20210508/210128-file-265.pdf`
- Submit to AOPC IT Public Access Unit, PO Box 62307, Harrisburg; `ediin@pacourts.us`

Recurring criminal files and fees on the 2015/posted recurring form:

| System | File | Monthly | Historical (5 years) |
|---|---|---|---|
| CPCMS | CP Criminal Filings | $600 | $2,400 |
| CPCMS | Criminal Dispositions | $540 | $2,160 |
| CPCMS | Philadelphia MC Criminal Filings | $240 | $960 |
| MDJS | Criminal Filings | $480 | $1,920 |
| MDJS | Criminal Dispositions | $600 | $2,400 |

Nonrecurring requests are billed at $80/hour staff time, one-hour minimum, then 15-minute increments (nonrecurring form; fee notice `https://wwwsecure.pacourts.us/Storage/media/pdfs/20210508/210126-file-851.pdf`).

Public file layouts for those recurring criminal files were **not** found on pacourts.us during this research. Whether `CP Criminal Filings` includes judge and bail amount is an open question that AOPC must answer before purchase.

AOPC dashboards publish **aggregate** criminal caseload by crime type, statewide and county (`https://www.pacourts.us/news-and-statistics/research-and-statistics/dashboard-table-of-contents`). Those dashboards do not provide case-level judge or bail amounts.

No official public case-level criminal API was found. County DEX access is for county courts, not the public (AOPC IT service descriptions).

### 6.4 Fields available vs missing

| BailLens need | Public docket sheets | Recurring bulk files | Dashboards |
|---|---|---|---|
| Case number | Yes | Likely | No |
| Court / county | Yes | Likely | County aggregates |
| Judge | Yes | Unknown until layout is obtained | No |
| Charges | Yes | Likely | Crime-type aggregates |
| Bail / bond amount | Yes, on public criminal dockets | Unknown until layout is obtained | No |
| Dates | Yes | Likely | Annual |
| Defendant name | Yes | Likely | No |

Until AOPC provides a layout, treat bulk-file field coverage as unverified.

### 6.5 Geography for maps

- County: CPCMS dockets list County; MDJ dockets list County.
- Municipality: Township / borough on many dockets.
- Court: Common Pleas county court, Philadelphia Municipal Court, or Magisterial District Judge court number.

County maps are the right first geography. Philadelphia neighborhood maps would need a court or police-district field that the public materials reviewed here do not document as a bulk geography.

### 6.6 Access constraints

- Public docket search is free and does not require the secure login used for non-public docket content (`CaseInformation` page).
- Bulk data is request-and-pay, not a public download.
- ECR policy excludes SSNs, victim/witness data, street addresses, sealed information, and similar fields.
- Recipients must comply with later expungement or correction orders (nonrecurring form disclaimer).
- RTKL does not govern judicial case records. OOR: judicial agencies are covered by RTKL § 304 for financial records under Rule 509; “judicial records” are accessed under the UJS Public Access Policy (`https://www.openrecords.pa.gov` RTKL citizens’ guide; `https://www.pacourts.us/public-record-policies`).

### 6.7 Public-records request path

1. File the AOPC recurring or nonrecurring electronic-case-record request. Ask specifically for criminal filings/dispositions **including judge, county, charges, bail type, bail amount set, and bail action date**, and ask for the record layout before paying.
2. For a single case, use the free UJS docket sheet.
3. RTKL is the wrong statute for docket/bail case data. Use the ECR policy and AOPC forms.

### 6.8 PA feasibility for BailLens

Second. Public dockets contain the fields BailLens needs, and AOPC has an official paid bulk channel. The blockers are cost, unknown recurring-file layouts, expungement maintenance, and the fact that HTML docket scraping is the unofficial alternative. Do not scrape the UJS portal to avoid the bulk-request process.

---

## 7. Comparison table

| Topic | Massachusetts (current BailLens) | New Jersey | New York | Pennsylvania |
|---|---|---|---|---|
| Official case search | MassCourts; criminal remote search by case number | Criminal and municipal search; registration required | WebCriminal for listed pending courts | UJS Portal public docket search |
| Free official case-level bulk file | Not used by this repo; current data is a static cleaned extract | No | Yes: OCA-DCJS pretrial CSVs | No |
| Official paid / restricted bulk | Not documented in repo | PROMIS/Gavel, CABS, ACS reports for sale | UCE for approved agencies | AOPC recurring/nonrecurring files |
| Judge name | In current extract | In some PROMIS reports | In pretrial extract | On public dockets; bulk layout unverified |
| Bail / bond amount | In current extract (`bond`) | In CABS reports; not joined to judge/charge | Dollar amounts after 11/19/2024 | On public dockets; bulk layout unverified |
| Charge | In current extract | Statute description in some PROMIS/ACS reports | Top arraignment charge | On public dockets |
| County | Derived / `canonical_county` | Venue / county code | `County_Name` | County on dockets |
| Case number | In current extract | In PROMIS/ACS reports | Not in public pretrial extract | Docket number |
| Defendant name | In current extract | In many official reports | Omitted from public extract | On public dockets |
| Date precision | Day (`YYYY-MM-DD`) | Day on reports | Month on public extract | Day on dockets |
| Records statute | Trial Court public-access rules | Rule 1:38; OPRA does not apply | Judiciary Law 255; FOIL does not cover court records | ECR Public Access Policy; RTKL is for financial records |
| Scraping / bots | MassCourts uses CAPTCHA | Explicitly prohibited | iApps robots `Disallow: /`; UCE terms ban scrapers | No public bulk license to scrape dockets |
| Neighborhood maps | Boston BMC only | Not supported by published layouts | Not in extract | Not documented as bulk geography |
| Feasibility rank | Already loaded | 3 | 1 | 2 |

---

## 8. Recommended approach and Mongo schema

### 8.1 Principle

Feed BailLens from **official bulk extracts or official bulk-data deliveries**. Keep the product a public bail-accountability dashboard. Do not scrape court HTML portals.

Recommended order:

1. **New York first.** Download the official UCS pretrial CSVs in a normal browser, normalize, and upsert. This is the only tri-state source that already publishes judge + county + charge + (recent) bail amount in a documented file.
2. **Pennsylvania second.** Submit an AOPC bulk request for criminal filings/dispositions with judge and bail fields, after receiving the layout. Use dashboards only as aggregate QA, not as the case feed.
3. **New Jersey third.** Buy existing PROMIS/Gavel and CABS reports only if the Clerk confirms they can be used together. Expect an incomplete join, post-2017 scarcity of monetary bail, and no custom compilation. If the purchased reports cannot support judge-level bail medians, do not ship a NJ bail-median map.

### 8.2 What not to do

- Do not scrape NJ Criminal/Municipal search, EAP, NY WebCriminal, or PA UJS docket HTML.
- Do not bypass Cloudflare, CAPTCHA, login, or paywalls.
- Do not use Civera or other unofficial aggregators as the primary feed.
- Do not load defendant names, dates of birth, or addresses from NJ/PA source files into the public dashboard collection.
- Do not mix new-state rows into current MA analytics until queries filter on `state`.

If a state later has **no** official bulk path, say so and stop. For NJ and PA, official bulk or paid-report paths exist, so scraping is not the recommended path. Scraping those portals would violate published NJ bot rules and NY iApps/UCE terms, and would still be the wrong PA path because AOPC already sells bulk files.

### 8.3 Schema evolution that preserves current MA analytics

Keep existing MA field names so current aggregations continue to work. Add state-aware keys. Do not rename `bond`, `judge`, `crime_committed`, `file_date`, or `court_division`.

Proposed document (MA rows keep current values; new states fill the same analytics fields):

```javascript
{
  // existing MA analytics fields
  id: 12650277,                       // keep for MA; optional for new states
  record_id: "MA-12650277",           // required going forward
  state: "MA",                        // "MA" | "NY" | "PA" | "NJ"
  source_system: "ma_cleaned_extract",
  case_number: "...",                 // omit or null when the source withholds it
  court_department: "District Court",
  court_division: "BMC Roxbury",
  court_location: "...",
  case_type: "Criminal",
  case_status: "Closed",
  file_date: "2024-03-15",            // always YYYY-MM-DD
  date_precision: "day",              // "day" | "month"
  judge: "...",
  bond: 5000,                         // number or null
  cash: null,
  crime_committed: "...",
  canonical_county: "Suffolk",
  canonical_locality: "Roxbury",      // only when source supports it
  release_decision: null,             // NY: ROR / Bail-set / Remanded / ...
  bail_type: null,                    // cash / surety / unsecured / monetary / ...
  ingested_at: "2026-12-19T00:00:00Z",
  source_file: "NYS for Web 2026.csv",
  solana_hash: "...",
  solana_tx: "..."
}
```

Compatibility rules:

- Backfill existing MA docs with `state: "MA"`, `record_id: "MA-" + id`, `date_precision: "day"`, and `canonical_county` from the CSV (Mongo currently lacks those geography fields).
- Unique index on `record_id`. Keep the existing `id` index for MA.
- Add indexes on `state`, `state + file_date`, `state + judge`, `state + canonical_county`.
- Change `_record_id_value` to emit `record_id` when present, else `MA-{id}`.
- Change heatmap to group by `canonical_county` when present, with court-name maps as fallback.
- Add a `state` query parameter defaulting to `MA` so current UI stays Massachusetts until maps exist.
- Store NY `file_date` as the first of the arraignment month (`2026-01-01`) and set `date_precision: "month"`. Document that 30d/90d filters are coarse for NY.
- Map NY `bond` from the first available positive amount among `First_Bail_Set_Cash`, credit, insurance bond, and secured/unsecured/partially secured bond fields. Leave `bond` null when no dollar amount was published.
- Map NY `crime_committed` from `Top_Charge_at_Arraign`. Extend `crime_categories.py` with NY charge-category values (`Arraign Charge Category`) rather than Massachusetts chapter cites.
- Map NY `judge` from `Judge_Name`, `court_division` from `Court_Name`, `canonical_county` from `County_Name`.
- Use `record_id = "NY-" + Internal_Case_ID`. Do not invent a public docket number.

CSV fallback:

- Keep `backend/query_result_cleaned.csv` as the MA offline fallback.
- After NY ingest, write a cleaned fallback such as `backend/data/ny_pretrial_cleaned.csv` with the normalized analytics columns only (no demographics required for the dashboard).
- Point CSV fallback at the selected state’s cleaned file. Do not overwrite the MA CSV.

### 8.4 Geography mapping

| State | First map | Later map | Do not invent |
|---|---|---|---|
| MA | 14 counties | 8 BMC neighborhoods already in code | Extra Boston neighborhoods that the API does not return |
| NY | 62 counties | NYC five counties as a city view | Neighborhoods |
| PA | 67 counties | Philadelphia vs rest of state | Neighborhoods |
| NJ | 21 counties | Municipality, if ACS or a later extract supports it | Neighborhoods |

Heatmap API should become `{ state, regions: [{ name, medianBail }] }` or keep `massachusetts`/`boston` only for the MA view. New state maps need new SVG or GeoJSON; the current MA SVG cannot draw NY or PA counties.

### 8.5 Ingest pipeline

Implement later as an offline job, not as a portal crawler:

1. **Extract.** Download official files (NY CSV from the UCS page; PA files from AOPC after approval; NJ reports from the Clerk). Record source URL, download date, and file hash.
2. **Normalize.** Map source columns onto the schema in §8.3. Convert dates to `YYYY-MM-DD`. Parse money to numbers. Drop defendant identifiers.
3. **Validate.** Require `record_id`, `state`, `file_date`, `court` or county. Count null `bond`, null `judge`, unknown county. Reject rows that cannot be placed on a county map. For NY, require arraignment month in the file’s stated window.
4. **Upsert Mongo.** `update_one({ record_id }, { $set: normalized }, upsert=True)` into `bailinfo.cases`. Do not insert NY rows with integer `id` values that collide with MA ids.
5. **Refresh.** NY republishes every six months and updates prior rows; upsert the full year files again. PA recurring files, if purchased, replace or upsert on docket number and must honor later expungements.
6. **Fallback.** Write the cleaned per-state CSV after a successful validate step.
7. **QA.** Compare Mongo counts and county medians to the official NY dashboards / PA caseload dashboards where the metrics overlap. Do not expect NY ROR-heavy medians to look like MA cash-bail medians.

Solana certification can wait until `record_id` is state-prefixed. Current `MA-` PDAs must keep working.

### 8.6 Fields BailLens needs that a state may not publish

| Field | NY public extract | PA public docket | PA recurring bulk | NJ official reports |
|---|---|---|---|---|
| Bail / bond amount | Only after 11/19/2024 | Yes | Unverified | CABS amount, not joined to judge |
| Judge name | Yes | Yes | Unverified | Some PROMIS reports; not on CABS |
| Day-level date | No (month) | Yes | Likely | Yes on reports |
| Case number | No | Yes | Likely | Yes |
| Charge | Yes | Yes | Likely | Yes on some reports |
| County | Yes | Yes | Likely | Yes |

NY can power judge and county **release** dashboards immediately, and judge/county **bail-amount** dashboards for arraignments after 19 November 2024. PA can power the full BailLens field set only after AOPC confirms the bulk layout or delivers a custom nonrecurring extract. NJ cannot power the current BailLens median-bail product from the published report layouts alone.

### 8.7 Feasibility ranking

1. **New York** — official free case-level extract; missing case numbers and day-level dates; bail dollars only after 19 November 2024.
2. **Pennsylvania** — official public dockets have the fields; official paid bulk path exists; layouts and fees must be confirmed; scraping is not recommended.
3. **New Jersey** — public records exist, but official bulk products split the needed fields, monetary bail is no longer the principal system, and automation against Judiciary systems is prohibited.

---

## 9. Risks, legal / ToS notes, and blockers

### 9.1 Legal and terms

- **New Jersey.** Rule 1:38 governs Judiciary records. OPRA does not apply. EAP and Judiciary user agreements prohibit screen-scraping. The March 2024 notice revokes access for bots or scraping. Rule 1:38-13 refuses custom compilations. Purchased reports include defendant identifiers; republishing those identifiers on a public dashboard is a product and privacy risk even when the source report is public.
- **New York.** Public pretrial CSVs are the intended research feed. WebCriminal is on a host whose robots.txt disallows all paths. UCE is restricted to approved organizations and its terms ban scrapers. FOIL does not compel production of court records. The public extract is de-identified by statute; do not re-identify.
- **Pennsylvania.** Case records follow the ECR Public Access Policy, not RTKL. Bulk requests can be granted when resources allow. Recipients must apply later expungements. UJS terms disclaim accuracy. Public dockets contain defendant names; ingest should drop them.
- **Massachusetts (current).** The repo dataset includes defendant names. README says records are public court data (`README.md` lines 339–341). MassCourts remote criminal search is case-number only and CAPTCHA-gated. This research did not re-extract MA records from MassCourts.

This note is not legal advice. Before publishing new-state judge-level bail figures, have counsel review the source license, republication, and expungement duties.

### 9.2 Product risks

- Mixing states without a `state` filter will corrupt MA medians.
- NY month-level dates will make 30-day filters misleading.
- NY and NJ pretrial systems produce many null bail amounts. Current charts already skip null bonds, but “total cases” definitions differ between Mongo and CSV (`aggregations.py` `get_summary` counts all matched docs; `get_summary_from_csv` counts rows with numeric bonds).
- NJ after 2017 is a poor fit for a cash-bail median map.
- PA and NJ source files may include PII that MA already stores; expansion is a chance to stop publishing defendant names.

### 9.3 Open questions / blockers

1. Will UCS confirm that the public pretrial CSVs may be reused in a public dashboard, including judge names?
2. Can NY `First_Arraign_Date` ever be published as a full day, or must BailLens stay month-level?
3. Does AOPC `CPCMS CP Criminal Filings` include judge and bail amount? Request the layout before paying.
4. Will AOPC fulfill a nonrecurring extract limited to BailLens fields, excluding defendant identifiers?
5. Will the NJ Superior Court Clerk sell PROMIS and CABS reports that can be joined on a stable key? The published layouts do not show a shared case key between CABS bail number and PROMIS case number.
6. Should BailLens continue storing MA defendant names?
7. Who operates the six-month NY refresh and the PA expungement updates?
8. `data.ny.gov` was down on 2026-12-19; re-check whether a copy of the UCS extract is also posted there. The UCS page remains authoritative.

---

## 10. Source list

### Repository

- `README.md` lines 48–55, 98–108, 117, 150–162, 201, 248–276, 339–348
- `docs/optimization-research.md` lines 1–62
- `backend/query_result_cleaned.csv` line 1 (header only)
- `backend/app/db.py` lines 12–34
- `backend/app/main.py` lines 24–41
- `backend/app/routes/analytics.py` lines 32–84, 176–218
- `backend/app/services/aggregations.py` lines 28–33, 449–545
- `backend/app/services/csv_heatmap.py` lines 13–100, 129–157, 359–420
- `backend/app/services/crime_categories.py` lines 21–29
- `backend/app/services/bias.py` lines 16–20
- `backend/app/services/outliers.py` lines 16–25
- `backend/app/routes/blockchain.py` lines 17–21
- `frontend/src/app/App.tsx` lines 33, 104–128
- `frontend/src/app/components/BailHeatmap.tsx` lines 481–534
- `frontend/src/app/components/MassachusettsMapInteractive.tsx` lines 13–28
- `frontend/src/app/components/MetricsBar.tsx` lines 34–38
- `frontend/src/app/components/SolanaAuditFeed.tsx` line 225
- `frontend/src/app/i18n.ts` lines 16, 69–71
- `blockchain/syncToSolana.js` lines 11–30, 59
- `blockchain/server.js` lines 399–453, 497
- `blockchain/mongo.js` lines 6–17

### Massachusetts official

- MassCourts: `https://www.masscourts.org`
- How to search court dockets: `https://www.mass.gov/info-details/how-to-search-court-dockets`
- Types of cases available online: `https://www.mass.gov/info-details/types-of-cases-available-to-the-public-online`
- Rule 5 remote access: `https://www.mass.gov/trial-court-rules/uniform-rules-on-public-access-to-court-records-rule-5-remote-access-to-electronic-court-records`

### New Jersey official

- Find a Case: `https://www.njcourts.gov/public/find-a-case`
- Criminal Public Access: `https://www.njcourts.gov/public/find-a-case/criminal-public-access`
- Municipal Public Access: `https://www.njcourts.gov/public/find-a-case/municipal-public-access`
- Data reports for sale: `https://www.njcourts.gov/courts/superior-court-clerks-office/data-reps-sale`
- Electronic Access Program: `https://www.njcourts.gov/courts/superior-court-clerks-office/electronic-access`
- Copies of court records: `https://www.njcourts.gov/courts/superior-court-clerks-office/copies-court-records`
- Criminal Justice Reform: `https://www.njcourts.gov/public/concerns/criminal-justice-reform`
- PROMIS/Gavel layouts: `https://www.njcourts.gov/sites/default/files/attorneys/ecourts/criminal-report-descripts-record-layout.pdf`
- CABS bail layouts: `https://www.njcourts.gov/sites/default/files/attorneys/ecourts/bailreports.pdf`
- Municipal ACS layouts: `https://www.njcourts.gov/sites/default/files/attorneys/ecourts/municipal-court-acs-reports.pdf`
- Bot/scraping notice: `https://www.njcourts.gov/sites/default/files/notices/2024/03/n240320b.pdf`
- Directive #03-11 / Rule 1:38-13: `https://www.njcourts.gov/sites/default/files/administrative-directives/2011/07/dir_03_11.pdf`
- robots.txt: `https://www.njcourts.gov/robots.txt`

### New York official

- eCourts: `https://www.nycourts.gov/e-courts`
- Criminal records basics: `https://www.nycourts.gov/help/criminal/criminal-records-basics`
- Criminal data and reports: `https://www.nycourts.gov/division-technology-court-research/criminal-data-and-reports`
- Pretrial release data: `https://www.nycourts.gov/division-technology-court-research/pretrial-release-data`
- Pretrial dictionary (HTML, currently T&V field set): `https://www.nycourts.gov/division-technology-court-research/pretrial-release-data-dictionary`
- State-paid dictionary Excel: `https://www.nycourts.gov/LegacyPDFS/court-research/Pretrial-Release-Data/PretrialReleaseDataDictionaryWeb.xlsx`
- Town & Village dictionary Excel: `https://www.nycourts.gov/LegacyPDFS/court-research/Pretrial-Release-Data/PretrialReleaseDataDictionaryT%26VWeb.xlsx`
- Pretrial documentation PDF: `https://www.nycourts.gov/legacypdfs/court-research/Pretrial-Release-Data/Pretrial%20Release%20Data%20documentation-%20for%20website.pdf`
- 2026 state-paid CSV: `https://www.nycourts.gov/legacypdfs/court-research/Pretrial-Release-Data/NYS%20for%20Web%202026.csv`
- Town & Village CSV: `https://www.nycourts.gov/legacypdfs/court-research/Pretrial-Release-Data/TV%20for%20Web.csv`
- DCJS pretrial page: `https://www.criminaljustice.ny.gov/pretrial-release`
- FOIL / court records: `https://www.nycourts.gov/about-us/freedom-information-law-foil`
- UCE portal: `https://portal.nycourts.gov/UCE/`
- UCE FAQ: `https://portal.nycourts.gov/UCE/UCE-FAQ`
- UCE terms: `https://portal.nycourts.gov/UCE/UCE-PortalTermsofUse`
- Outside data sharing request: `https://forms.nycourts.gov/Forms/External-Information-Sharing/Outside-Data-Sharing-Request`
- WebCriminal robots.txt: `https://iapps.courts.state.ny.us/robots.txt`
- nycourts.gov robots.txt: `https://www.nycourts.gov/robots.txt`

### Pennsylvania official

- Public records: `https://www.pacourts.us/public-records`
- Public record policies: `https://www.pacourts.us/public-record-policies`
- Public records forms: `https://www.pacourts.us/public-records/public-records-forms`
- ECR Public Access Policy (effective 1/1/2022): `https://wwwsecure.pacourts.us/Storage/media/pdfs/20211119/145411-amendedecrpolicyeffective1.1.22.pdf`
- Recurring request form: `https://www.pacourts.us/Storage/media/pdfs/20210508/210129-file-266.pdf`
- Nonrecurring request form: `https://www.pacourts.us/Storage/media/pdfs/20210508/210128-file-265.pdf`
- Fee notice: `https://wwwsecure.pacourts.us/Storage/media/pdfs/20210508/210126-file-851.pdf`
- UJS case information: `https://ujsportal.pacourts.us/Home/CaseInformation`
- UJS case search: `https://ujsportal.pacourts.us/CaseSearch`
- UJS terms: `https://ujsportal.pacourts.us/Home/Terms`
- Data dashboards: `https://www.pacourts.us/news-and-statistics/research-and-statistics/dashboard-table-of-contents`
- Caseload statistics: `https://www.pacourts.us/news-and-statistics/research-and-statistics/caseload-statistics`
- OOR RTKL materials (judicial-record distinction): `https://www.openrecords.pa.gov`

### Unofficial / not recommended as a feed

- Civera: `https://www.civera.com` (cited by `README.md` as the MA source; no client exists in this repo)
