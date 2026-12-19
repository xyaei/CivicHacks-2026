# BailLens optimization research

Research date: 2026-12-19. Scope: time and space only. Product identity, data, and features stay the same. This document is research; no application code was changed.

Primary sources: this repository’s source, manifests, lockfiles, configs, a live local FastAPI process on `127.0.0.1:8000`, MongoDB Atlas (`bailinfo.cases`), the on-disk CSV, the existing `frontend/dist` build, and official docs for MongoDB, PyMongo, FastAPI, Vite 6, React, Tailwind CSS, HTTPX, and the Google Gen AI SDK.

---

## 1. What the project is

BailLens is a Massachusetts bail-accountability dashboard. It shows public bail patterns, lets a judge compare their own medians to the court, certifies records on Solana, and offers an AI assistant with voice plus AI briefs for charge-level comparisons.

The README describes a broader Vultr / Mapbox / Chart.js / multi-program architecture (`README.md` lines 98–145, 248–305). The running code is narrower and is the source of truth for later work:

| Layer | Actual implementation |
|---|---|
| Frontend | React 18 + Vite 6 + Tailwind 4 in `frontend/` (Figma Make export, package name `@figma/my-make-file`) |
| Backend | FastAPI in `backend/app/`, PyMongo, CSV fallback |
| Data | MongoDB `bailinfo.cases` and `backend/query_result_cleaned.csv` |
| Blockchain | Anchor program `blockchain/programs/baillens`, Express audit server `blockchain/server.js`, remote host `http://45.77.109.231:3000` |
| AI / voice | Gemini via `google-genai`; ElevenLabs TTS |

### Data held

CSV: 5,871 rows, 1,778,089 bytes, dates `2023-01-02` through `2026-02-04`. Fields (`backend/query_result_cleaned.csv` header):

`id`, `case_number`, `case_title`, `court_department`, `court_division`, `court_location`, `case_type`, `case_status`, `file_date`, `defendant_name`, `judge`, `bond`, `cash`, `crime_committed`, `defense_lawyer`, `date`, `canonical_county`, `canonical_boston`.

Measured CSV facts:

- 303 distinct judges, 389 distinct `crime_committed` strings, 68 courts
- 4,385 rows have a `bond`; 1,486 Mongo docs have `bond: null`
- 5,490 rows have `canonical_county`; 381 have `canonical_boston`
- Defendant names are present in the source files

MongoDB Atlas (live, server `8.0.40`):

- `bailinfo.cases`: 5,871 documents
- Only index: `_id`
- Sample keys match the CSV plus `_id`; 1,184 documents also have `solana_hash` and `solana_tx`
- No document has `record_id`
- `file_date` is a string on every document
- `bond` is double (4,385) or null (1,486)
- Max bond: 10,000,000; 33 bonds are `>= 1_000_000`

The README states race/ethnicity is absent (`README.md` lines 152–162). That limitation is part of the product.

### Features the product currently offers

These must remain available after any optimization:

1. **Public dashboard** (`frontend/src/app/App.tsx`): title, date-range filter, four summary metrics, Massachusetts vs Boston toggle, maps, distribution charts, judge lookup.
2. **Maps / heatmaps**: interactive MA county SVG and Boston neighborhood SVG; grid view of location × charge (`BailHeatmap.tsx`).
3. **Distributions**: overall bail histogram and case counts by crime category (`BailDistribution.tsx`).
4. **Judge lookup**: select a judge, see median bail by charge vs court average, request an AI brief, read the brief aloud (`JudgesSection.tsx`).
5. **Judge login / dashboard**: pick or type a judge name, peer comparison charts, month trend, PDF download (`JudgeLogin.tsx`, `JudgeDashboard.tsx`).
6. **Solana audit / verify / fund status**: last-10 record feed, Explorer links, manual verify, fund balance card (`SolanaAuditFeed.tsx`).
7. **AI assistant + voice**: chat sheet, optional speech recognition, ElevenLabs read-aloud (`GeminiChat.tsx`, `backend/app/routes/chat.py`, `backend/app/routes/tts.py`).
8. **Defender / outlier briefs**: `/analytics/outlier-brief` and `/analytics/ai_briefs` (`analytics.py` lines 98–127).
9. **i18n**: English, Spanish, Portuguese, Chinese (`i18n.ts`, `LanguageContext.tsx`).
10. **Mongo data + CSV fallback** for analytics (`analytics.py` lines 29–81).
11. **Blockchain certification pipeline**: hash + `log_record`, fund, civic credential mint, change-stream sync (`blockchain/server.js`, `syncToSolana.js`, `programs/baillens/src/lib.rs`).

README-only items that the current UI does **not** implement as described: Mapbox, Chart.js, SMS, multi-state rollout. Do not treat those README claims as current features, and do not drop the features that *are* in the code.

---

## 2. Current architecture

```
Browser (Vite :5173, proxy /api → :8000)
  ├─ GET  /analytics/summary|distribution|distribution-by-category|heatmap|judges|judge-stats|recent-record-ids
  ├─ GET  /analytics/outlier-brief
  ├─ POST /chat
  ├─ POST /tts
  ├─ GET  /blockchain/verify/:id     → known-signature map OR remote :3000
  ├─ GET  /blockchain/fund-status    → remote :3000
  └─ GET  /tx/:id                    → FastAPI has no such route (404)

FastAPI :8000
  ├─ Mongo aggregations (summary, judges, judge-stats, category counts)
  ├─ CSV on every heatmap / recent-id / fallback call
  └─ pandas full-collection scans for /outliers and /bias-summary

Remote Express :3000 (blockchain/server.js)
  ├─ Solana devnet verify / fund / log
  └─ Mongo lookup of solana_tx by record_id
```

Vite proxy: `frontend/vite.config.ts` lines 23–30.  
FastAPI routers: `backend/app/main.py` lines 24–29.  
CSV loader: `backend/app/services/csv_heatmap.py` lines 129–134.  
Heatmap route always uses CSV: `backend/app/routes/analytics.py` lines 173–175.

Default public `dateRange` is `"all"` (`App.tsx` line 27). Analytics route defaults are `"30d"` (`analytics.py` lines 131–142), but the frontend always sends `date_range`.

---

## 3. Measured size and performance facts

