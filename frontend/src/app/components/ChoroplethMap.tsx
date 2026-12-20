import { useState } from "react";

export type MapFeature = {
  id: string;
  name: string;
  d: string;
  abbr?: string;
};

type ChoroplethMapProps = {
  viewBox: string;
  features: MapFeature[];
  getFill: (feature: MapFeature) => string;
  onSelect?: (feature: MapFeature) => void;
  onHoverChange: (feature: MapFeature | null, event?: React.MouseEvent) => void;
};

export function ChoroplethMap({
  viewBox,
  features,
  getFill,
  onSelect,
  onHoverChange,
}: ChoroplethMapProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  return (
    <svg
      viewBox={viewBox}
      role="img"
      className="h-full w-full"
      preserveAspectRatio="xMidYMid meet"
    >
      {features.map((feature) => {
        const hovered = hoveredId === feature.id;
        return (
          <path
            key={feature.id}
            d={feature.d}
            fill={getFill(feature)}
            stroke="var(--bl-map-stroke, #ffffff)"
            strokeWidth={1}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={hovered ? 0.88 : 1}
            className={onSelect ? "cursor-pointer" : "cursor-default"}
            onMouseEnter={(event) => {
              setHoveredId(feature.id);
              onHoverChange(feature, event);
            }}
            onMouseMove={(event) => onHoverChange(feature, event)}
            onMouseLeave={() => {
              setHoveredId(null);
              onHoverChange(null);
            }}
            onClick={() => onSelect?.(feature)}
          >
            <title>{feature.name}</title>
          </path>
        );
      })}
    </svg>
  );
}
