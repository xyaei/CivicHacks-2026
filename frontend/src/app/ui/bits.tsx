import { motion, useReducedMotion } from "motion/react";
import { ShieldCheck, ShieldAlert, Clock, ExternalLink } from "lucide-react";
import type { ChargeComparison, JudgeCase, VerifyStatus } from "../api";
import { explorerTxUrl } from "../api";
import { href } from "../route";
import { shortMoney } from "./scale";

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
  pending: { text: "Not certified yet", cls: "bg-[#f0f0f0] text-[var(--bl-ink-2)]", Icon: Clock },
  mismatch: { text: "Changed since certified", cls: "bg-[#f9e0e0] text-[#b50909]", Icon: ShieldAlert },
  untrusted: { text: "Unknown signer", cls: "bg-[#faf3d1] text-[#7a591a]", Icon: ShieldAlert },
  not_found: { text: "Not found", cls: "bg-[#f0f0f0] text-[var(--bl-ink-2)]", Icon: ShieldAlert },
  onchain_only: { text: "On chain only", cls: "bg-[#faf3d1] text-[#7a591a]", Icon: ShieldAlert },
  invalid_id: { text: "Not a record ID", cls: "bg-[#f0f0f0] text-[var(--bl-ink-2)]", Icon: ShieldAlert },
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
export function Benchmark({ rows, minCases = 10, youLabel = "This judge" }: { rows: ChargeComparison[]; minCases?: number; youLabel?: string }) {
  const reduce = useReducedMotion();
  const max = Math.max(1, ...rows.flatMap((r) => [r.your ?? 0, r.peers ?? 0]));
  if (!rows.length) return <p className="text-sm text-[var(--bl-ink-2)]">No charges with bail for this selection.</p>;
  return (
    <div>
      <div className="mb-3 flex gap-4 text-xs text-[var(--bl-ink-2)]">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-[var(--bl-blue)]" />{youLabel}</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-[#a9aeb1]" />Other judges</span>
      </div>
      <ul className="space-y-4">
        {rows.map((r, i) => (
          <li key={r.category} className={r.enoughData ? "" : "opacity-60"}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="truncate text-sm font-medium text-[var(--bl-ink)]">{r.category}</p>
              {!r.enoughData && <p className="shrink-0 text-xs text-[var(--bl-ink-2)]">Fewer than {minCases} cases on one side</p>}
            </div>
            {[
              { v: r.your, n: r.yourCount, color: "var(--bl-blue)" },
              { v: r.peers, n: r.peerCount, color: "#a9aeb1" },
            ].map((bar, j) => (
              <div key={j} className="mt-1 flex items-center gap-2">
                <div className="h-3 flex-1 overflow-hidden rounded-sm bg-[#f0f2f4]">
                  <motion.div
                    className="h-full rounded-sm"
                    style={{ background: bar.color }}
                    initial={reduce ? false : { width: 0 }}
                    animate={{ width: `${((bar.v ?? 0) / max) * 100}%` }}
                    transition={{ duration: 0.5, delay: reduce ? 0 : i * 0.04 }}
                  />
                </div>
                <p className="w-28 shrink-0 text-right text-xs tabular-nums text-[var(--bl-ink-2)]">
                  <span className="font-semibold text-[var(--bl-ink)]">{shortMoney(bar.v)}</span> from {bar.n.toLocaleString()}
                </p>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CaseTable({ cases }: { cases: JudgeCase[] }) {
  if (!cases.length) return <p className="py-6 text-sm text-[var(--bl-ink-2)]">No cases in this selection.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-[var(--bl-line)] text-left text-xs text-[var(--bl-ink-2)]">
            <th className="py-2 pr-3 font-medium">Filed</th>
            <th className="py-2 pr-3 font-medium">Court</th>
            <th className="py-2 pr-3 font-medium">Charge</th>
            <th className="py-2 pr-3 text-right font-medium">Bail</th>
            <th className="py-2 font-medium">Record</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.record_id} className="border-b border-[#eef0f2] align-top">
              <td className="whitespace-nowrap py-2 pr-3 tabular-nums">{c.file_date ?? "—"}</td>
              <td className="py-2 pr-3">{c.court ?? "—"}</td>
              <td className="max-w-[18rem] py-2 pr-3">{c.charge ?? "—"}</td>
              <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums">
                {c.bond !== null ? shortMoney(c.bond) : c.cash !== null ? `${shortMoney(c.cash)} cash` : c.release_decision ?? "None set"}
              </td>
              <td className="whitespace-nowrap py-2">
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
