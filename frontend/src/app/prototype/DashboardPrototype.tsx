/**
 * Three command-bar dashboard variants, switchable via `?variant=`, on the existing `/` route.
 * I is the chosen console: US default, filter-only command bar, and metrics on the stage.
 */
import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, Globe, MessageCircle } from "lucide-react";
import { BailHeatmap } from "../components/BailHeatmap";
import { JudgesSection } from "../components/JudgesSection";
import { SolanaAuditFeed } from "../components/SolanaAuditFeed";
import {
  fetchCategories,
  fetchDistribution,
  fetchDistributionByCategory,
  fetchSummary,
  type DistributionByCategoryEntry,
} from "../api";
import { useLanguage } from "../LanguageContext";
import { LANGUAGE_OPTIONS, type Language, type MessageKey } from "../i18n";
import { PrototypeSwitcher, readVariant, writeVariant, type PrototypeVariant } from "./PrototypeSwitcher";

export interface DashboardPrototypeProps {
  dateRange: string;
  onDateRangeChange: (value: string) => void;
  state: string;
  onStateChange: (value: string) => void;
  crime: string;
  onCrimeChange: (value: string) => void;
  onReset: () => void;
  onJudgeLoginClick: () => void;
  onChatClick: () => void;
}

type TabId = "map" | "crimes" | "judges" | "records";

const TABS: { id: TabId; label: string }[] = [
  { id: "map", label: "Map" },
  { id: "crimes", label: "Crimes" },
  { id: "judges", label: "Judges" },
  { id: "records", label: "Records" },
];

const STATE_OPTIONS = [
  { value: "US", labelKey: "map_unitedStates" as const },
  { value: "MA", labelKey: "app_massachusetts" as const },
  { value: "NY", labelKey: "app_newYork" as const },
  { value: "NJ", labelKey: "app_newJersey" as const },
  { value: "PA", labelKey: "app_pennsylvania" as const },
];

const DATE_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: "30d", labelKey: "last30d" },
  { value: "90d", labelKey: "last90d" },
  { value: "6m", labelKey: "last6m" },
  { value: "1y", labelKey: "last1y" },
  { value: "2y", labelKey: "last2y" },
  { value: "all", labelKey: "all" },
];

type Palette = {
  canvas: string;
  surface: string;
  command: string;
  commandInk: string;
  commandInk2: string;
  ink: string;
  ink2: string;
  accent: string;
  accentInk: string;
  border: string;
  chip: string;
  track: string;
  gold: string;
  header: string;
  headerInk: string;
  headerInk2: string;
  mapEmpty: string;
  map: [string, string, string, string, string, string];
  mapStroke: string;
  mapInk: string;
  mapInkOnDark: string;
  darkCommand: boolean;
};

const PALETTE_A: Palette = {
  canvas: "#f0f0f0",
  surface: "#ffffff",
  command: "#ecf1f7",
  commandInk: "#1b1b1b",
  commandInk2: "#565c65",
  ink: "#1b1b1b",
  ink2: "#565c65",
  accent: "#005ea2",
  accentInk: "#ffffff",
  border: "#71767a",
  chip: "#d9e8f6",
  track: "#d9e8f6",
  gold: "#005ea2",
  header: "#ffffff",
  headerInk: "#1b1b1b",
  headerInk2: "#565c65",
  mapEmpty: "#d6d6d6",
  map: ["#73b3e7", "#4f97d1", "#2378c3", "#005ea2", "#1a4480", "#112f4e"],
  mapStroke: "#1b1b1b",
  mapInk: "#1b1b1b",
  mapInkOnDark: "#ffffff",
  darkCommand: false,
};

