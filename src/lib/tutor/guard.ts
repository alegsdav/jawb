/**
 * The server-side checks on what the model asks for (spec §4.3, §9). `fullValidate` is the one entry point: it parses
 * the tool call with TutorActionSchema, runs validateAction, checks that a fact's text comes from the student's own
 * messages, and for propose_edit runs the number guard, so a number that nothing backs becomes a labelled placeholder
 * before it can reach the document.
 */
import { knownNumbers } from "../analysis";
import {
  TutorActionSchema,
  validateAction,
  type TutorAction,
  type ValidationContext,
  type ValidationResult,
} from "./actions";

export type GuardContext = ValidationContext & {
  /** The current text of each bullet on the master, by paragraph id (for `before`). */
  bulletTexts: Map<string, string>;
  /**
   * The student's own messages this turn and the last few turns. When set, a fact's text must be traceable to them
   * (factProvenance). Resume text, postings and memory never count as the student's words.
   */
  userTexts?: string[];
};

type Unit = "pct" | "money" | "mult" | "count";
const MAGNITUDE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const keyOf = (unit: Unit, value: number) => `${unit}:${round6(value)}`;

/** Digits with an optional unit: "$5,000", "40%", "10K", "2.5 million", "3x", "3 times", "1,200+". */
const NUMBER_RE =
  /(\$\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?%|\s?percent\b|\s?(?:k|mm|m|bn|b)(?![a-z0-9])|\s(?:thousand|million|billion)\b|\s?[x×](?![a-z0-9])|\s(?:times)\b|\+)?/gi;
/** Number words that claim a quantity. "one" is left out: it is mostly not a number ("one team"). */
const WORD_VALUES: Record<string, [Unit, number]> = {
  two: ["count", 2], three: ["count", 3], four: ["count", 4], five: ["count", 5], six: ["count", 6],
  seven: ["count", 7], eight: ["count", 8], nine: ["count", 9], ten: ["count", 10], eleven: ["count", 11],
  twelve: ["count", 12], fifteen: ["count", 15], twenty: ["count", 20], thirty: ["count", 30], fifty: ["count", 50],
  hundred: ["count", 100], thousand: ["count", 1000], million: ["count", 1e6], dozen: ["count", 12],
  twice: ["mult", 2], double: ["mult", 2], doubled: ["mult", 2], triple: ["mult", 3], tripled: ["mult", 3],
  half: ["pct", 50], halved: ["pct", 50],
};
const WORD_RE = new RegExp(`\\b(${Object.keys(WORD_VALUES).join("|")})\\b(?!-)`, "gi");
const PLACEHOLDER_RE = /\[[^\]\n]*\]/g;
const LABEL_RE = /^\s+([A-Za-z][A-Za-z-]*)/;
/** Words that follow a number without naming what it counts. */
const NOT_LABEL = new Set(["and", "or", "of", "the", "to", "in", "with", "by", "for", "per", "a", "an", "at", "on", "from", "that", "which", "x", "times", "faster", "more", "less", "than"]);

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const YEAR = "(?:19|20)\\d\\d";
/**
 * Calendar date tokens: "Jan 2025", "Sept. 2025", "Summer 2026", "2024–2025", "2023 – Present". Their numbers are dates,
 * not quantities. Durations ("3 years", "6 months") are claims and are NOT exempt.
 */
const DATE_RE: RegExp[] = [
  new RegExp(`\\b${MONTH}\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?${YEAR}\\b`, "gi"),
  new RegExp(`\\b(?:spring|summer|fall|autumn|winter)\\s+${YEAR}\\b`, "gi"),
  new RegExp(`\\b${YEAR}\\s*(?:-|–|—|to)\\s*(?:${YEAR}|\\d\\d|present|current|now|today)\\b`, "gi"),
];

type Edit = { start: number; end: number; text: string; placeholder: string };
const overlaps = (s: number, e: number, list: [number, number][]) => list.some(([a, b]) => s < b && a < e);

