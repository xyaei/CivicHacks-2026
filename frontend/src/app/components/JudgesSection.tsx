import { useEffect, useMemo, useRef, useState } from "react";
import { Volume2, X } from "lucide-react";
import { fetchJudges, fetchJudgeStats, fetchOutlierBrief, playTts, type JudgeStats } from "../api";
import { useLanguage } from "../LanguageContext";
import { money } from "../format";

export function JudgesSection({
  state,
  dateRange,
  crime,
}: {
  state: string;
  dateRange: string;
  crime: string;
}) {
  const { language, t } = useLanguage();
  const [judges, setJudges] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [stats, setStats] = useState<JudgeStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [brief, setBrief] = useState<string | null>(null);
  const [briefSpeaking, setBriefSpeaking] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setError(null);
    setLoading(true);
    setSelected(null);
    setQuery("");
    setOpen(false);
    fetchJudges(state, dateRange, crime || null)
      .then((list) => setJudges(Array.isArray(list) ? list : []))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load judges"))
      .finally(() => setLoading(false));
  }, [state, dateRange, crime]);

  useEffect(() => {
    if (!selected) {
      setStats(null);
      setExpandedCategory(null);
      setBrief(null);
      return;
    }
    setStats(null);
    setStatsLoading(true);
    setExpandedCategory(null);
    setBrief(null);
    fetchJudgeStats(selected, dateRange, state, crime || null)
      .then(setStats)
      .catch(() => setStats({ bailComparison: [], trendData: [], judge: selected }))
      .finally(() => setStatsLoading(false));
  }, [selected, state, dateRange, crime]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, []);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = needle ? judges.filter((name) => name.toLowerCase().includes(needle)) : judges;
    return list.slice(0, 40);
  }, [judges, query]);

  const chooseJudge = (name: string) => {
    setSelected(name);
    setQuery(name);
    setOpen(false);
  };

  const requestBrief = (category: string) => {
    if (!selected) return;
    setExpandedCategory(category);
    setBrief(null);
    fetchOutlierBrief(selected, category, language, state)
      .then((r) => setBrief(r.ai_summary ?? ""))
      .catch(() => setBrief(t("judges_couldNotLoad")));
  };

  if (loading) {
    return (
      <div className="bg-white border border-gray-300 rounded-sm shadow-sm p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-2">{t("judges_title")}</h3>
        <div className="h-24 animate-pulse rounded-sm bg-gray-100" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="bg-white border border-gray-300 rounded-sm shadow-sm p-6">
        <h3 className="text-lg font-semibold text-gray-900 mb-2">{t("judges_title")}</h3>
        <p className="text-sm text-amber-600">{error}</p>
      </div>
    );
  }

  return (
    <div className="bg-white border border-gray-300 rounded-sm shadow-sm">
      <div className="border-b border-gray-300 px-6 py-4">
        <h3 className="text-lg font-semibold text-gray-900 tracking-tight">{t("judges_title")}</h3>
        <p className="text-sm text-gray-600 mt-1">{t("judges_subtitle")}</p>
      </div>
      <div className="p-6 flex flex-col gap-6">
        <div className="max-w-xl" ref={boxRef}>
          <label htmlFor="judge-typeahead" className="text-xs font-semibold text-gray-600 uppercase tracking-wide">
            {t("judges_judgeLabel")}
          </label>
          <div className="relative mt-1">
            <input
              id="judge-typeahead"
              type="search"
              role="combobox"
              aria-expanded={open}
              aria-controls="judge-typeahead-list"
              autoComplete="off"
              value={query}
              placeholder={t("judges_filterPlaceholder")}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
                setActiveIndex(0);
                if (selected && e.target.value !== selected) setSelected(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setOpen(true);
                  setActiveIndex((i) => Math.min(i + 1, Math.max(matches.length - 1, 0)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIndex((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter" && matches[activeIndex]) {
                  e.preventDefault();
                  chooseJudge(matches[activeIndex]);
                } else if (e.key === "Escape") {
                  setOpen(false);
                }
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-sm text-sm text-gray-900 focus:ring-2 focus:ring-gray-900 focus:border-transparent"
            />
            {selected && (
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setQuery("");
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-gray-500 hover:bg-gray-100"
                aria-label={t("judges_clear")}
              >
                <X className="size-4" />
              </button>
            )}
            {open && (
              <ul
                id="judge-typeahead-list"
                role="listbox"
                className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-sm border border-gray-300 bg-white shadow-lg"
              >
                {matches.length === 0 ? (
                  <li className="px-3 py-2 text-sm text-gray-500">{t("judges_noMatch")}</li>
                ) : (
                  matches.map((name, index) => (
                    <li key={name}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={name === selected}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => chooseJudge(name)}
                        className={`w-full px-3 py-2 text-left text-sm ${
                          index === activeIndex ? "bg-gray-900 text-white" : "text-gray-800 hover:bg-gray-50"
                        }`}
                      >
                        {name}
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </div>
          <p className="mt-1 text-xs text-gray-500">
            {t("judges_matchCount").replace("{count}", String(judges.length))}
          </p>
        </div>
        {statsLoading && <div className="h-32 animate-pulse rounded-sm bg-gray-100" />}
        {stats && !statsLoading && (
          <div className="w-full min-w-0">
            <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">{t("judges_bailByCharge")}</label>
            {stats.bailComparison.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500">{t("judges_noStats")}</p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 text-left text-gray-600">
                      <th className="py-1 pr-4">{t("judges_charge")}</th>
                      <th className="py-1 pr-2">{t("judges_judgeCol")}</th>
                      <th className="py-1 pr-2">Other judges</th>
                      <th className="py-1"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.bailComparison.map((row) => (
                      <tr key={row.category} className="border-b border-gray-100">
                        <td className="py-1.5 pr-4 text-gray-900">{row.category}</td>
                        <td className="py-1.5 pr-2 whitespace-nowrap">
                          {money(row.your)} <span className="text-xs text-gray-400">({row.yourCount})</span>
                        </td>
                        <td className="py-1.5 pr-2 whitespace-nowrap">
                          {money(row.peers)} <span className="text-xs text-gray-400">({row.peerCount})</span>
                        </td>
                        <td className="py-1.5">
                          {row.enoughData ? (
                            <button
                              type="button"
                              onClick={() => requestBrief(row.category)}
                              className="text-xs font-medium text-[#005ea2] hover:text-[#1a4480]"
                            >
                              {t("judges_aiBrief")}
                            </button>
                          ) : (
                            <span
                              className="text-xs text-gray-400"
                              title={`Needs at least ${stats.minCases ?? 10} cases on each side for a fair comparison`}
                            >
                              Too few cases
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-gray-500">
                  Median bond, with the number of cases in brackets. Differences can come from case details this data does not
                  include (prior record, flight risk, personal circumstances), so they are not evidence of bias on their own.
                </p>
              </div>
            )}
            {expandedCategory && (
              <div className="mt-3 rounded-sm border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 flex-1">{brief === null ? t("judges_loading") : brief}</span>
                  {brief !== null && brief !== t("judges_couldNotLoad") && brief.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (briefSpeaking) return;
                        setBriefSpeaking(true);
                        playTts(brief).finally(() => setBriefSpeaking(false));
                      }}
                      disabled={briefSpeaking}
                      className="shrink-0 rounded-full p-1.5 text-gray-500 hover:bg-gray-200 hover:text-gray-700 disabled:opacity-50"
                      title={t("chat_readAloud")}
                    >
                      <Volume2 className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