const PALETTE_C: Palette = {
  canvas: "#f4f4f4",
  surface: "#ffffff",
  command: "#ffffff",
  commandInk: "#161616",
  commandInk2: "#525252",
  ink: "#161616",
  ink2: "#525252",
  accent: "#0f62fe",
  accentInk: "#ffffff",
  border: "#8d8d8d",
  chip: "#d0e2ff",
  track: "#d0e2ff",
  gold: "#0f62fe",
  header: "#ffffff",
  headerInk: "#161616",
  headerInk2: "#525252",
  mapEmpty: "#e0e0e0",
  map: ["#78a9ff", "#4589ff", "#0f62fe", "#0043ce", "#002d9c", "#001d6c"],
  mapStroke: "#161616",
  mapInk: "#161616",
  mapInkOnDark: "#ffffff",
  darkCommand: false,
};

const PALETTE_E: Palette = {
  canvas: "#f4f4f4",
  surface: "#ffffff",
  command: "#161616",
  commandInk: "#ffffff",
  commandInk2: "#c6c6c6",
  ink: "#161616",
  ink2: "#525252",
  accent: "#0f62fe",
  accentInk: "#ffffff",
  border: "#8d8d8d",
  chip: "#393939",
  track: "#d0e2ff",
  gold: "#78a9ff",
  header: "#161616",
  headerInk: "#ffffff",
  headerInk2: "#c6c6c6",
  mapEmpty: "#e0e0e0",
  map: ["#78a9ff", "#4589ff", "#0f62fe", "#0043ce", "#002d9c", "#001d6c"],
  mapStroke: "#161616",
  mapInk: "#161616",
  mapInkOnDark: "#ffffff",
  darkCommand: true,
};

function paletteStyle(palette: Palette): CSSProperties {
  return {
    background: palette.canvas,
    color: palette.ink,
    ["--bl-map-empty" as string]: palette.mapEmpty,
    ["--bl-map-1" as string]: palette.map[0],
    ["--bl-map-2" as string]: palette.map[1],
    ["--bl-map-3" as string]: palette.map[2],
    ["--bl-map-4" as string]: palette.map[3],
    ["--bl-map-5" as string]: palette.map[4],
    ["--bl-map-6" as string]: palette.map[5],
    ["--bl-map-stroke" as string]: palette.mapStroke,
    ["--bl-map-ink" as string]: palette.mapInk,
    ["--bl-map-ink-on-dark" as string]: palette.mapInkOnDark,
  };
}

function useLockPageScroll() {
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
    };
  }, []);
}

function useCategories() {
  const [categories, setCategories] = useState<string[]>([]);
  useEffect(() => {
    fetchCategories().then(setCategories).catch(() => setCategories([]));
  }, []);
  return categories;
}

function useSummary(dateRange: string, state: string, crime: string) {
  const [summary, setSummary] = useState<{
    total_cases?: number;
    median_bond?: number;
    mean_bond?: number;
    most_common_crime?: string;
  } | null>(null);
  useEffect(() => {
    setSummary(null);
    fetchSummary(dateRange, state, crime || null).then(setSummary).catch(() => setSummary({}));
  }, [dateRange, state, crime]);
  return summary;
}