Measurements were taken on this machine on 2026-12-19. Backend was already running (`uvicorn app.main:app --host 127.0.0.1 --port 8000`, PID 21909, up ~1h42m). Frontend Vite was not running. `frontend/dist` exists on disk and is untracked.

### 3.1 Disk and git

| Item | Measurement |
|---|---|
| Working tree | 513 MB |
| `.git` | 43 MB (`size-pack: 42.97 MiB`) |
| `frontend/` | 468 MB |
| `frontend/node_modules` | 466 MB, 69,473 files |
| `frontend/src` | 520 KB |
| `frontend/dist` | 1.7 MB |
| `frontend/package-lock.json` | 144 KB |
| `backend/` | 1.9 MB |
| CSV | 1.7 MB |
| `blockchain/` | 232 KB (no `node_modules` installed) |
| Tracked files at HEAD | 121 files, 2.7 MB |
| Tracked `node_modules` / `dist` | 0 |

`frontend/node_modules` and `frontend/dist` were untracked from the index (staged deletions in `git status`) but still occupy disk.

Git history still contains those trees: **42,462 blobs / 191,853,878 uncompressed bytes** under `frontend/node_modules` or `frontend/dist`. Largest historical blobs include `esbuild` (9.9 MB), `lightningcss` (7.7 MB), and lucide source maps. Clone size stays large until history is rewritten. That rewrite is optional and high-risk; it is listed separately from day-to-day optimizations.

Largest currently tracked files: CSV 1.78 MB, `package-lock.json` 147 KB, `yarn.lock` 96 KB, three SVG path modules ~22–24 KB each.

### 3.2 Frontend install composition

`frontend/package.json` declares 58 runtime dependencies plus 4 devDependencies. Direct unused weight on disk:

| Package | Disk | Used by app source? |
|---|---|---|
| `@mui/material` + `@mui/icons-material` | 189 MB (`@mui`) | No imports in `frontend/src` |
| `@emotion/react` + `@emotion/styled` | 2.8 MB | No |
| `lucide-react` | 40 MB | Yes (named icon imports) |
| `date-fns` | 36 MB | Only unused `ui/calendar.tsx` |
| `jspdf` | 31 MB | Yes, judge PDF |
| `recharts` | 5.2 MB | Yes |
| `html2canvas` | 4.4 MB | Transitive via jspdf in current dist |
| `react-router` | 4.1 MB | No |

`react` / `react-dom` are `peerDependencies` marked optional (`package.json` lines 75–86) but are installed (18.3.1).

shadcn UI kit: 48 files, 264 KB under `frontend/src/app/components/ui`. App components import only `ui/dropdown-menu` and `ui/sheet`. Tailwind still scans the unused kit because `@source '../**/*.{js,ts,jsx,tsx}'` (`frontend/src/styles/tailwind.css` lines 1–2). Official Tailwind docs: source detection generates CSS for classes found in scanned files ([detecting classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)). Built CSS is 96,887 bytes / 16,036 gzip and contains unused tokens such as `sidebar`, `accordion`, and `menubar`.

### 3.3 Production bundle (existing `frontend/dist`)

| Asset | Raw | gzip |
|---|---|---|
| `index-C_hctnKa.js` | 1,238,685 | 384,479 |
| `html2canvas.esm-QH1iLAAe.js` | 202,379 | 47,735 |
| `index.es-CozX_9IL.js` | 159,384 | 53,283 |
| `index-ChqgztCz.css` | 96,887 | 16,036 |
| `purify.es-B9ZVCkUG.js` | 22,636 | 8,731 |
| **Total dist** | **~1.7 MB** | |

`index.html` loads the main JS and CSS up front (`frontend/dist/index.html`). String scan of the main bundle found `recharts`, `jspdf`, `jsPDF`, `Judge Portal`, `Your stats vs court`, `Verify on Blockchain`. MUI, react-router, date-fns, cmdk, vaul, and embla were **not** in the main bundle (tree-shaken). `@mui` still costs install time and disk.

This dist may predate some working-tree edits. A fresh `vite build` was not run (research only; a rebuild would write `dist/`). Treat bundle numbers as the last produced build, not a guaranteed match to every current source line.

