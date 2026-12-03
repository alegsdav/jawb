/**
 * The tutor's one number rule and one provenance rule (spec §2 honesty rule, §9). Pure: no imports, no I/O, no test
 * code, so guard.ts, docBridge.ts and the eval checks all call the same functions.
 *
 * Numbers. A number is a run of digits with optional thousands commas or a decimal point and an optional trailing %
 * or leading $ ("200", "2,000", "3.5", "40%", "$10"). Two numbers are the same when their values match, commas
 * stripped ("2,000" is "2000"). A number in an edit is backed when the same value appears in a cited fact or in the
 * target bullet's current text, or when it is already inside [brackets]. Any other number becomes a labelled
 * placeholder: "Served 1,000+ users" -> "Served [# users — strong: 1,000+]". No number is special: years, dates,
 * durations and glued tokens follow the same rule.
 *
 * Provenance. A fact must be built from the student's own words: every number in it appears in the student's messages
 * (by value), and at least OVERLAP_THRESHOLD of its content words do too (or, for a correction, appear in the fact's
 * previous text).
 */

export const OVERLAP_THRESHOLD = 0.6;

/**
 * A number as a token: digits with optional thousands commas or a decimal, an optional leading $, and an optional
 * trailing magnitude or multiplier (k, K, M, B, x) or % or +. The token must not be part of a word: a letter, digit or
 * dot right before it, or any other letter right after it, means it is not a number ("EC2", "S3", "Python3", "H100",
 * "3rd", "3D", "5G", "ES6" are not numbers). "200k", "$1.2M", "10x", "40%" and "1,000+" are.
 */
const NUMBER_RE = /(?<![A-Za-z0-9.])\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:%|\+|[kKMBx])?(?![A-Za-z0-9])/g;
const MAGNITUDE: Record<string, number> = { k: 1e3, K: 1e3, M: 1e6, B: 1e9 };

function valueOf(raw: string): number {
  let digits = raw.replace(/^\$/, "");
  let scale = 1;
  const last = digits.slice(-1);
  if (last in MAGNITUDE) {
    scale = MAGNITUDE[last];
    digits = digits.slice(0, -1);
  } else if (last === "%" || last === "+" || last === "x") {
    digits = digits.slice(0, -1);
  }
  return Math.round(Number(digits.replace(/,/g, "")) * scale * 1e6) / 1e6;
}
const BRACKET_RE = /\[[^\]\n]*\]/g;
const NOT_LABEL = new Set([
  "and", "or", "of", "the", "to", "in", "with", "by", "for", "per", "a", "an", "at", "on", "from", "than", "into", "as",
  "times", "faster", "more", "less",
]);
const LABEL_RE = /^\s+([A-Za-z][A-Za-z-]+)/;

type Token = { start: number; end: number; raw: string; value: number };

function scan(text: string): Token[] {
  const skip = [...text.matchAll(BRACKET_RE)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const out: Token[] = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (skip.some(([a, b]) => start < b && a < end)) continue;
    out.push({ start, end, raw: m[0], value: valueOf(m[0]) });
  }
  return out;
}

export function numberKey(token: string): string {
  const t = scan(token)[0];
  return t ? String(t.value) : token.trim();
}

export function backingKeys(texts: readonly string[]): Set<string> {
  const keys = new Set<string>();
  for (const text of texts) for (const t of scan(text)) keys.add(String(t.value));
  return keys;
}

export type NumberGuard = {
  text: string;
  placeholders: string[];
  replaced: string[];
  unbacked: string[];
};

export function applyNumberGuard(text: string, backed: ReadonlySet<string>): NumberGuard {
  let out = "";
  let at = 0;
  const placeholders: string[] = [];
  const replaced: string[] = [];
  const unbacked: string[] = [];
  for (const t of scan(text)) {
    if (backed.has(String(t.value))) continue;
    let end = t.end;
    let label = "";
    const next = /[%x]$/.test(t.raw) ? null : LABEL_RE.exec(text.slice(t.end));
    if (next && !NOT_LABEL.has(next[1].toLowerCase())) {
      label = `${next[1]} `;
      end = t.end + next[0].length;
    }
    const unit = /%$/.test(t.raw) ? "%" : /x$/.test(t.raw) ? "x" : "";
    const placeholder = `[#${unit} ${label}— strong: ${t.raw}]`;
    out += text.slice(at, t.start) + placeholder;
    at = end;
    placeholders.push(placeholder);
    replaced.push(t.raw);
    unbacked.push(String(t.value));
  }
  return { text: out + text.slice(at), placeholders, replaced, unbacked };
}

export function guardEditNumbers(text: string, backingTexts: readonly string[]): NumberGuard {
  return applyNumberGuard(text, backingKeys(backingTexts));
}

export function unbackedNumbers(text: string, backingTexts: readonly string[]): string[] {
  return guardEditNumbers(text, backingTexts).unbacked;
}

export function placeholderizeNumbers(text: string, backingTexts: readonly string[]): { text: string; replaced: string[] } {
  const g = guardEditNumbers(text, backingTexts);
  return { text: g.text, replaced: g.replaced };
}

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

export function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER_RE)].map((m) => String(valueOf(m[0])));
}

export type Traceability = { ok: true } | { ok: false; reason: string };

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