function IdentityHeader({
  palette,
  onJudgeLoginClick,
  onChatClick,
}: {
  palette: Palette;
  onJudgeLoginClick: () => void;
  onChatClick: () => void;
}) {
  const { language, setLanguage, t } = useLanguage();
  const currentLanguageLabel = LANGUAGE_OPTIONS.find((o) => o.value === language)?.label ?? language;

  return (
    <header
      className="flex h-[52px] shrink-0 items-center justify-between gap-4 overflow-x-hidden px-4"
      style={{
        background: palette.darkCommand
          ? "linear-gradient(180deg, #1c1c1c 0%, #191919 28%, #171717 58%, #161616 82%, #141414 100%)"
          : palette.header,
        color: palette.headerInk,
        boxShadow: palette.darkCommand ? "0 8px 20px rgba(22, 22, 22, 0.18)" : undefined,
      }}
    >
      <a href="#proto-stage" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-2 focus:z-50 focus:bg-white focus:px-2 focus:py-1 focus:text-sm focus:text-black">
        Skip to stage
      </a>
      <div className="flex shrink-0 items-center gap-3">
        <div className="h-7 w-7 shrink-0 rounded-sm" style={{ background: palette.darkCommand ? palette.gold : "#18161d" }} />
        <span className="text-lg font-semibold tracking-tight">BailLens</span>
      </div>
      <div className="flex shrink-0 items-center gap-4">
        <span className="px-1.5 pb-1 text-sm font-semibold" style={{ boxShadow: `inset 0 -2px 0 ${palette.darkCommand ? palette.gold : palette.accent}` }}>
          {t("nav_publicDashboard")}
        </span>
        <button type="button" onClick={onChatClick} className="flex items-center gap-1.5 whitespace-nowrap text-sm font-semibold" style={{ color: palette.headerInk2 }}>
          <MessageCircle className="size-4" />
          {t("nav_aiAssistant")}
        </button>
        <button type="button" onClick={onJudgeLoginClick} className="whitespace-nowrap text-sm font-semibold" style={{ color: palette.headerInk2 }}>
          {t("nav_judgeLogin")}
        </button>
        <label className="flex items-center gap-1.5 text-sm" style={{ color: palette.headerInk2 }}>
          <Globe className="size-4" />
          <span className="sr-only">Change language</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
            className="bg-transparent text-sm"
            style={{ color: palette.headerInk }}
            aria-label="Change language"
            title={currentLanguageLabel}
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </header>
  );
}

function FilterSelect({
  id,
  label,
  value,
  onChange,
  palette,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  palette: Palette;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-semibold uppercase tracking-wide" style={{ color: palette.commandInk2 }}>
        {label}
      </label>
      <div className="relative inline-flex">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="appearance-none rounded-sm py-2 pl-2.5 pr-7 text-sm font-medium"
          style={{
            minHeight: 40,
            border: `1px solid ${palette.darkCommand ? palette.chip : palette.border}`,
            background: palette.darkCommand ? palette.chip : palette.surface,
            color: palette.commandInk,
          }}
        >
          {children}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2"
          style={{ color: palette.darkCommand ? palette.gold : palette.commandInk2 }}
        />
      </div>
    </div>
  );
}

function LabeledFilters({
  props,
  palette,
}: {
  props: DashboardPrototypeProps;
  palette: Palette;
  stacked?: boolean;
}) {
  const { t } = useLanguage();
  const categories = useCategories();

  return (
    <div className="flex shrink-0 items-end gap-3">
      <FilterSelect id="proto-state" label={t("filterBar_state")} value={props.state} onChange={props.onStateChange} palette={palette}>
        {STATE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.labelKey)}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect id="proto-dates" label={t("filterBar_dateRange")} value={props.dateRange} onChange={props.onDateRangeChange} palette={palette}>
        {DATE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.labelKey)}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect id="proto-crime" label={t("filterBar_crime")} value={props.crime} onChange={props.onCrimeChange} palette={palette}>
        <option value="">{t("filterBar_allCrimes")}</option>
        {categories.map((category) => (
          <option key={category} value={category}>
            {category}
          </option>
        ))}
      </FilterSelect>
      <button
        type="button"
        onClick={props.onReset}
        className="whitespace-nowrap rounded-sm px-3 text-sm font-semibold"
        style={{
          minHeight: 40,
          border: `1px solid ${palette.darkCommand ? palette.commandInk2 : palette.border}`,
          color: palette.commandInk,
          background: palette.darkCommand ? palette.chip : palette.surface,
        }}
      >
        {t("filterBar_reset")}
      </button>
    </div>
  );
}

