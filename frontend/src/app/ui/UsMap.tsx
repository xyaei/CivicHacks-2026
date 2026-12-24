import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { BAIL_STEPS, NO_DATA, bailColor, shortMoney } from "./scale";

type Feature = { id: string; name: string; d: string; abbr?: string };
type MapFile = { viewBox: string; features: Feature[] };
type Box = [number, number, number, number]; // x, y, w, h

// cases: every case in the area; withBail: cases where bail was set (what the median is taken over)
export type AreaValue = { median: number | null; cases: number; withBail?: number };

type Props = {
  stateValues: Record<string, AreaValue>; // by state abbreviation
  selectedState: string | null;
  onSelectState: (abbr: string | null) => void;
  countyValues?: Record<string, AreaValue>; // by county name, for the selected state
  highlightedCounty?: string | null;
  onHoverCounty?: (name: string | null) => void;
  selectedCounty?: string | null;
  onSelectCounty?: (name: string | null) => void;
  minCases?: number;
};

const FULL: Box = [0, 0, 960, 600];

function pathBox(d: string): Box {
  const nums = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    x0 = Math.min(x0, nums[i]); x1 = Math.max(x1, nums[i]);
    y0 = Math.min(y0, nums[i + 1]); y1 = Math.max(y1, nums[i + 1]);
  }
  return [x0, y0, x1 - x0, y1 - y0];
}

function unionBox(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b[0]));
  const y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2]));
  const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
}

// Pad a box and widen it to the map's 8:5 shape so the zoom never distorts.
function frame(b: Box, pad = 0.18, minWidth = 0): Box {
  let [x, y, w, h] = b;
  x -= w * pad; y -= h * pad; w *= 1 + 2 * pad; h *= 1 + 2 * pad;
  if (w < minWidth) { x -= (minWidth - w) / 2; w = minWidth; }
  const ratio = 960 / 600;
  if (w / h < ratio) { const nw = h * ratio; x -= (nw - w) / 2; w = nw; }
  else { const nh = w / ratio; y -= (nh - h) / 2; h = nh; }
  return [x, y, w, h];
}

export const countyKey = (name: string) => name.toLowerCase().replace(/\s+(county|parish|borough|census area|city and borough)$/, "").trim();

function useAnimatedBox(target: Box, instant: boolean): Box {
  const [box, setBox] = useState<Box>(target);
  const from = useRef<Box>(target);
  useEffect(() => {
    if (instant) { setBox(target); from.current = target; return; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 650);
      const e = 1 - Math.pow(1 - k, 3);
      const b: Box = [0, 1, 2, 3].map((i) => a[i] + (target[i] - a[i]) * e) as Box;
      setBox(b);
      from.current = b;
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target.join(","), instant]);
  return box;
}