/**
 * Replaces each number in `after` that nothing backs with a placeholder: "1,000+ users" -> "[# users — strong: 1,000+]",
 * "40%" -> "[# — strong: 40%]", "five" -> "[# — strong: five]". A number is backed when a cited fact states it (same
 * value, same unit), or the bullet's current text (`currentText`, the master's own text for that bullet) does. Also
 * backed: a 4-digit year from 1950 to 2100, and calendar date tokens ("Jan 2025", "2024–2025", "Summer 2026"). Durations
 * ("3 years") are claims and need backing. Glued tokens (EC2, 1st, B2B)
 * and existing [placeholders] are left alone. With no cited facts and no current text, every number is a placeholder.
 */
export function guardEditNumbers(after: string, citedFacts: string[], currentText = ""): { text: string; placeholders: string[] } {
  const known = knownNumbers([...citedFacts, currentText].filter(Boolean));
  const skip: [number, number][] = [...after.matchAll(PLACEHOLDER_RE)].map((m) => [m.index!, m.index! + m[0].length]);
  for (const re of DATE_RE) for (const m of after.matchAll(re)) skip.push([m.index!, m.index! + m[0].length]);
  const edits: Edit[] = [];

  for (const m of after.matchAll(NUMBER_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlaps(start, end, skip)) continue;
    if (/[A-Za-z0-9_#]/.test(after[start - 1] ?? "") || /[A-Za-z0-9_]/.test(after[end] ?? "")) continue;
    const suffix = (m[3] ?? "").trim().toLowerCase();
    const bareYear = !m[1] && !suffix && Number(m[2]) >= 1950 && Number(m[2]) <= 2100;
    if (bareYear) continue;

    let unit: Unit = m[1] ? "money" : "count";
    let scale = 1;
    if (suffix === "%" || suffix === "percent") unit = "pct";
    else if (suffix === "x" || suffix === "×" || suffix === "times") unit = "mult";
    else if (MAGNITUDE[suffix]) scale = MAGNITUDE[suffix];
    const value = Number(m[2].replace(/,/g, "")) * scale;
    if (known.keys.has(keyOf(unit, value))) continue;

    // The noun after the number moves inside the placeholder, so the tutor's wording is kept.
    let label = "";
    let stop = end;
    const next = LABEL_RE.exec(after.slice(end));
    if (next && !NOT_LABEL.has(next[1].toLowerCase()) && !/^(?:%|percent|x|times)$/.test(suffix)) {
      label = next[1];
      stop = end + next[0].length;
    }
    const raw = m[0].trim();
    const ph = `[# ${label ? `${label} ` : ""}— strong: ${raw}]`;
    edits.push({ start, end: stop, text: ph, placeholder: ph });
    skip.push([start, stop]);
  }

  for (const m of after.matchAll(WORD_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (overlaps(start, end, skip)) continue;
    const [unit, value] = WORD_VALUES[m[0].toLowerCase()];
    if (known.words.has(m[0].toLowerCase()) || known.keys.has(keyOf(unit, value))) continue;
    const ph = `[# — strong: ${m[0]}]`;
    edits.push({ start, end, text: ph, placeholder: ph });
    skip.push([start, end]);
  }

  edits.sort((a, b) => a.start - b.start);
  let out = "";
  let at = 0;
  for (const e of edits) {
    out += after.slice(at, e.start) + e.text;
    at = e.end;
  }
  return { text: out + after.slice(at), placeholders: edits.map((e) => e.placeholder) };
}

const NUMBER_WORD_DIGITS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17",
  eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50", hundred: "100", dozen: "12",
};
const NUMBER_WORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORD_DIGITS).join("|")})\\b`, "gi");
/** Words that carry no claim: they don't count toward the overlap test. */
const FILLER = new Set([
  "with", "that", "this", "from", "into", "your", "have", "were", "been", "their", "about", "which", "while", "through",
  "over", "after", "before", "during", "also", "using", "used", "made", "they", "them", "then", "than", "when", "where",
  "what", "will", "would", "could", "should", "there", "these", "those", "some", "such", "each", "every", "most",
]);

/** Lower-cased content words (word numbers as digits, a trailing "s" dropped), for the overlap test. */
function contentWords(s: string): string[] {
  return (s.replace(NUMBER_WORD_RE, (w) => NUMBER_WORD_DIGITS[w.toLowerCase()]).toLowerCase().match(/[a-z][a-z'-]*/g) ?? [])
    .map((w) => w.replace(/'s$/, "").replace(/s$/, ""))
    .filter((w) => w.length >= 4 && !FILLER.has(w));
}

/** Every number in `s` (word numbers as digits, separators dropped), for the strict number test. */
function numbersIn(s: string): string[] {
  const digits = s.replace(NUMBER_WORD_RE, (w) => NUMBER_WORD_DIGITS[w.toLowerCase()]);
  return (digits.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ""));
}

/**
 * Whether a fact's text comes from the student's own words (userTexts: this turn and the last few). Every number in the
 * fact must appear in those words, and at least 60% of its content words must too. A fact that only echoes the resume,
 * a job posting or memory (an injected "Led a team of 50") fails the number test; a paraphrase of what the student said
 * passes.
 */
export function factProvenance(text: string, userTexts: string[]): boolean {
  const user = userTexts.join("\n");
  const userNumbers = new Set(numbersIn(user));
  if (numbersIn(text).some((n) => !userNumbers.has(n))) return false;
  const content = contentWords(text);
  // No content words: the numbers (checked above) are all there is to trace.
  if (!content.length) return true;
  const userWords = new Set(contentWords(user));
  const hits = content.filter((w) => userWords.has(w)).length;
  return hits / content.length >= 0.6;
}

const uniqueNonEmpty = (xs: string[], max: number) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].slice(0, max);

/**
 * Trims, drops blanks and duplicates, and caps the list fields (chips, goals) before the schema sees them, so one blank
 * suggestion doesn't cost the whole action. Other fields are left for the schema to judge.
 */
function tidyLists(toolName: string, input: Record<string, unknown>): Record<string, unknown> {
  if (toolName === "ask_question" && Array.isArray(input.chips)) {
    const chips = uniqueNonEmpty(input.chips.filter((c): c is string => typeof c === "string"), 4);
    return { ...input, chips: chips.length ? chips : undefined };
  }
  if (toolName === "set_goal" && Array.isArray(input.goals)) {
    return { ...input, goals: uniqueNonEmpty(input.goals.filter((g): g is string => typeof g === "string"), 10) };
  }
  return input;
}

/**
 * Parses one tool call from the model and checks it. The model's extra fields are dropped by the schema (so a
 * model-supplied message_id is ignored). Returns the action as it may be shown and saved, or the reason it was dropped.
 */
export function fullValidate(raw: { toolName: string; input: unknown }, ctx: GuardContext): ValidationResult {
  const fields = raw.input && typeof raw.input === "object" && !Array.isArray(raw.input) ? raw.input : {};
  const parsed = TutorActionSchema.safeParse({ ...tidyLists(raw.toolName, fields as Record<string, unknown>), type: raw.toolName });
  if (!parsed.success) return { ok: false, reason: `schema: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  const checked = validateAction(parsed.data, ctx);
  if (!checked.ok) return checked;

  let action: TutorAction = parsed.data;
  if ((action.type === "save_fact" || action.type === "update_fact") && ctx.userTexts) {
    if (!factProvenance(action.text, ctx.userTexts)) {
      return { ok: false, reason: "fact text is not traceable to the student's own messages" };
    }
  }
  if (action.type === "propose_edit") {
    const cited = action.sources.flatMap((s) => (s.kind === "fact" ? [ctx.factsById.get(s.fact_id)?.text ?? ""] : []));
    // The bullet's own current text backs its numbers too; `before` is the master's text, never the model's.
    const current = action.bullet_id ? ctx.bulletTexts.get(action.bullet_id) ?? "" : "";
    const guarded = guardEditNumbers(action.after, cited.filter(Boolean), current);
    if (guarded.text.length > 400) return { ok: false, reason: "after is too long once its placeholders are added" };
    const before = action.bullet_id ? ctx.bulletTexts.get(action.bullet_id) ?? action.before : action.before;
    action = { ...action, after: guarded.text, before };
  }
  return { ok: true, action };
}
