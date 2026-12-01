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
 * The focus the student has attached to their next message. `attached` is what a send carries and what the pane's pill
 * shows. `marker` is the purple "discussing" box on the document (a paragraph id). The tutor's own actions move the
 * marker only: a bullet or entry becomes attached only when the student names it (a click, or a send that names one).
 */
export type FocusState = { attached: Target | null; marker: string | null };
export const NO_FOCUS: FocusState = { attached: null, marker: null };

export type FocusEvent =
  /** The student clicked a bullet or entry in the document (or a send named one): attach it and mark it. */
  | { kind: "attach"; target: Target }
  /** The pill's ×, Escape in the composer, or a click on the empty canvas: drop the attachment and the marker. */
  | { kind: "clear" }
  /** The tutor's marker (its latest action's target, or a change it made): the box moves, the attachment does not. */
  | { kind: "mark"; target: Target | null }
  /** The marker's timer ran out: clear it, unless it has since moved on. */
  | { kind: "unmark"; id: string };

/** The paragraph id a target names (a bullet's, else its entry's), or null. */
export function targetId(t: Target | null | undefined): string | null {
  return t?.bullet_id ?? t?.entry_id ?? null;
}

export function focusReduce(state: FocusState, event: FocusEvent): FocusState {
  switch (event.kind) {
    case "attach": {
      const attached = pick(event.target);
      return attached ? { attached, marker: targetId(attached) } : state;
    }
    case "clear":
      return NO_FOCUS;
    case "mark":
      return { ...state, marker: targetId(event.target) };
    case "unmark":
      return state.marker === event.id ? { ...state, marker: null } : state;
  }
}

/** After a send: a send that named a target attaches it (it stays attached for the follow-ups); otherwise nothing changes. */
export function afterSend(state: FocusState, sent: Target | null | undefined): FocusState {
  return pick(sent) ? focusReduce(state, { kind: "attach", target: pick(sent) as Target }) : state;
}

/** The pill's snippet: whitespace collapsed; the first 40 characters and "…" when the text is longer. "" when there is none. */
export const FOCUS_LABEL_MAX = 40;
export function focusLabel(text: string | null | undefined): string {
  const one = (text ?? "").replace(/\s+/g, " ").trim();
  if (!one) return "";
  return one.length > FOCUS_LABEL_MAX ? `${one.slice(0, FOCUS_LABEL_MAX).trimEnd()}…` : one;
}

/** The pill's words: About: “<snippet>” for the attached bullet or entry; a plain name when its text is not known. */
export function focusPillText(target: Target, text: string | null | undefined): string {
  const label = focusLabel(text);
  if (label) return `About: “${label}”`;
  return target.bullet_id ? "About: this bullet" : "About: this entry";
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
