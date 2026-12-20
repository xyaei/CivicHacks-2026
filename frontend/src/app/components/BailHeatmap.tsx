import { useState, useMemo, useEffect } from 'react';
import { Info, Map as MapIcon, Grid3x3 } from 'lucide-react';
import { BostonMapInteractive } from './BostonMapInteractive';
import { MassachusettsMapInteractive } from './MassachusettsMapInteractive';
import { ChoroplethMap, type MapFeature } from './ChoroplethMap';
import { fetchGrid, fetchHeatmap, fetchStateSummaries, type GridResponse } from '../api';
import { useLanguage } from '../LanguageContext';

interface HeatmapProps {
  dateRange: string;
  state: string;
  crime: string;
  onStateChange: (state: string) => void;
}

const LOADED_STATES = new Set(['MA', 'NY', 'NJ', 'PA']);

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

// Boston neighborhoods (grid/layout); medianBail overridden from API when available
const bostonNeighborhoodsBase = [
  { 
    name: 'Charlestown', 
    medianBail: 11500,
    cx: 450,
    cy: 100,
    r: 40,
  },
  { 
    name: 'East Boston', 
    medianBail: 10200,
    cx: 600,
    cy: 120,
    r: 50,
  },
  { 
    name: 'Allston', 
    medianBail: 8800,
    cx: 150,
    cy: 200,
    r: 45,
  },
  { 
    name: 'Brighton', 
    medianBail: 9200,
    cx: 100,
    cy: 250,
    r: 45,
  },
  { 
    name: 'Back Bay', 
    medianBail: 14800,
    cx: 400,
    cy: 220,
    r: 35,
  },
  { 
    name: 'Beacon Hill', 
    medianBail: 16500,
    cx: 440,
    cy: 180,
    r: 25,
  },
  { 
    name: 'Downtown', 
    medianBail: 15200,
    cx: 480,
    cy: 200,
    r: 30,
  },
  { 
    name: 'North End', 
    medianBail: 13200,
    cx: 500,
    cy: 160,
    r: 25,
  },
  { 
    name: 'South End', 
    medianBail: 12800,
    cx: 420,
    cy: 260,
    r: 35,
  },
  { 
    name: 'Roxbury', 
    medianBail: 9800,
    cx: 380,
    cy: 320,
    r: 50,
  },
  { 
    name: 'Jamaica Plain', 
    medianBail: 10500,
    cx: 300,
    cy: 380,
    r: 50,
  },
  { 
    name: 'Dorchester', 
    medianBail: 8900,
    cx: 480,
    cy: 400,
    r: 60,
  },
  { 
    name: 'Mattapan', 
    medianBail: 7800,
    cx: 380,
    cy: 500,
    r: 45,
  },
  { 
    name: 'Hyde Park', 
    medianBail: 8200,
    cx: 350,
    cy: 560,
    r: 45,
  },
  { 
    name: 'West Roxbury', 
    medianBail: 9500,
    cx: 200,
    cy: 480,
    r: 55,
  },
];

const getColorForBail = (bail: number) => {
  if (!bail) return 'var(--bl-map-empty, #f3f4f6)';
  if (bail < 6000) return 'var(--bl-map-1, #dbeafe)';
  if (bail < 8000) return 'var(--bl-map-2, #bfdbfe)';
  if (bail < 10000) return 'var(--bl-map-3, #93c5fd)';
  if (bail < 12000) return 'var(--bl-map-4, #60a5fa)';
  if (bail < 14000) return 'var(--bl-map-5, #3b82f6)';
  return 'var(--bl-map-6, #2563eb)';
};

const getTextColorForBail = (bail: number) => {
  if (bail < 10000) return 'var(--bl-map-ink, #111827)';
  return 'var(--bl-map-ink-on-dark, #ffffff)';
};

const getBailLegendRanges = () => [
  { label: '$0 – $6K', color: 'var(--bl-map-1, #dbeafe)' },
  { label: '$6K – $8K', color: 'var(--bl-map-2, #bfdbfe)' },
  { label: '$8K – $10K', color: 'var(--bl-map-3, #93c5fd)' },
  { label: '$10K – $12K', color: 'var(--bl-map-4, #60a5fa)' },
  { label: '$12K – $14K', color: 'var(--bl-map-5, #3b82f6)' },
  { label: '$14K+', color: 'var(--bl-map-6, #2563eb)' },
];

