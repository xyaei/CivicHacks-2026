# BailLens

> **Immutable bail record accountability on Solana — built for Massachusetts, designed for everywhere.**

Judges can set very different bail for the same charge, and there is no standard public view of those patterns or any public way to check that a court record has not been changed. BailLens is a prototype that analyzes Massachusetts bail data, shows how bail compares across courts, judges and charges, and certifies records on Solana so any later change to a certified record can be detected.

> **Status:** hackathon prototype (CivicHacks 2026). Runs on Solana **devnet**. Not all records are certified yet, and the smart contract has not been audited.

---

## Table of Contents

- [The Problem](#the-problem)
- [What BailLens Does](#what-baillens-does)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Data](#data)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Project Structure](#project-structure)
- [Solana Integration](#solana-integration)
- [AI & Voice](#ai--voice)
- [Ethics & Limitations](#ethics--limitations)
- [Future Work](#future-work)
- [Team](#team)

---

## The Problem

Pretrial detention in Massachusetts falls hardest on low-income defendants who cannot afford bail — people who lose jobs, housing, and child custody before a single charge is proven.

Three structural failures make this worse:

**No feedback loop for judges.** There is no standardized system that shows judges how their bail decisions compare to peers for similar charges in the same jurisdiction. Without that data, patterns of disparity are invisible even to the judges creating them.

**No tamper detection for court records.** Records exist in systems with no public integrity mechanism. Alterations can go unnoticed and unprovable.

**No accessible rights information.** Defendants and families have no fast, plain-language way to understand pretrial bail rights when they need them most.

BailLens addresses all three.

---

## What BailLens Does

BailLens loads Massachusetts court records, computes bail statistics, and writes a SHA-256 hash of each record to Solana. If a certified record is later changed, recomputing its hash no longer matches the on-chain value, and the site shows it as a mismatch.

A proof shows that a record has not changed since it was certified. It cannot show that the original court record was correct.

What it has today:

1. A **public dashboard** with bail patterns by county, Boston court area, judge and charge category
2. A **judge comparison** view (public) and a **judge dashboard** view
3. A **Solana audit feed** that checks recent records against their on-chain proofs
4. An **AI assistant with voice** that answers questions from computed statistics
5. **AI briefs** that explain one judge and charge comparison in plain language

---

## Features

### Public Dashboard
- Median bond by county and by Boston Municipal Court division (grouped by the court that heard the case, not where people live)
- Grid of median bond by location and charge category, with the case count in every cell
- Bond distribution chart, overall and by charge category
- Key numbers: total cases, cases with a recorded bond, median and mean bond, median cash bail, most common charge
- Every number says where it came from (live database or CSV snapshot) and the date the data runs through

### Statistical rules
- Cases without a recorded bond are left out of bond figures, never counted as $0
- An area or cell needs at least 10 cases to show a median (`MIN_CASES_FOR_MEDIAN`)
- A judge is compared on a charge only with at least 10 of their own cases and 10 from other judges (`MIN_CASES_FOR_COMPARISON`)
- Flagged comparisons are "patterns worth a closer look", not findings of bias

### Solana Audit Feed
- Shows recently certified records with a live status: verified, not yet certified, hash mismatch, or unknown signer
- Explorer links point to the real certification transaction
- Anyone can verify a record by its ID (for example `MA-12650277` or `NY-<case id>`)
- A background worker certifies new and changed records in batches (`blockchain/server.js`)

### Judge Dashboard
- Compares one judge's median bond per charge with other judges, with case counts
- Note: there is no real login yet. The judge view is opened by choosing a name, so treat it as public.

### Experimental (off by default, devnet only)
- Community bail fund smart contract (contribute and disburse)
- Credential NFTs (Metaplex)
- Extra on-chain logs: case events, bail outcomes, defender caseload, misconduct reports

### AI Assistant with Voice
- Gemini answers questions using only statistics computed from the data; ElevenLabs reads answers aloud
- Does not give legal advice and does not call any judge biased
- Rate limited per IP

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | React, Vite, Tailwind, Recharts, Motion |
| **API** | Python, FastAPI, pandas, pymongo |
| **Certification worker** | Node.js, Express, Anchor client, Mongoose |
| **Blockchain** | Solana (devnet), Anchor program `baillens` |
| **Database** | MongoDB Atlas |
| **AI / Voice** | Google Gemini, ElevenLabs |
| **Data source** | Civera (MA court records) |

---

## Architecture

```
MongoDB "cases"  ──change stream + catch-up──▶  blockchain/ worker
      │                                          │  canonical hash (v1)
      │                                          ▼
      │                                   Solana program "baillens"
      │                                   (one audit entry per record)
      ▼
FastAPI backend  ──read-only proxy──▶  worker /verify, /tx
      │   (falls back to backend/query_result_cleaned.csv if MongoDB is down)
      ▼
React frontend
```

The same hash recipe exists in `blockchain/lib/recordHash.js` and `backend/app/record_hash.py`. Tests check that both give identical results.

---

## Data

**Sources:**

| State | Source | Status |
|---|---|---|
| MA | 5,871 Massachusetts court records from [Civera](https://www.civera.com) | Loaded |
| NY | NY Unified Court System pretrial release data (official, de-identified CSVs), `backend/pipeline/collect_ny.py` | Ready to load |
| PA | Unified Judicial System. The public portal has no documented API, so the collector is off until AOPC approves a data request ([Requests for court data](https://www.pacourts.us/page/1624)) | Waiting on permission |
| NJ | Not included. The only files found were sample reports, and the courts site bans automated access | Excluded |

Every record has a `record_id` that starts with its state (`MA-12650277`, `NY-…`, `PA-…`), so IDs from different states can never collide and nothing is renumbered when data is reloaded.

**Fields available:**
- Judge name
- Bail amount
- Charge type
- Court location / district
- Date

Defendant names are not stored. They were removed from the CSV, and the ingestion pipeline drops them from any new data.

**What the data does not include:** Race and ethnicity data was not present in the available records. This is a named limitation — see [Ethics & Limitations](#ethics--limitations). Geographic and judge-level analysis surfaces meaningful disparity patterns, but cannot be used to make direct claims about racial bias in individual decisions.

**Derived metrics computed from raw data:**
- Median and mean bail by district, judge, county, and charge type
- Bail distribution across Boston neighborhoods and statewide
- Time-release trends
- Highest-frequency offense types by jurisdiction

---

## Getting Started

### Prerequisites
- Node.js 20+, Python 3.10+
- Solana CLI and Anchor (only to build or deploy the program)
- A MongoDB connection string, a Gemini API key, and optionally an ElevenLabs key

### Run it

```bash
# 1. API (falls back to the CSV snapshot if MONGODB_URI is not set)
cd backend
cp .env.example .env        # fill it in
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# 2. Frontend (proxies /api to localhost:8000)
cd frontend
npm install
npm run dev

# 3. Certification worker (optional)
cd blockchain
cp .env.example .env        # fill it in, including BLOCKCHAIN_API_KEY
npm install
anchor build                # creates target/idl/baillens.json
npm start                   # serves /verify and /tx, watches MongoDB
npm run sync                # one-off: certify everything still pending
npm run check               # status counts plus an on-chain spot check
npm run test:unit           # hash and sync tests (no network needed)

# 4. Data ingestion (see backend/ingest/README.md)
cd backend
python -m ingest run civera_csv --dry-run   # check new exports in ingest_data/inbox
python -m ingest run civera_csv             # load them; the worker then certifies them
python pipeline/collect_ny.py               # download the official NY pretrial extract
python pipeline/load_mongo.py --dry-run     # tag MA rows, validate NY rows, change nothing
python pipeline/load_mongo.py --states NY   # load NY through the same pipeline
```

---

## Judge accounts

Judges sign up with a court email address, confirm it from an email link, and wait for the
BailLens team to approve them (a court address alone does not prove who someone is). Every
sign-in needs the password and a code from an authenticator app; backup codes cover a lost phone.

- A court address only works for its own state's judges (`JUDGE_STATE_DOMAINS`), and plain
  addresses only: no `+tag` aliases, quotes or look-alike letters.
- One approved account per judge. A sign-up for a judge who already has one is refused.
- If the address does not contain the judge's last name (a clerk's address, say), the account is
  flagged, and approving it needs `--checked`: confirm in the court's own staff directory or by
  phone that the address belongs to the judge first.
- The password and name chosen at sign-up are saved only when the email link is opened, so
  someone who signs up first with another person's address cannot plant their own password.
- The email names the judge the account is for, so the inbox owner can spot a wrong request.

- Passwords: at least 12 characters, strength checked, refused if they appear in known breaches
  (Have I Been Pwned range check, so the password never leaves the server). Stored as Argon2id hashes.
- Authenticator secrets are encrypted with `AUTH_ENCRYPTION_KEY`; codes cannot be reused.
- Sessions are httpOnly, Secure, SameSite=Strict cookies that last 12 hours.
- 5 wrong passwords or codes (together, across login attempts) lock an address for 15 minutes,
  with the same message whether or not it has an account; each network is limited to 30 attempts
  per 15 minutes, counted from Vercel's own client IP header, not one a visitor can type.
- The dashboard always shows the signed-in judge; nothing in a request can change that.

Team commands (from `backend/`):

```
python -m app.auth.admin list
python -m app.auth.admin approve judge@jud.state.ma.us
python -m app.auth.admin approve judge@jud.state.ma.us --checked   # only after checking a flagged address
python -m app.auth.admin disable judge@jud.state.ma.us
python -m app.auth.admin reset-2fa judge@jud.state.ma.us
```

## Deploy on Vercel

`vercel.json` deploys the repo as one Vercel project with three services on one domain:

| Service | Folder | Public path | Notes |
|---|---|---|---|
| frontend | `frontend/` | `/` | Vite build |
| backend | `backend/` | `/api/...` | FastAPI; serves every route with or without the `/api` prefix |
| blockchain | `blockchain/` | internal only | `/verify`, `/tx`, `/batch`; the backend reaches it through a binding that sets `BLOCKCHAIN_API_URL` |

Vercel functions stop after each request, so the always-on MongoDB watcher does not run there.
Instead `.github/workflows/certify.yml` certifies new and corrected records once an hour
(`npm run sync`, Merkle batches).

Setup:
1. Use a hosted MongoDB (Atlas free tier works). `localhost` is not reachable from Vercel.
2. In Vercel, set environment variables: `MONGODB_URI`, `MONGODB_DB`, `GEMINI_API_KEY`,
   `ELEVENLABS_API_KEY` (optional), `SOLANA_CLUSTER`, `SOLANA_RPC_URL`, and `BAILLENS_AUTHORITY`
   (the BailLens wallet's public key, from `solana address`). Do not put the wallet's secret key in Vercel.
3. In GitHub, add repository secrets `MONGODB_URI` and `SOLANA_KEYPAIR_JSON` (the contents of
   `~/.config/solana/id.json`). Optional repository variables: `MONGODB_DB`, `SOLANA_RPC_URL`, `SOLANA_CLUSTER`.
4. Run the "Certify records on Solana" workflow once by hand from the Actions tab, then it runs hourly.

Test everything together locally with `vercel dev`.

---

## Environment Variables

Every secret lives in a `.env` file that is git-ignored. Copy the matching `.env.example`:

- `backend/.env.example`: MongoDB, Gemini, ElevenLabs, the audit server URL and the statistics thresholds
- `blockchain/.env.example`: MongoDB, Solana RPC and keypair path, program ID, `BLOCKCHAIN_API_KEY`, and the batch settings `SYNC_MODE`, `MERKLE_BATCH_SIZE`, `BATCH_FLUSH_SECONDS`
- `frontend/.env.example`: optional API URL and Solana cluster for Explorer links

Never commit a real connection string or key. If one was ever committed, change it at the provider; deleting it from the code is not enough.

---

## Project Structure

```
backend/
  app/main.py                 FastAPI app
  app/routes/                 analytics, blockchain (read-only proxy), chat, tts
  app/services/stats.py       judge comparisons and pattern rules (shared by DB and CSV)
  app/services/aggregations.py  MongoDB queries
  app/services/csv_heatmap.py   CSV snapshot fallback and map data
  app/record_hash.py          canonical record hash (Python)
  ingest/                     crawler: sources, validation, versioning, run reports
  tests/                      ingestion tests
blockchain/
  programs/baillens/          Anchor program
  lib/recordHash.js           canonical record hash (JavaScript)
  lib/sync.js                 certify one record safely (idempotent)
  lib/merkle.js, lib/batch.js Merkle batch certification (one transaction per batch)
  lib/watcher.js              MongoDB change stream with resume token and catch-up
  server.js                   audit server: /verify, /tx, protected /log-record
  syncToSolana.js, checkSync.js
  test/                       unit tests
frontend/src/app/             React app
```

---

## Solana Integration

### Why a blockchain

To make later changes to certified records **detectable** by anyone, without trusting BailLens. Each record's canonical fields are hashed with SHA-256 and the hash is stored on Solana. To check a record, recompute its hash and compare it with the on-chain value, or use `/verify/<record id>`.

### What is hashed

Version 1 hashes: record ID, case number, court division, judge, charge, bond and cash (in cents; missing stays missing), filing date, bail date and case status. The defendant's name is not included. Records certified during the hackathon used an older recipe (version 0); they still verify, and new records always use version 1.

### Merkle batches (default)

Writing one Solana account per record costs rent for every case. Instead the worker groups pending records into a batch (up to 4,096), builds a Merkle tree of their hashes and writes only the root, using the same `log_record` instruction with the batch ID. The batch stores its leaf hashes in order, its transaction and its hash version once; each record keeps only its status, batch ID, position, record version and certification time (`blockchain/lib/certificate.js`, `backend/app/services/certificates.py`), and its proof is rebuilt from the leaves when someone verifies. To verify, recompute the record hash, walk the proof up to the root and compare with the root on chain. Leaves and inner nodes use different prefixes so a node can't pass as a record.

No contract change or redeploy is needed. Records certified one by one earlier still verify. A new version of a record (a court correction) is certified again in the next batch and the old proof is kept in `solana_history`. A change without a new version shows as a mismatch, which is the point. Set `SYNC_MODE=single` for the old one account per record behaviour.

Records certified before the batch kept these parts still carry their own copy, which reads the same. `python backend/pipeline/slim_certificates.py` (preview; add `--apply`) moves them onto the batch after checking every record against its batch, which frees about 80 MB on the full dataset.

### Program

One Anchor program, `baillens`, holds the audit entries (one per record ID) plus the experimental fund and logging instructions. Credential NFTs use Metaplex, not this program.

### Known limits (planned contract changes)
- Any wallet can create an audit entry; the server only trusts entries written by the BailLens wallet
- In single mode there is one entry per record, so a corrected record shows as a mismatch (batch mode handles versions)
- The bail fund has not been audited and must stay on devnet

---

## AI & Voice

### Gemini
Used for two distinct tasks:

**AI assistant** — answers questions about Massachusetts bail data, court patterns, and specific judges. Explicitly does not give legal advice — scoped to data and system questions.

**Comparison briefs**: for one judge and charge, explains in plain language how that judge's median bond compares with other judges, using numbers the server computes. Only available when both sides have enough cases.

### ElevenLabs
Reads the AI assistant's responses aloud using natural voice synthesis. When the assistant answers a question in the chat, ElevenLabs voices the response — making the tool more accessible to users who find dense text difficult to parse, and creating a more natural interaction experience.

---

## Ethics & Limitations

### What the data can and cannot say

BailLens does not make decisions — it surfaces data. Geographic or judge-level disparity in the data does not constitute proof of individual bias. Without race and ethnicity data, direct claims about racial disparity cannot be supported by this dataset. Every visualization is labeled with its source and scope.

### Judge comparisons

Judge comparisons are currently public: anyone can choose a judge on the main page. Comparisons only appear with enough cases, always show the case counts, and are labeled as patterns worth a closer look rather than evidence of bias. A real login for a private judge view is planned.

### AI transparency

The assistant and brief generator are explicitly scoped tools. Both tell users what they are and are not. The brief generator produces statistical comparisons as a starting point for human argument, never as an automated recommendation or risk score.

### Data privacy

Court record data comes from the public legal record. Defendant names and case titles were removed from the CSV, and the ingestion pipeline drops them from new data (`python -m ingest redact-existing --yes` removes them from records already in MongoDB). Older commits in this repo's history still contain them. Removing a name does not make a record anonymous on its own: court, charge, date and bail amount together can still point to a case. No personal data is collected from site visitors. The Solana layer stores hashes only, and the hash does not include the defendant's name.

---

## Future Work

- **Race and ethnicity data** — pursue public records requests to enable the full disparity analysis the system was designed for
- **Additional states** — the architecture is state-agnostic; expansion is straightforward given data access
- **Defender office integration** — embed the brief generator into existing public defender case management workflows
- **SMS / phone interface** — extend accessibility to users without smartphone or internet access
- **Legal review** — assess how blockchain-certified records interact with discovery and evidence rules in MA courts
- **Court administration partnerships** — pilot the judge benchmarking dashboard with willing participants

---

## Team

Built at JusticeHack.

---

## License

MIT License — see `LICENSE` for details.

---

> *BailLens doesn't change the law. It changes the information environment in which the law is applied.*