function CompactMetrics({
  dateRange,
  state,
  crime,
  palette,
}: {
  dateRange: string;
  state: string;
  crime: string;
  palette: Palette;
}) {
  const { t } = useLanguage();
  const summary = useSummary(dateRange, state, crime);
  if (!summary) {
    return <div className="text-sm" style={{ color: palette.ink2 }}>Loading metrics…</div>;
  }
  const mostCommon = summary.most_common_crime?.trim() || "—";
  const empty = (summary.total_cases ?? 0) === 0;

  return (
    <div
      className="mb-3 flex shrink-0 flex-wrap items-end gap-x-6 gap-y-2 px-1 py-1"
    >
      {empty && (
        <p className="w-full text-sm font-semibold" style={{ color: palette.ink }}>
          {t("metrics_emptyRange")}
        </p>
      )}
      <MetricChip label={t("metrics_totalCases")} value={(summary.total_cases ?? 0).toLocaleString()} palette={palette} />
      <MetricChip label={t("metrics_medianBail")} value={`$${(summary.median_bond ?? 0).toLocaleString()}`} palette={palette} />
      <MetricChip label={t("metrics_meanBail")} value={`$${Math.round(summary.mean_bond ?? 0).toLocaleString()}`} palette={palette} />
      <MetricChip label={t("metrics_commonCrime")} value={mostCommon} palette={palette} wide />
    </div>
  );
}

function MetricChip({
  label,
  value,
  palette,
  wide = false,
}: {
  label: string;
  value: string;
  palette: Palette;
  wide?: boolean;
}) {
  return (
    <div className={wide ? "min-w-0 flex-1" : "min-w-0"}>
      <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: palette.ink2 }}>
        {label}
      </div>
      <div className="text-sm font-semibold tabular-nums" style={{ color: palette.accent }}>
        {value}
      </div>
    </div>
  );
}