function GeographicMapView({ 
  regions,
  isMassachusetts,
  countyData,
  neighborhoodData,
}: { 
  regions: any[];
  isMassachusetts: boolean;
  countyData?: Record<string, { displayName: string; medianBail: number }>;
  neighborhoodData?: Record<string, { displayName: string; medianBail: number }>;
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
              {isMassachusetts ? 'County Data' : 'Neighborhood Data'}
            </p>
            <p className="text-base font-semibold text-white">{tooltipData.region.name}</p>
            <div className="mt-2 pt-2 border-t border-gray-700">
              <div className="flex justify-between items-center gap-4">
                <span className="text-xs text-gray-300">Median Bail</span>
                <span className="text-sm font-mono font-bold text-blue-300">
                  ${tooltipData.region.medianBail.toLocaleString()}
                </span>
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
  const [hoveredCell, setHoveredCell] = useState<{ location: string; category: string; medianBail: number; count: number } | null>(null);
  const [tooltipData, setTooltipData] = useState<{ data: { location: string; category: string; medianBail: number; count: number }; x: number; y: number } | null>(null);
  const cellWidth = 108;
  const cellHeight = 40;
  const locations = grid?.locations ?? [];
  const categories = grid?.categories ?? [];
  const cellMap = useMemo(() => {
    const next = new Map<string, { location: string; category: string; medianBail: number; count: number }>();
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
                      backgroundColor: cellData ? getColorForBail(cellData.medianBail) : 'var(--bl-map-empty, #f3f4f6)',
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
                    <div className="flex items-center justify-center h-full">
                      <span
                        className="text-xs font-semibold"
                        style={{ color: cellData ? getTextColorForBail(cellData.medianBail) : '#6b7280' }}
                      >
                        {cellData ? `$${(cellData.medianBail / 1000).toFixed(1)}K` : '—'}
                      </span>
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
                <span className="text-xs text-gray-300">Median Bail</span>
                <span className="text-sm font-mono font-bold text-blue-300">
                  ${tooltipData.data.medianBail.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between items-center gap-4">
                <span className="text-xs text-gray-300">{casesLabel}</span>
                <span className="text-sm font-mono font-bold text-blue-300">
                  {tooltipData.data.count.toLocaleString()}
                </span>
              </div>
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
  emptyLabel,
  x,
  y,
}: {
  label: string;
  name: string;
  medianBail: number | null;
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
          <span className="text-xs text-gray-300">Median Bail</span>
          <span className="text-sm font-mono font-bold text-blue-300">
            {medianBail ? `$${medianBail.toLocaleString()}` : emptyLabel}
          </span>
        </div>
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
            Median Bail Amount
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
  const [tooltip, setTooltip] = useState<{ label: string; name: string; medianBail: number | null; x: number; y: number } | null>(null);
  const [heatmapData, setHeatmapData] = useState<{
    massachusetts: { name: string; medianBail: number }[];
    boston: { name: string; medianBail: number }[];
    counties?: { name: string; medianBail: number }[];
  } | null>(null);
  const [stateMedians, setStateMedians] = useState<Record<string, number>>({});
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
        const next: Record<string, number> = {};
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

  const maCountyMedians = useMemo(() => {
    const byName: Record<string, number> = {};
    (heatmapData?.counties ?? heatmapData?.massachusetts ?? []).forEach((c) => {
      byName[c.name] = c.medianBail;
    });
    return byName;
  }, [heatmapData]);

  const massachusettsCounties = useMemo(() => {
    return massachusettsCountiesBase.map((c) => ({
      ...c,
      medianBail: maCountyMedians[c.name] ?? 0,
    }));
  }, [maCountyMedians]);

  const bostonNeighborhoods = useMemo(() => {
    const byName: Record<string, number> = {};
    (heatmapData?.boston ?? []).forEach((n) => {
      byName[n.name] = n.medianBail;
    });
    return bostonNeighborhoodsBase.map((n) => ({
      ...n,
      medianBail: byName[n.name] ?? 0,
    }));
  }, [heatmapData]);

  const neighborhoodDataForMap = useMemo(() => {
    const out: Record<string, { displayName: string; medianBail: number }> = {};
    (heatmapData?.boston ?? []).forEach((n) => {
      const id = BOSTON_NAME_TO_ID[n.name];
      if (id) out[id] = { displayName: n.name, medianBail: n.medianBail };
    });
    return out;
  }, [heatmapData]);

  const maStateMedian = useMemo(
    () => stateMedians.MA || medianOf(Object.values(maCountyMedians).filter((v) => v > 0)),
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
                    const median = feature.abbr ? stateMedians[feature.abbr] : 0;
                    return median ? getColorForBail(median) : 'var(--bl-map-empty, #e5e7eb)';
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
                      medianBail: feature.abbr ? (stateMedians[feature.abbr] || null) : null,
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
                    selectedHasData ? getColorForBail(maCountyMedians[feature.name] ?? 0) : 'var(--bl-map-empty, #e5e7eb)'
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
                      medianBail: selectedHasData ? (maCountyMedians[feature.name] ?? 0) : null,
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