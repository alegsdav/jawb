import type { Analysis, Fit, MasterAnalysis, ReviewCore } from "./types";
import { fitFromScore } from "./fit";
import { hasPlaceholder, PLACEHOLDER_RE } from "./facts";

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const FITS: readonly Fit[] = ["strong", "possible", "stretch"];

function fitOfRaw(r: Record<string, unknown>): Fit {
  const f = str(r.fit).trim().toLowerCase();
  if ((FITS as string[]).includes(f)) return f as Fit;
  // Older analyses (and occasionally the model) give a 0-100 number instead of a bucket.
  const raw = r.fit_score;
  const score = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(score) ? fitFromScore(score) : "possible";
}

const BULLET_REF = /(?:\b(?:[Ff]or |[Ii]n )?[Bb]ullet\s+)?(?:\[b:[A-Za-z0-9_-]+\]|(?<![A-Za-z0-9_-])b:[A-Za-z0-9_-]+)/g;

function stripBulletIds(text: string): string {
  if (!text.includes("b:")) return text;
  const out = text.replace(BULLET_REF, "");
  if (out === text) return text;
  const tidy = out
    .replace(/ {2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/^[\s,;:]+/, "")
    .trim();
  const ledWithId = /^\s*(?:(?:[Ff]or |[Ii]n )?[Bb]ullet\s+)?\[?b:/.test(text);
  return ledWithId && tidy ? tidy[0].toUpperCase() + tidy.slice(1) : tidy;
}

const rating = (v: unknown): "strong" | "ok" | "weak" => (v === "strong" || v === "weak" ? v : "ok");
const bulletId = (v: unknown) => str(v).trim().replace(/^\[?b:/, "").replace(/\]$/, "");
const sev = (v: unknown): "high" | "medium" | "low" => (v === "high" || v === "low" ? v : "medium");
const clean = (v: unknown) => stripBulletIds(str(v));

const normGaps = (r: Record<string, unknown>): Analysis["gaps"] =>
  arr<Record<string, unknown>>(r.gaps).map((g) => ({ issue: clean(g?.issue), severity: sev(g?.severity), fix: clean(g?.fix) }));

const normStrengths = (r: Record<string, unknown>): string[] => arr<unknown>(r.strengths).map(clean).filter(Boolean);

const normBullets = (r: Record<string, unknown>): Analysis["bullets"] =>
  arr<Record<string, unknown>>(r.bullets)
    .map((b) => ({
      bullet_id: bulletId(b?.bullet_id),
      rating: rating(b?.rating),
      note: clean(b?.note),
      rewrite: str(b?.rewrite),
      why: clean(b?.why),
      ...(typeof b?.original === "string" ? { original: b.original } : {}),
    }))
    .filter((b) => b.bullet_id);

const normQuestions = (r: Record<string, unknown>): Analysis["questions"] =>
  arr<Record<string, unknown>>(r.questions)
    .map((q, i) => {
      const bid = bulletId(q?.bullet_id);
      const ph = str(q?.placeholder).trim();
      return {
        id: str(q?.id) || `q${i}`,
        question: clean(q?.question),
        why: clean(q?.why),
        ...(bid && ph ? { bullet_id: bid, placeholder: ph.startsWith("[") ? ph : `[${ph}]` } : {}),
      };
    })
    .filter((q) => q.question);

function keepUserState(r: Record<string, unknown>, out: ReviewCore & { analyzed_at?: string }): void {
  if (r.answers && typeof r.answers === "object" && !Array.isArray(r.answers)) {
    out.answers = Object.fromEntries(Object.entries(r.answers as Record<string, unknown>).map(([k, v]) => [k, str(v)]));
  }
  if (Array.isArray(r.dismissed)) out.dismissed = r.dismissed.map(str).filter(Boolean);
  if (typeof r.analyzed_at === "string") out.analyzed_at = r.analyzed_at;
}

const asRecord = (raw: unknown): Record<string, unknown> =>
  (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;

export function normalizeAnalysis(raw: unknown): Analysis {
  const r = asRecord(raw);
  const kw = (r.keywords && typeof r.keywords === "object" ? r.keywords : {}) as Record<string, unknown>;
  const out: Analysis = {
    fit: fitOfRaw(r),
    verdict: clean(r.verdict),
    keywords: { matched: arr<unknown>(kw.matched).map(str).filter(Boolean), missing: arr<unknown>(kw.missing).map(str).filter(Boolean) },
    strengths: normStrengths(r),
    gaps: normGaps(r),
    bullets: normBullets(r),
    questions: normQuestions(r),
  };
  keepUserState(r, out);
  return out;
}

function weakestIds(raw: unknown, bullets: Analysis["bullets"]): string[] {
  const ok = new Map(bullets.filter((b) => b.rating !== "strong").map((b) => [b.bullet_id, true]));
  const given = [...new Set(arr<unknown>(raw).map(bulletId).filter((id) => ok.has(id)))].slice(0, 5);
  if (given.length) return given;
  const weak = bullets.filter((b) => b.rating === "weak").map((b) => b.bullet_id);
  const mid = bullets.filter((b) => b.rating === "ok").map((b) => b.bullet_id);
  return [...new Set([...weak, ...mid])].slice(0, 5);
}

export function normalizeMasterAnalysis(raw: unknown): MasterAnalysis {
  const r = asRecord(raw);
  const bullets = normBullets(r);
  const out: MasterAnalysis = {
    verdict: clean(r.verdict),
    weakest: weakestIds(r.weakest, bullets),
    strengths: normStrengths(r),
    gaps: normGaps(r),
    bullets,
    questions: normQuestions(r),
  };
  keepUserState(r, out);
  return out;
}

export type Rating = Analysis["bullets"][number]["rating"];

export type BulletFeedback = {
  state: "current" | "updated" | "stale";
  rating: Rating;
  note: string;
  suggestion: string;
  why: string;
};


// A number in AI text is kept only when the candidate stated the same quantity, with the same unit,
// in the sources allowed for that text. Everything else becomes a [placeholder] the user fills in.
// - Sources are bullet bodies, facts and answers. Names, contact lines, dates, GPAs, course codes,
//   phone numbers, links and versions ("Python 3") are not quantities and never count as sources.
// - Units must match: "40%" needs a 40% source, "$5K" a $5,000 source, "3x" a 3x source, "10K" a
//   10,000 source. A plain count never comes from a percentage, a price or a multiplier.
// - Number words ("five", "a dozen", "twice", "doubled", "half") are checked the same way.

type Unit = "pct" | "money" | "mult" | "count";

export type KnownNumbers = { keys: Set<string>; words: Set<string>; gpas: Set<string> };

const MAGNITUDE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const keyOf = (unit: Unit, value: number) => `${unit}:${round6(value)}`;

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const YEAR = "(?:19|20)\\d\\d";
const NOT_QUANTITY: RegExp[] = [
  new RegExp(`\\b${MONTH}\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?(?:${YEAR}\\b|'\\d\\d\\b)`, "gi"),
  new RegExp(`\\b(?:spring|summer|fall|autumn|winter)\\s+(?:${YEAR}\\b|'\\d\\d\\b)`, "gi"),
  new RegExp(`\\b${YEAR}\\s*(?:-|–|—|to)\\s*(?:${YEAR}|\\d\\d|present|current|now|today)\\b`, "gi"),
  new RegExp(`\\b(?:in|since|during|until|circa|class of)\\s+${YEAR}\\b`, "gi"),
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b(?:0?[1-9]|1[0-2])\/(?:19|20)\d\d\b|\b\d{4}-\d\d-\d\d\b/g,
  /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b/g,
  /\b[A-Z]{2,5}[ -]?\d{3,4}[A-Z]?\b/g,
  /\bhttps?:\/\/\S+|\b[\w.+-]+@[\w-]+\.[\w.]+|\b[\w-]+\.(?:com|edu|org|io|net|dev|ai|app|co)(?:\/\S*)?/gi,
  /\b(?:python|java|ruby|php|perl|swift|kotlin|scala|es|html|css|ios|ipados|android|windows|macos|ubuntu|node(?:\.js)?|react|vue|angular|next\.js|rails|django|postgres(?:ql)?|mysql|excel|office|unity|web|version)\s?v?\d+(?:\.\d+)*\b|\bv\d+(?:\.\d+)*\b/gi,
];
const GPA_RE =
  /\bGPA\b\s*(?:of\s*)?[:-]?\s*(\d\.\d{1,3})(?:\s*\/\s*[45](?:\.0{1,2})?)?|\b(\d\.\d{1,3})\s*\/\s*[45](?:\.0{1,2})?\b(?:\s*GPA\b)?|\b(\d\.\d{1,3})\s+(?:cumulative\s+|overall\s+|major\s+)?GPA\b/gi;

const QUANTITY_RE =
  /(\$\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?%|\s?percent\b|\s?(?:k|mm|m|bn|b)(?![a-z0-9])|\s(?:thousand|million|billion)\b|\s?[x×](?![a-z0-9])|\s(?:times)\b|\s(?:dollars|usd)\b|\+)?/gi;

const COUNT_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000,
  million: 1e6, dozen: 12,
};
type WordKind = "count" | "mult" | "multVerb" | "half" | "halfVerb";
const WORD_FAMILY: Record<string, { family: string; key?: string; kind: WordKind }> = {
  ...Object.fromEntries(
    Object.entries(COUNT_WORDS).map(([w, n]) => [w, { family: w, key: keyOf("count", n), kind: "count" as WordKind }]),
  ),
  dozens: { family: "dozens", kind: "count" },
  hundreds: { family: "hundreds", kind: "count" },
  thousands: { family: "thousands", kind: "count" },
  millions: { family: "millions", kind: "count" },
  twice: { family: "x2", key: keyOf("mult", 2), kind: "mult" },
  double: { family: "x2", key: keyOf("mult", 2), kind: "mult" },
  doubled: { family: "x2", key: keyOf("mult", 2), kind: "multVerb" },
  doubling: { family: "x2", key: keyOf("mult", 2), kind: "multVerb" },
  thrice: { family: "x3", key: keyOf("mult", 3), kind: "mult" },
  triple: { family: "x3", key: keyOf("mult", 3), kind: "mult" },
  tripled: { family: "x3", key: keyOf("mult", 3), kind: "multVerb" },
  tripling: { family: "x3", key: keyOf("mult", 3), kind: "multVerb" },
  quadruple: { family: "x4", key: keyOf("mult", 4), kind: "mult" },
  quadrupled: { family: "x4", key: keyOf("mult", 4), kind: "multVerb" },
  half: { family: "half", key: keyOf("pct", 50), kind: "half" },
  halved: { family: "half", key: keyOf("pct", 50), kind: "halfVerb" },
  halving: { family: "half", key: keyOf("pct", 50), kind: "halfVerb" },
};
const WORD_ALT = Object.keys(WORD_FAMILY)
  .sort((a, b) => b.length - a.length)
  .join("|");
const ONE_WORD_RE = new RegExp(`\\b(?:${WORD_ALT})\\b`, "gi");
const NUMBER_WORDS_RE = new RegExp(
  `\\b(?:an?\\s+)?(?:${WORD_ALT})(?:(?:\\s+(?:and\\s+)?|-)(?:${WORD_ALT}))*\\b(?:\\s+of\\b)?`,
  "gi",
);
const WORD_TERM_AFTER =
  /^[\s-]?(?:factor|way|pointer|sided|tier|dimensional|step|phase|check|checked|checking|major|click|clicked|degree|count|space|spaced|digit)\b/i;
const WORD_TERM_BEFORE = /\b(?:first|second|other|back|front|top|bottom|latter|former|no)[\s-]+$/i;

type Range = [number, number];
const overlaps = (r: Range, list: Range[]) => list.some(([a, b]) => r[0] < b && a < r[1]);

function protectedRanges(s: string): Range[] {
  const out: Range[] = [];
  for (const re of NOT_QUANTITY) for (const m of s.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

function glued(s: string, start: number, end: number): boolean {
  const before = s[start - 1] ?? "";
  const after = s[end] ?? "";
  if (/[A-Za-z0-9_.:#]/.test(before) || /[A-Za-z0-9_:]/.test(after)) return true;
  if (before === "/" && /\d/.test(s[start - 2] ?? "")) return true;
  if (after === "/" && /\d/.test(s[end + 1] ?? "")) return true;
  if (after === "." && /[A-Za-z0-9]/.test(s[end + 1] ?? "")) return true;
  return false;
}

type Quantity = { start: number; end: number; unit: Unit; value: number; suffix: string };

function unitOf(currency: boolean, suffix: string): { unit: Unit; scale: number } {
  const s = suffix.trim().toLowerCase();
  if (s === "%" || s === "percent") return { unit: "pct", scale: 1 };
  if (s === "x" || s === "×" || s === "times") return { unit: "mult", scale: 1 };
  const scale = MAGNITUDE[s] ?? 1;
  if (currency || s === "dollars" || s === "usd") return { unit: "money", scale };
  return { unit: "count", scale };
}

function quantities(s: string, skip: Range[]): Quantity[] {
  const out: Quantity[] = [];
  for (const m of s.matchAll(QUANTITY_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlaps([start, end], skip) || glued(s, start, end)) continue;
    const { unit, scale } = unitOf(!!m[1], m[3] ?? "");
    out.push({ start, end, unit, value: Number(m[2].replace(/,/g, "")) * scale, suffix: m[3] ?? "" });
  }
  return out;
}

type WordHit = { start: number; end: number; words: string[]; text: string };

function numberWords(s: string, skip: Range[]): WordHit[] {
  const out: WordHit[] = [];
  for (const m of s.matchAll(NUMBER_WORDS_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlaps([start, end], skip)) continue;
    if (/[A-Za-z0-9_]/.test(s[start - 1] ?? "") || (s[end] === "." && /[A-Za-z]/.test(s[end + 1] ?? ""))) continue;
    if (WORD_TERM_AFTER.test(s.slice(end)) || WORD_TERM_BEFORE.test(s.slice(0, start))) continue;
    const words = (m[0].match(ONE_WORD_RE) ?? []).map((w) => w.toLowerCase());
    if (!words.length) continue;
    const article = /^an?\s+/i.exec(m[0]);
    if (article && !/^(?:dozen|hundred|thousand|million|half)$/.test(words[0])) {
      out.push({ start: start + article[0].length, end, words, text: m[0].slice(article[0].length) });
    } else out.push({ start, end, words, text: m[0] });
  }
  return out;
}

const emptyKnown = (): KnownNumbers => ({ keys: new Set(), words: new Set(), gpas: new Set() });

function mergeKnown(...all: KnownNumbers[]): KnownNumbers {
  const out = emptyKnown();
  for (const k of all) {
    k.keys.forEach((x) => out.keys.add(x));
    k.words.forEach((x) => out.words.add(x));
    k.gpas.forEach((x) => out.gpas.add(x));
  }
  return out;
}

function wordsValue(words: string[]): number {
  let total = 0;
  let cur = 0;
  for (const w of words) {
    const n = COUNT_WORDS[w];
    if (n >= 1000) {
      total += (cur || 1) * n;
      cur = 0;
    } else if (n === 100) cur = (cur || 1) * 100;
    else cur += n;
  }
  return total + cur;
}

export function knownNumbers(sources: string[]): KnownNumbers {
  const out = emptyKnown();
  for (const raw of sources) {
    const s = (raw ?? "").replace(/\s*\(re: [^)]*\)\s*$/i, "");
    const skip = protectedRanges(s);
    for (const m of s.matchAll(GPA_RE)) {
      out.gpas.add(String(Number(m[1] ?? m[2] ?? m[3])));
      skip.push([m.index!, m.index! + m[0].length]);
    }
    for (const q of quantities(s, skip)) {
      out.keys.add(keyOf(q.unit, q.value));
      skip.push([q.start, q.end]);
    }
    for (const w of numberWords(s, skip)) {
      for (const word of w.words) {
        const f = WORD_FAMILY[word];
        out.words.add(f.family);
        if (f.key) out.keys.add(f.key);
      }
      if (w.words.length > 1) {
        out.words.add(w.words.join(" "));
        if (w.words.every((x) => x in COUNT_WORDS)) out.keys.add(keyOf("count", wordsValue(w.words)));
      }
    }
  }
  return out;
}

function uniqueName(used: Set<string>, pre: string, post: string): string {
  for (let i = 1; ; i++) {
    const name = `[${pre}${i > 1 ? i : ""}${post}]`;
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      return name;
    }
  }
}

function quantityPlaceholder(q: Quantity): { pre: string; post: string; outside: string } {
  const s = q.suffix.trim().toLowerCase();
  if (q.unit === "pct") return { pre: "X", post: "%", outside: "" };
  if (q.unit === "money") return { pre: "$X", post: "", outside: s === "dollars" || s === "usd" ? q.suffix : "" };
  if (q.unit === "mult") return { pre: "N", post: "", outside: s === "times" ? q.suffix : "x" };
  if (s in MAGNITUDE) return s.length <= 2 ? { pre: "N", post: s.toUpperCase(), outside: "" } : { pre: "N", post: "", outside: q.suffix };
  if (s === "+") return { pre: "N", post: "+", outside: "" };
  return { pre: "N", post: "", outside: "" };
}

const capitalizeLike = (s: string, like: string) => (/^[A-Z]/.test(like) ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const OBJECT_RE =
  /^(.*?)(?=\s+(?:by|in|from|for|while|through|and|to|with|via|across|within|after|over|during|using|at|on)\b|[,;.!?)]|$)/i;

type Replacement = { start: number; end: number; text: string; placeholder: string };

function wordReplacement(s: string, w: WordHit, used: Set<string>): Replacement {
  const kinds = w.words.map((x) => WORD_FAMILY[x].kind);
  if (kinds.length === 1 && (kinds[0] === "multVerb" || kinds[0] === "halfVerb")) {
    const half = kinds[0] === "halfVerb";
    const ph = half ? uniqueName(used, "X", "%") : uniqueName(used, "N", "");
    const ing = /ing$/.test(w.words[0]);
    const verb = half ? (ing ? "cutting" : "cut") : ing ? "growing" : "grew";
    const rest = s.slice(w.end);
    const gap = rest.length - rest.trimStart().length;
    const obj = OBJECT_RE.exec(rest.trimStart())?.[1]?.trim() ?? "";
    const n = obj.split(/\s+/).filter(Boolean).length;
    const useObj = n > 0 && n <= 6 && !hasPlaceholder(obj);
    const amount = half ? `by ${ph}` : `${ph}x`;
    const body = useObj ? `${verb} ${obj} ${amount}` : `${verb} ${amount}`;
    return { start: w.start, end: useObj ? w.end + gap + obj.length : w.end, text: capitalizeLike(body, w.text), placeholder: ph };
  }
  if (kinds.length === 1 && kinds[0] === "half") {
    const ph = uniqueName(used, "X", "%");
    const before = /\b(?:in|by)\s+$/i.exec(s.slice(0, w.start));
    if (before) return { start: w.start - before[0].length, end: w.end, text: `by ${ph}`, placeholder: ph };
    return { start: w.start, end: w.end, text: `${ph} of`, placeholder: ph };
  }
  const ph = uniqueName(used, "N", "");
  if (kinds.every((k) => k === "mult")) return { start: w.start, end: w.end, text: `${ph}x`, placeholder: ph };
  const of = /\s+of$/i.exec(w.text);
  const vague = w.words.some((x) => /s$/.test(x));
  return { start: w.start, end: of && !vague ? w.end - of[0].length : w.end, text: ph, placeholder: ph };
}

function wordSupported(w: WordHit, known: KnownNumbers): boolean {
  if (w.words.length > 1) {
    if (known.words.has(w.words.join(" "))) return true;
    if (w.words.every((x) => x in COUNT_WORDS)) return known.keys.has(keyOf("count", wordsValue(w.words)));
  }
  return w.words.every((x) => {
    const f = WORD_FAMILY[x];
    return known.words.has(f.family) || (!!f.key && known.keys.has(f.key));
  });
}

function guardWith(text: string, known: KnownNumbers, used: Set<string>): { text: string; placeholders: string[] } {
  const skip: Range[] = protectedRanges(text);
  for (const m of text.matchAll(PLACEHOLDER_RE)) skip.push([m.index!, m.index! + m[0].length]);

  const reps: Replacement[] = [];
  for (const m of text.matchAll(GPA_RE)) {
    const range: Range = [m.index!, m.index! + m[0].length];
    if (overlaps(range, skip)) continue;
    skip.push(range);
    const value = m[1] ?? m[2] ?? m[3];
    if (known.gpas.has(String(Number(value)))) continue;
    const at = m.index! + m[0].indexOf(value);
    const ph = uniqueName(used, "GPA", "");
    reps.push({ start: at, end: at + value.length, text: ph, placeholder: ph });
  }
  type Hit = { start: number; q?: Quantity; w?: WordHit };
  const qs = quantities(text, skip);
  const hits: Hit[] = [
    ...qs.map((q) => ({ start: q.start, q })),
    ...numberWords(text, [...skip, ...qs.map((q): Range => [q.start, q.end])]).map((w) => ({ start: w.start, w })),
  ].sort((a, b) => a.start - b.start);
  for (const h of hits) {
    if (h.q) {
      if (known.keys.has(keyOf(h.q.unit, h.q.value))) continue;
      const { pre, post, outside } = quantityPlaceholder(h.q);
      const ph = uniqueName(used, pre, post);
      reps.push({ start: h.q.start, end: h.q.end, text: ph + outside, placeholder: ph });
    } else if (h.w && !wordSupported(h.w, known)) {
      reps.push(wordReplacement(text, h.w, used));
    }
  }

  reps.sort((a, b) => a.start - b.start);
  let out = "";
  let at = 0;
  const placeholders: string[] = [];
  for (const r of reps) {
    if (r.start < at) continue;
    out += text.slice(at, r.start) + r.text;
    at = r.end;
    placeholders.push(r.placeholder);
  }
  return { text: out + text.slice(at), placeholders };
}

const usedPlaceholders = (text: string) => new Set((text.match(PLACEHOLDER_RE) ?? []).map((p) => p.toLowerCase()));

export function guardNumbers(text: string, sources: string[] | KnownNumbers): { text: string; placeholders: string[] } {
  const known = Array.isArray(sources) ? knownNumbers(sources) : sources;
  return guardWith(text, known, usedPlaceholders(text));
}

const FIRST_PERSON = /\bI(?:['’](?:m|ve|d|ll))?\b|\b(?:me|my|mine|myself|we|our|ours|us)\b/i;

/**
 * Honesty check for a cover letter. Numbers about the candidate must come from the resume's bullets,
 * the facts or the answers (`candidate`). A number from the job posting is kept only in a sentence
 * that just restates the posting (no "I", "my", "we"...): "Your team of 12 analysts" stays, but
 * "I led 12 projects" becomes "I led [N] projects" even though the posting mentions 12.
 */
export function guardCoverLetter(letter: string, sources: { candidate: string[]; posting: string }): string {
  const candidate = knownNumbers(sources.candidate);
  const withPosting = mergeKnown(candidate, knownNumbers([sources.posting]));
  const used = usedPlaceholders(letter);
  const parts = letter.split(/((?<=[.!?])[ \t]+|\n+)/);
  return parts
    .map((part, i) => {
      if (i % 2 || !part.trim()) return part;
      const aboutMe = FIRST_PERSON.test(part.replace(PLACEHOLDER_RE, " "));
      return guardWith(part, aboutMe ? candidate : withPosting, used).text;
    })
    .join("");
}