export function UsMap({ stateValues, selectedState, onSelectState, countyValues, highlightedCounty, onHoverCounty, selectedCounty, onSelectCounty, minCases = 10 }: Props) {
  const reduce = useReducedMotion() ?? false;
  const [us, setUs] = useState<MapFile | null>(null);
  const [counties, setCounties] = useState<{ abbr: string; file: MapFile } | null>(null);
  const [wholeCountry, setWholeCountry] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; value: AreaValue | null } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/maps/us-states.json").then((r) => r.json()).then(setUs).catch(() => setUs(null));
  }, []);

  useEffect(() => {
    if (!selectedState) return;
    let live = true;
    fetch(`/maps/counties/${selectedState}.json`)
      .then((r) => r.json())
      .then((file) => live && setCounties({ abbr: selectedState, file }))
      .catch(() => live && setCounties(null));
    return () => { live = false; };
  }, [selectedState]);

  const boxes = useMemo(() => new Map((us?.features ?? []).map((f) => [f.abbr ?? f.id, pathBox(f.d)])), [us]);
  const dataStates = Object.keys(stateValues).filter((k) => stateValues[k].cases > 0);

  const target: Box = useMemo(() => {
    if (selectedState && boxes.get(selectedState)) return frame(boxes.get(selectedState)!, 0.12);
    if (wholeCountry || !dataStates.length) return FULL;
    const known = dataStates.map((s) => boxes.get(s)).filter(Boolean) as Box[];
    return known.length ? frame(unionBox(known), 0.35, 360) : FULL;
  }, [selectedState, wholeCountry, boxes, dataStates.join(",")]);
  const box = useAnimatedBox(target, reduce || !us);
  const zoom = 960 / box[2];

  const showCounties = Boolean(selectedState && counties?.abbr === selectedState);
  const countyFile = showCounties ? counties!.file : null;
  // County files use their own projection, so they get their own frame and fade in over the
  // zoomed US map rather than being laid on top of it.
  const countyBox = useMemo(() => (countyFile ? frame(unionBox(countyFile.features.map((f) => pathBox(f.d))), 0.06) : FULL), [countyFile]);

  const place = (e: React.MouseEvent) => {
    const r = wrap.current?.getBoundingClientRect();
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: 0, y: 0 };
  };

  return (
    <div ref={wrap} className="relative flex h-full flex-col">
      <div className="relative aspect-[16/10] min-h-0 lg:aspect-auto lg:flex-1">
      <svg
        viewBox={box.join(" ")}
        preserveAspectRatio="xMidYMid meet"
        className={`absolute inset-0 block h-full w-full touch-manipulation transition-opacity duration-300 ${showCounties ? "pointer-events-none opacity-0" : "opacity-100"}`}
        role="group"
        aria-label="Map of the United States. States with bail data are colored by median bail."
        onMouseLeave={() => { setTip(null); onHoverCounty?.(null); }}
      >
        <defs>
          <filter id="lift" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy={2 / zoom} stdDeviation={3 / zoom} floodColor="#2e3c5a" floodOpacity="0.28" />
          </filter>
        </defs>
        <rect x={-2000} y={-2000} width={5000} height={5000} fill="transparent" onClick={() => selectedState && onSelectState(null)} />
        {us?.features.map((f) => {
          const abbr = f.abbr ?? f.id;
          const v = stateValues[abbr];
          const hasData = Boolean(v && v.cases > 0);
          const selected = abbr === selectedState;
          const dim = Boolean(selectedState) && !selected;
          return (
            <path
              key={f.id}
              d={f.d}
              fill={selected && showCounties ? "#ffffff" : hasData ? bailColor(v.median) : NO_DATA}
              fillOpacity={dim ? 0.45 : 1}
              stroke="#ffffff"
              strokeWidth={(hasData ? 1.4 : 0.8) / zoom}
              filter={hasData && !selected ? "url(#lift)" : undefined}
              className="cursor-pointer transition-[fill-opacity] duration-300 hover:fill-opacity-80 focus:outline-none"
              tabIndex={0}
              role="button"
              aria-label={`${f.name}${hasData ? `, median bail ${shortMoney(v.median)}, ${v.cases.toLocaleString()} cases` : ", no data yet"}`}
              onClick={(e) => { e.stopPropagation(); onSelectState(selected ? null : abbr); }}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectState(selected ? null : abbr); } }}
              onMouseMove={(e) => !showCounties && setTip({ ...place(e), title: f.name, value: hasData ? v : null })}
            />
          );
        })}
        {!selectedState &&
          us?.features
            .filter((f) => stateValues[f.abbr ?? ""]?.cases > 0)
            .map((f) => {
              const b = boxes.get(f.abbr!)!;
              return (
                <text
                  key={`label-${f.id}`}
                  x={b[0] + b[2] / 2}
                  y={b[1] + b[3] / 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={13 / zoom}
                  fontWeight={700}
                  fill="#ffffff"
                  pointerEvents="none"
                  style={{ paintOrder: "stroke", stroke: "rgba(22,46,81,.45)", strokeWidth: 3 / zoom }}
                >
                  {f.abbr}
                </text>
              );
            })}
      </svg>

      <AnimatePresence>
        {countyFile && (
          <motion.svg
            key={selectedState}
            viewBox={countyBox.join(" ")}
            preserveAspectRatio="xMidYMid meet"
            className="absolute inset-0 block h-full w-full"
            role="group"
            aria-label={`Counties of ${selectedState}, colored by median bail`}
            initial={{ opacity: 0, scale: reduce ? 1 : 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.35, delay: reduce ? 0 : 0.3 }}
            onMouseLeave={() => { setTip(null); onHoverCounty?.(null); }}
          >
            {countyFile.features.map((f) => {
              const v = countyValues?.[countyKey(f.name)];
              const enough = v && v.median !== null && (v.withBail ?? v.cases) >= minCases;
              const picked = selectedCounty && countyKey(selectedCounty) === countyKey(f.name);
              const lit = picked || (highlightedCounty && countyKey(highlightedCounty) === countyKey(f.name));
              return (
                <path
                  key={f.id}
                  d={f.d}
                  fill={enough ? bailColor(v!.median) : NO_DATA}
                  stroke={lit ? "#c89460" : "#ffffff"}
                  strokeWidth={picked ? 3.5 : lit ? 2.5 : 1}
                  vectorEffect="non-scaling-stroke"
                  className="cursor-pointer transition-[stroke] duration-150"
                  onClick={(e) => { e.stopPropagation(); onSelectCounty?.(picked ? null : f.name); }}
                  onMouseMove={(e) => {
                    setTip({ ...place(e), title: `${f.name} County`, value: v ?? null });
                    onHoverCounty?.(f.name);
                  }}
                />
              );
            })}
          </motion.svg>
        )}
      </AnimatePresence>
      </div>

      {tip && (
        <div
          className="pointer-events-none absolute z-10 min-w-44 -translate-x-1/2 -translate-y-[115%] rounded-md bg-[var(--bl-navy)] px-3 py-2 text-white shadow-lg"
          style={{ left: tip.x, top: tip.y }}
        >
          <p className="text-sm font-semibold">{tip.title}</p>
          {tip.value && tip.value.cases > 0 ? (
            <>
              <p className="mt-0.5 text-xs text-[#e1e9f6]">
                {tip.value.median !== null && (tip.value.withBail ?? tip.value.cases) >= minCases ? `Median bail ${shortMoney(tip.value.median)}` : "Too few bail amounts for a median"}
              </p>
              <p className="text-xs text-[#e1e9f6]">
                {tip.value.cases.toLocaleString()} cases{tip.value.withBail !== undefined ? `, bail set in ${tip.value.withBail.toLocaleString()}` : ""}
              </p>
              {onSelectCounty && selectedState && <p className="mt-1 text-[11px] text-[#c5d4ec]">Click for details</p>}
            </>
          ) : (
            <p className="mt-0.5 text-xs text-[#e1e9f6]">No data yet</p>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--bl-ink-2)]" aria-label="Color key for median bail">
          <span className="font-medium text-[var(--bl-ink)]">Median bail</span>
          {BAIL_STEPS.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1">
              <span className="h-2.5 w-4 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-4 rounded-sm" style={{ background: NO_DATA }} />
            No data or too few cases
          </span>
        </div>
        <div className="flex gap-2">
          {selectedState ? (
            <button type="button" onClick={() => onSelectState(null)} className="rounded-md border border-[var(--bl-line)] bg-white px-3 py-1.5 text-sm text-[var(--bl-blue)] hover:border-[var(--bl-blue)]">
              Back to all states
            </button>
          ) : (
            <button type="button" onClick={() => setWholeCountry((w) => !w)} className="rounded-md border border-[var(--bl-line)] bg-white px-3 py-1.5 text-sm text-[var(--bl-blue)] hover:border-[var(--bl-blue)]">
              {wholeCountry ? "Zoom to states with data" : "Show the whole country"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
