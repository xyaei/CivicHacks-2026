import { ArrowLeft } from "lucide-react";
import { motion } from "motion/react";
import type { CountyDetail } from "../api";
import { href } from "../route";
import { Panel } from "./bits";
import { BAIL_STEPS, shortMoney } from "./scale";

// One county in depth: how many cases, how often bail was set, how amounts spread,
// and which charges, courts and judges make up its record.
export function CountyPanel({ detail, name, state, onBack }: { detail: CountyDetail | null; name: string; state: string; onBack: () => void }) {
  const d = detail;
  const maxBucket = Math.max(1, ...(d?.buckets ?? [0]));
  const pct = d && d.total_cases ? Math.round((d.with_bail / d.total_cases) * 100) : null;
  return (
    <Panel className="flex flex-col p-5 lg:min-h-0 lg:flex-1">
      <button type="button" onClick={onBack} className="-ml-1 flex w-fit items-center gap-1 rounded px-1 text-sm text-[var(--bl-blue)] hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> All counties
      </button>
      <h2 className="mt-2 text-xl font-bold text-[var(--bl-navy)]">{name} County</h2>
      {!d ? (
        <p className="mt-4 text-sm text-[var(--bl-ink-2)]">Loading…</p>
      ) : (
        <div className="mt-3 min-h-0 flex-1 space-y-5 overflow-y-auto pr-1 lg:pb-12">
          <div className="grid grid-cols-3 gap-3">
            <Fact label="Cases" value={d.total_cases.toLocaleString()} />
            <Fact label="Bail set" value={pct === null ? "—" : `${pct}%`} />
            <Fact label="Median bail" value={shortMoney(d.median_bond)} />
          </div>

          {d.with_bail > 0 && (
            <section>
              <h3 className="text-sm font-semibold">Bail amounts</h3>
              <p className="text-xs text-[var(--bl-ink-2)]">{d.with_bail.toLocaleString()} cases where bail was set</p>
              <div className="mt-2 space-y-1">
                {BAIL_STEPS.map((s, i) => (
                  <div key={s.label} className="flex items-center gap-2 text-xs">
                    <span className="w-20 shrink-0 text-[var(--bl-ink-2)]">{s.label}</span>
                    <div className="h-3 flex-1 rounded-sm bg-[#eee7dd]">
                      <motion.div initial={{ width: 0 }} animate={{ width: `${((d.buckets[i] ?? 0) / maxBucket) * 100}%` }} transition={{ duration: 0.5, delay: i * 0.03 }} className="h-full rounded-sm" style={{ background: s.color }} />
                    </div>
                    <span className="w-10 shrink-0 text-right tabular-nums">{(d.buckets[i] ?? 0).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {d.charges.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold">Most common charges</h3>
              <ul className="mt-1.5 space-y-1.5 text-sm">
                {d.charges.map((c) => (
                  <li key={c.charge} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate" title={c.charge}>{c.charge}</span>
                    <span className="shrink-0 text-right text-xs tabular-nums text-[var(--bl-ink-2)]">
                      {c.cases.toLocaleString()} · <span className="font-semibold text-[var(--bl-ink)]">{c.median !== null ? shortMoney(c.median) : "—"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {d.judges.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold">Judges with the most cases</h3>
              <ul className="mt-1.5 space-y-1.5 text-sm">
                {d.judges.map((j) => (
                  <li key={j.judge} className="flex items-baseline justify-between gap-3">
                    <a href={href({ page: "judges", state, judge: j.judge })} className="min-w-0 truncate text-[var(--bl-blue)] hover:underline">{j.judge}</a>
                    <span className="shrink-0 text-right text-xs tabular-nums text-[var(--bl-ink-2)]">
                      {j.cases.toLocaleString()} · <span className="font-semibold text-[var(--bl-ink)]">{j.median !== null ? shortMoney(j.median) : "—"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {d.courts.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold">Courts</h3>
              <ul className="mt-1.5 space-y-1 text-sm">
                {d.courts.map((c) => (
                  <li key={c.court} className="flex justify-between gap-3">
                    <span className="truncate">{c.court}</span>
                    <span className="shrink-0 text-xs tabular-nums text-[var(--bl-ink-2)]">{c.cases.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="text-xs text-[var(--bl-ink-2)]">Counts are cases; amounts are medians where bail was set, shown with at least {d.minCases ?? 10} amounts.</p>
        </div>
      )}
    </Panel>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-[var(--bl-paper)] px-3 py-2">
      <p className="text-[11px] text-[var(--bl-ink-2)]">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-[var(--bl-navy)]">{value}</p>
    </div>
  );
}
