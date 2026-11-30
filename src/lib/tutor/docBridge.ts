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
 * Every number not backed by `backed` becomes a labelled benchmark placeholder, "[# — strong: 1,000+]". Text inside
 * [brackets] is left as it is, so applying the guard twice changes nothing.
 */
export function guardNumbers(text: string, backed: Set<string>): string {
  return text.replace(GUARD_RE, (m) => (m.startsWith("[") || backed.has(numberKey(m)) ? m : `[# — strong: ${m}]`));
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
 * entry_id it is a new bullet at the end of that entry. Examples: every number becomes a placeholder, since examples
 * are never facts. Edits: a number stays only when a fact the edit cites has it; the others become placeholders.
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

  let backed = new Set<string>();
  if (source === "edit") {
    const cited = new Set(edit.sources.flatMap((s) => (s.kind === "fact" ? [s.fact_id] : [])));
    backed = backedNumbers(facts.filter((f) => cited.has(f.id)).map((f) => f.text));
  }
  const text = guardNumbers(after, backed);

  if (edit.bullet_id) {
    const t = resolveTarget(resume, { bullet_id: edit.bullet_id });
    if (!t || t.kind !== "bullet") return { ok: false, error: GONE_BULLET };
    return { ok: true, edit: { kind: "rewrite", bullet_id: t.bullet_id, text, why } };
  }
  if (edit.entry_id) {
    const t = resolveTarget(resume, { entry_id: edit.entry_id });
    if (!t) return { ok: false, error: GONE_ENTRY };
    return { ok: true, edit: { kind: "new", entry_id: t.entry_id, text, why } };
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

// ---------- pending suggestions (shown in the editor until accepted or rejected) ----------

/**
 * One suggestion on screen. `isNew`: the bullet is already in the document (added at the end of its entry) and
 * Reject removes it. Otherwise the text waits in the bullet's card and the document is unchanged until Accept.
 */
export type PendingSuggestion = { text: string; why: string; isNew: boolean };
/** Pending suggestions by bullet (paragraph) id. */
export type PendingMap = Record<string, PendingSuggestion>;

export function withPending(map: PendingMap, bulletId: string, suggestion: PendingSuggestion): PendingMap {
  return { ...map, [bulletId]: suggestion };
}

export function withoutPending(map: PendingMap, bulletId: string): PendingMap {
  if (!(bulletId in map)) return map;
  const next = { ...map };
  delete next[bulletId];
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
