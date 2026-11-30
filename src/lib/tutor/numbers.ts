/**
 * The tutor's one number rule and one provenance rule (spec §2 honesty rule, §9). Pure: no imports, no I/O, no test
 * code, so guard.ts, docBridge.ts and the eval checks all call the same functions.
 *
 * Numbers. A number in an edit that nothing backs becomes a labelled benchmark placeholder:
 *   "Served 1,000+ users" -> "Served [# users — strong: 1,000+]".
 * A number is backed when a backing text (a cited fact, or the target bullet's current text) states the same quantity:
 * same value and same unit class ("40%" is not "40 students"; "10K" is "10,000"). Never claims: a bare 4-digit year
 * from 1950 to 2100, a calendar date token ("Jan 2025", "Sept. 2025", "Summer 2026", "2024–2025", "2023 – Present"),
 * a [bracketed] placeholder, and a glued token ("EC2", "Q3", "3rd"). Durations ("3 years", "18-month") ARE claims.
 *
 * Provenance. A fact must be built from the student's own words: every number in it appears in the student's messages
 * (by value, so "four" and "4" match), and at least OVERLAP_THRESHOLD of its content words do too (or, for a
 * correction, appear in the fact's previous text).
 */

/** Minimum share of a fact's content words that must come from the student's text (or the fact's previous text). */
export const OVERLAP_THRESHOLD = 0.6;

export type Unit = "count" | "pct" | "money" | "mult";

type Token = {
  start: number;
  end: number;
  /** As written: "40%", "1,000+", "five". */
  raw: string;
  unit: Unit;
  value: number;
  /** A word number ("five", "doubled"). Word numbers take no label. */
  word: boolean;
  /** Glued to a letter or digit ("EC2", "Q3", "3rd") or a "#": not a claim. */
  glued: boolean;
  /** A bare 4-digit year from 1950 to 2100: not a claim. */
  year: boolean;
};

const MAGNITUDE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/** Digits with an optional $ and unit: "$5,000", "40%", "10K", "2.5 million", "3x", "3 times", "1,200+". */
const DIGIT_RE =
  /(\$\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?%|\s?percent\b|\s?(?:k|mm|m|bn|b)(?![a-z0-9])|\s(?:thousand|million|billion)\b|\s?[x×](?![a-z0-9])|\s(?:times)\b|\+)?/gi;

const ONES: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
/** Count words. "one" alone is left out: it is mostly not a number ("one team"). */
const COUNT_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  hundred: 100, thousand: 1e3, million: 1e6, dozen: 12,
};
const MULT_WORDS: Record<string, number> = { twice: 2, double: 2, doubled: 2, triple: 3, tripled: 3 };
const HALF_WORDS: Record<string, number> = { half: 50, halved: 50 };

const alt = (words: Record<string, number>) => Object.keys(words).join("|");
/** "twenty-five" is one number. Whole words only (\b), so "doubled" is not read as "double". */
const WORD_RE = new RegExp(
  String.raw`\b(?:(?:${alt(TENS)})(?:-(?:${alt(ONES)}))?|${alt(COUNT_WORDS)}|${alt(MULT_WORDS)}|${alt(HALF_WORDS)})\b`,
  "gi",
);

/** A labelled claim: the noun after a number moves into its placeholder. Words that never name what is counted. */
const NOT_LABEL = new Set([
  "and", "or", "of", "the", "to", "in", "with", "by", "for", "per", "a", "an", "at", "on", "from", "that", "which", "x",
  "times", "faster", "more", "less", "than", "into", "as",
]);
const LABEL_RE = /^\s+([A-Za-z][A-Za-z-]*)/;

const BRACKET_RE = /\[[^\]\n]*\]/g;
const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
const SEASON = String.raw`(?:spring|summer|fall|autumn|winter)`;
const YEAR = String.raw`(?:19[5-9]\d|20\d\d|2100)`;
/** Calendar date tokens. Their numbers are dates, not claims. Durations are not here: "3 years" is a claim. */
const DATE_RE = new RegExp(
  [
    String.raw`\b${MONTH}\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?${YEAR}\b`,
    String.raw`\b${SEASON}\s+${YEAR}\b`,
    String.raw`\b${YEAR}\s*(?:-|–|—|to)\s*(?:${YEAR}|present|current|now|today)\b`,
  ].join("|"),
  "gi",
);
const YEAR_DIGITS_RE = /^(?:19[5-9]\d|20\d\d|2100)$/;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** The comparable key of a quantity: value and unit class. Commas, plus signs and magnitude words are gone. */
function keyOf(unit: Unit, value: number): string {
  const v = String(round6(value));
  if (unit === "pct") return `${v}%`;
  if (unit === "money") return `$${v}`;
  if (unit === "mult") return `${v}x`;
  return v;
}

function wordValue(lower: string): { unit: Unit; value: number } {
  if (lower in MULT_WORDS) return { unit: "mult", value: MULT_WORDS[lower] };
  if (lower in HALF_WORDS) return { unit: "pct", value: HALF_WORDS[lower] };
  const [tens, ones] = lower.split("-");
  if (tens in TENS) return { unit: "count", value: TENS[tens] + (ones ? ONES[ones] : 0) };
  return { unit: "count", value: COUNT_WORDS[lower] };
}

