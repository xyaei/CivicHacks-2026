import { useState, useMemo, useEffect } from 'react';
import { Info, Map as MapIcon, Grid3x3 } from 'lucide-react';
import { BostonMapInteractive } from './BostonMapInteractive';
import { MassachusettsMapInteractive } from './MassachusettsMapInteractive';
import { ChoroplethMap, type MapFeature } from './ChoroplethMap';
import { fetchGrid, fetchHeatmap, fetchStateSummaries, type GridCell, type GridResponse, type HeatmapData } from '../api';
import { useLanguage } from '../LanguageContext';
import { money } from '../format';
import { COLORS, RAMP, textOn } from '../palette';

interface HeatmapProps {
  dateRange: string;
  state: string;
  crime: string;
  onStateChange: (state: string) => void;
}

// New Jersey is not loaded: the only NJ files available were sample reports, not case data.
const LOADED_STATES = new Set(['MA', 'NY', 'PA']);

type UsMapFile = { viewBox: string; features: MapFeature[] };
type CountyMapFile = { viewBox: string; state: string; name: string; features: MapFeature[] };

const countyCache = new Map<string, CountyMapFile>();

// Base MA counties (layout); medianBail overridden from API by date range
const massachusettsCountiesBase = [
  { name: 'Berkshire', medianBail: 0, cx: 140, cy: 280, r: 90 },
  { name: 'Franklin', medianBail: 0, cx: 320, cy: 160, r: 70 },
  { name: 'Hampshire', medianBail: 0, cx: 330, cy: 300, r: 65 },
  { name: 'Hampden', medianBail: 0, cx: 330, cy: 450, r: 70 },
  { name: 'Worcester', medianBail: 0, cx: 550, cy: 300, r: 120 },
  { name: 'Middlesex', medianBail: 0, cx: 800, cy: 180, r: 90 },
  { name: 'Essex', medianBail: 0, cx: 950, cy: 120, r: 70 },
  { name: 'Suffolk', medianBail: 0, cx: 920, cy: 280, r: 35 },
  { name: 'Norfolk', medianBail: 0, cx: 880, cy: 360, r: 60 },
  { name: 'Bristol', medianBail: 0, cx: 860, cy: 520, r: 80 },
  { name: 'Plymouth', medianBail: 0, cx: 1020, cy: 420, r: 85 },
  { name: 'Barnstable', medianBail: 0, cx: 1220, cy: 500, r: 70 },
  { name: 'Dukes', medianBail: 0, cx: 1120, cy: 650, r: 40 },
  { name: 'Nantucket', medianBail: 0, cx: 1280, cy: 650, r: 40 },
];

// Boston API name → map id (BostonMapInteractive)
const BOSTON_NAME_TO_ID: Record<string, string> = {
  'Allston-Brighton': 'allston_brighton',
  'Central': 'central',
  'Charlestown': 'charlestown',
  'East Boston': 'east_boston',
  'Roxbury': 'roxbury',
  'North Dorchester': 'north_dorchester',
  'South Boston': 'south_boston',
  'West Roxbury': 'west_roxbury',
};

