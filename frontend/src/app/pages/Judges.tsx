import { useEffect, useMemo, useState } from "react";
import { Search, Sparkles } from "lucide-react";
import { fetchJudgeCases, fetchJudgeProfile, fetchJudgeStats, fetchJudges, fetchOutlierBrief, type JudgeCasesPage, type JudgeProfileInfo, type JudgeStats } from "../api";
import { shortDate } from "../format";
import { Benchmark, CaseTable, InfoTip, Pager, Panel } from "../ui/bits";
import { go } from "../route";
import { useLanguage } from "../LanguageContext";

const STATES = [
  { code: "MA", name: "Massachusetts" },
  { code: "NY", name: "New York" },
];

export function Judges({ state: routeState, judge }: { state?: string; judge?: string }) {
  const state = routeState && STATES.some((s) => s.code === routeState) ? routeState : "MA";
  const [names, setNames] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [listPage, setListPage] = useState(1);
  const PER = 10;

  useEffect(() => {
    setNames(null);
    setListPage(1);
    fetchJudges(state).then((n) => setNames(Array.isArray(n) ? n : [])).catch(() => setNames([]));
  }, [state]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = names ?? [];
    return q ? list.filter((n) => n.toLowerCase().includes(q)) : list;
  }, [names, query]);
  const pages = Math.max(1, Math.ceil(matches.length / PER));
  const shown = matches.slice((listPage - 1) * PER, listPage * PER);

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-16 md:px-8">
      <div className="pb-6 pt-8">
        <h1 className="text-3xl font-bold tracking-tight text-[var(--bl-navy)] md:text-4xl">Judges</h1>
        <p className="mt-2 max-w-2xl text-[var(--bl-ink-2)]">
          Bail set by each judge, by charge, compared with other judges in the same state.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <Panel className="p-4 lg:sticky lg:top-20 lg:self-start">
          <div className="flex rounded-md border border-[var(--bl-line)] p-0.5" role="tablist" aria-label="State">
            {STATES.map((s) => (
              <button
                key={s.code}
                type="button"
                role="tab"
                aria-selected={s.code === state}
                onClick={() => go({ page: "judges", state: s.code })}
                className={`flex-1 rounded px-3 py-1.5 text-sm ${s.code === state ? "bg-[var(--bl-navy)] text-white" : "text-[var(--bl-ink-2)] hover:text-[var(--bl-ink)]"}`}
              >
                {s.name}
              </button>
            ))}
          </div>
          <label className="relative mt-3 block">
            <span className="sr-only">Search judges</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--bl-ink-2)]" aria-hidden />
            <input
              value={query}
              onChange={(e) => { setQuery(e.target.value); setListPage(1); }}
              placeholder="Search by name"
              className="w-full rounded-md border border-[var(--bl-line)] py-2 pl-9 pr-3 text-sm focus:border-[var(--bl-blue)]"
            />
          </label>
          <p className="mt-2 text-xs text-[var(--bl-ink-2)]">{names === null
              ? "Loading judges…"
              : query
                ? `${matches.length.toLocaleString()} ${matches.length === 1 ? "match" : "matches"}`
                : `${names.length.toLocaleString()} judges`}</p>
          <ul className="mt-2">
            {shown.map((n) => (
              <li key={n}>
                <button
                  type="button"
                  onClick={() => go({ page: "judges", state, judge: n })}
                  className={`w-full truncate rounded px-2 py-1.5 text-left text-sm ${n === judge ? "bg-[var(--bl-sky)] font-semibold text-[var(--bl-navy)]" : "hover:bg-[#f5f0e9]"}`}
                >
                  {n}
                </button>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-between border-t border-[var(--bl-line)] pt-3 text-sm text-[var(--bl-ink-2)]">
              <button type="button" disabled={listPage <= 1} onClick={() => setListPage(listPage - 1)} className="rounded-md border border-[var(--bl-line)] bg-white px-3 py-1 disabled:opacity-40">Previous</button>
              <span className="tabular-nums">{listPage} of {pages.toLocaleString()}</span>
              <button type="button" disabled={listPage >= pages} onClick={() => setListPage(listPage + 1)} className="rounded-md border border-[var(--bl-line)] bg-white px-3 py-1 disabled:opacity-40">Next</button>
            </div>
          )}
        </Panel>

        {judge ? (
          <JudgeProfile key={`${state}/${judge}`} judge={judge} state={state} />
        ) : (
          <Panel className="grid min-h-[20rem] place-items-center p-8 text-center">
            <div>
              <p className="text-lg font-semibold text-[var(--bl-navy)]">Choose a judge from the list</p>
              <p className="mt-1 text-sm text-[var(--bl-ink-2)]">Their bail by charge and case history will open here.</p>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

export function JudgeProfile({ judge, state, framing = "public" }: { judge: string; state: string; framing?: "public" | "self" }) {
  const { language } = useLanguage();
  const [stats, setStats] = useState<JudgeStats | null>(null);
  const [cases, setCases] = useState<JudgeCasesPage | null>(null);
  const [page, setPage] = useState(1);
  const [brief, setBrief] = useState<{ charge: string; text: string | null } | null>(null);
  const [info, setInfo] = useState<JudgeProfileInfo | null>(null);
  useEffect(() => {
    setInfo(null);
    fetchJudgeProfile(judge, state).then(setInfo).catch(() => setInfo(null));
  }, [judge, state]);

  useEffect(() => {
    fetchJudgeStats(judge, "all", state).then(setStats).catch(() => setStats({ judge, bailComparison: [], trendData: [] }));
  }, [judge, state]);
  useEffect(() => {
    fetchJudgeCases(judge, state, page).then(setCases).catch(() => setCases(null));
  }, [judge, state, page]);

  const rows = stats?.bailComparison ?? [];
  const comparable = rows.filter((r) => r.enoughData);

  const explain = (charge: string) => {
    setBrief({ charge, text: null });
    fetchOutlierBrief(judge, charge, language, state)
      .then((r: any) => setBrief({ charge, text: r?.ai_summary || "No explanation available." }))
      .catch(() => setBrief({ charge, text: "Could not load an explanation." }));
  };

  return (
    <div className="min-w-0 space-y-6">
      <Panel className="p-5 md:p-6">
        <div className="flex items-start gap-4">
          <Monogram name={judge} />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-[var(--bl-ink-2)]">{state === "NY" ? "New York" : "Massachusetts"} judge</p>
            <h2 className="text-2xl font-bold tracking-tight text-[var(--bl-navy)]">{displayName(judge)}</h2>
          </div>
        </div>
        <dl className="mt-5 grid gap-x-8 gap-y-4 border-t border-[#eee7dd] pt-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <dt className="text-xs font-medium text-[var(--bl-ink-2)]">Courts</dt>
            <dd className="mt-1.5 flex flex-wrap gap-1.5">
              {info && info.courts.length > 0 ? (
                <>
                  {info.courts.slice(0, 3).map((c) => (
                    <span key={c.court} className="inline-flex items-baseline gap-1.5 rounded-md bg-[#f3eee6] px-2 py-1 text-sm text-[var(--bl-ink)]">
                      {c.court}
                      <span className="text-xs text-[var(--bl-ink-2)]">{c.cases.toLocaleString()}</span>
                    </span>
                  ))}
                  {(info.court_count ?? info.courts.length) > 3 && (
                    <span className="rounded-md px-2 py-1 text-sm text-[var(--bl-ink-2)]">+{(info.court_count ?? info.courts.length) - 3} more</span>
                  )}
                </>
              ) : (
                <span className="text-sm text-[var(--bl-ink-2)]">…</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[var(--bl-ink-2)]">Records</dt>
            <dd className="mt-1.5 text-sm text-[var(--bl-ink)]">
              {info?.first && info?.last ? (
                <>
                  <span className="block">{shortDate(info.first)}</span>
                  <span className="block text-[var(--bl-ink-2)]">to {shortDate(info.last)}</span>
                </>
              ) : "…"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[var(--bl-ink-2)]">Cases</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums text-[var(--bl-navy)]">{cases ? cases.total.toLocaleString() : "…"}</dd>
          </div>
        </dl>
      </Panel>

      <Panel className="p-5 md:p-6">
        <div className="mb-4 flex items-center gap-1.5">
          <h3 className="font-semibold">{framing === "self" ? "Your median bail next to other judges" : "Median bail by charge"}</h3>
          <InfoTip
            text={
              framing === "self"
                ? "Your median bail for each charge, next to other judges in your state. Differences can come from case details these records do not include, such as prior history or flight risk."
                : "This judge's median bail for each charge, next to other judges in the same state. Differences can come from case details these records do not include, such as prior history or flight risk, so they are not proof of bias on their own."
            }
          />
        </div>
        <Benchmark rows={rows} minCases={stats?.minCases ?? 10} youLabel={framing === "self" ? "You" : "This judge"} />
        {comparable.length > 0 && (
          <div className="mt-5 border-t border-[var(--bl-line)] pt-4">
            <p className="text-sm text-[var(--bl-ink-2)]">Get a plain-language summary of one comparison:</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {comparable.map((r) => (
                <button
                  key={r.category}
                  type="button"
                  onClick={() => explain(r.category)}
                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs ${brief?.charge === r.category ? "border-[var(--bl-blue)] bg-[var(--bl-sky)] text-[var(--bl-navy)]" : "border-[var(--bl-line)] hover:border-[var(--bl-blue)]"}`}
                >
                  <Sparkles className="size-3" aria-hidden />
                  {r.category}
                </button>
              ))}
            </div>
            {brief && <p className="mt-3 rounded-md bg-[#f6f1ea] p-3 text-sm leading-relaxed">{brief.text ?? "Writing a summary…"}</p>}
          </div>
        )}
      </Panel>

      <Panel className="p-5 md:p-6">
        <h3 className="font-semibold">Cases</h3>
        <p className="mb-3 mt-1 text-sm text-[var(--bl-ink-2)]">Newest first. Defendant names are never shown. Each record can be checked against the blockchain.</p>
        {cases ? <CaseTable cases={cases.cases} /> : <p className="py-6 text-sm text-[var(--bl-ink-2)]">Loading cases…</p>}
        {cases && <Pager page={page} total={cases.total} size={cases.page_size} onPage={setPage} />}
      </Panel>
    </div>
  );
}

// "Callahan, Michael J" reads as "Michael J Callahan".
function displayName(name: string) {
  const parts = name.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2 && !/^(jr|sr|ii|iii|iv)\.?$/i.test(parts[1])) return `${parts[1]} ${parts[0]}`;
  if (parts.length === 3) return `${parts[2]} ${parts[0]}, ${parts[1]}`;
  return name;
}

// A monogram in place of a photo: we only show what the court records contain.
function Monogram({ name }: { name: string }) {
  const words = displayName(name).replace(/[^A-Za-z\s-]/g, " ").split(/\s+/).filter((w) => w.length > 1 || /[A-Z]/.test(w));
  const initials = ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
  return (
    <div className="grid size-14 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#4a6aa3,#1b2745)] font-[family-name:var(--bl-serif)] text-xl font-semibold text-white ring-4 ring-[var(--bl-sky)]" aria-hidden>
      {initials || "J"}
    </div>
  );
}
