import { resumeDoc } from "../resume";
import { outlineFromDoc } from "../doc/outline";
import type { Resume } from "../types";

export type Target = { bullet_id?: string; entry_id?: string };

/**
 * The focus the student has attached to their next message. `attached` is what a send carries and what the pane's pill
 * shows. `marker` is the purple "discussing" box on the document (a paragraph id). The tutor's own actions move the
 * marker only: a bullet becomes attached only when the student names it (a click, or a send that names one).
 */
export type FocusState = { attached: Target | null; marker: string | null };
export const NO_FOCUS: FocusState = { attached: null, marker: null };

export type FocusEvent =
  | { kind: "attach"; target: Target }
  | { kind: "clear" }
  | { kind: "mark"; target: Target | null }
  | { kind: "unmark"; id: string };

export function targetId(t: Target | null | undefined): string | null {
  return t?.bullet_id ?? t?.entry_id ?? null;
}

export function focusReduce(state: FocusState, event: FocusEvent): FocusState {
  switch (event.kind) {
    case "attach":
      return event.target.bullet_id ? { attached: { ...event.target }, marker: event.target.bullet_id } : state;
    case "clear":
      return NO_FOCUS;
    case "mark":
      if (event.target && !event.target.bullet_id) return { ...state, marker: state.attached?.bullet_id ?? null };
      return { ...state, marker: targetId(event.target) };
    case "unmark":
      return state.marker === event.id ? { ...state, marker: null } : state;
  }
}

export function afterSend(state: FocusState, sent: Target | null | undefined): FocusState {
  return pick(sent) ? focusReduce(state, { kind: "attach", target: pick(sent) as Target }) : state;
}

export const FOCUS_LABEL_MAX = 40;
export function focusLabel(text: string | null | undefined): string {
  const one = (text ?? "").replace(/\s+/g, " ").trim();
  if (!one) return "";
  return one.length > FOCUS_LABEL_MAX ? `${one.slice(0, FOCUS_LABEL_MAX).trimEnd()}…` : one;
}

export function focusPillText(target: Target, text: string | null | undefined): string {
  const label = focusLabel(text);
  if (label) return `About: “${label}”`;
  return target.bullet_id ? "About: this bullet" : "About: this entry";
}

export function pickSendFocus(explicit: Target | null | undefined, selection: Target | null | undefined): Target | null {
  return pick(explicit) ?? pick(selection);
}

export function examplesTarget(
  action: { for_bullet_id?: string; for_entry_id?: string },
  selection: Target | null | undefined,
): Target | null {
  if (action.for_bullet_id || action.for_entry_id) return { bullet_id: action.for_bullet_id, entry_id: action.for_entry_id };
  return pick(selection);
}

function pick(t: Target | null | undefined): Target | null {
  return t && (t.bullet_id || t.entry_id) ? { ...t } : null;
}

export function bulletEntryMap(master: Resume): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of outlineFromDoc(resumeDoc(master)).sections) {
    for (const it of s.items) for (const b of it.bullets) out.set(b.id, it.id);
  }
  return out;
}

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
