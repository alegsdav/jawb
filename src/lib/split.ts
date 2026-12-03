export const SPLIT_DEFAULT = 0.5;
const SPLIT_MIN = 0.3;
const SPLIT_MAX = 0.6;
export const REVIEW_MIN_PX = 340;
export const DIVIDER_PX = 9;
export const SPLIT_STEP = 0.02;

export function splitLimits(freePx: number): { min: number; max: number } {
  const floor = freePx > 0 ? REVIEW_MIN_PX / freePx : 0;
  const min = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, floor));
  return { min, max: SPLIT_MAX };
}

export function clampSplit(fraction: number, freePx: number): number {
  const f = Number.isFinite(fraction) ? fraction : SPLIT_DEFAULT;
  const { min, max } = splitLimits(freePx);
  return Math.min(max, Math.max(min, f));
}

export function parseSplit(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function splitColumns(fraction: number): string {
  return `minmax(0,${(1 - fraction).toFixed(4)}fr) ${DIVIDER_PX}px minmax(0,${fraction.toFixed(4)}fr)`;
}