/** Every number in `text`, in order, digits and words alike. */
function scan(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(DIGIT_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    const dollar = Boolean(m[1]);
    const digits = m[2];
    const suffix = (m[3] ?? "").trim().toLowerCase();
    let unit: Unit = dollar ? "money" : "count";
    let scale = 1;
    if (suffix === "%" || suffix === "percent") unit = "pct";
    else if (suffix === "x" || suffix === "×" || suffix === "times") unit = "mult";
    else if (MAGNITUDE[suffix]) scale = MAGNITUDE[suffix];
    out.push({
      start,
      end,
      raw: m[0].trim(),
      unit,
      value: Number(digits.replace(/,/g, "")) * scale,
      word: false,
      glued: /[A-Za-z0-9_#]/.test(text[start - 1] ?? "") || /[A-Za-z0-9_]/.test(text[end] ?? ""),
      year: !dollar && !suffix && YEAR_DIGITS_RE.test(digits),
    });
  }
  for (const m of text.matchAll(WORD_RE)) {
    const { unit, value } = wordValue(m[0].toLowerCase());
    out.push({ start: m.index!, end: m.index! + m[0].length, raw: m[0], unit, value, word: true, glued: false, year: false });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Character ranges that are never claims: [placeholders] and date tokens. */
function neverClaims(text: string): [number, number][] {
  return [...text.matchAll(BRACKET_RE), ...text.matchAll(DATE_RE)].map((m) => [m.index!, m.index! + m[0].length]);
}

const overlaps = (s: number, e: number, spans: [number, number][]) => spans.some(([a, b]) => s < b && a < e);

/** The comparable key of one number as written: "1,000+" is "1000", "10K" is "10000", "40%" is "40%". */
export function numberKey(token: string): string {
  const t = scan(token)[0];
  return t ? keyOf(t.unit, t.value) : token.toLowerCase().replace(/[,+]/g, "");
}

/** The keys of the claims in these backing texts (cited facts, the bullet's current text). Placeholders back nothing. */
export function backingKeys(texts: readonly string[]): Set<string> {
  const keys = new Set<string>();
  for (const text of texts) {
    const skip = neverClaims(text);
    for (const t of scan(text)) {
      if (!t.glued && !overlaps(t.start, t.end, skip)) keys.add(keyOf(t.unit, t.value));
    }
  }
  return keys;
}

export type NumberGuard = {
  /** The text with every unbacked claim replaced by its placeholder. */
  text: string;
  /** The placeholders added, in order. */
  placeholders: string[];
  /** The numbers replaced, as written ("40%", "$500", "five"). */
  replaced: string[];
  /** The replaced numbers' values, without units ("40", "2000"). */
  unbacked: string[];
};

/**
 * Replaces each claim in `text` whose key is not in `backed` with "[# <noun> — strong: <as written>]". Text inside
 * [brackets] and date tokens is left alone, so applying the guard twice changes nothing.
 */
export function applyNumberGuard(text: string, backed: ReadonlySet<string>): NumberGuard {
  const skip = neverClaims(text);
  const edits: { start: number; end: number; raw: string; value: number; placeholder: string }[] = [];
  for (const t of scan(text)) {
    if (t.glued || t.year || overlaps(t.start, t.end, skip)) continue;
    if (backed.has(keyOf(t.unit, t.value))) continue;
    let end = t.end;
    let label = "";
    if (!t.word && t.unit !== "pct" && t.unit !== "mult") {
      const next = LABEL_RE.exec(text.slice(t.end));
      if (next && !NOT_LABEL.has(next[1].toLowerCase())) {
        label = next[1];
        end = t.end + next[0].length;
      }
    }
    edits.push({ start: t.start, end, raw: t.raw, value: t.value, placeholder: `[# ${label ? `${label} ` : ""}— strong: ${t.raw}]` });
    skip.push([t.start, end]);
  }
  let out = "";
  let at = 0;
  for (const e of edits) {
    out += text.slice(at, e.start) + e.placeholder;
    at = e.end;
  }
  return {
    text: out + text.slice(at),
    placeholders: edits.map((e) => e.placeholder),
    replaced: edits.map((e) => e.raw),
    unbacked: edits.map((e) => String(round6(e.value))),
  };
}

/** The edit's numbers guarded against these backing texts (see applyNumberGuard). */
export function guardEditNumbers(text: string, backingTexts: readonly string[]): NumberGuard {
  return applyNumberGuard(text, backingKeys(backingTexts));
}

/** The values of the numbers in `text` that the backing texts do not contain (placeholders and dates excluded). */
export function unbackedNumbers(text: string, backingTexts: readonly string[]): string[] {
  return guardEditNumbers(text, backingTexts).unbacked;
}

/** Guards `text` and reports what it replaced: the eval checks' view of the same rule. */
export function placeholderizeNumbers(text: string, backingTexts: readonly string[]): { text: string; replaced: string[] } {
  const g = guardEditNumbers(text, backingTexts);
  return { text: g.text, replaced: g.replaced };
}

// ---------- provenance: a fact must come from the student's own words ----------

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

/** Numbers in a text as plain values ("40%" gives "40", "$2,000" gives "2000", "four" gives "4", "2.5M" gives "2500000"). */
export function numbersIn(text: string): string[] {
  return scan(text).map((t) => String(round6(t.value)));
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