function TabList({
  tab,
  onTab,
  palette,
  orientation,
}: {
  tab: TabId;
  onTab: (tab: TabId) => void;
  palette: Palette;
  orientation: "horizontal" | "vertical";
}) {
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((item) => item.id === tab);
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      onTab(TABS[(index + 1) % TABS.length].id);
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      onTab(TABS[(index - 1 + TABS.length) % TABS.length].id);
    }
  };

  return (
    <div
      role="tablist"
      aria-orientation={orientation}
      aria-label="Dashboard stages"
      onKeyDown={onKey}
      className={orientation === "vertical" ? "flex h-full flex-col gap-1 p-2" : "flex items-center gap-1"}
    >
      {TABS.map((item) => {
        const selected = tab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`proto-tab-${item.id}`}
            aria-selected={selected}
            aria-controls="proto-stage"
            tabIndex={selected ? 0 : -1}
            onClick={() => onTab(item.id)}
            className={orientation === "vertical" ? "whitespace-nowrap rounded-sm px-3 py-2 text-left text-sm font-semibold" : "whitespace-nowrap rounded-sm px-3 text-sm font-semibold"}
            style={{
              minHeight: 40,
              background: selected ? palette.accent : "transparent",
              color: selected ? palette.accentInk : palette.commandInk,
              boxShadow: selected ? `inset 3px 0 0 ${palette.gold}` : undefined,
            }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function FitMap(props: DashboardPrototypeProps) {
  return (
    <div className="proto-fit-map h-full min-h-0 overflow-hidden">
      <style>{`
        .proto-fit-map > div { height: 100%; display: flex; flex-direction: column; }
        .proto-fit-map .p-6 { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 12px; }
        .proto-fit-map .h-\\[480px\\] { flex: 1; height: auto !important; min-height: 0; }
        .proto-fit-map .mt-6 { margin-top: 8px; padding-top: 8px; border-top: 0; }
        .proto-fit-map .w-14 { width: 2.25rem; }
        .proto-fit-map .h-6 { height: 0.85rem; }
        .proto-fit-map .border, .proto-fit-map .border-b, .proto-fit-map .border-gray-300, .proto-fit-map .border-gray-200 { border-color: transparent; }
        .proto-fit-map .shadow-sm { box-shadow: none; }
        .proto-fit-map .bg-white { background: transparent; }
      `}</style>
      <BailHeatmap
        dateRange={props.dateRange}
        state={props.state}
        crime={props.crime}
        onStateChange={props.onStateChange}
      />
    </div>
  );
}

function CompactCrimes({ props, palette }: { props: DashboardPrototypeProps; palette: Palette }) {
  const [hist, setHist] = useState<{ range: string; count: number }[]>([]);
  const [cats, setCats] = useState<DistributionByCategoryEntry[]>([]);

  useEffect(() => {
    Promise.all([
      fetchDistribution(props.dateRange, props.state, props.crime || null),
      fetchDistributionByCategory(props.dateRange, props.state),
    ]).then(([d, c]) => {
      setHist(Array.isArray(d) ? d : []);
      setCats(Array.isArray(c) ? c.filter((row) => row.count > 0) : []);
    });
  }, [props.dateRange, props.state, props.crime]);

  const maxHist = Math.max(...hist.map((row) => row.count), 1);
  const maxCat = Math.max(...cats.map((row) => row.count), 1);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-3 lg:grid-cols-2">
      <section className="flex min-h-0 flex-col rounded-sm p-3" style={{ background: palette.surface, boxShadow: "0 8px 20px rgba(22, 22, 22, 0.10)" }}>
        <h3 className="mb-2 text-sm font-semibold" style={{ color: palette.ink }}>
          Bail distribution{props.crime ? ` · ${props.crime}` : ""}
        </h3>
        <div className="flex min-h-0 flex-1 items-end gap-2">
          {hist.map((row) => (
            <div key={row.range} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <div className="w-full rounded-sm" style={{ height: `${Math.max(12, (row.count / maxHist) * 220)}px`, background: palette.accent }} />
              <span className="text-xs font-semibold" style={{ color: palette.ink2 }}>{row.range}</span>
              <span className="text-xs font-semibold" style={{ color: palette.ink }}>{row.count.toLocaleString()}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="flex min-h-0 flex-col rounded-sm p-3" style={{ background: palette.surface, boxShadow: "0 8px 20px rgba(22, 22, 22, 0.10)" }}>
        <h3 className="mb-2 text-sm font-semibold" style={{ color: palette.ink }}>Crime categories</h3>
        <div className="min-h-0 flex-1 space-y-1 overflow-auto">
          {cats.map((row) => (
            <button
              key={row.category}
              type="button"
              onClick={() => props.onCrimeChange(props.crime === row.category ? "" : row.category)}
              className="flex w-full items-center gap-2 rounded-sm px-1 py-0.5 text-left text-xs"
              style={{
                background: props.crime === row.category ? palette.accent : "transparent",
                color: props.crime === row.category ? palette.accentInk : palette.ink,
              }}
            >
              <span className="w-36 shrink-0 truncate">{row.category}</span>
              <span className="h-2 flex-1 rounded-sm" style={{ background: palette.track }}>
                <span className="block h-2 rounded-sm" style={{ width: `${(row.count / maxCat) * 100}%`, background: palette.accent }} />
              </span>
              <span className="w-14 shrink-0 text-right tabular-nums">{row.count.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function Stage({ tab, props, palette }: { tab: TabId; props: DashboardPrototypeProps; palette: Palette }) {
  if (tab === "map") return <FitMap {...props} />;
  if (tab === "crimes") return <CompactCrimes props={props} palette={palette} />;
  if (tab === "judges") {
    return (
      <div className="h-full min-h-0 overflow-auto">
        <JudgesSection state={props.state} dateRange={props.dateRange} crime={props.crime} />
      </div>
    );
  }
  return (
    <div className="h-full max-w-xl overflow-auto">
      <SolanaAuditFeed />
    </div>
  );
}

function StagePanel({ tab, props, palette }: { tab: TabId; props: DashboardPrototypeProps; palette: Palette }) {
  return (
    <div
      id="proto-stage"
      role="tabpanel"
      aria-labelledby={`proto-tab-${tab}`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 pb-16"
    >
      <CompactMetrics dateRange={props.dateRange} state={props.state} crime={props.crime} palette={palette} />
      <div className="min-h-0 flex-1 overflow-hidden">
        <Stage tab={tab} props={props} palette={palette} />
      </div>
    </div>
  );
}

function VariantG(props: DashboardPrototypeProps) {
  const [tab, setTab] = useState<TabId>("map");
  const palette = PALETTE_A;
  return (
    <div className="flex h-[100svh] flex-col overflow-hidden overflow-x-hidden" style={paletteStyle(palette)}>
      <IdentityHeader palette={palette} onJudgeLoginClick={props.onJudgeLoginClick} onChatClick={props.onChatClick} />
      <div
        className="flex h-[80px] shrink-0 items-end gap-4 overflow-x-auto px-4 pb-2"
        style={{ background: palette.command, borderBottom: `1px solid ${palette.border}` }}
      >
        <LabeledFilters props={props} palette={palette} />
        <div className="sticky right-0 ml-auto shrink-0 pl-3" style={{ background: palette.command }}>
          <TabList tab={tab} onTab={setTab} palette={palette} orientation="horizontal" />
        </div>
      </div>
      <StagePanel tab={tab} props={props} palette={palette} />
    </div>
  );
}

function VariantH(props: DashboardPrototypeProps) {
  const [tab, setTab] = useState<TabId>("map");
  const palette = PALETTE_C;
  return (
    <div className="flex h-[100svh] flex-col overflow-hidden overflow-x-hidden" style={paletteStyle(palette)}>
      <IdentityHeader palette={palette} onJudgeLoginClick={props.onJudgeLoginClick} onChatClick={props.onChatClick} />
      <div
        className="flex h-[72px] shrink-0 items-end gap-5 overflow-x-auto px-4 pb-2"
        style={{ background: palette.command, borderBottom: `1px solid ${palette.border}` }}
      >
        <LabeledFilters props={props} palette={palette} />
      </div>
      <div
        className="flex h-[48px] shrink-0 items-center overflow-x-auto px-3"
        style={{ background: palette.surface, borderBottom: `1px solid ${palette.border}` }}
      >
        <TabList tab={tab} onTab={setTab} palette={palette} orientation="horizontal" />
      </div>
      <StagePanel tab={tab} props={props} palette={palette} />
    </div>
  );
}

function VariantI(props: DashboardPrototypeProps) {
  const [tab, setTab] = useState<TabId>("map");
  const palette = PALETTE_E;
  return (
    <div className="flex h-[100svh] flex-col overflow-hidden overflow-x-hidden" style={paletteStyle(palette)}>
      <IdentityHeader palette={palette} onJudgeLoginClick={props.onJudgeLoginClick} onChatClick={props.onChatClick} />
      <div
        className="flex h-[80px] shrink-0 items-end gap-5 overflow-x-hidden px-4 pb-2"
        style={{
          background: "linear-gradient(180deg, #1c1c1c 0%, #191919 28%, #171717 58%, #161616 82%, #141414 100%)",
          boxShadow: "0 10px 24px rgba(22, 22, 22, 0.16)",
        }}
      >
        <LabeledFilters props={props} palette={palette} />
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside
          className="w-[148px] shrink-0 overflow-hidden"
          style={{ background: palette.canvas }}
        >
          <TabList tab={tab} onTab={setTab} palette={{ ...palette, commandInk: palette.ink }} orientation="vertical" />
        </aside>
        <StagePanel tab={tab} props={props} palette={palette} />
      </div>
    </div>
  );
}

export function DashboardPrototype(props: DashboardPrototypeProps) {
  const [variant, setVariant] = useState<PrototypeVariant>(() => readVariant());
  useLockPageScroll();

  useEffect(() => {
    const onPop = () => setVariant(readVariant());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const changeVariant = (next: PrototypeVariant) => {
    writeVariant(next);
    setVariant(next);
  };

  const stateLabel = useMemo(
    () => `${props.state || "US"} · ${props.dateRange} · ${props.crime || "all crimes"}`,
    [props.state, props.dateRange, props.crime],
  );

  return (
    <>
      {variant === "G" && <VariantG {...props} />}
      {variant === "H" && <VariantH {...props} />}
      {variant === "I" && <VariantI {...props} />}
      <PrototypeSwitcher current={variant} onChange={changeVariant} stateLabel={stateLabel} />
    </>
  );
}
