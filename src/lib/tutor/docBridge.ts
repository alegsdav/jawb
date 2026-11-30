/**
 * The pure helpers behind the master page's DocBridge (spec §4.5, §5 E): where a tutor edit lands in the document,
 * what text it puts there, and the pending suggestions the editor shows until the student accepts or rejects them.
 * Pure: no DOM, no React, no network.
 */
import type { ProposeEdit } from "./actions";
import type { Fact, Resume } from "../types";
import { flattenDoc, insertParagraphsAfter, paragraph, type FlatEntry } from "../doc/model";
import { outlineFromDoc, outlineGroups } from "../doc/outline";
import type { FlatParagraph } from "../doc/types";
import { resumeDoc, withDoc } from "../resume";
import { PLACEHOLDER_RE } from "../facts";

export type DocTarget = { bullet_id?: string; entry_id?: string };

export type ResolvedTarget =
  | { kind: "bullet"; bullet_id: string; entry_id: string; section_id: string; text: string }
  | { kind: "entry"; entry_id: string; section_id: string; title: string };

/** Where a target is on the resume now (from the outline). Null when it is not there, or names neither id. */
export function resolveTarget(resume: Resume, target: DocTarget): ResolvedTarget | null {
  const { sections } = outlineFromDoc(resumeDoc(resume));
  for (const sec of sections) {
    for (const it of sec.items) {
      if (target.bullet_id) {
        const b = it.bullets.find((x) => x.id === target.bullet_id);
        if (b) return { kind: "bullet", bullet_id: b.id, entry_id: it.id, section_id: sec.id, text: b.text };
      } else if (target.entry_id && target.entry_id === it.id) {
        return { kind: "entry", entry_id: it.id, section_id: sec.id, title: it.title };
      }
    }
  }
  return null;
}

// ---------- numbers: the honesty guard for the document ----------

/** A number as it reads in text: "40", "1,000+", "3.5", "40%", "5k", "2x". Not digits inside a word ("Q3", "3rd", "v2"). */
const NUMBER_SRC = String.raw`(?<![A-Za-z0-9.])\d+(?:[.,]\d+)*(?:\+|%|k|K|m|M|x|X|bn|B)?(?![A-Za-z0-9])`;
const NUMBER_RE = new RegExp(NUMBER_SRC, "g");
/** A bracketed [placeholder] is matched whole, so the numbers inside it are left alone. */
const GUARD_RE = new RegExp(String.raw`\[[^\]\n]*\]|${NUMBER_SRC}`, "g");

const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
const SEASON = String.raw`(?:spring|summer|fall|autumn|winter)`;
/**
 * Date and duration tokens, whose numbers are kept as written: "Jan 2025", "May 5, 2025", "Summer 2026",
 * "2024–2025", "2019 - Present", "3 years", "18-month".
 */
const DATE_RE = new RegExp(
  [
    String.raw`\b${MONTH}\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?\d{4}\b`,
    String.raw`\b${SEASON}\s+\d{4}\b`,
    String.raw`\b\d{4}\s*(?:-|–|—|to)\s*(?:\d{4}|present|current|now)\b`,
    String.raw`\b\d+(?:-|\s)?(?:years?|yrs?|months?|weeks?|days?)\b`,
  ].join("|"),
  "gi",
);
/** A year: four digits from 1950 to 2100. */
const YEAR_RE = /^(?:19[5-9]\d|20\d\d|2100)$/;

/** Character ranges of the date and duration tokens in `text`. */
function dateSpans(text: string): [number, number][] {
  return [...text.matchAll(DATE_RE)].map((m) => [m.index!, m.index! + m[0].length]);
}

/** Comparable form of a number: commas and plus signs dropped ("1,000+" is "1000"). */
export function numberKey(token: string): string {
  return token.toLowerCase().replace(/[,+]/g, "");
}

/** The numbers in these texts, as keys (see numberKey). */
export function backedNumbers(texts: string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(NUMBER_RE)) out.add(numberKey(m[0]));
  return out;
}

/**
 * Numbers kept as written: years (1950-2100), numbers inside date and duration tokens, and numbers in `backed`.
 * Every other number becomes a labelled benchmark placeholder, "[# — strong: 1,000+]". Text inside [brackets] is left
 * as it is, so applying the guard twice changes nothing.
 */
export function guardNumbers(text: string, backed: Set<string>): string {
  const spans = dateSpans(text);
  return text.replace(GUARD_RE, (m: string, offset: number) => {
    if (m.startsWith("[") || YEAR_RE.test(m)) return m;
    if (spans.some(([s, e]) => offset >= s && offset + m.length <= e)) return m;
    return backed.has(numberKey(m)) ? m : `[# — strong: ${m}]`;
  });
}

// ---------- preparing an edit ----------

export const GONE_BULLET = "That bullet is no longer on your resume";
export const GONE_ENTRY = "That experience is no longer on your resume";

/** A suggested edit with its target found and its numbers guarded: ready to show as a pending suggestion. */
export type PreparedEdit =
  | { kind: "rewrite"; bullet_id: string; text: string; why: string }
  | { kind: "new"; entry_id: string; text: string; why: string };

export type EditSource = "edit" | "example";

