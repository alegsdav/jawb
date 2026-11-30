/**
 * The undo history of the tutor's structural edits (libraryHistory): the editor's Ctrl+Z / Ctrl+Shift+Z move the About Me
 * library with the document, the toast's and the chat's Undo go through the same bookkeeping, and nothing is sent twice.
 */
import { describe, expect, it } from "vitest";
import { hashText, reduceHistory, resumeKey, type HistoryEntry, type HistoryEvent } from "@/lib/tutor/libraryHistory";
import { paragraph } from "@/lib/doc/model";
import { withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";

/** Runs events through the reducer, keeping the stack and collecting the sends, as the page does. */
function run<T>(events: HistoryEvent<T>[], start: HistoryEntry<T>[] = []) {
  let stack = start;
  const sends: { id: number; direction: string }[][] = [];
  for (const e of events) {
    const r = reduceHistory(stack, e);
    stack = r.stack;
    sends.push(r.sends);
  }
  return { stack, sends };
}

const apply = (id: number, before: string, after: string): HistoryEvent<null> => ({ kind: "apply", id, before, after, payload: null });
const editorHistory = (doc: string): HistoryEvent<null> => ({ kind: "history", doc });
const toastUndo = (id: number): HistoryEvent<null> => ({ kind: "undo", id });

describe("reduceHistory", () => {
  it("an apply pushes the entry and sends its forward ops", () => {
    const { stack, sends } = run([apply(1, "D0", "D1")]);
    expect(stack.map((e) => [e.id, e.before, e.after, e.undone])).toEqual([[1, "D0", "D1", false]]);
    expect(sends).toEqual([[{ id: 1, direction: "forward" }]]);
  });

  it("the editor's undo (the document is back to before) sends the inverse once and marks the entry undone", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), editorHistory("D0")]);
    expect(sends[1]).toEqual([{ id: 1, direction: "undo" }]);
    expect(stack[0].undone).toBe(true);
  });

  it("the editor's redo (the document is back to after) re-sends the forward ops once and marks the entry applied", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), editorHistory("D0"), editorHistory("D1")]);
    expect(sends[2]).toEqual([{ id: 1, direction: "forward" }]);
    expect(stack[0].undone).toBe(false);
  });

  it("undo twice: the newer edit is undone first, then the older one; redo twice goes back up in order", () => {
    const events: HistoryEvent<null>[] = [
      apply(1, "D0", "D1"), apply(2, "D1", "D2"),
      editorHistory("D1"), editorHistory("D0"),
      editorHistory("D1"), editorHistory("D2"),
    ];
    const { sends } = run(events);
    expect(sends.slice(2).map((s) => s[0]?.direction ?? null)).toEqual(["undo", "undo", "forward", "forward"]);
    expect(sends.slice(2).map((s) => s[0]?.id)).toEqual([2, 1, 1, 2]);
  });

  it("a second undo of the same state sends nothing: the entry is already undone", () => {
    const { sends } = run([apply(1, "D0", "D1"), editorHistory("D0"), editorHistory("D0")]);
    expect(sends[2]).toEqual([]);
  });

  it("a document that matches neither the newest applied before nor the redo after changes nothing (undo of typing)", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), editorHistory("Dx")]);
    expect(sends[1]).toEqual([]);
    expect(stack[0].undone).toBe(false);
  });

  it("an unrelated edit clears the redo side: the undone entry can no longer be redone", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), editorHistory("D0"), { kind: "edit" }, editorHistory("D1")]);
    expect(stack).toEqual([]);
    expect(sends[3]).toEqual([]);
  });

  it("an unrelated edit after an applied entry keeps the entry (it can still be undone)", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), { kind: "edit" }, editorHistory("D0")]);
    expect(stack[0].undone).toBe(true);
    expect(sends[2]).toEqual([{ id: 1, direction: "undo" }]);
  });

  it("a new apply drops the redo side", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), editorHistory("D0"), apply(2, "D0", "D2"), editorHistory("D1")]);
    expect(stack.map((e) => e.id)).toEqual([2]);
    expect(sends[3]).toEqual([]);
  });

  it("toast Undo, then Ctrl+Shift+Z redoes it: the entry is undone once and its forward ops are sent once", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), toastUndo(1), editorHistory("D1")]);
    expect(sends[1]).toEqual([{ id: 1, direction: "undo" }]);
    expect(sends[2]).toEqual([{ id: 1, direction: "forward" }]);
    expect(stack[0].undone).toBe(false);
  });

  it("toast Undo twice sends the inverse once", () => {
    const { sends } = run([apply(1, "D0", "D1"), toastUndo(1), toastUndo(1)]);
    expect(sends[2]).toEqual([]);
  });

  it("a toast Undo of an entry that is not the newest applied one does nothing", () => {
    const { stack, sends } = run([apply(1, "D0", "D1"), apply(2, "D1", "D2"), toastUndo(1)]);
    expect(sends[2]).toEqual([]);
    expect(stack.map((e) => e.undone)).toEqual([false, false]);
  });

  it("after the editor undoes the toast's edit, the Ctrl+Z of that step (a redo of the edit) is matched by its after", () => {
    // The toast's Undo puts the previous document back as an external step; the editor's Ctrl+Z then reverts that step,
    // which is the document after the edit: the entry is redone.
    const { stack, sends } = run([apply(1, "D0", "D1"), toastUndo(1), editorHistory("D1")]);
    expect(sends[2]).toEqual([{ id: 1, direction: "forward" }]);
    expect(stack[0].undone).toBe(false);
  });

  it("with an empty stack, nothing is sent", () => {
    expect(run([editorHistory("D0"), { kind: "edit" }]).sends).toEqual([[], []]);
  });
});

describe("resumeKey", () => {
  const doc = (text: string): Resume => withDoc({ header: { name: "", contact: "" }, sections: [] }, {
    type: "doc",
    content: [paragraph(text, { attrs: { id: "p1" } })],
  });

  it("the same document gives the same key, and a changed one a different key", () => {
    expect(resumeKey(doc("Built things"))).toBe(resumeKey(doc("Built things")));
    expect(resumeKey(doc("Built things"))).not.toBe(resumeKey(doc("Built other things")));
  });

  it("hashText is stable and sensitive to length", () => {
    expect(hashText("abc")).toBe(hashText("abc"));
    expect(hashText("abc")).not.toBe(hashText("abcd"));
  });
});
