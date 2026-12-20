# National court-record search algorithm

Sketch date: 2026-12-19. This algorithm is a separate, new system. It sources open court records from across the United States, stores them in one index, and lists them. It works like a search engine. A user can query by state, crime, county, court, date, judge, case type, or other published fields.

BailLens is one client of this system. BailLens already exists as a bail-accountability dashboard. It can query the algorithm for bail-related records. The algorithm itself is the collector and search engine.

This document is a sketch. It describes lawful sourcing, indexing, and listing. It is not a scraper design and not a substitute for each judiciary’s access rules.

## Core idea

Collect official public court records. Normalize each record into one searchable document. Index those documents. Return a ranked list for any allowed query.

A missing statewide CSV is a routing result. The algorithm then tries the next lawful path: public API, official sample, case lookup, records request, or purchased extract. If every open path is closed, it logs the refusal and reports the floor for that court.

Design rule: acquire only through an official open path. Index once. List what the query asks for. Keep the original artifact and the refusal log.

## What a search result is

Each listed row is one court case, or one published event when the source only provides events.

A result shows the fields the source actually published, for example:

- state
- county
- court
- case number
- case type
- crime or charge
- filing date
- judge
- status
- bail or other published amounts
- source link

The list is filterable. Typical queries:

- all records in New York
- burglary cases in Pennsylvania
- criminal cases in Essex County, New Jersey, filed in 2025
- cases before a named judge
- records that include a bail amount

## Pipeline

The pipeline has ten stages.

```
0 Source inventory
  -> 1 Access classifier
  -> 2 Policy gate
  -> 3 Acquire
  -> 4 Preserve
  -> 5 Understand
  -> 6 Normalize
  -> 7 Index
  -> 8 Search and list
  -> 9 Refresh and audit
```

### Stage 0. Source inventory

- **Decides.** Which official sources exist for each state, county, and court.
- **Inputs.** National court directory, judiciary websites, bulk-file pages, public APIs, clerk report catalogs.
- **Outputs.** A ranked source list per court.

### Stage 1. Access classifier

- **Decides.** The lawful open path: bulk file, public API, sample report, lookup, records request, paid extract, or stop.
- **Inputs.** Source inventory, terms, robots, registration rules, sealing rules.
- **Outputs.** One chosen path and a written reason.

### Stage 2. Policy gate

- **Decides.** Whether the chosen path is currently allowed.
- **Inputs.** Terms of use, rate limits, CAPTCHA, login walls, bot notices, sealing.
- **Outputs.** Proceed, wait, request, buy, or refuse. A refusal is a logged result.

### Stage 3. Acquire

- **Decides.** How to obtain the official artifact without changing its form.
- **Inputs.** Approved path, credentials only if the user already has lawful access.
- **Outputs.** Raw file, API payload, purchased report, or records-request packet.

Human browser download is allowed when a public file is meant for people. Automation stays inside the published terms.

### Stage 4. Preserve

- **Decides.** What must be kept so a later reader can retrace a listed row.
- **Inputs.** Raw artifact, URL, retrieval time, license, hash.
- **Outputs.** Immutable source vault entry.

### Stage 5. Understand

- **Decides.** How to read the artifact: structured parser first, OCR next, LLM last.
- **Inputs.** Vault entry and a document-type classifier.
- **Outputs.** Candidate fields, each tied to a page, column, or JSON path.

### Stage 6. Normalize

- **Decides.** How source fields map onto one searchable record.
- **Inputs.** Candidate fields, statute taxonomy, county gazetteer, court directory.
- **Outputs.** Canonical search documents with missingness marked, never invented.

### Stage 7. Index

- **Decides.** Which fields are searchable, filterable, and sortable.
- **Inputs.** Canonical documents.
- **Outputs.** A search index with facets for state, county, court, crime, case type, judge, date, and status.

### Stage 8. Search and list

- **Decides.** Which records match the query, and in what order.
- **Inputs.** Query text plus filters.
- **Outputs.** A paged list of matching records, with source links and coverage notes.

### Stage 9. Refresh and audit

