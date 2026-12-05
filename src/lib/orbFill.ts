export const ESTIMATE_MS = 65_000;
export const TAU = ESTIMATE_MS / 1.9;

export const START_Y = 330.6;
export const BACK_RISEN_Y = 170.1;
export const FRONT_RISEN_Y = 180.1;

export const BACK_X_MS = 4000;
export const FRONT_X_MS = 3000;

const TOP_UP_MS = 400;

export const ORB_CLOCK_FRESH_MS = 60_000;
export const ORB_CLOCK_KEEP_MS = 10 * 60_000;

const clocks = new Map<string, number>();

export function fillLevel(elapsedMs: number): number {
  return 1 - Math.exp(-Math.max(0, elapsedMs) / TAU);
}

export function levelToY(level: number, risenY: number): number {
  return START_Y + (risenY - START_Y) * clamp(level, 0, 1);
}

export function xPhase(elapsedMs: number, durationMs: number): number {
  return (((elapsedMs % durationMs) + durationMs) % durationMs) / durationMs;
}

export function topUp(fromLevel: number, elapsedSinceDoneMs: number, durationMs = TOP_UP_MS): number {
  const t = clamp(elapsedSinceDoneMs / durationMs, 0, 1);
  if (t >= 1) return 1;
  return fromLevel + (1 - fromLevel) * (1 - (1 - t) ** 3);
}

export function startOrbClock(key: string, now = Date.now()): void {
  for (const [existing, start] of clocks) {
    if (now - start > ORB_CLOCK_KEEP_MS) clocks.delete(existing);
  }
  clocks.set(key, now);
}

export function aliasOrbClock(from: string, to: string): void {
  const start = clocks.get(from);
  if (start !== undefined) clocks.set(to, start);
}

export function orbClockStart(key: string | null | undefined, maxAgeMs?: number, now = Date.now()): number | undefined {
  const start = key ? clocks.get(key) : undefined;
  if (start === undefined || maxAgeMs === undefined) return start;
  return now - start > maxAgeMs ? undefined : start;
}

export function clearOrbClock(key: string): void {
  clocks.delete(key);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