Vite 6 splits on dynamic `import()` ([Vite 6 features](https://v6.vite.dev/guide/features.html); [Vite 6 build](https://v6.vite.dev/guide/build.html)). React `lazy` defers a component until first render ([React lazy](https://react.dev/reference/react/lazy)). `App.tsx` statically imports `JudgeDashboard`, `JudgeLogin`, charts, maps, and chat (lines 3–12), so the public first paint pays for judge PDF/chart code.

### 3.4 Backend startup and query cost

| Measurement | Result |
|---|---|
| `import app.main` | 1,161.9 ms |
| `import pandas` | 330.8 ms (pandas 2.2.3) |
| Mongo ping | 27.1 ms |
| Mongo `count_documents({})` | 29.2 ms |
| First `estimated_document_count` | 544.4 ms (cold) |
| CSV parse (`csv.DictReader`, 5 runs) | avg 16.0 ms |
| Date-range `find` on `file_date` | `COLLSCAN` (explain winningPlan) |
| Summary aggregation server time | 4 ms (`executionStats.executionTimeMillis`) |

Installed backend packages: FastAPI 0.104.1, uvicorn 0.24.0, PyMongo 4.16.0, pandas 2.2.3, google-genai 1.4.0, httpx 0.28.1. `requirements.txt` is unpinned. No venv in `backend/`.

### 3.5 Live API latency (localhost, warm-ish)

First-pass timings, then repeats:

| Endpoint | Typical latency | Payload | Notes |
|---|---|---|---|
| `GET /analytics/summary?date_range=all` | 66–166 ms (avg 95 ms over 5) | 131 B | Mongo path; 5,871 cases |
| `GET /analytics/heatmap?date_range=all` | avg 35 ms | 875 B | CSV path |
| `GET /analytics/distribution?date_range=all` | avg 50 ms | 192 B | Mongo `$bucket` fails; CSV fallback |
| `GET /analytics/distribution-by-category?date_range=all` | avg 175 ms | 2,132 B | Mongo streams every case into Python |
| `GET /analytics/judges` | avg 59 ms | 5,912 B | 303 names |
| `GET /analytics/judge-stats` | 248 ms (one sample) | ~1 KB | several aggregations + `$push` of bonds |
| `GET /analytics/recent-record-ids?limit=10` | 24 ms | 146 B | reloads entire CSV |
| `GET /analytics/outliers` | avg 437 ms | 138,293 B | full collection → pandas; 860 rows |
| `GET /analytics/bias-summary` | avg 386 ms | 418,064 B | full collection → pandas |
| `GET /blockchain/fund-status` | **10,059 ms**, HTTP 500 | 21 B | remote host timeout (`HTTP_TIMEOUT = 10.0`) |
| `GET /blockchain/verify/MA-9084402` | 1.0 ms | known signature | short-circuit map |
| `GET /blockchain/verify/MA-9303218` | **10,034 ms**, HTTP 500 | | not in known map; remote timeout |
| `GET /tx/MA-12650277` | 3.0 ms, **404** | 22 B | route missing on FastAPI |

Parallel dashboard analytics (summary + heatmap + distribution + by-category + judges + recent ids): **488 ms**.

Remote `http://45.77.109.231:3000/fund-status` timed out at 8.0 s from this machine.

### 3.6 Date-range emptiness (measured 2026-12-19 UTC)

`datetime.utcnow()` in `_date_range_filter` (`aggregations.py` lines 22–26) and CSV filters (`csv_heatmap.py` lines 119–126, 156–160). Dataset max `file_date` is `2026-02-04`.

| `date_range` | `total_cases` |
|---|---|
| 30d | 0 |
| 90d | 0 |
| 6m | 0 |
| 1y | 4 |
| 2y | 214 |
| all | 5,871 |

The public default is `all`, so first load is populated. Choosing “Last 30 Days” currently yields empty metrics.

### 3.7 Source-of-truth mismatches (same UI, different numbers)

| Metric | Mongo | CSV |
|---|---|---|
| Summary `total_cases` (`all`) | 5,871 | 4,385 |
| Distribution buckets (`all`) | all zeros (then API falls back to CSV) | 1261 / 545 / 1024 / 750 / 237 / 568 |
| Category counts, Assault | 1,818 | 1,475 |

Mongo summary counts every document (`aggregations.py` lines 56–64). CSV summary counts only rows with a numeric bond (`csv_heatmap.py` lines 174–198). Category Mongo path converts null bonds to 0 (`aggregations.py` lines 170–174); CSV skips missing bonds (`csv_heatmap.py` lines 232–234).

Live heatmap Boston medians (`GET /analytics/heatmap?date_range=all`): six of eight API neighborhoods are `0`; South Boston and West Roxbury are `5000`. Color scale treats `< 6000` as the lowest bucket (`BailHeatmap.tsx` lines 187–193), so “no data” paints as low bail.

---

## 4. Prioritized optimization opportunities

Each item: problem, evidence, expected impact, feature-parity risk, recommended change.

### P0 — Stop paying for failed or unreachable work on every dashboard load

#### 4.1 Audit feed issues ~22 requests; most cannot succeed today

**Problem.** Opening the public dashboard loads recent IDs, fund status, then for each of 10 IDs a verify call **and** a `/tx/:id` call.

**Evidence.**

- `SolanaAuditFeed.tsx` lines 47–86: `Promise.all` of recent IDs + fund status, then per-id `fetchVerifyRecord` + `fetchTransactionForRecord`.
- `api.ts` lines 145–168: verify hits `/blockchain/verify/:id`; tx hits `/tx/:id`.
- FastAPI has no `/tx` route (`main.py` lines 24–29; live `GET /tx/MA-12650277` → 404).
- Blockchain `/tx/:record_id` looks up `{ record_id }` (`blockchain/server.js` lines 128–133). Mongo has **0** documents with `record_id`; synced docs use numeric `id`.
- Last 10 CSV IDs (`MA-9303218` …) exist in Mongo and **none** have `solana_tx`. 1,184 other docs do.
- Fund status and unknown verify IDs wait the full 10 s HTTP timeout (`blockchain.py` lines 6–7, 21–23; measured 10.0 s).
- Five record IDs short-circuit via `VERIFY_KNOWN` (`blockchain.py` lines 12–18; `api.ts` lines 137–143).

**Impact.** Time: fund-status alone blocked ~10 s; ten unknown verifies would serialize behind the same dead host if the UI waited on them. The feed currently `catch`es tx failures, so the page can still render, but the network waterfall and console logging (`SolanaAuditFeed.tsx` lines 69–74) are wasted. Space: negligible.

**Feature-parity risk.** Low if the feed still shows the same 10 IDs, verify, Explorer links, and fund fields. Changing which 10 IDs are shown **would** change the product; prefer keeping “last 10 from the dataset” unless product owners explicitly want “last 10 certified”.

**Recommended change.**

1. Proxy `/tx/{record_id}` on FastAPI, or stop calling it until the proxy exists.
2. Look up Mongo by numeric `id` parsed from `MA-{id}`, and return `solana_tx` when present.
3. Make `BLOCKCHAIN_BASE` configurable; fail fund-status fast with a cached last-good value or a clear unavailable state instead of a 10 s hang.
4. Batch verify: one backend endpoint that returns the 10 feed rows (id, signature, timestamp, tx) instead of 20 browser calls.
5. Keep Explorer links and the verify box.

#### 4.2 Mongo overall distribution never succeeds; every request does a failing aggregate then CSV

**Problem.** `$bucket` `default: 50000` is illegal for the configured boundaries.

**Evidence.**

- `aggregations.py` lines 16, 125–130: boundaries `[0, 2000, 5000, 10000, 25000, 50000, 1_000_000]`, `default: 50000`.
- MongoDB: default “must be less than the lowest boundaries value, or greater than or equal to the highest boundaries value” ([`$bucket`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/bucket/)).
- Live: `get_distribution('all')` logs `OperationFailure` and returns zeros (`aggregations.py` lines 140–142). `_distribution` then falls back to CSV because all counts are 0 (`analytics.py` lines 40–48).
- 33 bonds are `>= 1_000_000`, max 10,000,000, so a correct default must be `>= 1_000_000` (or the last boundary must rise).

**Impact.** Time: extra failed Atlas round-trip on every distribution request (~tens of ms plus exception logging). Correctness: the UI currently shows CSV buckets, which is why the chart is non-empty.

**Feature-parity risk.** Low if the six displayed ranges stay the same. Fixing `$bucket` may change counts if Mongo and CSV disagree; decide one source of truth first (see 4.4).

**Recommended change.** Set `default` to `1_000_000` (or `1000001`) and keep the same labels. Add a regression test that `get_distribution('all')` returns non-zero counts from Mongo.

#### 4.3 CSV is re-read and re-parsed on every heatmap, recent-id, and fallback call

**Problem.** `_load_csv()` opens and parses the 1.7 MB file on every call. A single dashboard load can parse it several times (heatmap + recent ids + distribution fallback).

**Evidence.** `csv_heatmap.py` lines 129–134, 137–139, 350–360; heatmap route `analytics.py` lines 173–175. Parse cost ~16 ms plus disk; heatmap API avg 35 ms.

**Impact.** Time: tens of ms per request, multiplied by concurrent users. Memory: a new list of 5,871 dicts per call. At current size this is small but scales linearly and is pure waste.

**Feature-parity risk.** None if the cached rows are the same file contents. Invalidate on process restart (file is static in this repo).

**Recommended change.** Load once at startup (or `functools.lru_cache` / module-level tuple). Keep CSV fallback. Optionally precompute heatmap medians per date range.

#### 4.4 One dashboard mixes Mongo and CSV, and the two sources disagree

**Problem.** Summary/judges/category charts prefer Mongo; heatmap always uses CSV; distribution currently uses CSV because Mongo fails. Totals differ (5,871 vs 4,385).

**Evidence.** Section 3.7; `analytics.py` lines 29–81 and 173–175; live summary vs `get_summary_from_csv`.

**Impact.** Time: duplicate pipelines to maintain. Space: CSV stays required for fallback and heatmap. User-visible inconsistency is a product issue, not only a perf issue.

**Feature-parity risk.** **High** if “optimization” silently switches a chart from CSV numbers to Mongo numbers. Any unification must keep the numbers the UI shows today, or be treated as an explicit data decision.

**Recommended change.** Pick Mongo as the live source when Atlas is up; keep CSV as offline fallback with the **same** inclusion rules (either both count null-bond cases or both skip them). Serve heatmap from Mongo using `canonical_county` / `canonical_boston` already stored on documents, with the existing court-name maps as fallback. Do not change displayed metrics until the inclusion rule is chosen.

---

### P1 — Query, payload, and startup cost

#### 4.5 No secondary indexes; every filtered query collection-scans 5,871 docs

**Problem.** Only `_id` is indexed. Date filters, judge filters, and `solana_tx` counts scan the collection.

**Evidence.** `list_indexes()` returned only `_id_`. Explain for `{file_date: {$gte: "2025-01-01"}}` was `COLLSCAN`. MongoDB: without indexes the server scans every document ([Indexes](https://www.mongodb.com/docs/manual/indexes/)).

**Impact.** At 5,871 docs, server time is still a few milliseconds (summary explain 4 ms). Client latency is dominated by Atlas RTT (~30–90 ms). Indexes matter as soon as the collection grows or judge-stats runs multiple pipelines per click (`aggregations.py` lines 262–395).

**Feature-parity risk.** None.

**Recommended change.** Create indexes on `file_date`, `judge`, `crime_committed`, `id`, `solana_tx`. Compound `{file_date: 1, judge: 1}` if judge-stats stays date-filtered.

#### 4.6 `$push` of every bond to compute median/mean in Python

**Problem.** Summary, judge-stats, and trend pipelines `$push` bond arrays, ship them to Python, then `statistics.median`.

**Evidence.** `aggregations.py` lines 56–66, 267–270, 374–395. `$push` cannot spill to disk; default cap 100 MB ([`$push`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/push/), [aggregation limits](https://www.mongodb.com/docs/manual/core/aggregation-pipeline-limits/)). Current arrays are tiny (thousands of numbers). `$avg` already exists; MongoDB 7.0+ `$median` is approximate ([`$median`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/median/)). Cluster is 8.0.40, so `$median` is available, but it can differ from the true median.

**Impact.** Time/space: small today; dangerous if the dataset grows. Network: summary currently returns one grouped doc with thousands of bonds to the API process.

**Feature-parity risk.** Medium if `$median` approximate replaces exact `statistics.median`. Prefer exact median unless product accepts approximation.

**Recommended change.** Keep exact medians. Compute them in the pipeline with an exact method, or `$push` only after `$match` and with a projection. Do **not** switch to approximate `$median` without accepting possible 1-dollar drift. For summary, `$avg` can stay server-side; median can use a two-step exact approach or keep `$push` while N is small, with a comment about the 100 MB `$push` cap.

#### 4.7 Category distribution ships every case to Python

**Problem.** `get_distribution_by_category` projects crime + bond for every matched doc and categorizes in process (`aggregations.py` lines 168–187). Avg 175 ms. The UI then **throws away** the per-category histograms and only plots `count` (`BailDistribution.tsx` lines 71, 139–174; `histogram` is only typed in `api.ts` lines 21–24).

**Impact.** Time: ~175 ms per date-range change. Payload 2.1 KB is small; compute is the cost. Space: unused histogram arrays.

**Feature-parity risk.** Low if the category count chart stays. Showing the already-computed histograms would be a UI improvement, not a data change.

**Recommended change.** Persist a `crime_category` field (or compute category in Mongo with the same regex order as `crime_categories.py`). `$group` counts in Mongo. Stop sending unused histograms **or** start displaying them; do not keep paying to compute unused series. Keep `CATEGORY_ORDER` and labels.

#### 4.8 `/outliers` and `/bias-summary` load the full collection into pandas

**Problem.** Both do `list(bail_collection.find({}, {"_id": 0}))` then `pd.DataFrame`.

**Evidence.** `outliers.py` lines 10–16; `bias.py` lines 9–14. Live: 437 ms / 138 KB and 386 ms / 418 KB. Frontend `fetchOutliers` is defined (`api.ts` lines 106–114) and **never imported** by a component. `/bias-summary` has no frontend caller. Pandas import costs ~331 ms of the 1,162 ms `app.main` import. Outlier loop also emitted numpy “Mean of empty slice” warnings for groups with no numeric bonds.

**Impact.** Time/memory on those endpoints and on startup. The public UI does not call them today; `/analytics/ai_briefs` does call `detect_judge_outliers()` (`analytics.py` lines 103–104).

**Feature-parity risk.** Low for the public dashboard. Keep the endpoints and the brief generator; do not delete outlier logic.

**Recommended change.** Lazy-import pandas or replace with the same aggregation style as `get_judge_stats`. Skip groups whose median is NaN. Keep `/outliers` available for briefs.

#### 4.9 Chat and briefs block the event loop; Gemini client is sync inside `async def`

**Problem.** `chat_with_judge` is `async def` but calls synchronous `client.models.generate_content` (`chat.py` lines 18–47). FastAPI runs `async def` on the event loop; blocking I/O there stalls other requests ([FastAPI async](https://fastapi.tiangolo.com/async/): normal `def` is run in a threadpool; `async def` is awaited on the loop). Official Gen AI SDK exposes `await client.aio.models.generate_content` ([google-genai](https://googleapis.github.io/python-genai/)).

`generate_outlier_brief` is sync and is called from a sync route (`ai_briefs.py` lines 46–49; `analytics.py` lines 117–127), which is the correct FastAPI pattern for blocking libs.

`ai_briefs.py` raises at import if `GEMINI_API_KEY` is missing (lines 10–11), so the whole API fails to start without Gemini even for CSV-only analytics.

**Impact.** Time: one chat request can stall concurrent dashboard GETs. Startup: hard dependency on Gemini for analytics.

**Feature-parity risk.** None if answers stay the same.

**Recommended change.** Use `client.aio.models.generate_connection` / `generate_content`, or make the chat route `def`. Lazy-init the Gemini client. Do not require Gemini to import analytics.

Chat context is a 3-judge stub (`judges_data.py` lines 1–20), including placeholder “Judge B/C”. That is a feature-quality issue: answers cannot use the 303 real judges. Fixing it changes answer content; flag it, do not silently swap in live Mongo without a product decision.

#### 4.10 New HTTPX client per blockchain/TTS call

**Problem.** `async with httpx.AsyncClient(...)` on every verify, fund-status, log-record, and TTS request (`blockchain.py` lines 21–22, 53; `tts.py` lines 38–39). HTTPX: “make sure you're not instantiating multiple client instances” if you want connection pooling ([HTTPX async](https://www.python-httpx.org/async/)).

**Impact.** Extra TCP/TLS handshakes to the remote audit host and ElevenLabs. Small compared with the 10 s timeout, but real once the host is reachable.

**Feature-parity risk.** None.

**Recommended change.** One process-wide `AsyncClient` with timeouts, closed on shutdown.

#### 4.11 Judge-stats does repeated full-collection work

**Problem.** One judge selection runs a crime×judge `$push` over all matching cases, then two more month-trend aggregations (`aggregations.py` lines 262–395). Fallback path re-reads CSV (`csv_heatmap.py` lines 284–347). Public `JudgesSection` always requests `date_range=all` (`api.ts` lines 36–39; `JudgesSection.tsx` line 40).

**Impact.** ~248 ms per selection on the sampled judge. 303 judges in a native `<select>` (`JudgesSection.tsx` lines 80–89).

**Feature-parity risk.** Low if the same comparison rows and trend points remain.

**Recommended change.** One `$facet` pipeline for comparison + trends. Index `judge` + `file_date`. Cache court-wide medians per date range (they do not depend on the selected judge). Keep the 8-row cap (`aggregations.py` line 317) unless product wants more charges.

#### 4.12 MongoClient `try/except` does not detect a down cluster

**Problem.** `db.py` lines 20–31 wrap `MongoClient(...)` in `try/except`. PyMongo: constructor “no longer blocks while connecting” and “no longer raises ConnectionFailure if they are unavailable” ([MongoClient](https://pymongo.readthedocs.io/en/stable/api/pymongo/mongo_client.html)). Failures appear on first query; analytics already catches those (`analytics.py` lines 31–36).

**Impact.** Startup looks healthy while Atlas is down; first request pays `serverSelectionTimeoutMS=5000` (`db.py` line 23) before CSV fallback.

**Feature-parity risk.** None.

**Recommended change.** Optional startup `ping` with the same 5 s timeout; if it fails, set `bail_collection = None` so fallback is immediate. Keep CSV fallback.

---

### P2 — Install size, bundle, dead Figma weight

#### 4.13 Unused MUI / Emotion / router / Figma kit dependencies

**Problem.** Figma Make left a full UI kit and unused libraries in `package.json`. App source never imports `@mui/*`, `@emotion/*`, `react-router`, `react-dnd`, `react-slick`, `canvg`, `html2canvas` (direct), `date-fns` (except unused calendar).

**Evidence.** Import grep of `frontend/src`; disk `@mui` 189 MB; lockfile lists 377 packages. Current dist does not include MUI strings, so runtime JS is already tree-shaken; **install size and `npm install` time** are not.

**Impact.** Space: on the order of 190+ MB of `node_modules`. Time: slower installs and CI. Runtime bundle: little change until unused source files are also removed (Tailwind still sees their class names).

**Feature-parity risk.** Low if only unused packages/files are removed. Keep Radix pieces actually imported: `dropdown-menu`, `dialog` (sheet). Keep `recharts`, `lucide-react`, `motion`, `jspdf`, `html-to-image`.

**Recommended change.** Remove unused direct dependencies. Move `react`/`react-dom` into `dependencies`. Delete unused `ui/*` files after confirming no imports. Keep PDF and chart libraries.

#### 4.14 Initial JS includes judge dashboard, PDF, and both maps

**Problem.** `App.tsx` static-imports every view. Dist main bundle is 1.24 MB / 384 KB gzip and contains judge-dashboard strings and jsPDF.

**Evidence.** `App.tsx` lines 3–12; dist scan; Vite/React lazy docs cited above.

**Impact.** Time: public visitors download judge PDF code they may never open. Space: ~1.24 MB parse/compile on first load. Exact split savings were **not** remeasured (would require a rebuild).

**Feature-parity risk.** Low with `React.lazy` + `Suspense` fallbacks. Keep all views.

**Recommended change.** Lazy-load `JudgeLogin`, `JudgeDashboard` (and thus jspdf / html-to-image), and optionally `GeminiChat` until opened. Keep maps and public charts in the main chunk or split Boston vs MA maps (only one region is visible: `App.tsx` lines 86–105).

#### 4.15 Dead Figma image modules and duplicate Boston SVG paths

**Problem.** Unused tracked files:

- `frontend/src/imports/svg-byvhlmd0w1.ts` (23,530 B) — only imported by unused `DashboardBostonImage1.tsx`
- `DashboardBostonImage1.tsx` and `DashboardBostonImage1-38-111.tsx` (5,471 B each, identical size)
- `Frame1.tsx`
- `figma/ImageWithFallback.tsx`

Used maps: `svg-2cn7c66h8p.ts` (MA), `svg-34a8h8vc18.ts` (Boston). `svg-34a8h8vc18.ts` and `svg-byvhlmd0w1.ts` are the same size (23,530 B); they were not byte-compared in this pass.

**Impact.** Space: ~60 KB source; unused SVG is not in the bundle if never imported. Clone impact is small next to the CSV.

**Feature-parity risk.** None if live map modules stay.

**Recommended change.** Delete unused Figma leftovers after a final import grep. Keep the two live map path files (or convert path strings to `.svg` assets).

#### 4.16 Tailwind scans unused UI; CSS is larger than the live UI needs

**Problem.** 96 KB CSS includes classes from unused sidebar/accordion/menubar files.

**Evidence.** `tailwind.css` `@source`; dist CSS contains `sidebar`, `accordion`, `menubar`. Official scanning rules cited above.

**Impact.** Space: CSS gzip 16 KB today; still worth shrinking after unused files go away. Build time: scanning 48 extra components.

**Feature-parity risk.** None if live class names remain.

**Recommended change.** After deleting unused UI files, keep `@source` on `src`. Do not dynamically construct class names (`BailHeatmap` already uses inline styles for colors).

#### 4.17 Git history still stores `node_modules` and `dist`

**Problem.** HEAD tracks 2.7 MB, but pack is 43 MB because history holds ~192 MB uncompressed dependency blobs.

**Evidence.** `git count-objects`; `rev-list` blob accounting in section 3.1.

**Impact.** Clone and fetch time/space. Working-tree ignore rules already prevent re-adding them (`.gitignore` lines 1–4).

**Feature-parity risk.** History rewrite requires force-push and coordination. Do not do this as part of app optimization unless the team explicitly wants a smaller clone.

**Recommended change.** Leave history unless a dedicated repo-hygiene task is approved. Keep `node_modules` and `dist` untracked.

#### 4.18 Blockchain server is not portable and reloads secrets from a hard-coded path

**Problem.** `server.js`, `syncToSolana.js`, and `mintToken.js` read `/Users/v/.config/solana/id.json` (`server.js` lines 35–36). `blockchain/node_modules` is not installed. IDL is read from `./target/idl/baillens.json` at process start (`server.js` line 43). Sync is strictly serial with a 500 ms delay (`syncToSolana.js` lines 57–100). Change-stream watcher starts even when the HTTP server is the only needed piece (`server.js` lines 486–547).

**Impact.** Time: cannot start the audit API on this machine without that keypair path. Sync of 4,687 unsynced docs at ≥500 ms each is hours, not a dashboard latency issue. Space: Solana account rent is per record (`lib.rs` lines 131–138); not measured on-chain in this pass.

**Feature-parity risk.** None for path/config cleanup. Changing sync batching must not double-submit; `log_record` uses `init` on the PDA (`lib.rs` lines 131–138), so a second sync of the same `record_id` fails.

**Recommended change.** Load keypair and RPC from env. Install deps from `yarn.lock`. Keep serial confirmations or use a bounded concurrency that still waits for confirmation. Do not drop certification, fund, or mint features.

#### 4.19 Unpinned Python deps and README drift

**Problem.** `requirements.txt` has no versions. README install/run paths (`python main.py`, `solana/`, Mapbox env vars) do not match the repo (`README.md` lines 184–244).

**Impact.** Time: unreproducible installs. Not a runtime win by itself.

**Feature-parity risk.** None.

**Recommended change.** Pin versions to the measured set or add a lockfile. Align README with FastAPI/`blockchain/` so future work does not “restore” missing Mapbox/Chart.js stacks.

---

### P3 — Smaller runtime and render costs

#### 4.20 Grid heatmap uses synthetic charge medians

**Problem.** Grid view does not use real charge×location medians. `generateStaticGridData` adds a seed-based ±2,000 variance to the location median (`BailHeatmap.tsx` lines 151–185, 342). Charge labels (`Assault`, `Drug Possession`, …) do not match `CATEGORY_ORDER` (`crime_categories.py` lines 8–18).

**Impact.** CPU is trivial. This is primarily a data-integrity issue. Replacing synthetic cells with real aggregations **changes the numbers on screen**.

**Feature-parity risk.** **High** if treated as a silent optimization.

**Recommended change.** Keep the grid feature. If product wants real data, add a backend endpoint and label it as real medians. Until then, do not pretend the current cells are measurements. A cheaper grid render (`gridData.find` inside nested loops, lines 392–394) is optional.

#### 4.21 Boston map mixes API medians with Figma placeholder medians

**Problem.** API returns 8 BMC neighborhoods. The SVG map draws 16 regions (`BostonMapInteractive.tsx` lines 13–30, 33–130). Merge is `{ ...bostonNeighborhoodsData, ...neighborhoodData }` (lines 138–140), so Hyde Park, Mattapan, Roslindale, Jamaica Plain, South Dorchester, Fenway, Back Bay, and South End keep hard-coded medians (e.g. Hyde Park 8200) even when live data is loaded.

Grid Boston rows use a third list (`BailHeatmap.tsx` lines 43–148) with still different names (Allston, Brighton, Back Bay, …).

**Impact.** Not a speed win. Cleaning this changes which numbers appear on hover.

**Feature-parity risk.** High if placeholders are removed without a replacement series.

**Recommended change.** Drive every painted region from the API, and show “no data” when median is missing. Keep the map artwork.

#### 4.22 Public dashboard is not requested as one payload

**Problem.** Metrics, heatmap, two distribution calls, judges, and the audit feed each fetch independently. That is already parallel, but each date-range change refetches summary, heatmap, and both distributions (`MetricsBar.tsx` lines 40–45; `BailHeatmap.tsx` lines 484–488; `BailDistribution.tsx` lines 37–50).

**Impact.** 488 ms parallel analytics locally. A single `/analytics/dashboard?date_range=` would cut HTTP overhead, not Mongo work, unless the backend also shares one filtered cursor.

**Feature-parity risk.** Low.

**Recommended change.** Optional combined dashboard endpoint that returns the same JSON shapes. Keep individual endpoints for the judge dashboard and debugging.

#### 4.23 Motion delays and full-page remounts

**Problem.** Public sections fade in with delays 0.1–0.4 s (`App.tsx` lines 15–22, 67–117). Judge dashboard repeats the pattern (`JudgeDashboard.tsx` lines 140–168). Login/dashboard replace the whole tree (`App.tsx` lines 44–49).

**Impact.** Perceived latency, not data latency. Fine for a demo; slower for repeat use.

**Feature-parity risk.** Low if content is unchanged.

**Recommended change.** Shorten or drop entrance delays; keep a simple opacity if desired. Do not remove the judge views.

#### 4.24 `datetime.utcnow()` and string date compares

**Problem.** Naive UTC “today” vs `YYYY-MM-DD` strings. Works while `file_date` stays ISO dates; deprecated in Python 3.12.

**Evidence.** `aggregations.py` line 25; `csv_heatmap.py` lines 124, 159, 358.

**Impact.** Correctness of relative windows; negligible speed.

**Recommended change.** Use timezone-aware UTC. Consider anchoring relative ranges to `max(file_date)` **only** if product wants “last 30 days of the dataset” rather than calendar last 30 days. That choice changes which cases appear.

#### 4.25 Heatmap always CSV even when Mongo has `canonical_county`

**Problem.** 5,490 CSV/Mongo rows already store `canonical_county`. Heatmap ignores Mongo (`analytics.py` lines 173–175) and may re-derive county from court name (`csv_heatmap.py` lines 378–386).

**Impact.** Extra CSV parse; two geographic pipelines.

**Feature-parity risk.** Medium: Mongo vs CSV medians must be compared before switching.

**Recommended change.** After source-of-truth alignment (4.4), aggregate heatmap in Mongo with `$match` + `$group` and median. Keep CSV fallback.

---

## 5. UI opportunities (same information architecture)

Keep the same pages, sections, and data fields. These changes make the existing UI faster to scan and cheaper to render.

1. **Show cached layout immediately.** Metrics already skeleton (`MetricsBar.tsx` lines 57–67). Heatmap and audit feed only show “Loading…” or empty maps. Give heatmap, distribution, judges, and fund status the same reserved-height skeletons so the 1440px layout does not jump.

2. **Date-range empty state.** When `total_cases` is 0, say that the selected window has no cases (dataset ends 2026-02-04) instead of `$0` medians and blank charts. Keep the same filter options.

3. **Judge picker.** 303 names in a native select / login list (`JudgesSection.tsx` lines 80–89; `JudgeLogin.tsx` lines 59–69). Add typeahead filtering; keep the full list and “enter name” path. Login’s `putKevinFirst` (`JudgeLogin.tsx` lines 7–16) is demo behavior; keep it unless product removes it.

4. **Audit feed density.** Ten cards with full signatures in a 288 px column (`SolanaAuditFeed.tsx` line 151). Keep Explorer links and verify. Truncation already exists (`line 229`); add copy-id and a single unavailable banner when the chain host is down, instead of ten silent failures.

5. **Fund status.** Keep balance / cases funded / contributed / disbursed. Surface the 10 s failure as “Fund status unavailable” quickly.

6. **i18n gaps.** `i18n.ts` has 54 keys. Metrics labels are English literals (`MetricsBar.tsx` lines 78–81). Heatmap titles, distribution titles, fund status, and most judge-dashboard headings are English (`BailHeatmap.tsx` lines 538–549; `BailDistribution.tsx` lines 103–107; `SolanaAuditFeed.tsx` lines 156–157; `JudgeDashboard.tsx` lines 166–167). Translating them does not change data.

7. **Mobile layout.** Public shell is `max-w-[1440px] px-8` with `grid-cols-4` metrics (`App.tsx` line 64; `MetricsBar.tsx` line 77) and a fixed `w-72` audit column (`SolanaAuditFeed.tsx` line 151). Stack metrics and move the audit feed below the main column on small screens. Same sections, same order of information.

8. **Maps.** Keep SVG maps. Treat median `0` as no data (neutral fill + “No cases in range”) so empty Boston neighborhoods are not colored as the cheapest bail. Keep hover tooltips.

9. **Distribution.** Keep both charts. Optionally render the unused per-category histograms already returned by the API, behind the same “By crime category” heading, so the extra compute is visible. If histograms stay unused, stop computing them (4.7).

10. **Chat.** Keep sheet, mic, and read-aloud. Do not wipe the transcript on close unless that is desired (`GeminiChat.tsx` lines 31–41 currently clears messages). Persist nothing sensitive.

11. **Methodology button** (`BailHeatmap.tsx` lines 579–582) has no handler. Either wire a short methodology note (CSV/Mongo, median definition, BMC mapping) or leave the control but make it do something. Do not remove the control without a product decision.

12. **Document title** is still “Public Data Dashboard Design” (`frontend/index.html` line 6). Rename to BailLens; no feature change.

13. **Judge PDF.** Keep download. `html-to-image` + jsPDF is already the implementation (`JudgeDashboard.tsx` lines 70–98). Lazy-load it (4.14). The 400 ms wait before capture (line 75) can stay if charts need a frame to settle.

14. **Language + region controls.** Keep Massachusetts/Boston tabs and the language menu. They are already compact.

No feature should be removed to achieve these UI changes.

---

## 6. What not to cut

- Public dashboard, date filter, metrics, MA/Boston maps, grid toggle, distribution charts
- Judge lookup, AI brief, brief TTS
- Judge login, judge dashboard, PDF report
- Solana audit feed, Explorer links, verify box, fund status
- AI assistant, voice input, ElevenLabs playback
- i18n (en/es/pt/zh)
- Mongo as primary store and CSV as fallback / current heatmap source
- Anchor program, certification hashes, fund instructions, credential mint
- `/analytics/outliers`, `/bias-summary`, `/ai_briefs` even if the current UI does not list them
- `canonical_county` / `canonical_boston` fields and court-name maps
- Known-signature fallback only as a temporary Explorer aid; do not treat it as a substitute for live verify
- CSV file itself (offline demo + fallback)
- Defendant-level source fields in storage (privacy handling is a separate policy task; do not drop columns as an “optimization”)

Do not replace Recharts with Chart.js, or SVG maps with Mapbox, as part of optimization. That would change the product stack without a measured need.

Do not drop CSV because Mongo is up. Fallback is a stated requirement.

Do not switch exact medians to approximate `$median` without accepting numeric drift.

---

## 7. Suggested implementation order

1. **Stop the 10 s hangs and 404s.** Proxy or remove `/tx` calls; shorten blockchain timeouts; show fund/verify unavailable. Feature-identical, largest perceived win.
2. **Fix `$bucket` default** so Mongo distribution works; add a test. Then decide Mongo vs CSV inclusion rules before changing any displayed totals.
3. **Cache the CSV in process memory.** Immediate, no UI change.
4. **Add Mongo indexes** (`file_date`, `judge`, `id`, `crime_committed`, `solana_tx`).
5. **Batch the audit feed** into one backend response; look up `solana_tx` by numeric `id`.
6. **Lazy-load judge/PDF/chat chunks**; remove unused npm deps and dead Figma/UI files; keep lockfile updated.
7. **Make category counts a Mongo `$group`**; stop shipping unused histograms or display them.
8. **Rewrite outliers/bias without full pandas scans**; lazy-import pandas.
9. **Async Gemini + shared HTTPX client**; do not block API import on Gemini.
10. **Heatmap from Mongo** only after median comparison with current CSV output.
11. **UI pass:** empty states, judge typeahead, i18n coverage, mobile stack, no-data map colors. Same IA.
12. **Optional:** combined dashboard endpoint; git history rewrite; README/lockfile hygiene; portable blockchain env.

Measure again after steps 1–6: dashboard waterfall, `frontend/dist` gzip, `node_modules` size, and `/analytics/distribution` Mongo path.

---

## 8. Blockers and uncertainties

- Frontend dev server was not running; UI behavior was inferred from source, not from a live browser session.
- `frontend/dist` was measured as found on disk; it was not rebuilt from the current working tree.
- Gemini and ElevenLabs latency were not measured (would consume API quota).
- Remote Solana audit host `45.77.109.231:3000` was unreachable from this machine; on-chain account sizes and Explorer link validity were not rechecked.
- `svg-34a8h8vc18.ts` vs `svg-byvhlmd0w1.ts` were not byte-compared.
- Exact post-split bundle savings are estimates until a production rebuild.
- Working tree has uncommitted env-loading and gitignore edits; measurements reflect the running backend and current source, which may differ from `origin/main`.
- Chat quality is limited by stub `JUDGES_DATA`; changing that changes answers.
- Grid and Boston placeholder medians are currently part of what the UI shows; replacing them is a data change.

---

## 9. Citation index (non-obvious claims)

| Claim | Source |
|---|---|
| App composition and default `dateRange="all"` | `frontend/src/app/App.tsx` lines 25–32, 67–117 |
| Vite `/api` proxy | `frontend/vite.config.ts` lines 23–30 |
| FastAPI routers, no `/tx` | `backend/app/main.py` lines 24–32; live 404 |
| Mongo-then-CSV fallback | `backend/app/routes/analytics.py` lines 29–81 |
| Heatmap CSV-only | `analytics.py` lines 173–175 |
| `$bucket` default 50000 | `aggregations.py` lines 16, 125–130; live `OperationFailure` |
| `$bucket` default rule | https://www.mongodb.com/docs/manual/reference/operator/aggregation/bucket/ |
| `$push` 100 MB cap, no disk spill | https://www.mongodb.com/docs/manual/reference/operator/aggregation/push/ |
| `$median` approximate, MongoDB 7.0+ | https://www.mongodb.com/docs/manual/reference/operator/aggregation/median/ |
| No indexes ⇒ collection scan | https://www.mongodb.com/docs/manual/indexes/; live explain `COLLSCAN` |
| CSV reload every call | `csv_heatmap.py` lines 129–134 |
| Audit N+1 | `SolanaAuditFeed.tsx` lines 47–86 |
| `/tx` client path | `api.ts` lines 162–168 |
| Blockchain `/tx` uses `record_id` | `blockchain/server.js` lines 128–133 |
| Fund/verify proxy timeout 10 s | `blockchain.py` lines 6–7, 21–23 |
| Known verify short-circuit | `blockchain.py` lines 12–18, 34–38 |
| Chat stub judges | `judges_data.py`; `chat.py` lines 31–33 |
| Sync Gemini in `async def` | `chat.py` lines 18, 45–47 |
| FastAPI `def` vs `async def` | https://fastapi.tiangolo.com/async/ |
| Gen AI async client | https://googleapis.github.io/python-genai/ |
| HTTPX client reuse | https://www.python-httpx.org/async/ |
| PyMongo constructor non-blocking | https://pymongo.readthedocs.io/en/stable/api/pymongo/mongo_client.html |
| React lazy | https://react.dev/reference/react/lazy |
| Vite 6 production build | https://v6.vite.dev/guide/build.html |
| Tailwind source scanning | https://tailwindcss.com/docs/detecting-classes-in-source-files |
| Unused MUI | `frontend/package.json` lines 11–14; no `@mui` imports under `frontend/src` |
| Grid synthetic data | `BailHeatmap.tsx` lines 163–185 |
| Boston placeholder merge | `BostonMapInteractive.tsx` lines 13–30, 138–140 |
| Category histograms unused in UI | `BailDistribution.tsx` lines 71, 151–174 |
| Full-collection pandas | `outliers.py` lines 10–16; `bias.py` lines 9–14 |
| Hard-coded Solana keypair path | `blockchain/server.js` lines 35–36 |
| Serial Solana sync | `syncToSolana.js` lines 57–100 |
| PDA `init` audit account | `blockchain/programs/baillens/src/lib.rs` lines 131–138 |
