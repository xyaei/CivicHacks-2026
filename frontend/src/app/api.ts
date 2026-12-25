const API_BASE =
  (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_API_URL) || "/api";

// Public reads are kept for a few minutes, so going back to a state or page is instant and two
// parts of the page asking for the same thing share one request.
const memo = new Map<string, { at: number; p: Promise<any> }>();
const MEMO_MS = 5 * 60 * 1000;

async function request(path: string, opts?: RequestInit) {
  if (!opts && path.startsWith("/analytics/")) {
    const hit = memo.get(path);
    if (hit && Date.now() - hit.at < MEMO_MS) return hit.p;
    const p = load(path);
    memo.set(path, { at: Date.now(), p });
    p.catch(() => memo.delete(path));
    return p;
  }
  return load(path, opts);
}

async function load(path: string, opts?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, opts);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `Request failed (${res.status})`);
  }
  return res.json();
}

function analyticsQuery(dateRange: string, state = "MA", crime?: string | null) {
  const params = new URLSearchParams({ date_range: dateRange, state });
  if (crime) params.set("crime", crime);
  return params.toString();
}

export interface Summary {
  state?: string;
  total_cases: number;
  cases_with_bond: number;
  median_bond: number | null;
  mean_bond: number | null;
  median_cash: number | null;
  most_common_charge: string;
  data_through: string | null;
  source: "database" | "csv_snapshot" | "unavailable";
}

export async function fetchSummary(dateRange: string, state = "MA", crime?: string | null): Promise<Summary> {
  return request(`/analytics/summary?${analyticsQuery(dateRange, state, crime)}`);
}

export async function fetchDistribution(dateRange: string, state = "MA", crime?: string | null) {
  return request(`/analytics/distribution?${analyticsQuery(dateRange, state, crime)}`);
}

export interface DistributionByCategoryEntry {
  category: string;
  count: number;
  medianBail?: number | null; // null when fewer than the minimum number of cases
  histogram: { range: string; count: number }[];
}

export async function fetchDistributionByCategory(
  dateRange: string,
  state = "MA",
  crime?: string | null,
): Promise<DistributionByCategoryEntry[]> {
  const data = await request(`/analytics/distribution-by-category?${analyticsQuery(dateRange, state, crime)}`);
  return Array.isArray(data) ? data : [];
}

export async function fetchCategories(): Promise<string[]> {
  const data = await request("/analytics/categories");
  return Array.isArray(data?.categories) ? data.categories : [];
}

export interface GridCell {
  location: string;
  category: string;
  medianBail: number | null; // null when fewer than minCases
  count: number;
  cases?: number;
  enoughData?: boolean;
}

export interface GridResponse {
  state: string;
  locations: string[];
  categories: string[];
  cells: GridCell[];
  minCases?: number;
  source?: string;
}

export async function fetchGrid(dateRange: string, state = "MA", crime?: string | null): Promise<GridResponse> {
  const data = await request(`/analytics/grid?${analyticsQuery(dateRange, state, crime)}`);
  return {
    state: data?.state ?? state,
    locations: Array.isArray(data?.locations) ? data.locations : [],
    categories: Array.isArray(data?.categories) ? data.categories : [],
    cells: Array.isArray(data?.cells) ? data.cells : [],
    minCases: data?.minCases,
    source: data?.source,
  };
}

export async function fetchJudges(state = "MA", dateRange = "all", crime?: string | null) {
  return request(`/analytics/judges?${analyticsQuery(dateRange, state, crime)}`);
}

export interface ChargeComparison {
  category: string;
  your: number | null;
  peers: number | null;
  courtAvg: number | null;
  yourCount: number;
  peerCount: number;
  enoughData: boolean;
}

export interface JudgeStats {
  judge: string;
  bailComparison: ChargeComparison[];
  trendData: { label: string; your: number | null; peers: number | null; yourCount?: number }[];
  minCases?: number;
  source?: string;
}

export async function fetchJudgeStats(
  judge: string,
  dateRange: string = "all",
  state = "MA",
  crime?: string | null,
): Promise<JudgeStats> {
  return request(
    `/analytics/judge-stats?judge=${encodeURIComponent(judge)}&${analyticsQuery(dateRange, state, crime)}`
  );
}

