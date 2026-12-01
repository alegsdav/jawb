/**
 * Limits for the tutor's priority lists (strengths, gaps). The model writes these, so they can be long. The API schema
 * (MemoryPatchSchema) accepts up to PRIORITY_MAX_ITEMS items of up to PRIORITY_MAX_CHARS characters, and every writer
 * clamps to the same limits so stored data always round-trips through a PATCH.
 */
export const PRIORITY_MAX_CHARS = 600;
export const PRIORITY_MAX_ITEMS = 20;

/** Trims each string and drops empties and non-strings. Does not truncate: the API rejects an over-long item. */
export function trimPriorityList(items: unknown[]): string[] {
  return items.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
}

/** The writers' clamp: trims, drops empties, cuts each item to PRIORITY_MAX_CHARS and keeps at most maxItems. */
export function clampPriorityList(items: unknown, maxItems = PRIORITY_MAX_ITEMS): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const text = item.trim().slice(0, PRIORITY_MAX_CHARS).trim();
    if (text) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}
