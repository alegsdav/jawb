/**
 * Pure text helpers for the tutor's provenance and number rules. No imports at all: these are plain string functions,
 * so they can move into src/lib/tutor/guard.ts at integration without carrying test or fixture code with them.
 *
 * Provenance: a saved or corrected fact must be built from the student's own words. This is a word-overlap
 * heuristic. Numbers are stricter: every number in a fact must appear in the student's messages.
 *
 * Numbers in an edit: a number in propose_edit.after is backed when the backing texts contain it. The caller passes
 * those texts (cited facts, the target bullet's current text, a `before` the student wrote). Some numbers are never
 * claims: a 4-digit year from 1950 to 2100, and numbers inside a date token ("Jan 2025", "Summer 2026", "2024–2025").
 * Anything else with no backing becomes a labeled placeholder.
 */

/** Minimum share of a fact's content words that must come from the student's text (or the fact's previous text). */
export const OVERLAP_THRESHOLD = 0.6;

// Common English words that carry no meaning for overlap.
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "was", "were", "are", "have", "has", "had",
  "but", "not", "you", "your", "our", "out", "about", "what", "when", "where", "which", "who", "how", "just",
  "also", "then", "than", "its", "per", "a", "an", "of", "to", "in", "on", "at", "by", "as", "or", "be", "is",
  "it", "my", "me", "we", "they", "their", "them", "there", "here", "some", "any", "all",
]);

/**
 * Content words of a text: lowercase letters, at least three characters, stop words removed. Each word is cut to
 * five characters so that simple inflections match ("tutored" and "tutoring" both give "tutor").
 */
export function contentWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    .map((w) => w.slice(0, 5));
}

/** Numbers in a text, as digit strings: "40%" gives "40", "$2,000" gives "2000", "2.5M" gives "2.5". No date masking. */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, ""));
}

export type Traceability = { ok: true } | { ok: false; reason: string };

/**
 * Whether a fact text is built from the student's own messages. Every number in the fact must appear in one of the
 * student's messages. At least OVERLAP_THRESHOLD of its content words must appear in the student's messages or in
 * `previousText` (the wording of the fact being corrected, which the student already accepted).
 */
export function traceableToUser(factText: string, userTexts: readonly string[], previousText?: string): Traceability {
  const userWords = new Set(userTexts.flatMap(contentWords));
  if (previousText) for (const w of contentWords(previousText)) userWords.add(w);
  const userNumbers = new Set(userTexts.flatMap(numbersIn));

  const words = contentWords(factText);
  if (words.length === 0) return { ok: false, reason: "fact has no content words" };
  const share = words.filter((w) => userWords.has(w)).length / words.length;
  if (share < OVERLAP_THRESHOLD) {
    return { ok: false, reason: `only ${Math.round(share * 100)}% of its words come from the student's messages` };
  }
  const missing = numbersIn(factText).filter((n) => !userNumbers.has(n));
  if (missing.length) return { ok: false, reason: `number ${missing.join(", ")} is not in the student's messages` };
  return { ok: true };
}

// Date tokens that are never claims: a month or season with a year, or a year range.
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const SEASON = "(?:spring|summer|fall|autumn|winter)";
const DATE = `(?:(?:${MONTH}|${SEASON})\\s+\\d{4}|\\d{4}\\s*[–-]\\s*(?:\\d{4}|present|current))`;

// Group 1: a labeled [placeholder]. Group 2: a date token. Group 3: a number, with an optional $ or %.
const TOKEN_SOURCE = `(\\[[^\\]]*\\])|(\\b${DATE}\\b)|(\\$?\\d[\\d,]*(?:\\.\\d+)?%?)`;

/** A 4-digit year from 1950 to 2100, written without a thousands separator. */
function isYear(raw: string): boolean {
  if (!/^\d{4}$/.test(raw)) return false;
  const n = Number(raw);
  return n >= 1950 && n <= 2100;
}

/** The numeric tokens of `text` that count as claims: not inside a [placeholder], not a date token, not a year. */
function claimTokens(text: string): { raw: string; value: string }[] {
  const out: { raw: string; value: string }[] = [];
  for (const m of text.matchAll(new RegExp(TOKEN_SOURCE, "gi"))) {
    if (m[1] || m[2] || !m[3]) continue;
    const raw = m[3].replace(/[$%]/g, "");
    if (isYear(raw)) continue;
    out.push({ raw: m[3], value: raw.replace(/,/g, "") });
  }
  return out;
}

/**
 * Numbers in `text` that the backing texts do not contain. Backing texts are whatever the student has already
 * stated: cited facts, the target bullet's current text, a `before` the student wrote. Placeholders, date tokens and
 * years are never returned.
 */
export function unbackedNumbers(text: string, backing: readonly string[]): string[] {
  const backed = new Set(backing.flatMap(numbersIn));
  return claimTokens(text).filter((t) => !backed.has(t.value)).map((t) => t.value);
}

/**
 * Replaces each unbacked claim in `text` with a labeled placeholder: "[X%]" for a percentage, "[$X]" for a dollar
 * amount, "[N]" otherwise. Returns the new text and the numbers that were replaced.
 */
export function placeholderizeNumbers(text: string, backing: readonly string[]): { text: string; replaced: string[] } {
  const backed = new Set(backing.flatMap(numbersIn));
  const replaced: string[] = [];
  const out = text.replace(new RegExp(TOKEN_SOURCE, "gi"), (match, placeholder, date, number) => {
    if (placeholder || date || !number) return match;
    const raw = (number as string).replace(/[$%]/g, "");
    if (isYear(raw) || backed.has(raw.replace(/,/g, ""))) return match;
    replaced.push(number);
    if (number.includes("%")) return "[X%]";
    if (number.startsWith("$")) return "[$X]";
    return "[N]";
  });
  return { text: out, replaced };
}
