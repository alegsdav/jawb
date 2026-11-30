/**
 * The undo history of the tutor's structural edits (v2.5 §2), as pure transitions. Each applied edit is one entry: the
 * document's key before and after it, and the library work it implies (the payload). The page keeps the stack in a ref
 * and runs the sends the transitions return, so a library op is never sent twice.
 *
 * The stack is ordered oldest first. Entries that were undone form a suffix (the redo side): a new edit drops them, and
 * so does any edit the student makes on the document (the editor's own edits clear its redo, and so does this one).
 *
 * Undo and redo are recognised by the document, not only by the editor's history: the editor reports a history
 * transaction (Ctrl+Z, Ctrl+Shift+Z) with origin "history", and the new document's key then says which entry it is:
 *   - it equals the `before` of the newest applied entry  -> that entry is undone (its inverse library ops are sent);
 *   - it equals the `after` of the oldest undone entry    -> that entry is redone (its forward library ops are sent).
 * A toast or chat Undo is an explicit "undo" event for the newest applied entry, and its Redo (Ctrl+Shift+Z) is then the
 * same history match as any other redo.
 */
import { normalizeDoc } from "../doc/model";
import { resumeDoc } from "../resume";
import type { Resume } from "../types";

export type HistoryEntry<T> = { id: number; before: string; after: string; undone: boolean; payload: T };

/** What the library must do for an entry: its forward ops (apply or redo) or its inverse (undo). */
export type HistorySend = { id: number; direction: "forward" | "undo" };

export type HistoryEvent<T> =
  | { kind: "apply"; id: number; before: string; after: string; payload: T }
  | { kind: "undo"; id: number }
  | { kind: "edit" }
  | { kind: "history"; doc: string };

/** A 32-bit FNV-1a hash of `text` with its length, as a string. Cheap and stable; a collision is not a practical risk here. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}.${text.length}`;
}

/**
 * The key of a resume's document as the editor reports it: the document normalized the way the editor normalizes it
 * (so a round trip through the editor gives the same key).
 */
export function resumeKey(resume: Resume): string {
  return hashText(JSON.stringify(normalizeDoc(resumeDoc(resume))));
}

/** The index where the undone suffix starts (the stack's length when nothing is undone). */
const redoStart = <T>(stack: HistoryEntry<T>[]): number => {
  const k = stack.findIndex((e) => e.undone);
  return k < 0 ? stack.length : k;
};

const withUndone = <T>(stack: HistoryEntry<T>[], index: number, undone: boolean): HistoryEntry<T>[] =>
  stack.map((e, j) => (j === index ? { ...e, undone } : e));

/**
 * The next stack and the sends for one event. Pure: the caller stores the stack and runs the sends in order.
 *   - apply:   a new edit. Drops the redo side, pushes the entry; its forward ops are sent.
 *   - undo:    an explicit Undo (the toast or the chat) of the newest applied entry `id`; its inverse is sent. Any other
 *              id, or one that is not the newest applied entry, does nothing.
 *   - edit:    the student changed the document (not an undo or redo): the redo side is dropped; nothing is sent.
 *   - history: the editor's undo or redo, identified by the document's key (see the module comment). Nothing matches:
 *              nothing changes (the student undid typing, say).
 */
export function reduceHistory<T>(
  stack: HistoryEntry<T>[],
  event: HistoryEvent<T>,
): { stack: HistoryEntry<T>[]; sends: HistorySend[] } {
  const applied = redoStart(stack);
  const none = { stack, sends: [] as HistorySend[] };
  switch (event.kind) {
    case "apply":
      return {
        stack: [
          ...stack.slice(0, applied),
          { id: event.id, before: event.before, after: event.after, undone: false, payload: event.payload },
        ],
        sends: [{ id: event.id, direction: "forward" }],
      };
    case "edit":
      return { stack: stack.slice(0, applied), sends: [] };
    case "undo": {
      const top = stack[applied - 1];
      if (!top || top.id !== event.id) return none;
      return { stack: withUndone(stack, applied - 1, true), sends: [{ id: top.id, direction: "undo" }] };
    }
    case "history": {
      const top = stack[applied - 1];
      if (top && top.before === event.doc) {
        return { stack: withUndone(stack, applied - 1, true), sends: [{ id: top.id, direction: "undo" }] };
      }
      const next = stack[applied];
      if (next && next.after === event.doc) {
        return { stack: withUndone(stack, applied, false), sends: [{ id: next.id, direction: "forward" }] };
      }
      return none;
    }
  }
}
