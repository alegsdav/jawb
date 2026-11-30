/** Whole seconds from `since` to `now` (never negative): the loading timer's count. Epoch milliseconds. */
export function elapsedSeconds(since: number, now: number): number {
  return Math.max(0, Math.floor((now - since) / 1000));
}

/** "0s", "59s", then "1m 0s", "1m 5s". */
export function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