export interface AreaMedian {
  name: string;
  medianBail: number | null; // null when fewer than minCases bail amounts
  cases: number; // every case in the area
  withBail?: number; // cases where bail was set
  enoughData: boolean;
}

export interface CountyDetail {
  state: string;
  county: string;
  total_cases: number;
  with_bail: number;
  median_bond: number | null;
  median_cash: number | null;
  buckets: number[];
  charges: { charge: string; cases: number; withBail: number; median: number | null }[];
  courts: { court: string; cases: number }[];
  judges: { judge: string; cases: number; withBail: number; median: number | null }[];
  minCases?: number;
}

export async function fetchCountyDetail(state: string, county: string, dateRange: string, crime?: string | null): Promise<CountyDetail> {
  const q = new URLSearchParams({ state, county, date_range: dateRange });
  if (crime) q.set("crime", crime);
  return request(`/analytics/county?${q}`);
}

export interface HeatmapData {
  state?: string;
  massachusetts: AreaMedian[];
  boston: AreaMedian[];
  counties?: AreaMedian[];
  minCases?: number;
  data_through?: string | null;
  source?: string;
}

export async function fetchHeatmap(dateRange: string, state = "MA", crime?: string | null): Promise<HeatmapData> {
  return request(`/analytics/heatmap?${analyticsQuery(dateRange, state, crime)}`);
}

export interface StateSummary {
  state: string;
  total_cases: number;
  median_bond: number | null;
  cases_with_bond?: number;
  data_through?: string | null;
}

/** Every state's totals, plus how many records are certified on Solana (null when unknown). */
export async function fetchStatesOverview(dateRange: string, crime?: string | null): Promise<{ states: StateSummary[]; certified: number | null }> {
  const q = new URLSearchParams({ date_range: dateRange });
  if (crime) q.set("crime", crime);
  const data = await request(`/analytics/states?${q.toString()}`);
  return { states: Array.isArray(data?.states) ? data.states : [], certified: typeof data?.certified === "number" ? data.certified : null };
}

export async function fetchStateSummaries(dateRange: string): Promise<StateSummary[]> {
  const data = await request(`/analytics/states?date_range=${encodeURIComponent(dateRange)}`);
  return Array.isArray(data?.states) ? data.states : [];
}

