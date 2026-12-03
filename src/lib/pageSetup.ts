import { type PageSetup } from "@/lib/doc/types";

export const MARGIN_RANGE_IN = { min: 0.2, max: 3 } as const;
export const MARGIN_STEP_IN = 0.05;

export type MarginSide = keyof PageSetup;
export const MARGIN_SIDES: MarginSide[] = ["marginTop", "marginBottom", "marginLeft", "marginRight"];

function allSides(v: number): PageSetup {
  return { marginTop: v, marginBottom: v, marginLeft: v, marginRight: v };
}

export const PAGE_PRESETS: { label: string; page: PageSetup }[] = [
  { label: "Narrow (0.5 in)", page: allSides(0.5) },
  { label: "Normal (1 in)", page: allSides(1) },
  { label: "Moderate (0.75 in top/bottom, 0.75 sides)", page: allSides(0.75) },
];

export function clampMargin(inches: number): number {
  const v = Math.min(MARGIN_RANGE_IN.max, Math.max(MARGIN_RANGE_IN.min, inches));
  return Math.round(v * 100) / 100;
}

export function pageFromInputs(values: Record<MarginSide, string>): PageSetup | null {
  const out = {} as PageSetup;
  for (const key of MARGIN_SIDES) {
    const n = Number(values[key].trim());
    if (values[key].trim() === "" || !Number.isFinite(n)) return null;
    out[key] = clampMargin(n);
  }
  return out;
}

export function inputsFromPage(page: PageSetup): Record<MarginSide, string> {
  return {
    marginTop: page.marginTop.toFixed(2),
    marginBottom: page.marginBottom.toFixed(2),
    marginLeft: page.marginLeft.toFixed(2),
    marginRight: page.marginRight.toFixed(2),
  };
}

