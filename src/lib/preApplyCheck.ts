import { hasPlaceholder } from "./facts";
import { flattenDoc, spliceParagraphText, type TextEdit } from "./doc/model";
import type { DocMark, FlatParagraph } from "./doc/types";
import { resumeDoc, withDoc } from "./resume";
import type { Resume } from "./types";

export type PreApplyIssue = {
  kind: "placeholder" | "date_format" | "open_end" | "style" | "repeated_word";
  message: string;
  paragraph_id: string;
  fix?: { text: string; edits: TextEdit[] };
};

const MAX_ISSUES = 12;
const KIND_ORDER: PreApplyIssue["kind"][] = ["placeholder", "date_format", "open_end", "style", "repeated_word"];

const FULL_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MAY = 4;

type MonthForm = "full" | "abbr" | "neutral";

const MONTHS = new Map<string, { index: number; form: MonthForm }>([
  ...FULL_MONTHS.map((name, index): [string, { index: number; form: MonthForm }] => [name.toLowerCase(), { index, form: index === MAY ? "neutral" : "full" }]),
  ...SHORT_MONTHS.map((name, index): [string, { index: number; form: MonthForm }] => [name.toLowerCase(), { index, form: index === MAY ? "neutral" : "abbr" }]),
  ["sept", { index: 8, form: "abbr" }],
]);

const DATE_TOKEN = new RegExp(
  `(?<![A-Za-z])(${[...FULL_MONTHS, "Sept", ...SHORT_MONTHS].join("|")})\\.?\\s+(\\d{4})\\b|(?<![\\d/])(0?[1-9]|1[0-2])\\/(\\d{4})\\b`,
  "gi",
);

const OPEN_END = /\b(present|current|now)\b/gi;
const OPEN_END_CANON: Record<string, string> = { present: "Present", current: "Current", now: "Now" };
const OPEN_END_PREFERENCE = ["present", "current", "now"];

const REPEATED_WORD_ALL = /\b([A-Za-z]+)(?:[  ]+\1\b)+/gi;

type DateToken = { start: number; end: number; text: string; numeric: boolean; month: number; year: string; form: MonthForm };

function dateTokens(text: string): DateToken[] {
  return [...text.matchAll(DATE_TOKEN)].map((m) => {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (m[1] !== undefined) {
      const known = MONTHS.get(m[1].toLowerCase());
      return { start, end, text: m[0], numeric: false, month: known?.index ?? 0, year: m[2], form: known?.form ?? "neutral" };
    }
    return { start, end, text: m[0], numeric: true, month: Number(m[3]) - 1, year: m[4], form: "neutral" };
  });
}

function dateFromTab(text: string): { offset: number; right: string } | null {
  const at = text.indexOf("\t");
  return at < 0 ? null : { offset: at + 1, right: text.slice(at + 1) };
}

const pad2 = (n: number) => String(n + 1).padStart(2, "0");

type DateCopy = { wantNumeric: boolean | null; subMismatch: boolean; subFull: boolean };

function dateCopy(texts: string[]): DateCopy {
  let months = 0;
  let numerics = 0;
  let full = 0;
  let abbr = 0;
  for (const text of texts) {
    for (const t of dateTokens(text)) {
      if (t.numeric) numerics++;
      else {
        months++;
        if (t.form === "full") full++;
        if (t.form === "abbr") abbr++;
      }
    }
  }
  const classMismatch = months > 0 && numerics > 0;
  return {
    wantNumeric: classMismatch ? numerics > months : null,
    subMismatch: full > 0 && abbr > 0,
    subFull: full > abbr,
  };
}

function convertDate(t: DateToken, copy: DateCopy): string {
  if (!t.numeric && copy.wantNumeric === true) return `${pad2(t.month)}/${t.year}`;
  return `${copy.subFull ? FULL_MONTHS[t.month] : SHORT_MONTHS[t.month]} ${t.year}`;
}

function dateIsOff(t: DateToken, copy: DateCopy): boolean {
  if (copy.wantNumeric !== null && t.numeric !== copy.wantNumeric) return true;
  return !t.numeric && copy.subMismatch && t.form !== "neutral" && (t.form === "full") !== copy.subFull;
}

function dateMessage(copy: DateCopy): string {
  if (copy.wantNumeric === true) return "Dates here use month names; the rest of the copy uses numbers (MM/YYYY).";
  if (copy.wantNumeric === false) return "Dates here use numbers (MM/YYYY); the rest of the copy uses month names.";
  return copy.subFull
    ? "Dates here use abbreviated month names; the rest of the copy uses full ones."
    : "Dates here use full month names; the rest of the copy uses abbreviations.";
}

function applyEdits(text: string, edits: readonly TextEdit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return out;
}

function dateEdits(text: string, copy: DateCopy): TextEdit[] {
  const split = dateFromTab(text);
  if (!split) return [];
  return dateTokens(split.right)
    .filter((t) => dateIsOff(t, copy))
    .map((t) => ({ from: split.offset + t.start, to: split.offset + t.end, text: convertDate(t, copy) }));
}