- **Decides.** Whether the index still matches the official sources.
- **Inputs.** New artifacts, hashes, sealing notices, expungement notices.
- **Outputs.** Updated index rows, removed sealed rows, and a provenance packet for any listed record.

## Access classifier

The algorithm chooses a path before it fetches anything. A missing bulk file is a routing result. Paths are tried in this order.

| Order | Path | Example | When to use it |
|---|---|---|---|
| 1 | Official bulk extract | NY UCS pretrial CSVs | Use first when a state already publishes case-level files. |
| 2 | Public case API | PA UJS docket JSON | Use when the court publishes machine-readable dockets under its terms. |
| 3 | Public sample or clerk report | NJ sample PDFs | Use free official samples; buy the full report when the sample is only a proof of existence. |
| 4 | Public docket lookup | MassCourts by case number | Use one record at a time, with CAPTCHA and terms respected. |
| 5 | Records request | Rule 1:38, Judiciary Law 255, PA ECR policy | Use when the request is specific and no bulk path exists. |
| 6 | Paid official report | NJ PROMIS / CABS, PA AOPC files | Use when the judiciary sells the existing extract. |
| 7 | Stop and prove the floor | Login wall, bot ban, CAPTCHA, sealed file | Log the refusal. Do not scrape, register a bot, or defeat access controls. |

## Search document

One index, many queries.

| Field group | Searchable fields |
|---|---|
| Identity | `record_id`, case number, case title |
| Place | state, county, court, municipality |
| Time | file date, hearing date, disposition date |
| Kind | case type, case family, status |
| Crime | charge text, statute, grade, normalized offense category |
| People | judge as published; party names only when the public source includes them and the listing rules allow them |
| Money | bail, fine, fee, restitution, when published |
| Source | URL, hash, retrieval time, access path, coverage note |

Crime search uses both the original charge text and a normalized category, so “burglary” can match state-specific statute language.

## Query model

A query is text plus filters.

| Query part | Example |
|---|---|
| Text | `burglary`, a case number, a judge name |
| State | `NY`, `PA`, `NJ`, `MA` |
| County | `Philadelphia`, `Essex` |
| Court | a named trial or appellate court |
| Case type | criminal, civil, family, traffic, eviction |
| Crime | burglary, assault, theft |
| Date range | filed after 2024-01-01 |
| Has field | has bail amount, has judge |

Results are a list. Facets on the side show counts by state, county, crime, and year so a user can narrow the list.

Empty results distinguish three cases:

- the index has no matching public record
- the court has not been collected yet
- the open path for that court is closed, with the refusal logged

## Where LLMs help

Models sit inside Understand, Normalize, and Search. They propose. The vault and a human or deterministic check dispose.

| Use | Job |
|---|---|
| Allowed | Classify a PDF as docket, calendar, bail sheet, judgment, or opinion |
| Allowed | Extract candidate fields into a strict schema, with a citation for each field |
| Allowed | Map messy charge text onto a crime taxonomy and mark uncertain matches |
| Allowed | Turn a plain-language query into filters, then show those filters to the user |
| Allowed | Flag possible sealed, juvenile, victim, or medical identifiers |
| Allowed | Suggest the next official source when a required field is missing |
| Forbidden | Invent a docket, bail amount, judge, statute, or citation |
| Forbidden | Bypass login, CAPTCHA, robots, rate limits, or a bot prohibition |
| Forbidden | Re-identify a de-identified public extract |
| Forbidden | Treat a model answer as a source of record |

A practical model stack:

1. A small classifier routes each artifact.
2. A schema-constrained extractor returns `field`, `value`, `citation`, and `confidence`.
3. A critic model or rules engine checks the citation against the vault.
4. A query parser turns “burglary cases in Philly last year” into state, county, crime, and date filters.
5. A human reviews conflicts, sealing flags, and any field that will appear in a public list.

## State adapter contract

Every state implements the same adapter: discover sources, classify access, fetch, hash, parse, emit search documents, and report the floor if the open path yields nothing.