export async function fetchTts(text: string): Promise<Blob> {
  const res = await fetch(`${API_BASE}/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: text.slice(0, 5000) }),
  });
  if (!res.ok) throw new Error((await res.text()) || "TTS failed");
  return res.blob();
}

/** Fetch TTS and play; resolves when playback ends. */
export function playTts(text: string): Promise<void> {
  return fetchTts(text).then((blob) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    return new Promise((resolve, reject) => {
      audio.onended = () => {
        URL.revokeObjectURL(url);
        resolve();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        reject(audio.error);
      };
      audio.play();
    });
  });
}

export async function fetchChat(
  question: string,
  language?: string
): Promise<{ response: string }> {
  return request("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question: question.slice(0, 300),
      language: language || "en",
    }),
  });
}

/** AI explanation of one judge and charge. The server computes every number itself. */
export async function fetchOutlierBrief(
  judge: string,
  charge: string,
  language?: string,
  state = "MA",
): Promise<{ ai_summary: string; ratio: number | null; judge_cases: number; peer_cases: number }> {
  const q = new URLSearchParams({ judge, charge, language: language || "en", state });
  return request(`/analytics/outlier-brief?${q}`);
}

export interface JudgePattern {
  judge: string;
  charge: string;
  judge_median: number;
  peer_median: number;
  ratio: number;
  judge_cases: number;
  peer_cases: number;
  direction: "higher" | "lower";
  status: string;
}

export async function fetchOutliers(state = "MA"): Promise<JudgePattern[]> {
  try {
    const data = await request(`/analytics/outliers?state=${encodeURIComponent(state)}`);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

// ——— Blockchain (proxied via backend, read only) ———

export const RECENT_RECORDS_LIMIT = 10;
export const SOLANA_CLUSTER = (import.meta as any).env?.VITE_SOLANA_CLUSTER || "devnet";

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=${SOLANA_CLUSTER}`;
}

export interface FundStatus {
  fund_address?: string;
  balance_sol?: number;
  total_contributed_sol?: number;
  total_disbursed_sol?: number;
  cases_funded?: number;
}

export type VerifyStatus = "verified" | "mismatch" | "pending" | "untrusted" | "not_found" | "onchain_only" | "invalid_id";

export interface VerifyRecordResult {
  record_id: string;
  status: VerifyStatus;
  mode?: "single" | "merkle";
  batch_id?: string;
  onchain_hash?: string;
  onchain_root?: string;
  computed_hash?: string;
  certified_at?: string;
  authority?: string;
  transaction?: string;
  hash_version?: number;
  detail?: string;
}

export interface AuditFeedRecord {
  record_id: string;
  transaction: string;
  certified_at?: string;
  batch_id?: string;
}

/** Most recently certified records. Never padded with uncertified ones. */
export async function fetchAuditFeed(limit = RECENT_RECORDS_LIMIT): Promise<AuditFeedRecord[]> {
  const data = await request(`/analytics/audit-feed?limit=${limit}`);
  return Array.isArray(data?.records) ? data.records : [];
}

export async function fetchRecentRecordIds(limit = RECENT_RECORDS_LIMIT): Promise<string[]> {
  const data = await request(`/analytics/recent-record-ids?limit=${limit}`);
  return Array.isArray(data?.record_ids) ? data.record_ids : [];
}

export async function fetchVerifyRecord(recordId: string): Promise<VerifyRecordResult> {
  return request(`/blockchain/verify/${encodeURIComponent(recordId)}`);
}

/** The real Solana transaction that certified the record (or its batch). Never a hash. */
export async function fetchTransactionForRecord(recordId: string): Promise<{ transaction: string; batch_id?: string }> {
  return request(`/blockchain/tx/${encodeURIComponent(recordId)}`);
}

/** The bail fund is an experimental devnet feature; this fails when the server has it turned off. */
export async function fetchFundStatus(): Promise<FundStatus> {
  return request("/blockchain/fund-status");
}

// ---- judge lookup ----
export interface JudgeCase {
  record_id: string;
  case_number: string | null;
  file_date: string | null;
  court: string | null;
  charge: string | null;
  bond: number | null;
  cash: number | null;
  status: string | null;
  release_decision: string | null;
  certified: boolean;
  transaction: string | null;
}

export interface JudgeCasesPage {
  judge: string;
  state: string;
  total: number;
  page: number;
  page_size: number;
  cases: JudgeCase[];
  source: string;
}

export async function fetchJudgeCases(judge: string, state = "MA", page = 1, dateRange = "all"): Promise<JudgeCasesPage> {
  const params = new URLSearchParams({ judge, state, page: String(page), date_range: dateRange });
  return request(`/analytics/judge-cases?${params}`);
}

export interface JudgeProfileInfo {
  judge: string;
  state: string;
  courts: { court: string; cases: number; first: string | null; last: string | null }[];
  court_count?: number;
  first: string | null;
  last: string | null;
}

export async function fetchJudgeProfile(judge: string, state: string): Promise<JudgeProfileInfo> {
  return request(`/analytics/judge-profile?judge=${encodeURIComponent(judge)}&state=${encodeURIComponent(state)}`);
}

/** Fetch what a visitor is likely to open next (each state's figures and map, and its judges)
 *  in the background, a few at a time, so clicking a state or the Judges tab shows data at once. */
export function prefetchStates(states: string[]) {
  const jobs: (() => Promise<unknown>)[] = [];
  for (const st of states) {
    jobs.push(() => fetchSummary("all", st), () => fetchHeatmap("all", st), () => fetchJudges(st, "all"));
  }
  let running = 0;
  const next = () => {
    while (running < 2 && jobs.length) {
      const job = jobs.shift()!;
      running++;
      job().catch(() => undefined).finally(() => { running--; next(); });
    }
  };
  const start = () => next();
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
  if (idle) idle(start); else setTimeout(start, 300);
}
