import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ShieldCheck, ShieldAlert, Clock, ExternalLink } from "lucide-react";
import type { ChargeComparison, JudgeCase, VerifyStatus } from "../api";
import { explorerTxUrl } from "../api";
import { href } from "../route";
import { shortMoney } from "./scale";
import { shortDate } from "../format";

export function Panel({ children, className = "", introTarget }: { children: React.ReactNode; className?: string; introTarget?: string }) {
  return <section data-intro-target={introTarget} className={`rounded-lg border border-[var(--bl-line)] bg-white ${className}`}>{children}</section>;
}

export function Stat({ value, label, note }: { value: string; label: string; note?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[1.75rem] font-bold leading-none tracking-tight text-[var(--bl-navy)] tabular-nums">{value}</p>
      <p className="mt-1.5 text-sm text-[var(--bl-ink-2)]">{label}</p>
      {note && <p className="mt-0.5 text-xs text-[var(--bl-ink-2)]/80">{note}</p>}
    </div>
  );
}

const PILL: Record<string, { text: string; cls: string; Icon: typeof ShieldCheck }> = {
  verified: { text: "Verified", cls: "bg-[#ecf3ec] text-[var(--bl-green-dark)]", Icon: ShieldCheck },
  pending: { text: "Not certified yet", cls: "bg-[#f1ece5] text-[var(--bl-ink-2)]", Icon: Clock },
  mismatch: { text: "Changed since certified", cls: "bg-[#f9e0e0] text-[#a8403d]", Icon: ShieldAlert },
  untrusted: { text: "Unknown signer", cls: "bg-[#f6ecdf] text-[#8a5f2f]", Icon: ShieldAlert },
  not_found: { text: "Not found", cls: "bg-[#f1ece5] text-[var(--bl-ink-2)]", Icon: ShieldAlert },
  onchain_only: { text: "On chain only", cls: "bg-[#f6ecdf] text-[#8a5f2f]", Icon: ShieldAlert },
  invalid_id: { text: "Not a record ID", cls: "bg-[#f1ece5] text-[var(--bl-ink-2)]", Icon: ShieldAlert },
};

