const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const SEASONS: Record<string, number> = { spring: 4, summer: 7, fall: 11, autumn: 11, winter: 11 };

const RANGE_SEPARATOR = /\s+to\s+|\s*[–—]\s*|\s+-\s+|(?<=\d)-(?=\s*[A-Za-z0-9])/i;

const OPEN_END = /^(present|current|now|ongoing)$/i;

function monthIndex(word: string): number | undefined {
  const w = word.toLowerCase();
  const full = MONTHS.indexOf(w);
  if (full >= 0) return full;
  if (w.length < 3 || w.length > 4) return undefined;
  const byPrefix = MONTHS.findIndex((m) => m.startsWith(w));
  return byPrefix >= 0 ? byPrefix : undefined;
}

function keyOfEnd(part: string): number | null {
  const t = part.replace(/^(expected|anticipated)\s+/i, "").trim();
  if (OPEN_END.test(t)) return Number.POSITIVE_INFINITY;

  const numeric = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (numeric) {
    const month = Number(numeric[1]);
    return month >= 1 && month <= 12 ? Number(numeric[2]) * 12 + month - 1 : null;
  }

  if (/^\d{4}$/.test(t)) return Number(t) * 12 + 11;

  const named = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(t);
  if (!named) return null;
  const year = Number(named[2]);
  const word = named[1].toLowerCase();
  const month = monthIndex(word);
  if (month !== undefined) return year * 12 + month;
  const season = Object.hasOwn(SEASONS, word) ? SEASONS[word] : undefined;
  return season !== undefined ? year * 12 + season : null;
}

export function dateEndKey(dates: string): number | null {
  const cleaned = dates.replace(/\([^)]*\)/g, " ").replace(/[.,;:]+\s*$/, "").trim();
  const parts = cleaned.split(RANGE_SEPARATOR);
  return keyOfEnd(parts[parts.length - 1] ?? "");
}

export function isNewestFirst(keys: readonly (number | null)[]): boolean {
  const known = keys.filter((k): k is number => k !== null);
  return known.every((key, i) => i === 0 || known[i - 1] >= key);
}
