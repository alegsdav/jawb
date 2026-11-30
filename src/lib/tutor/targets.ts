/**
 * Pure helpers for which bullet or entry a tutor message is about (spec §2, §4.4). Shared by the client (what a send
 * carries, what an examples card applies to) and the server (what an action with no target is filled from). No React,
 * no network. Tested in tests/tutor-targets.test.ts.
 */
import { resumeDoc } from "../resume";
import { outlineFromDoc } from "../doc/outline";
import type { Resume } from "../types";

/** A bullet or entry on the master document. */
export type Target = { bullet_id?: string; entry_id?: string };

/**
 * The document selection the tutor pane holds (TutorPane's useHeldSelection). A press or focus inside the pane keeps
 * the live selection, or the one already held when the document has just cleared its own (a press on a chip clears the
 * document's selection before the click). A press or focus outside the pane drops the hold (null).
 */
export function nextHeldSelection(prev: { sel: Target | null } | null, inside: boolean, live: Target | null): { sel: Target | null } | null {
  if (!inside) return null;
  return { sel: live ?? prev?.sel ?? null };
}

/**
 * What a send carries as `focus`: the caller's explicit focus when it names a target, else the document's selection
 * (what the student has selected). Null when there is neither.
 */
export function pickSendFocus(explicit: Target | null | undefined, selection: Target | null | undefined): Target | null {
  return pick(explicit) ?? pick(selection);
}

/**
 * The target an examples card applies to: its own for_bullet_id / for_entry_id when the model set one, else the
 * document's selection. Null when neither names a bullet or entry (the card then asks the student to pick one).
 */
export function examplesTarget(
  action: { for_bullet_id?: string; for_entry_id?: string },
  selection: Target | null | undefined,
): Target | null {
  if (action.for_bullet_id || action.for_entry_id) return { bullet_id: action.for_bullet_id, entry_id: action.for_entry_id };
  return pick(selection);
}

/** A target that names something, as a copy; otherwise null. */
function pick(t: Target | null | undefined): Target | null {
  return t && (t.bullet_id || t.entry_id) ? { ...t } : null;
}

/** Bullet id -> the entry (paragraph id) it sits under, from the master's outline. */
export function bulletEntryMap(master: Resume): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of outlineFromDoc(resumeDoc(master)).sections) {
    for (const it of s.items) for (const b of it.bullets) out.set(b.id, it.id);
  }
  return out;
}

/**
 * Fills a show_examples or propose_edit call that names no target from the turn's focus, before validation:
 *   - a bullet focus: a rewrite of that bullet (propose_edit.bullet_id; show_examples.for_bullet_id, and its entry);
 *   - an entry focus: a new bullet under that entry (entry_id; for_entry_id).
 * Calls that already name a target, and other actions, are returned unchanged.
 */
export function fillTargetFromFocus(
  name: string,
  input: unknown,
  focus: Target | null | undefined,
  entryOfBullet: Map<string, string>,
): unknown {
  if (!focus || typeof input !== "object" || input === null) return input;
  const o = input as Record<string, unknown>;
  if (name === "propose_edit") {
    if (o.bullet_id || o.entry_id) return input;
    if (focus.bullet_id) return { ...o, bullet_id: focus.bullet_id };
    if (focus.entry_id) return { ...o, entry_id: focus.entry_id };
    return input;
  }
  if (name === "show_examples") {
    if (o.for_bullet_id || o.for_entry_id) return input;
    if (focus.bullet_id) {
      const entry = entryOfBullet.get(focus.bullet_id);
      return { ...o, for_bullet_id: focus.bullet_id, ...(entry ? { for_entry_id: entry } : {}) };
    }
    if (focus.entry_id) return { ...o, for_entry_id: focus.entry_id };
  }
  return input;
}