export function StatusPill({ status }: { status: VerifyStatus | string }) {
  const p = PILL[status] ?? PILL.not_found;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${p.cls}`}>
      <p.Icon className="size-3.5" aria-hidden />
      {p.text}
    </span>
  );
}

export function ExplorerButton({ tx, label = "View on Solana Explorer" }: { tx: string; label?: string }) {
  return (
    <a
      href={explorerTxUrl(tx)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 rounded-md bg-[var(--bl-navy)] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[var(--bl-blue)]"
    >
      {label}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

/** One judge's median bail per charge next to every other judge, with case counts. */
/** Each charge on one line: this judge's median bail (blue dot) against other judges' (grey dot), on a shared scale. */
export function Benchmark({ rows, minCases = 10, youLabel = "This judge", limit }: { rows: ChargeComparison[]; minCases?: number; youLabel?: string; limit?: number }) {
  const reduce = useReducedMotion();
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="text-sm text-[var(--bl-ink-2)]">No charges with bail for this selection.</p>;
  const sorted = [...rows].sort((a, b) => Number(b.enoughData) - Number(a.enoughData) || (b.yourCount + b.peerCount) - (a.yourCount + a.peerCount));
  const shown = limit && !all ? sorted.slice(0, limit) : sorted;
  const max = Math.max(1, ...sorted.flatMap((r) => [r.your ?? 0, r.peers ?? 0]));
  const pos = (v: number | null) => `${Math.min(100, ((v ?? 0) / max) * 100)}%`;
  return (
    <div>
      <div className="mb-2 flex gap-4 text-xs text-[var(--bl-ink-2)]">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[var(--bl-blue)]" />{youLabel}</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-[#b5ab9e]" />Other judges</span>
        <span className="ml-auto">Faded: fewer than {minCases} cases</span>
      </div>
      <ul className="divide-y divide-[#f0ebe3]">
        {shown.map((r, i) => {
          const higher = r.enoughData && (r.your ?? 0) > (r.peers ?? 0) * 1.1;
          const lower = r.enoughData && (r.your ?? 0) < (r.peers ?? 0) * 0.9;
          return (
            <li key={r.category} className={`grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_6.5rem] items-center gap-3 py-2 ${r.enoughData ? "" : "opacity-45"}`} title={`${r.category}: ${youLabel.toLowerCase()} ${shortMoney(r.your)} from ${r.yourCount} cases, other judges ${shortMoney(r.peers)} from ${r.peerCount}`}>
              <p className="truncate text-sm text-[var(--bl-ink)]">{r.category}</p>
              <div className="relative h-5">
                <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[#e6dfd4]" />
                <motion.div
                  className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full"
                  style={{ background: higher ? "#c9734f" : lower ? "#6f9bd1" : "#c8c0b4", left: `min(${pos(r.your)}, ${pos(r.peers)})`, width: `calc(max(${pos(r.your)}, ${pos(r.peers)}) - min(${pos(r.your)}, ${pos(r.peers)}))` }}
                  initial={reduce ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: reduce ? 0 : 0.25 + i * 0.03 }}
                />
                <motion.span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#b5ab9e] shadow-sm" initial={reduce ? false : { left: "0%" }} animate={{ left: pos(r.peers) }} transition={{ duration: 0.5, delay: reduce ? 0 : i * 0.03 }} />
                <motion.span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[var(--bl-blue)] shadow" initial={reduce ? false : { left: "0%" }} animate={{ left: pos(r.your) }} transition={{ duration: 0.5, delay: reduce ? 0 : i * 0.03 }} />
              </div>
              <p className="text-right text-xs tabular-nums text-[var(--bl-ink-2)]">
                <span className="font-semibold text-[var(--bl-navy)]">{shortMoney(r.your)}</span> vs {shortMoney(r.peers)}
              </p>
            </li>
          );
        })}
      </ul>
      {limit && sorted.length > limit && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-2 text-sm font-medium text-[var(--bl-navy)] hover:underline">
          {all ? "Show fewer" : `Show all ${sorted.length} charges`}
        </button>
      )}
    </div>
  );
}

export function CaseTable({ cases }: { cases: JudgeCase[] }) {
  if (!cases.length) return <p className="py-6 text-sm text-[var(--bl-ink-2)]">No cases in this selection.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b border-[var(--bl-line)] text-left text-xs text-[var(--bl-ink-2)]">
            <th className="w-[5.6rem] py-2 pr-2 font-medium">Filed</th>
            <th className="py-2 pr-2 font-medium">Charge and court</th>
            <th className="w-[5.2rem] py-2 pr-2 text-right font-medium">Bail</th>
            <th className="w-[3.4rem] py-2 font-medium"><span className="sr-only">Record</span></th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.record_id} className="border-b border-[#eee7dd] align-top">
              <td className="whitespace-nowrap py-1.5 pr-2 text-xs tabular-nums text-[var(--bl-ink-2)]">{c.file_date ? shortDate(c.file_date) : "—"}</td>
              <td className="min-w-0 py-1.5 pr-2">
                <p className="truncate text-[var(--bl-ink)]" title={c.charge ?? undefined}>{c.charge ?? "—"}</p>
                <p className="truncate text-xs text-[var(--bl-ink-2)]">{c.court ?? "—"}</p>
              </td>
              <td className="truncate whitespace-nowrap py-1.5 pr-2 text-right font-medium tabular-nums">
                {c.bond !== null ? shortMoney(c.bond) : c.cash !== null ? `${shortMoney(c.cash)} cash` : <span className="font-normal text-[var(--bl-ink-2)]">{c.release_decision ?? "None set"}</span>}
              </td>
              <td className="whitespace-nowrap py-1.5">
                <a href={href({ page: "verify", recordId: c.record_id })} className="text-[var(--bl-blue)] underline-offset-2 hover:underline">
                  {c.certified ? "Verify" : "Details"}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-between text-sm text-[var(--bl-ink-2)]">
      <p>
        Page {page} of {pages.toLocaleString()}
      </p>
      <div className="flex gap-2">
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className="rounded-md border border-[var(--bl-line)] bg-white px-3 py-1 disabled:opacity-40">
          Newer
        </button>
        <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} className="rounded-md border border-[var(--bl-line)] bg-white px-3 py-1 disabled:opacity-40">
          Older
        </button>
      </div>
    </div>
  );
}

/** A small (i) button that shows a short note on hover, focus or tap. */
export function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label="What this shows"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="inline-flex size-[18px] items-center justify-center rounded-full border border-[var(--bl-line)] text-[11px] font-semibold italic leading-none text-[var(--bl-ink-2)] transition-colors hover:border-[var(--bl-navy)] hover:text-[var(--bl-navy)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--bl-navy)]"
      >
        i
      </button>
      <AnimatePresence>
        {open && (
          <motion.span
            role="tooltip"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.15 }}
            className="absolute left-1/2 top-full z-30 mt-2 w-64 -translate-x-1/2 rounded-md bg-[var(--bl-navy)] px-3 py-2 text-xs leading-snug text-white shadow-lg"
          >
            {text}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/** A dropdown of charge categories where several can be ticked at once. */
export function ChargePicker({ options, value, onChange }: { options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const label = !value.length ? "All charges" : value.length === 1 ? value[0] : `${value.length} charges`;
  const toggle = (c: string) => onChange(value.includes(c) ? value.filter((x) => x !== c) : [...value, c]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex min-w-[8.5rem] items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs transition-colors ${value.length ? "border-[var(--bl-navy)] bg-[#eef2fa] text-[var(--bl-navy)]" : "border-[var(--bl-line)] bg-white text-[var(--bl-ink)]"}`}
      >
        <span className="truncate">{label}</span>
        <svg viewBox="0 0 12 12" className={`size-2.5 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
            role="listbox"
            aria-multiselectable="true"
            className="absolute left-0 top-full z-40 mt-1 w-64 overflow-hidden rounded-lg border border-[var(--bl-line)] bg-white shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-[#eee7dd] px-3 py-2 text-xs text-[var(--bl-ink-2)]">
              <span>{value.length ? `${value.length} selected` : "Choose one or more"}</span>
              {value.length > 0 && <button type="button" className="font-medium text-[var(--bl-navy)] hover:underline" onClick={() => onChange([])}>Clear</button>}
            </div>
            <ul className="max-h-72 overflow-y-auto py-1">
              {options.map((c) => {
                const on = value.includes(c);
                return (
                  <li key={c}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-[#f6f2ec]">
                      <input type="checkbox" className="size-4 accent-[var(--bl-navy)]" checked={on} onChange={() => toggle(c)} />
                      <span className={on ? "font-medium text-[var(--bl-navy)]" : "text-[var(--bl-ink)]"}>{c}</span>
                    </label>
                  </li>
                );
              })}
              {!options.length && <li className="px-3 py-2 text-sm text-[var(--bl-ink-2)]">Loading charges…</li>}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
