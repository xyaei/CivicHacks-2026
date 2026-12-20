/** "$5,000", or "No data" when the value is missing. Missing is never shown as $0. */
export function money(value: number | null | undefined, empty = "No data"): string {
  return value === null || value === undefined || Number.isNaN(value) ? empty : `$${Math.round(value).toLocaleString()}`;
}

/** "Feb 4, 2026" from "2026-02-04". */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function sourceLabel(source: string | undefined): string {
  if (source === "database") return "Live database";
  if (source === "csv_snapshot") return "CSV snapshot (database unavailable)";
  if (source === "unavailable") return "Database unavailable";
  return "Unknown source";
}
