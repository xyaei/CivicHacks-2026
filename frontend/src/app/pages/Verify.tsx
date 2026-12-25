import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Check, X } from "lucide-react";
import { fetchAuditFeed, fetchVerifyRecord, type AuditFeedRecord, type VerifyRecordResult } from "../api";
import { ExplorerButton, Panel, StatusPill } from "../ui/bits";
import { go, href } from "../route";
import { shortDate } from "../format";

const short = (h?: string) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : "—");

// The records this visitor has checked, kept in their own browser.
type Check = { id: string; status: string; at: number };
const HISTORY_KEY = "bl-verify-history";
function loadHistory(): Check[] {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(v) ? v.filter((h) => h && typeof h.id === "string").slice(0, 12) : [];
  } catch {
    return [];
  }
}
function saveHistory(list: Check[]) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* storage can be off */ }
}
function timeAgo(at: number) {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function Verify({ recordId }: { recordId?: string }) {
  const [input, setInput] = useState(recordId ?? "");
  const [result, setResult] = useState<VerifyRecordResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [feed, setFeed] = useState<AuditFeedRecord[] | null>(null);
  const [history, setHistory] = useState<Check[]>(loadHistory);

  useEffect(() => {
    fetchAuditFeed(12).then(setFeed).catch(() => setFeed([]));
  }, []);
  useEffect(() => {
    setInput(recordId ?? "");
    setResult(null);
    setError(null);
    if (!recordId) return;
    setLoading(true);
    fetchVerifyRecord(recordId)
      .then((r) => {
        setResult(r);
        // remember this check on this device
        setHistory((old) => {
          const next = [{ id: r.record_id || recordId, status: r.status, at: Date.now() }, ...old.filter((h) => h.id !== (r.record_id || recordId))].slice(0, 12);
          saveHistory(next);
          return next;
        });
      })
      .catch(() => setError("The blockchain check is unavailable right now. Try again in a minute."))
      .finally(() => setLoading(false));
  }, [recordId]);

  return (
    <div className="mx-auto max-w-[1100px] px-4 pb-16 md:px-8">
      <div className="pb-6 pt-8">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--bl-navy)] md:text-4xl">Verify a record</h1>
        <p className="mt-2 text-[var(--bl-ink-2)]">Enter a record ID to confirm it still matches the fingerprint stored on the Solana blockchain.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <Panel className="p-5 md:p-6 lg:self-start">
        <form
          className="flex max-w-xl flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            const id = input.trim();
            if (id) go({ page: "verify", recordId: id });
          }}
        >
          <label htmlFor="rid" className="sr-only">Record ID</label>
          <input
            id="rid"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Record ID, like MA-16722766 or NY-…"
            className="flex-1 rounded-md border border-[var(--bl-line)] px-3 py-2 text-sm focus:border-[var(--bl-blue)]"
            autoComplete="off"
          />
          <button type="submit" className="rounded-md bg-[var(--bl-blue)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--bl-navy)]">
            Check record
          </button>
        </form>

        {loading && <p className="mt-5 text-sm text-[var(--bl-ink-2)]">Checking the blockchain…</p>}
        {error && <p className="mt-5 text-sm text-[var(--bl-red)]">{error}</p>}
        {result && <Trace result={result} />}
        {!result && !loading && !error && <p className="mt-4 text-sm text-[var(--bl-ink-2)]">Record IDs are listed with each case on the Judges page.</p>}
      </Panel>

      <Panel className="p-5 lg:self-start">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Your checks</h2>
          {history.length > 0 && (
            <button type="button" className="text-xs font-medium text-[var(--bl-ink-2)] hover:text-[var(--bl-navy)]" onClick={() => { setHistory([]); saveHistory([]); }}>
              Clear
            </button>
          )}
        </div>
        {history.length ? (
          <ul className="mt-3 space-y-1">
            {history.map((h) => (
              <li key={h.id}>
                <a href={href({ page: "verify", recordId: h.id })} className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-[#f5f0e9] ${h.id === recordId ? "bg-[var(--bl-sky)]" : ""}`}>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-[var(--bl-navy)]">{h.id}</span>
                    <span className="block text-xs text-[var(--bl-ink-2)]">{timeAgo(h.at)}</span>
                  </span>
                  <span className={`size-2.5 shrink-0 rounded-full ${h.status === "verified" ? "bg-[var(--bl-green)]" : h.status === "mismatch" ? "bg-[var(--bl-red)]" : "bg-[#c9bfae]"}`} title={h.status} />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-[var(--bl-ink-2)]">Records you check appear here, on this device only.</p>
        )}
      </Panel>
      </div>

      <Panel className="mt-6 p-5 md:p-6">
        <h2 className="font-semibold">Recently certified</h2>
        <p className="mt-1 text-sm text-[var(--bl-ink-2)]">Open any transaction on Solana Explorer to see the fingerprint that was written, and when.</p>
        <ul className="mt-4 divide-y divide-[#eee7dd]">
          {(feed ?? []).map((r) => (
            <li key={r.record_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <a href={href({ page: "verify", recordId: r.record_id })} className="font-semibold text-[var(--bl-blue)] hover:underline">
                  {r.record_id}
                </a>
                <p className="text-xs text-[var(--bl-ink-2)]">
                  Certified {r.certified_at ? shortDate(r.certified_at) : ""}
                  {r.batch_id ? ` in batch ${r.batch_id}` : ""}
                </p>
              </div>
              <ExplorerButton tx={r.transaction} />
            </li>
          ))}
          {feed && !feed.length && <li className="py-4 text-sm text-[var(--bl-ink-2)]">No certified records yet.</li>}
          {!feed && <li className="py-4 text-sm text-[var(--bl-ink-2)]">Loading…</li>}
        </ul>
      </Panel>
    </div>
  );
}

function Trace({ result }: { result: VerifyRecordResult }) {
  const reduce = useReducedMotion();
  const ok = result.status === "verified";
  const steps = [
    { title: "Fingerprint the record", text: `Its court fields are hashed the same way every time: ${short(result.computed_hash)}`, done: Boolean(result.computed_hash) },
    result.mode === "merkle"
      ? { title: "Fold it into its batch", text: `The record is one of up to 4,096 in batch ${result.batch_id ?? "—"}. Its proof leads to the batch fingerprint.`, done: ok }
      : { title: "Look up its own entry", text: "This record was certified on its own.", done: ok },
    { title: "Compare with Solana", text: `The fingerprint on chain is ${short(result.onchain_root || result.onchain_hash)}.`, done: ok },
  ];
  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold text-[var(--bl-navy)]">{result.record_id}</h2>
        <StatusPill status={result.status} />
      </div>
      <ol className="mt-5 space-y-0">
        {steps.map((s, i) => (
          <motion.li
            key={s.title}
            className="relative flex gap-4 pb-5 last:pb-0"
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: reduce ? 0 : 0.15 * i }}
          >
            {i < steps.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-1.5rem)] w-px bg-[var(--bl-line)]" aria-hidden />}
            <span className={`grid size-7 shrink-0 place-items-center rounded-full ${s.done ? "bg-[var(--bl-green)] text-white" : "bg-[#eee7dd] text-[var(--bl-ink-2)]"}`}>
              {s.done ? <Check className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />}
            </span>
            <div>
              <p className="font-semibold">{s.title}</p>
              <p className="text-sm text-[var(--bl-ink-2)] break-all">{s.text}</p>
            </div>
          </motion.li>
        ))}
      </ol>
      {result.detail && <p className="mt-4 text-sm text-[var(--bl-ink-2)]">{result.detail}</p>}
      {result.status === "pending" && <p className="mt-4 text-sm text-[var(--bl-ink-2)]">This record is in the database but has not been written to the blockchain yet. New records are certified every hour.</p>}
      {result.status === "mismatch" && <p className="mt-4 text-sm text-[var(--bl-red)]">This record no longer matches what was certified. It was changed after certification.</p>}
      {result.transaction && (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <ExplorerButton tx={result.transaction} label="See it on Solana Explorer" />
          {result.certified_at && <p className="text-sm text-[var(--bl-ink-2)]">Certified {shortDate(result.certified_at)}</p>}
        </div>
      )}
      {result.transaction && result.mode === "merkle" && (
        <p className="mt-3 max-w-2xl text-xs text-[var(--bl-ink-2)]">
          On Solana Explorer, open <span className="font-medium text-[var(--bl-ink)]">Baillens: Log Record</span>. Its Record Id is the batch
          ({result.batch_id ?? "B…"}) and its Record Hash is the batch fingerprint shown above.
        </p>
      )}
    </div>
  );
}
