/**
 * One color palette for the whole site: "courthouse dusk", taken from the app icon:
 * sky blue to deep slate navy, warm marble, and a bronze-gold accent. Change it here and every chart and map follows.
 */

// Light to dark for anything where darker means more (maps, grids). USWDS blue-10 ... blue-warm-70v.
// The lightest steps are low contrast on white, so map regions keep a visible stroke and a label.
export const RAMP = ["#e6edf8", "#c5d4ec", "#a3bbe0", "#809fd0", "#5f83bd", "#4a6aa3", "#2e3c5a"];

// Bars start at blue-30 so even the smallest bar stands out on white.
export const BAR_RAMP = ["#a3bbe0", "#809fd0", "#5f83bd", "#4a6aa3", "#3a5486", "#2e3c5a"];

export const COLORS = {
  primary: "#4a6aa3", // accent, the main series (USWDS primary, 6.72:1 on white)
  primaryDark: "#3a5486",
  comparison: "#8b8478", // other judges, all cases (gray-cool-50)
  ink: "#1f2840",
  inkSecondary: "#5e6577",
  noData: "#ebe6df",
  stroke: "#8b8478",
  error: "#b9473f",
};

/** White text on the darker half of the ramp, ink on the lighter half (4.5:1 either way). */
export function textOn(fill: string): string {
  const dark = new Set(["#4a6aa3", "#3a5486", "#2e3c5a"]);
  return dark.has(fill.toLowerCase()) ? "#ffffff" : COLORS.ink;
}