// Boston neighborhoods (layout only). Real medians come from the API; nothing is filled in by hand.
const bostonNeighborhoodsBase = [
  { 
    name: 'Charlestown', 
    medianBail: null as number | null,
    cx: 450,
    cy: 100,
    r: 40,
  },
  { 
    name: 'East Boston', 
    medianBail: null as number | null,
    cx: 600,
    cy: 120,
    r: 50,
  },
  { 
    name: 'Allston', 
    medianBail: null as number | null,
    cx: 150,
    cy: 200,
    r: 45,
  },
  { 
    name: 'Brighton', 
    medianBail: null as number | null,
    cx: 100,
    cy: 250,
    r: 45,
  },
  { 
    name: 'Back Bay', 
    medianBail: null as number | null,
    cx: 400,
    cy: 220,
    r: 35,
  },
  { 
    name: 'Beacon Hill', 
    medianBail: null as number | null,
    cx: 440,
    cy: 180,
    r: 25,
  },
  { 
    name: 'Downtown', 
    medianBail: null as number | null,
    cx: 480,
    cy: 200,
    r: 30,
  },
  { 
    name: 'North End', 
    medianBail: null as number | null,
    cx: 500,
    cy: 160,
    r: 25,
  },
  { 
    name: 'South End', 
    medianBail: null as number | null,
    cx: 420,
    cy: 260,
    r: 35,
  },
  { 
    name: 'Roxbury', 
    medianBail: null as number | null,
    cx: 380,
    cy: 320,
    r: 50,
  },
  { 
    name: 'Jamaica Plain', 
    medianBail: null as number | null,
    cx: 300,
    cy: 380,
    r: 50,
  },
  { 
    name: 'Dorchester', 
    medianBail: null as number | null,
    cx: 480,
    cy: 400,
    r: 60,
  },
  { 
    name: 'Mattapan', 
    medianBail: null as number | null,
    cx: 380,
    cy: 500,
    r: 45,
  },
  { 
    name: 'Hyde Park', 
    medianBail: null as number | null,
    cx: 350,
    cy: 560,
    r: 45,
  },
  { 
    name: 'West Roxbury', 
    medianBail: null as number | null,
    cx: 200,
    cy: 480,
    r: 55,
  },
];

// Thresholds follow the real data: most county medians are between $250 and $10,000.
const SCALE = [
  { max: 1000, label: 'Under $1K' },
  { max: 2500, label: '$1K to $2.5K' },
  { max: 5000, label: '$2.5K to $5K' },
  { max: 7500, label: '$5K to $7.5K' },
  { max: 10000, label: '$7.5K to $10K' },
  { max: 25000, label: '$10K to $25K' },
  { max: Infinity, label: '$25K and up' },
].map((step, i) => ({ ...step, color: RAMP[i] }));

/** No data (null) is gray. A real $0 median is a value, so it gets the first color. */
const getColorForBail = (bail: number | null | undefined) =>
  bail === null || bail === undefined ? COLORS.noData : (SCALE.find((s) => bail < s.max) ?? SCALE[SCALE.length - 1]).color;

const getTextColorForBail = (bail: number | null | undefined) =>
  bail === null || bail === undefined ? COLORS.inkSecondary : textOn(getColorForBail(bail));

const getBailLegendRanges = () => [
  ...SCALE.map(({ label, color }) => ({ label, color })),
  { label: 'No data / too few cases', color: COLORS.noData },
];

const shortMoney = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : v >= 1000 ? `$${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}K` : `$${Math.round(v)}`;

