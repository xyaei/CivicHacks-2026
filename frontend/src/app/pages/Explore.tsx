import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fetchCategories, fetchHeatmap, fetchStateSummaries, fetchSummary, type AreaMedian, type StateSummary, type Summary } from "../api";
import { Panel, Stat } from "../ui/bits";
import { UsMap, countyKey, type AreaValue } from "../ui/UsMap";
import { bailColor, shortMoney } from "../ui/scale";
import { shortDate } from "../format";

const STATE_NAMES: Record<string, string> = { MA: "Massachusetts", NY: "New York", PA: "Pennsylvania" };
const RANGES = [
  { value: "all", label: "All dates" },
  { value: "2y", label: "Last 2 years" },
  { value: "1y", label: "Last year" },
  { value: "6m", label: "Last 6 months" },
  { value: "90d", label: "Last 90 days" },
];

const selectCls = "rounded-md border border-[var(--bl-line)] bg-white px-3 py-2 text-sm text-[var(--bl-ink)] focus:border-[var(--bl-blue)]";

export function Explore() {
  const [dateRange, setDateRange] = useState("all");
  const [crime, setCrime] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [states, setStates] = useState<StateSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [areas, setAreas] = useState<AreaMedian[]>([]);
  const [minCases, setMinCases] = useState(10);
  const [hoverCounty, setHoverCounty] = useState<string | null>(null);

  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => setCategories([]));
  }, []);
  useEffect(() => {
    fetchStateSummaries(dateRange).then(setStates).catch(() => setStates([]));
  }, [dateRange]);
  useEffect(() => {
    setSummary(null);
    setAreas([]);
    if (!selected) return;
    fetchSummary(dateRange, selected, crime || null).then(setSummary).catch(() => setSummary(null));
    fetchHeatmap(dateRange, selected, crime || null)
      .then((h) => {
        setAreas(h.counties ?? h.massachusetts ?? []);
        if (h.minCases) setMinCases(h.minCases);
      })
      .catch(() => setAreas([]));
  }, [selected, dateRange, crime]);

  const stateValues = useMemo(() => {
    const out: Record<string, AreaValue> = {};
    for (const s of states) out[s.state] = { median: s.median_bond, cases: s.total_cases };
    return out;
  }, [states]);
  const countyValues = useMemo(() => {
    const out: Record<string, AreaValue> = {};
    for (const a of areas) out[countyKey(a.name)] = { median: a.medianBail, cases: a.cases };
    return out;
  }, [areas]);
  const ranked = useMemo(
    () => [...areas].filter((a) => a.cases > 0).sort((a, b) => (b.medianBail ?? -1) - (a.medianBail ?? -1)),
    [areas],
  );
  const maxMedian = Math.max(1, ...ranked.map((a) => a.medianBail ?? 0));
  const withData = states.filter((s) => s.total_cases > 0);

  return (
    <div className="mx-auto flex max-w-[1400px] flex-col px-4 pb-10 md:px-8 lg:h-[calc(100dvh-4rem)] lg:pb-5">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 pt-5">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-bold tracking-tight text-[var(--bl-navy)]">How bail is set, court by court</h1>
          <p className="mt-1 text-[var(--bl-ink-2)]">
            Median bail from public court records. Pick a state to see its counties, or open a judge's record in Judges.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="range">Dates</label>
          <select id="range" className={selectCls} value={dateRange} onChange={(e) => setDateRange(e.target.value)}>
            {RANGES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <label className="sr-only" htmlFor="charge">Charge</label>
          <select id="charge" className={selectCls} value={crime} onChange={(e) => setCrime(e.target.value)} disabled={!selected}>
            <option value="">All charges</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>

      <div className="grid gap-5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel className="p-4 md:p-5 lg:min-h-0" introTarget="0">
          <UsMap
            stateValues={stateValues}
            selectedState={selected}
            onSelectState={(s) => { setSelected(s); setCrime(""); }}
            countyValues={countyValues}
            highlightedCounty={hoverCounty}
            onHoverCounty={setHoverCounty}
            minCases={minCases}
          />
        </Panel>

        <AnimatePresence mode="wait">
          {selected ? (
            <motion.aside key={selected} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={{ duration: 0.25 }} className="flex flex-col lg:min-h-0">
              <Panel className="p-5">
                <h2 className="text-xl font-bold text-[var(--bl-navy)]">{STATE_NAMES[selected] ?? selected}</h2>
                <p className="mt-0.5 text-sm text-[var(--bl-ink-2)]">
                  {crime || "All charges"}
                  {summary?.data_through ? `, records through ${shortDate(summary.data_through)}` : ""}
                </p>
                <div className="mt-5 grid grid-cols-2 gap-5">
                  <Stat value={summary ? summary.total_cases.toLocaleString() : "…"} label="Cases" />
                  <Stat value={summary ? shortMoney(summary.median_bond) : "…"} label="Median bail" note={summary ? `${summary.cases_with_bond.toLocaleString()} cases with bail set` : undefined} />
                </div>
                {summary?.most_common_charge && (
                  <p className="mt-5 text-sm text-[var(--bl-ink-2)]">
                    Most common charge: <span className="text-[var(--bl-ink)]">{summary.most_common_charge}</span>
                  </p>
                )}
              </Panel>
              <Panel className="mt-4 flex flex-col p-5 lg:min-h-0 lg:flex-1">
                <h3 className="font-semibold text-[var(--bl-ink)]">Counties by median bail</h3>
                <p className="mt-0.5 text-xs text-[var(--bl-ink-2)]">Where the court sits, not where people live. Gray means fewer than {minCases} cases.</p>
                <ul className="mt-3 max-h-[26rem] space-y-1 overflow-y-auto pr-1 lg:max-h-none lg:min-h-0 lg:flex-1 lg:pb-12">
                  {ranked.map((a) => {
                    const lit = hoverCounty && countyKey(hoverCounty) === countyKey(a.name);
                    return (
                      <li
                        key={a.name}
                        onMouseEnter={() => setHoverCounty(a.name)}
                        onMouseLeave={() => setHoverCounty(null)}
                        className={`rounded-md px-2 py-1.5 ${lit ? "bg-[#fff4d6]" : ""}`}
                      >
                        <div className="flex items-baseline justify-between text-sm">
                          <span className="truncate">{a.name}</span>
                          <span className="shrink-0 tabular-nums font-semibold">{a.enoughData ? shortMoney(a.medianBail) : "—"}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded-full bg-[#eee7dd]">
                            <div className="h-full rounded-full" style={{ width: `${((a.medianBail ?? 0) / maxMedian) * 100}%`, background: bailColor(a.enoughData ? a.medianBail : null) }} />
                          </div>
                          <span className="w-16 shrink-0 text-right text-xs tabular-nums text-[var(--bl-ink-2)]">{a.cases.toLocaleString()} cases</span>
                        </div>
                      </li>
                    );
                  })}
                  {!ranked.length && <li className="py-4 text-sm text-[var(--bl-ink-2)]">No county data for this selection.</li>}
                </ul>
              </Panel>
            </motion.aside>
          ) : (
            <motion.aside key="all" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="lg:min-h-0 lg:overflow-y-auto">
              <Panel className="p-5" introTarget="1">
                <h2 className="font-semibold text-[var(--bl-ink)]">States with data</h2>
                <ul className="mt-3 divide-y divide-[#eee7dd]">
                  {withData.map((s) => (
                    <li key={s.state}>
                      <button type="button" onClick={() => setSelected(s.state)} className="flex w-full items-center gap-3 py-3 text-left hover:bg-[#f6f1ea]">
                        <span className="grid size-10 shrink-0 place-items-center rounded-md text-sm font-bold text-white" style={{ background: bailColor(s.median_bond) }}>
                          {s.state}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{STATE_NAMES[s.state] ?? s.state}</span>
                          <span className="block text-xs text-[var(--bl-ink-2)]">{s.total_cases.toLocaleString()} cases</span>
                        </span>
                        <span className="text-right">
                          <span className="block text-lg font-bold tabular-nums text-[var(--bl-navy)]">{shortMoney(s.median_bond)}</span>
                          <span className="block text-xs text-[var(--bl-ink-2)]">median bail</span>
                        </span>
                      </button>
                    </li>
                  ))}
                  {!withData.length && <li className="py-4 text-sm text-[var(--bl-ink-2)]">Loading states…</li>}
                </ul>
              </Panel>
              <Panel className="mt-4 p-5 text-sm text-[var(--bl-ink-2)]" introTarget="2">
                <p>
                  Each state's records come from a different source, so compare medians and rates, not totals. Massachusetts is a sample of court
                  records; New York is the state's full pretrial dataset for 2023 to 2025.
                </p>
                <p className="mt-3">
                  These records do not include prior history or flight risk, so a difference between places is not proof of unfair treatment.
                </p>
              </Panel>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
