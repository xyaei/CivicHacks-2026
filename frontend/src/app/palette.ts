/**
 * One color palette for the whole site: USWDS "civic blue", Palette A in
 * docs/command-bar-and-palette-research.md. Change it here and every chart and map follows.
 */

// Light to dark for anything where darker means more (maps, grids). USWDS blue-10 ... blue-warm-70v.
// The lightest steps are low contrast on white, so map regions keep a visible stroke and a label.
export const RAMP = ["#d9e8f6", "#aacdec", "#73b3e7", "#4f97d1", "#2378c3", "#005ea2", "#1a4480"];

// Bars start at blue-30 so even the smallest bar stands out on white.
export const BAR_RAMP = ["#73b3e7", "#4f97d1", "#2378c3", "#005ea2", "#1a4480", "#162e51"];

export const COLORS = {
  primary: "#005ea2", // accent, the main series (USWDS primary, 6.72:1 on white)
  primaryDark: "#1a4480",
  comparison: "#71767a", // other judges, all cases (gray-cool-50)
  ink: "#1b1b1b",
  inkSecondary: "#565c65",
  noData: "#e6e6e6",
  stroke: "#71767a",
  error: "#d83933",
};

/** White text on the darker half of the ramp, ink on the lighter half (4.5:1 either way). */
export function textOn(fill: string): string {
  const dark = new Set(["#2378c3", "#005ea2", "#1a4480", "#162e51"]);
  return dark.has(fill.toLowerCase()) ? "#ffffff" : COLORS.ink;
}