function openEndTarget(texts: string[]): string | null {
  const counts = new Map<string, number>();
  for (const text of texts) {
    const split = dateFromTab(text);
    if (!split) continue;
    for (const m of split.right.matchAll(OPEN_END)) {
      const word = m[1].toLowerCase();
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  if (counts.size < 2) return null;
  let best: string | null = null;
  for (const word of OPEN_END_PREFERENCE) {
    const n = counts.get(word) ?? 0;
    if (n > 0 && (best === null || n > (counts.get(best) ?? 0))) best = word;
  }
  return best;
}

function openEndEdits(text: string, target: string): TextEdit[] {
  const split = dateFromTab(text);
  if (!split) return [];
  return [...split.right.matchAll(OPEN_END)]
    .filter((m) => m[0].toLowerCase() !== target)
    .map((m) => ({ from: split.offset + (m.index ?? 0), to: split.offset + (m.index ?? 0) + m[0].length, text: OPEN_END_CANON[target] }));
}

function textStyleOf(marks: DocMark[] | undefined): { fontSize?: string | null; fontFamily?: string | null } {
  const mark = marks?.find((m) => m.type === "textStyle");
  return mark?.type === "textStyle" ? mark.attrs : {};
}

function dominant(p: FlatParagraph): { size: string; family: string } {
  const sizes = new Map<string, number>();
  const families = new Map<string, number>();
  for (const node of p.node.content ?? []) {
    if (node.type !== "text") continue;
    const style = textStyleOf(node.marks);
    if (style.fontSize) sizes.set(style.fontSize, (sizes.get(style.fontSize) ?? 0) + node.text.length);
    if (style.fontFamily) families.set(style.fontFamily, (families.get(style.fontFamily) ?? 0) + node.text.length);
  }
  return { size: topKey(sizes), family: topKey(families) };
}

function topKey(counts: Map<string, number>): string {
  let best = "";
  let bestN = -1;
  for (const [key, n] of counts) {
    if (n > bestN) {
      best = key;
      bestN = n;
    }
  }
  return best;
}

function plurality(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (sorted.length === 0) return null;
  if (sorted.length > 1 && sorted[0][1] === sorted[1][1]) return null;
  return sorted[0][0];
}

const CORRECT_DOUBLES = new Set(["had had", "that that"]);

function repeatedWordMatches(text: string) {
  return [...text.matchAll(REPEATED_WORD_ALL)].filter((m) => !CORRECT_DOUBLES.has(m[0].replace(/\s+/g, " ").toLowerCase()));
}

function repeatedWordEdits(text: string): TextEdit[] {
  return repeatedWordMatches(text).map((m) => {
    const start = (m.index ?? 0) + m[1].length;
    return { from: start, to: (m.index ?? 0) + m[0].length, text: "" };
  });
}

export function preApplyIssues(resume: Resume): PreApplyIssue[] {
  const paragraphs = flattenDoc(resumeDoc(resume));
  const texts = paragraphs.map((p) => p.text);

  const dates = dateCopy(texts.map((t) => dateFromTab(t)?.right ?? ""));
  const openTarget = openEndTarget(texts);

  const bullets = paragraphs.filter((p) => p.listType !== null && p.text.trim() !== "");
  const styles = new Map(bullets.map((p) => [p.id, dominant(p)] as const));
  const sizeMode = plurality(bullets.map((p) => styles.get(p.id)!.size).filter(Boolean));
  const familyMode = plurality(bullets.map((p) => styles.get(p.id)!.family).filter(Boolean));
  const doc = resumeDoc(resume);
  const fixFor = (p: FlatParagraph, edits: TextEdit[]): PreApplyIssue["fix"] =>
    edits.length && spliceParagraphText(doc, p.id, edits) ? { text: applyEdits(p.text, edits), edits } : undefined;

  const byParagraph = new Map<string, PreApplyIssue[]>();
  for (const p of paragraphs) {
    const found: PreApplyIssue[] = [];
    if (hasPlaceholder(p.text)) {
      const quote = p.text.trim();
      found.push({
        kind: "placeholder",
        message: `Still has a [placeholder]: "${quote.length > 60 ? `${quote.slice(0, 60)}…` : quote}"`,
        paragraph_id: p.id,
      });
    }
    const dated = dateEdits(p.text, dates);
    if (dated.length) {
      found.push({ kind: "date_format", message: dateMessage(dates), paragraph_id: p.id, fix: fixFor(p, dated) });
    }
    if (openTarget) {
      const opened = openEndEdits(p.text, openTarget);
      if (opened.length) {
        found.push({
          kind: "open_end",
          message: `This date uses a different word from the rest of the copy (use "${OPEN_END_CANON[openTarget]}").`,
          paragraph_id: p.id,
          fix: fixFor(p, opened),
        });
      }
    }
    const style = styles.get(p.id);
    if (style) {
      if (familyMode !== null && style.family && style.family !== familyMode) {
        found.push({ kind: "style", message: "This bullet's font differs from your other bullets.", paragraph_id: p.id });
      } else if (sizeMode !== null && style.size && style.size !== sizeMode) {
        found.push({ kind: "style", message: "This bullet's font size differs from your other bullets.", paragraph_id: p.id });
      }
    }
    const repeated = repeatedWordMatches(p.text)[0];
    if (repeated) {
      found.push({
        kind: "repeated_word",
        message: `"${repeated[0]}" repeats a word.`,
        paragraph_id: p.id,
        fix: fixFor(p, repeatedWordEdits(p.text)),
      });
    }
    if (found.length) byParagraph.set(p.id, found);
  }

  const out: PreApplyIssue[] = [];
  for (const p of paragraphs) {
    const found = byParagraph.get(p.id) ?? [];
    for (const kind of KIND_ORDER) {
      for (const issue of found) if (issue.kind === kind) out.push(issue);
    }
  }
  return out.slice(0, MAX_ISSUES);
}

export function applyPreApplyFix(resume: Resume, issue: PreApplyIssue): Resume {
  if (!issue.fix) return resume;
  const next = spliceParagraphText(resumeDoc(resume), issue.paragraph_id, issue.fix.edits);
  return next ? withDoc(resume, next) : resume;
}