function GeographicMapView({ 
  regions,
  isMassachusetts,
  countyData,
  neighborhoodData,
}: { 
  regions: any[];
  isMassachusetts: boolean;
  countyData?: Record<string, { displayName: string; medianBail: number | null; cases?: number }>;
  neighborhoodData?: Record<string, { displayName: string; medianBail: number | null; cases?: number }>;
}) {
  const [hoveredRegion, setHoveredRegion] = useState<string | null>(null);
  const [tooltipData, setTooltipData] = useState<{ region: any; x: number; y: number } | null>(null);

  const handleMouseEnter = (region: any, event: React.MouseEvent) => {
    setHoveredRegion(region.name);
    const rect = event.currentTarget.getBoundingClientRect();
    setTooltipData({
      region,
      x: rect.left + rect.width / 2,
      y: rect.top - 10,
    });
  };

  const handleMouseLeave = () => {
    setHoveredRegion(null);
    setTooltipData(null);
  };

  const viewBox = isMassachusetts ? "0 0 1400 800" : "0 0 800 600";

  return (
    <>
      <div className="relative bg-white border border-gray-200 rounded-sm flex items-center justify-center overflow-hidden" style={{ height: '480px' }}>
        {isMassachusetts ? (
          <>
            {/* Massachusetts - Interactive SVG Map */}
            <div className="absolute inset-0 flex items-center justify-center p-4">
              <MassachusettsMapInteractive 
                getColorForBail={getColorForBail}
                onHoverChange={(name, region, event) => {
                  if (name && region && event) {
                    handleMouseEnter(region, event);
                  } else {
                    handleMouseLeave();
                  }
                }}
                hoveredRegion={hoveredRegion}
                countyData={countyData}
              />
            </div>
          </>
        ) : (
          <>
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <BostonMapInteractive 
                getColorForBail={getColorForBail}
                onHoverChange={(name, region, event) => {
                  if (name && region && event) {
                    handleMouseEnter(region, event);
                  } else {
                    handleMouseLeave();
                  }
                }}
                hoveredRegion={hoveredRegion}
                neighborhoodData={neighborhoodData}
              />
            </div>
          </>
        )}

        {/* Tooltip */}
        {tooltipData && (
          <div
            className="fixed bg-gray-900 text-white border border-gray-700 rounded-sm shadow-xl p-3 pointer-events-none z-50 min-w-[160px]"
            style={{
              left: `${tooltipData.x}px`,
              top: `${tooltipData.y}px`,
              transform: 'translate(-50%, -100%)',
            }}
          >
            <p className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">
              {isMassachusetts ? 'County (court location)' : 'Boston court area'}
            </p>
            <p className="text-base font-semibold text-white">{tooltipData.region.name}</p>
            <div className="mt-2 pt-2 border-t border-gray-700">
              <div className="flex justify-between items-center gap-4">
                <span className="text-xs text-gray-300">Median bond</span>
                <span className="text-sm font-mono font-bold text-[#aacdec]">{money(tooltipData.region.medianBail)}</span>
              </div>
              <div className="flex justify-between items-center gap-4">
                <span className="text-xs text-gray-300">Cases with a bond</span>
                <span className="text-sm font-mono">{tooltipData.region.cases ?? 0}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Color Legend */}
      <div className="mt-6 pt-4 border-t border-gray-200">
        <div className="flex items-center justify-center">
          <div className="inline-flex max-w-full flex-col gap-2">
            <div className="text-xs font-semibold text-gray-700 uppercase tracking-wide text-center mb-1">
              Median Bail Amount
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {getBailLegendRanges().map((range, index) => (
                <div key={index} className="flex flex-col items-center gap-1">
                  <div 
                    className="w-14 h-6 border border-gray-300 rounded-sm" 
                    style={{ backgroundColor: range.color }}
                  ></div>
                  <span className="text-xs text-gray-600 text-center whitespace-nowrap">
                    {range.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function GridHeatmapView({
  grid,
  loading,
  emptyLabel,
  casesLabel,
}: {
  grid: GridResponse | null;
  loading: boolean;
  emptyLabel: string;
  casesLabel: string;
}) {
  const [hoveredCell, setHoveredCell] = useState<GridCell | null>(null);
  const [tooltipData, setTooltipData] = useState<{ data: GridCell; x: number; y: number } | null>(null);
  const cellWidth = 108;
  const cellHeight = 40;
  const locations = grid?.locations ?? [];
  const categories = grid?.categories ?? [];
  const cellMap = useMemo(() => {
    const next = new Map<string, GridCell>();
    (grid?.cells ?? []).forEach((cell) => {
      next.set(`${cell.location}||${cell.category}`, cell);
    });
    return next;
  }, [grid]);

  if (loading) {
    return <div className="h-[480px] animate-pulse rounded-sm bg-gray-100" />;
  }
  if (!locations.length || !categories.length) {
    return <div className="flex h-[240px] items-center justify-center rounded-sm border border-gray-200 text-sm text-gray-500">{emptyLabel}</div>;
  }

  return (
    <>
      <div className="relative bg-white border border-gray-200 rounded-sm overflow-auto" style={{ maxHeight: '520px' }}>
        <div className="inline-block min-w-full p-4">
          <div className="flex sticky top-0 bg-white z-10 pb-2" style={{ marginLeft: '150px' }}>
            {categories.map((category) => (
              <div
                key={category}
                className="text-[11px] font-semibold text-gray-700 text-center px-1 leading-tight"
                style={{ width: `${cellWidth}px` }}
              >
                {category}
              </div>
            ))}
          </div>
          {locations.map((location) => (
            <div key={location} className="flex items-center mb-1">
              <div className="text-xs font-semibold text-gray-700 text-right pr-3 sticky left-0 bg-white" style={{ width: '150px' }}>
                {location}
              </div>
              {categories.map((category) => {
                const cellData = cellMap.get(`${location}||${category}`) ?? null;
                const isHovered = hoveredCell === cellData;
                return (
                  <div
                    key={category}
                    className="border border-white cursor-pointer transition-all rounded-sm"
                    style={{
                      width: `${cellWidth}px`,
                      height: `${cellHeight}px`,
                      backgroundColor: getColorForBail(cellData?.medianBail),
                      transform: isHovered ? 'scale(1.05)' : 'scale(1)',
                      zIndex: isHovered ? 10 : 1,
                    }}
                    onMouseEnter={(e) => {
                      if (!cellData) return;
                      setHoveredCell(cellData);
                      const rect = e.currentTarget.getBoundingClientRect();
                      setTooltipData({
                        data: cellData,
                        x: rect.left + rect.width / 2,
                        y: rect.top - 10,
                      });
                    }}
                    onMouseLeave={() => {
                      setHoveredCell(null);
                      setTooltipData(null);
                    }}
                  >
                    <div className="flex h-full flex-col items-center justify-center leading-none" style={{ color: getTextColorForBail(cellData?.medianBail) }}>
                      <span className="text-xs font-semibold">{shortMoney(cellData?.medianBail)}</span>
                      <span className="mt-0.5 text-[10px] opacity-75">n={cellData?.count ?? 0}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {tooltipData && (
          <div
            className="fixed bg-gray-900 text-white border border-gray-700 rounded-sm shadow-xl p-3 pointer-events-none z-50 min-w-[160px]"
            style={{
              left: `${tooltipData.x}px`,
              top: `${tooltipData.y}px`,
              transform: 'translate(-50%, -100%)',
            }}
          >
            <p className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">{tooltipData.data.location}</p>
            <p className="text-base font-semibold text-white">{tooltipData.data.category}</p>
            <div className="mt-2 pt-2 border-t border-gray-700 space-y-1">
              <div className="flex justify-between items-center gap-4">
                <span className="text-xs text-gray-300">Median bond</span>
                <span className="text-sm font-mono font-bold text-[#aacdec]">{money(tooltipData.data.medianBail)}</span>
              </div>
              <div className="flex justify-between items-center gap-4">
                <span className="text-xs text-gray-300">{casesLabel}</span>
                <span className="text-sm font-mono">{tooltipData.data.count.toLocaleString()}</span>
              </div>
              {tooltipData.data.medianBail === null && (
                <p className="text-[11px] text-amber-300">Fewer than {grid?.minCases ?? 10} cases, so no median is shown.</p>
              )}
            </div>
          </div>
        )}
      </div>
      <BailLegend />
    </>
  );
}

function medianOf(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function MapTooltip({
  label,
  name,
  medianBail,
  cases,
  emptyLabel,
  x,
  y,
}: {
  label: string;
  name: string;
  medianBail: number | null;
  cases?: number;
  emptyLabel: string;
  x: number;
  y: number;
}) {
  return (
    <div
      className="fixed bg-gray-900 text-white border border-gray-700 rounded-sm shadow-xl p-3 pointer-events-none z-50 min-w-[160px]"
      style={{ left: `${x}px`, top: `${y}px`, transform: 'translate(-50%, -100%)' }}
    >
      <p className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">{label}</p>
      <p className="text-base font-semibold text-white">{name}</p>
      <div className="mt-2 pt-2 border-t border-gray-700">
        <div className="flex justify-between items-center gap-4">
          <span className="text-xs text-gray-300">Median bond</span>
          <span className="text-sm font-mono font-bold text-[#aacdec]">{money(medianBail, emptyLabel)}</span>
        </div>
        {cases !== undefined && (
          <div className="flex justify-between items-center gap-4">
            <span className="text-xs text-gray-300">Cases with a bond</span>
            <span className="text-sm font-mono">{cases.toLocaleString()}</span>
          </div>
        )}
        {medianBail === null && (cases ?? 0) > 0 && (
          <p className="text-[11px] text-amber-300">Too few cases for a median.</p>
        )}
      </div>
    </div>
  );
}

function BailLegend() {
  return (
    <div className="mt-6 pt-4 border-t border-gray-200">
      <div className="flex items-center justify-center">
        <div className="inline-flex max-w-full flex-col gap-2">
          <div className="text-xs font-semibold text-gray-700 uppercase tracking-wide text-center mb-1">
            Median bond amount
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {getBailLegendRanges().map((range) => (
              <div key={range.label} className="flex flex-col items-center gap-1">
                <div
                  className="w-14 h-6 border border-gray-300 rounded-sm"
                  style={{ backgroundColor: range.color }}
                />
                <span className="text-xs text-gray-600 text-center whitespace-nowrap">{range.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function BailHeatmap({ dateRange, state, crime, onStateChange }: HeatmapProps) {
  const { t } = useLanguage();
  const [displayMode, setDisplayMode] = useState<'geographic' | 'chart'>('geographic');
  const [showMethodology, setShowMethodology] = useState(false);
  const [selectedState, setSelectedState] = useState<MapFeature | null>(null);
  const [showBoston, setShowBoston] = useState(false);
  const [usMap, setUsMap] = useState<UsMapFile | null>(null);
  const [countyMap, setCountyMap] = useState<CountyMapFile | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{ label: string; name: string; medianBail: number | null; cases?: number; x: number; y: number } | null>(null);
  const [heatmapData, setHeatmapData] = useState<HeatmapData | null>(null);
  const [stateMedians, setStateMedians] = useState<Record<string, number | null>>({});
  const [gridData, setGridData] = useState<GridResponse | null>(null);
  const [gridLoading, setGridLoading] = useState(false);

  useEffect(() => {
    fetchHeatmap(dateRange, state, crime || null)
      .then(setHeatmapData)
      .catch(() => setHeatmapData(null));
  }, [dateRange, state, crime]);

  useEffect(() => {
    if (displayMode !== 'chart') return;
    setGridLoading(true);
    fetchGrid(dateRange, state, crime || null)
      .then(setGridData)
      .catch(() => setGridData(null))
      .finally(() => setGridLoading(false));
  }, [dateRange, state, crime, displayMode]);

  useEffect(() => {
    fetchStateSummaries(dateRange)
      .then((rows) => {
        const next: Record<string, number | null> = {};
        rows.forEach((row) => {
          next[row.state] = row.median_bond;
        });
        setStateMedians(next);
      })
      .catch(() => setStateMedians({}));
  }, [dateRange]);

  useEffect(() => {
    fetch('/maps/us-states.json')
      .then((res) => {
        if (!res.ok) throw new Error('Could not load the United States map');
        return res.json();
      })
      .then(setUsMap)
      .catch((err: Error) => setMapError(err.message));
  }, []);

  useEffect(() => {
    if (!selectedState?.abbr) {
      setCountyMap(null);
      return;
    }
    const cached = countyCache.get(selectedState.abbr);
    if (cached) {
      setCountyMap(cached);
      return;
    }
    let cancelled = false;
    fetch(`/maps/counties/${selectedState.abbr}.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`Could not load ${selectedState.name} counties`);
        return res.json();
      })
      .then((data: CountyMapFile) => {
        countyCache.set(selectedState.abbr!, data);
        if (!cancelled) setCountyMap(data);
      })
      .catch((err: Error) => {
        if (!cancelled) setMapError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedState]);

  // County medians for the selected state (null = too few cases) and the case count behind each.
  const maCountyMedians = useMemo(() => {
    const byName: Record<string, number | null> = {};
    (heatmapData?.counties ?? heatmapData?.massachusetts ?? []).forEach((c) => {
      byName[c.name] = c.medianBail;
    });
    return byName;
  }, [heatmapData]);

  const countyCases = useMemo(() => {
    const byName: Record<string, number> = {};
    (heatmapData?.counties ?? heatmapData?.massachusetts ?? []).forEach((c) => {
      byName[c.name] = c.cases ?? 0;
    });
    return byName;
  }, [heatmapData]);

  const massachusettsCounties = useMemo(() => {
    return massachusettsCountiesBase.map((c) => ({
      ...c,
      medianBail: maCountyMedians[c.name] ?? null,
    }));
  }, [maCountyMedians]);

  const bostonNeighborhoods = useMemo(() => {
    const byName: Record<string, number | null> = {};
    (heatmapData?.boston ?? []).forEach((n) => {
      byName[n.name] = n.medianBail;
    });
    return bostonNeighborhoodsBase.map((n) => ({
      ...n,
      medianBail: byName[n.name] ?? null,
    }));
  }, [heatmapData]);

  const neighborhoodDataForMap = useMemo(() => {
    const out: Record<string, { displayName: string; medianBail: number | null; cases?: number }> = {};
    (heatmapData?.boston ?? []).forEach((n) => {
      const id = BOSTON_NAME_TO_ID[n.name];
      if (id) out[id] = { displayName: n.name, medianBail: n.medianBail, cases: n.cases };
    });
    return out;
  }, [heatmapData]);

  const maStateMedian = useMemo(
    () => stateMedians.MA ?? null,
    [stateMedians, maCountyMedians],
  );

  const isMassachusetts = selectedState?.abbr === 'MA';
  const selectedHasData = Boolean(selectedState?.abbr && LOADED_STATES.has(selectedState.abbr));
  const canShowGrid = Boolean(selectedState) && selectedHasData;

  const title = showBoston
    ? t('heatmap_bostonTitle')
    : selectedState
      ? `${selectedState.name} ${t('map_counties')}`
      : t('map_usTitle');
  const subtitle = showBoston
    ? (displayMode === 'geographic' ? t('heatmap_bostonMapSub') : t('heatmap_bostonGridSub'))
    : selectedState
      ? (isMassachusetts ? t('heatmap_maMapSub') : selectedHasData ? t('map_stateDataSub') : t('map_stateSampleSub'))
      : t('map_usSub');

  const openState = (feature: MapFeature) => {
    setSelectedState(feature);
    setShowBoston(false);
    setDisplayMode('geographic');
    setTooltip(null);
    if (feature.abbr && LOADED_STATES.has(feature.abbr)) {
      onStateChange(feature.abbr);
    }
  };

  useEffect(() => {
    if (!usMap) return;
    if (!state || state === 'US') {
      setSelectedState(null);
      setShowBoston(false);
      return;
    }
    const feature = usMap.features.find((item) => item.abbr === state) ?? null;
    if (feature) {
      setSelectedState(feature);
      setShowBoston(false);
    }
  }, [state, usMap]);

  const backToUs = () => {
    setSelectedState(null);
    setShowBoston(false);
    setDisplayMode('geographic');
    setTooltip(null);
    onStateChange('US');
  };

  return (
    <div className="bg-white rounded-sm border border-gray-300 shadow-sm">
      <div className="border-b border-gray-300 px-6 py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 tracking-tight">{title}</h2>
            <p className="text-sm text-gray-600 mt-1">{subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {canShowGrid && (
              <div className="flex items-center gap-0 border border-gray-300 rounded-sm overflow-hidden">
                <button
                  onClick={() => setDisplayMode('geographic')}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors flex items-center gap-1.5 border-r border-gray-300 ${
                    displayMode === 'geographic'
                      ? 'bg-gray-900 text-white'
                      : 'bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  <MapIcon className="size-3.5" />
                  {t('heatmap_mapView')}
                </button>
                <button
                  onClick={() => setDisplayMode('chart')}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors flex items-center gap-1.5 ${
                    displayMode === 'chart'
                      ? 'bg-gray-900 text-white'
                      : 'bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  <Grid3x3 className="size-3.5" />
                  {t('heatmap_gridView')}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowMethodology((open) => !open)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-sm transition-colors"
            >
              <Info className="size-3.5" />
              {t('heatmap_methodology')}
            </button>
          </div>
        </div>
      </div>

      {showMethodology && (
        <div className="border-b border-gray-200 bg-gray-50 px-6 py-3 text-sm text-gray-700">
          {t('heatmap_methodologyBody')}
        </div>
      )}

      <div className="p-6">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
            <button type="button" onClick={backToUs} className="font-medium text-gray-900 hover:underline">
              {t('map_unitedStates')}
            </button>
            {selectedState && (
              <>
                <span>/</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowBoston(false);
                    setDisplayMode('geographic');
                  }}
                  className="font-medium text-gray-900 hover:underline"
                >
                  {selectedState.name}
                </button>
              </>
            )}
            {showBoston && (
              <>
                <span>/</span>
                <span className="font-medium text-gray-900">{t('app_boston')}</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {usMap && (
              <select
                aria-label={t('map_selectState')}
                value={selectedState?.abbr ?? ''}
                onChange={(e) => {
                  const next = usMap.features.find((f) => f.abbr === e.target.value) ?? null;
                  if (next) openState(next);
                  else backToUs();
                }}
                className="rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900"
              >
                <option value="">{t('map_selectState')}</option>
                {usMap.features.map((feature) => (
                  <option key={feature.id} value={feature.abbr}>
                    {feature.name}
                  </option>
                ))}
              </select>
            )}
            {isMassachusetts && (
              <button
                type="button"
                onClick={() => {
                  setShowBoston((open) => !open);
                  setDisplayMode('geographic');
                }}
                className="rounded-sm border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                {showBoston ? t('map_maCounties') : t('app_boston')}
              </button>
            )}
          </div>
        </div>

        {mapError && (
          <div className="mb-4 rounded-sm border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{mapError}</div>
        )}

        {displayMode === 'chart' && canShowGrid ? (
          <GridHeatmapView
            grid={gridData}
            loading={gridLoading}
            emptyLabel={t('heatmap_gridEmpty')}
            casesLabel={t('heatmap_cases')}
          />
        ) : showBoston ? (
          <GeographicMapView
            regions={bostonNeighborhoods}
            isMassachusetts={false}
            neighborhoodData={neighborhoodDataForMap}
          />
        ) : (
          <>
            <div className="relative flex h-[480px] items-center justify-center overflow-hidden rounded-sm border border-gray-200 bg-slate-50 p-3">
              {!selectedState && usMap && (
                <ChoroplethMap
                  viewBox={usMap.viewBox}
                  features={usMap.features}
                  getFill={(feature) => {
                    return getColorForBail(feature.abbr ? stateMedians[feature.abbr] : null);
                  }}
                  onSelect={openState}
                  onHoverChange={(feature, event) => {
                    if (!feature || !event) {
                      setTooltip(null);
                      return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    setTooltip({
                      label: t('map_state'),
                      name: feature.name,
                      medianBail: feature.abbr ? (stateMedians[feature.abbr] ?? null) : null,
                      x: rect.left + rect.width / 2,
                      y: rect.top - 8,
                    });
                  }}
                />
              )}
              {selectedState && countyMap && (
                <ChoroplethMap
                  viewBox={countyMap.viewBox}
                  features={countyMap.features}
                  getFill={(feature) =>
                    getColorForBail(selectedHasData ? maCountyMedians[feature.name] : null)
                  }
                  onHoverChange={(feature, event) => {
                    if (!feature || !event) {
                      setTooltip(null);
                      return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    setTooltip({
                      label: t('map_county'),
                      name: feature.name,
                      medianBail: selectedHasData ? (maCountyMedians[feature.name] ?? null) : null,
                      cases: selectedHasData ? (countyCases[feature.name] ?? 0) : undefined,
                      x: rect.left + rect.width / 2,
                      y: rect.top - 8,
                    });
                  }}
                />
              )}
              {((!selectedState && !usMap) || (selectedState && !countyMap)) && !mapError && (
                <p className="text-sm text-gray-500">{t('map_loading')}</p>
              )}
            </div>
            {tooltip && (
              <MapTooltip
                label={tooltip.label}
                name={tooltip.name}
                medianBail={tooltip.medianBail}
                cases={tooltip.cases}
                emptyLabel={t('map_noData')}
                x={tooltip.x}
                y={tooltip.y}
              />
            )}
            <BailLegend />
          </>
        )}
      </div>
    </div>
  );
}