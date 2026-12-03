/**
 * The tab stops dialog's helpers: the inches the dialog shows and the points the document keeps, and the checks on the
 * rows the user types. Kept apart from the component so they test without a DOM.
 */
import { MAX_TAB_STOPS, TAB_STOP_MAX_PT, type TabStop, type TabStopAlign } from "@/lib/doc/types";
import { cleanTabStops } from "@/lib/doc/model";

const PT_PER_IN = 72;
export const TAB_STOP_MAX_IN = TAB_STOP_MAX_PT / PT_PER_IN;
export const TAB_STOP_STEP_IN = 0.05;

export type StopRow = { inches: string; align: TabStopAlign };

export function ptToInches(pt: number): number {
  return Math.round((pt / PT_PER_IN) * 100) / 100;
}

export function inchesToPt(inches: number): number {
  return Math.round(inches * PT_PER_IN * 100) / 100;
}

export function rowsFromStops(stops: TabStop[] | null): StopRow[] {
  return (stops ?? []).map((s) => ({ inches: ptToInches(s.pos).toFixed(2), align: s.align }));
}

export type StopsResult = { ok: true; stops: TabStop[] } | { ok: false; error: string };

export function stopsFromRows(rows: StopRow[]): StopsResult {
  if (rows.length > MAX_TAB_STOPS) return { ok: false, error: `A paragraph can have at most ${MAX_TAB_STOPS} tab stops.` };
  const raw: TabStop[] = [];
  for (let i = 0; i < rows.length; i++) {
    const text = rows[i].inches.trim();
    const inches = text === "" ? NaN : Number(text);
    if (!(inches > 0 && inches <= TAB_STOP_MAX_IN)) {
      return { ok: false, error: `Stop ${i + 1}: the position must be more than 0 and at most ${TAB_STOP_MAX_IN} in.` };
    }
    raw.push({ pos: inchesToPt(inches), align: rows[i].align });
  }
  return { ok: true, stops: cleanTabStops(raw) ?? [] };
}

export function nextStopRow(rows: StopRow[]): StopRow {
  const furthest = rows.reduce((max, r) => Math.max(max, Number(r.inches) || 0), 0);
  const inches = Math.min(TAB_STOP_MAX_IN, furthest > 0 ? furthest + 0.5 : 0.5);
  return { inches: inches.toFixed(2), align: "left" };
}