```
discover()
classify_access()
policy_gate()
fetch()
preserve()
parse()
normalize()
prove_floor()
```

| State | What the open path currently looks like | Adapter consequence |
|---|---|---|
| MA | Official remote criminal search is by case number; a cleaned extract already exists for BailLens | Treat the official court path as the source of record; add provenance when records are collected live |
| NY | Official UCS pretrial CSVs with judge, county, charge, and later bail amounts | Browser download of the official file; drop demographics before any public list |
| NJ | Public records exist; criminal search requires registration; bots are prohibited; reports are sold | Free samples prove the floor is above zero; a fuller statewide list needs purchased reports or specific requests |
| PA | Public docket sheets list judge, county, charges, and bail; AOPC also sells bulk files | Public JSON by docket is an official path; bulk request is the durable statewide path |
| Other states | Each judiciary publishes its own access rules, portals, and bulk products | Write a new adapter; reuse the same search document and index |

## Optimal sequence

1. Inventory official sources for each state and court.
2. Classify access and run the policy gate.
3. Acquire the highest-quality official artifact that the gate allows.
4. Hash and vault the artifact.
5. Parse structured data first. Use OCR and LLMs only on leftovers.
6. Normalize into search documents.
7. Index the documents with state, crime, county, court, date, and judge facets.
8. Serve list queries against that index.
9. Refresh on the publisher’s cadence, drop sealed or expunged rows, and keep the audit packet.

## Failure modes and floor proofs

| Condition | Required response |
|---|---|
| No bulk file | Route to API, sample, lookup, request, or purchase. Record that bulk is absent. |
| Portal requires login | Stop automation. A human with lawful access may look up a specific case. |
| Bot or scraping ban | Stop. Buy the official report or file a records request. |
| Rate limit or 429 | Back off, persist progress, and resume later. Do not raise concurrency to force the source. |
| CAPTCHA or Cloudflare challenge | Use a normal browser session for a human download, or ask the court for the file. |
| Fields split across reports | Join only on documented keys. If the join cannot be made, list the fields that exist and mark the gap. |
| Sealed, juvenile, or expunged | Drop from the public list. Keep only a non-identifying refusal count. |
| LLM extraction conflict | Send to human review. Index the field only after a source citation survives review. |
| Open path yields zero records | Prove the floor with the refusal log, source URLs, and dates. Floor zero is a valid result. |

## Coverage and listing rules

The search engine lists public records. Coverage will be uneven because states publish differently. The list therefore carries a coverage note: collected, partial, sample-only, or closed.

Public lists minimize identifiers. Defendant names, dates of birth, and addresses stay out of a public listing unless a later product decision and the source rules both allow them.

Each listed row keeps a source link and hash so a user can open the official record.

## Refresh and change detection

Bulk files refresh on the publisher’s cadence. APIs refresh on a polite schedule. Purchased reports refresh when a new edition is bought. Each refresh writes a new vault hash and a diff against the previous index.

Expungement and sealing are first-class events. A record that disappears from the official source leaves the public list.

## Existing search engines

Nationwide court-record search already exists in commercial and nonprofit forms. judyrecords describes itself as a nationwide search engine over hundreds of millions of U.S. court cases. UniCourt and Trellis sell multi-state docket search for legal users. CourtListener is the largest open federal docket archive and is expanding state appellate coverage.

This sketch is an open, provenance-first version of that product shape: source official records, normalize them, and list them by state, crime, and the other published fields.

## How BailLens uses this algorithm

BailLens is a separate product. It does not collect the national index. It queries the algorithm.

A BailLens query can ask for records with judge, charge, bail, county, and date. The algorithm returns the matching list and the source links. BailLens then draws its maps, medians, and judge views from that list.

The same algorithm can serve other clients with other queries: eviction cases in one state, traffic cases in one county, or every public criminal record that includes a named charge.

## What the current state work already taught the design

New York can feed the index from official CSVs. Pennsylvania can feed it from public docket JSON. New Jersey can feed sample reports and purchased extracts, while registered search stays closed to bots. The search engine treats those as different adapters sharing one index.
