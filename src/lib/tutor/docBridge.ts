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

export { numberKey } from "./numbers";

export const backedNumbers = backingKeys;

export function guardNumbers(text: string, backed: Set<string>): string {
  return applyNumberGuard(text, backed).text;
}

export const GONE_BULLET = "That bullet is no longer on your resume";
export const GONE_ENTRY = "That experience is no longer on your resume";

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

/**
 * The text of a pending suggestion, as the resume's own components type it (the job page's tailoring still uses the
 * pending maps in ResumeDocument). Kept so those types keep their names.
 */
export type PendingSuggestion = { text: string; why: string };
export type PendingMap = Record<string, PendingSuggestion>;
export type PendingNewMap = Record<string, PendingSuggestion>;

export function withoutPending<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

export function setBulletText(resume: Resume, bulletId: string, text: string): Resume | null {
  const doc = resumeDoc(resume);
  if (!findParagraph(doc, bulletId)) return null;
  return withDoc(resume, setParagraphText(doc, bulletId, text));
}

export function removeBullet(resume: Resume, bulletId: string): Resume | null {
  const doc = resumeDoc(resume);
  if (!findParagraph(doc, bulletId)) return null;
  return withDoc(resume, removeParagraphs(doc, [bulletId]));
}

export type AppliedEdit = { kind: "rewrite"; bullet_id: string; previous: string } | { kind: "new"; bullet_id: string };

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

export function undoApplied(resume: Resume, applied: AppliedEdit): Resume | null {
  if (applied.kind === "rewrite") return setBulletText(resume, applied.bullet_id, applied.previous);
  return removeBullet(resume, applied.bullet_id);
}

export function countPlaceholders(resume: Resume): number {
  let n = 0;
  for (const sec of outlineFromDoc(resumeDoc(resume)).sections) {
    for (const it of sec.items) for (const b of it.bullets) n += [...b.text.matchAll(PLACEHOLDER_RE)].length;
  }
  return n;
}
