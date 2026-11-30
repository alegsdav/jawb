/**
 * The pure helpers behind the master page's DocBridge (spec §4.5, §5 E): where a tutor edit lands in the document,
 * what text it puts there, and how to undo it. A suggested edit is applied at once, as one step; the undo puts the
 * bullet's previous text back, or removes the bullet the edit added. Pure: no DOM, no React, no network.
 */
import type { ProposeEdit } from "./actions";
import type { Fact, Resume } from "../types";
import {
  findParagraph, flattenDoc, insertParagraphsAfter, paragraph, removeParagraphs, setParagraphText, type FlatEntry,
} from "../doc/model";
import { outlineFromDoc, outlineGroups } from "../doc/outline";
import type { FlatParagraph } from "../doc/types";
import { bulletTextMap, resumeDoc, withDoc } from "../resume";
import { PLACEHOLDER_RE } from "../facts";
import { applyNumberGuard, backingKeys } from "./numbers";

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

// ---------- numbers: the honesty guard for the document (the rule is in ./numbers.ts) ----------

export { numberKey } from "./numbers";

/** The backing keys of these texts (see backingKeys in ./numbers.ts). */
export const backedNumbers = backingKeys;

/**
 * The text with each claim whose key is not in `backed` replaced by its placeholder. Years, date tokens, [placeholders]
 * and glued tokens are kept as written. Applying it twice changes nothing.
 */
export function guardNumbers(text: string, backed: Set<string>): string {
  return applyNumberGuard(text, backed).text;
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
 * Numbers (see ./numbers.ts): a number is kept only when a cited fact or the target bullet's current text states the
 * same value. An example has no cited facts, so every number not already in the bullet becomes a placeholder.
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

  // Backing: the cited facts (edits only) and the target bullet's current text (both sources). A `before` backs
  // nothing of its own: when it is the bullet's text it is already counted here.
  const cited = new Set(source === "edit" ? edit.sources.flatMap((s) => (s.kind === "fact" ? [s.fact_id] : [])) : []);
  const backing = facts.filter((f) => cited.has(f.id)).map((f) => f.text);
  if (target?.kind === "bullet") backing.push(target.text);
  const text = guardNumbers(after, backingKeys(backing));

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

// ---------- applying an edit, and undoing it ----------

/**
 * The text of a pending suggestion, as the resume's own components type it (the job page's tailoring still uses the
 * pending maps in ResumeDocument). Kept so those types keep their names.
 */
export type PendingSuggestion = { text: string; why: string };
export type PendingMap = Record<string, PendingSuggestion>;
export type PendingNewMap = Record<string, PendingSuggestion>;

/** Drops one key; the same object when the key is not there. */
export function withoutPending<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

/** The resume with one bullet's text replaced (its id and marks kept). Null when there is no such paragraph. */
export function setBulletText(resume: Resume, bulletId: string, text: string): Resume | null {
  const doc = resumeDoc(resume);
  if (!findParagraph(doc, bulletId)) return null;
  return withDoc(resume, setParagraphText(doc, bulletId, text));
}

/** The resume without one bullet. Null when there is no such paragraph. */
export function removeBullet(resume: Resume, bulletId: string): Resume | null {
  const doc = resumeDoc(resume);
  if (!findParagraph(doc, bulletId)) return null;
  return withDoc(resume, removeParagraphs(doc, [bulletId]));
}

/** What applying an edit changed, so Undo can reverse it: the bullet's text before, or the bullet the edit added. */
export type AppliedEdit = { kind: "rewrite"; bullet_id: string; previous: string } | { kind: "new"; bullet_id: string };

/**
 * The resume with a prepared edit applied: a rewrite replaces its bullet's text; a new bullet is inserted at the end of
 * its entry under `newBulletId`. Null when the target is no longer on the resume.
 */
export function applyPreparedEdit(
  resume: Resume,
  edit: PreparedEdit,
  newBulletId: string,
): { resume: Resume; applied: AppliedEdit } | null {
  if (edit.kind === "rewrite") {
    const previous = bulletTextMap(resume).get(edit.bullet_id);
    const next = setBulletText(resume, edit.bullet_id, edit.text);
    if (previous === undefined || !next) return null;
    return { resume: next, applied: { kind: "rewrite", bullet_id: edit.bullet_id, previous } };
  }
  const next = addBulletToEntry(resume, edit.entry_id, newBulletId, edit.text);
  if (!next) return null;
  return { resume: next, applied: { kind: "new", bullet_id: newBulletId } };
}

/**
 * The resume as it was before `applied`: the old text is put back, or the added bullet is removed. Null when that bullet
 * is no longer on the resume (the student already changed or removed it), so there is nothing to undo.
 */
export function undoApplied(resume: Resume, applied: AppliedEdit): Resume | null {
  if (applied.kind === "rewrite") return setBulletText(resume, applied.bullet_id, applied.previous);
  return removeBullet(resume, applied.bullet_id);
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
