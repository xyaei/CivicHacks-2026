import { RAMP } from "../palette";

// Thresholds follow the data: most medians fall between $250 and $10,000.
export const BAIL_STEPS = [
  { max: 1000, label: "Under $1K" },
  { max: 2500, label: "$1K to 2.5K" },
  { max: 5000, label: "$2.5K to 5K" },
  { max: 7500, label: "$5K to 7.5K" },
  { max: 10000, label: "$7.5K to 10K" },
  { max: 25000, label: "$10K to 25K" },
  { max: Infinity, label: "$25K and up" },
].map((s, i) => ({ ...s, color: RAMP[i] }));

export const NO_DATA = "#e3e7ec";

export function bailColor(v: number | null | undefined): string {
  if (v === null || v === undefined) return NO_DATA;
  return (BAIL_STEPS.find((s) => v < s.max) ?? BAIL_STEPS[BAIL_STEPS.length - 1]).color;
}

export function shortMoney(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  if (v >= 1000) return `$${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}K`;
  return `$${Math.round(v)}`;
}