/**
 * The edit as the document will show it, or why it can't be shown. A bullet_id rewrites that bullet; with only an
 * entry_id it is a new bullet at the end of that entry.
 *
 * Numbers (see guardNumbers): years and date or duration tokens are kept in both sources. Examples keep nothing else:
 * every other number becomes a placeholder. Edits also keep a number that is in a cited fact, in the edit's `before`,
 * or in the target bullet's current text; the rest become placeholders.
 */
export function prepareEdit(
  resume: Resume,
  edit: ProposeEdit,
  source: EditSource,
  facts: Pick<Fact, "id" | "text">[] = [],
): { ok: true; edit: PreparedEdit } | { ok: false; error: string } {
  const after = edit.after.trim();
  if (!after) return { ok: false, error: "The edit is empty." };
  const why = edit.why.trim();

  const target = edit.bullet_id
    ? resolveTarget(resume, { bullet_id: edit.bullet_id })
    : edit.entry_id
      ? resolveTarget(resume, { entry_id: edit.entry_id })
      : null;

  let backed = new Set<string>();
  if (source === "edit") {
    const cited = new Set(edit.sources.flatMap((s) => (s.kind === "fact" ? [s.fact_id] : [])));
    const texts = facts.filter((f) => cited.has(f.id)).map((f) => f.text);
    if (edit.before) texts.push(edit.before);
    if (target?.kind === "bullet") texts.push(target.text);
    backed = backedNumbers(texts);
  }
  const text = guardNumbers(after, backed);

  if (edit.bullet_id) {
    if (!target || target.kind !== "bullet") return { ok: false, error: GONE_BULLET };
    return { ok: true, edit: { kind: "rewrite", bullet_id: target.bullet_id, text, why } };
  }
  if (edit.entry_id) {
    if (!target) return { ok: false, error: GONE_ENTRY };
    return { ok: true, edit: { kind: "new", entry_id: target.entry_id, text, why } };
  }
  return { ok: false, error: "The edit doesn't say which bullet or experience it is for." };
}

/** The first text run's marks of a paragraph: a new bullet takes them, as the bullet it continues did. */
const firstMarks = (p: FlatParagraph | undefined) =>
  (p?.node.content ?? []).find((n) => n.type === "text")?.marks;

/**
 * The resume with a new bullet (paragraph id `bulletId`) at the end of an entry's bullets, in the same list as its
 * last bullet. Always a new paragraph: unlike the coaching insert, an empty last bullet is not filled. Null when the
 * entry is not on the resume.
 */
export function addBulletToEntry(resume: Resume, entryId: string, bulletId: string, text: string): Resume | null {
  const doc = resumeDoc(resume);
  const ids = new Set(outlineGroups(doc).get(entryId) ?? []);
  const members = flattenDoc(doc).filter((p) => ids.has(p.id));
  if (!members.length) return null;
  const last = members.filter((p) => p.listType !== null).pop();
  const anchor = members.filter((p) => p.text.trim()).pop() ?? members[members.length - 1];
  const entry: FlatEntry = {
    node: paragraph(text, { marks: firstMarks(last), attrs: { id: bulletId } }),
    listType: last?.listType ?? "bulletList",
    listAttrs: last?.listAttrs,
    depth: last?.depth ?? 1,
    bullet: true,
  };
  return withDoc(resume, insertParagraphsAfter(doc, anchor.id, [entry]));
}

// ---------- pending suggestions (session only; never saved) ----------

/** A suggestion on screen: the text and why it is stronger. */
export type PendingSuggestion = { text: string; why: string };
/** Rewrites waiting in their bullet's card, by bullet (paragraph) id. The document is unchanged until Accept. */
export type PendingMap = Record<string, PendingSuggestion>;
/** New bullets waiting at the end of their entry, by entry id. Not in the document until Accept. */
export type PendingNewMap = Record<string, PendingSuggestion>;

/** Sets one key of a pending map (a new object; the old one is untouched). */
export function withPending<T extends PendingSuggestion>(map: Record<string, T>, key: string, value: T): Record<string, T> {
  return { ...map, [key]: value };
}

/** Drops one key; the same object when the key is not there. */
export function withoutPending<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

/** The ids of the bullets and entries the resume has now (entries are keyed by their first paragraph's id). */
export function liveIds(resume: Resume): { bullets: Set<string>; entries: Set<string> } {
  const bullets = new Set<string>();
  const entries = new Set<string>();
  for (const sec of outlineFromDoc(resumeDoc(resume)).sections) {
    for (const it of sec.items) {
      entries.add(it.id);
      for (const b of it.bullets) bullets.add(b.id);
    }
  }
  return { bullets, entries };
}

/**
 * The map without the keys that are no longer on the resume (a bullet or entry undone or deleted). The same object
 * when nothing goes, so a React state update can bail out.
 */
export function pruneMissing<T>(map: Record<string, T>, live: Set<string>): Record<string, T> {
  const gone = Object.keys(map).filter((k) => !live.has(k));
  if (!gone.length) return map;
  const next = { ...map };
  for (const k of gone) delete next[k];
  return next;
}

// ---------- export ----------

/** [placeholders] still in the resume's bullets (the export warning counts the whole page; this counts the bullets). */
export function countPlaceholders(resume: Resume): number {
  let n = 0;
  for (const sec of outlineFromDoc(resumeDoc(resume)).sections) {
    for (const it of sec.items) for (const b of it.bullets) n += [...b.text.matchAll(PLACEHOLDER_RE)].length;
  }
  return n;
}
