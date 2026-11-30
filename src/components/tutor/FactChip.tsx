"use client";

import type { ReactNode } from "react";

/** A compact grey row in the thread: "Remembered: <fact>" with "Don't save" while its undo is still open. */
export function FactChip({
  kind,
  text,
  previous,
  undoable,
  undone,
  onUndo,
}: {
  /** "known": the student already had this fact, so nothing was saved and there is nothing to undo. */
  kind: "saved" | "updated" | "known";
  text: string;
  /** For "updated": the wording before the change. */
  previous?: string;
  /** The undo is still open (within its linger window). */
  undoable: boolean;
  undone: boolean;
  onUndo(): void;
}) {
  const row = "flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted";
  const undoButton = (label: string) => (
    <button
      type="button"
      onClick={onUndo}
      className="ml-auto min-h-9 shrink-0 rounded px-2 text-xs font-medium text-accent hover:underline"
    >
      {label}
    </button>
  );

  if (kind === "known") {
    return (
      <div className={row}>
        <span className="min-w-0 flex-1 break-words">
          <span className="font-medium text-fg">Already knew:</span> {text}
        </span>
      </div>
    );
  }

  if (kind === "saved") {
    if (undone) {
      return (
        <div className={row}>
          <span className="min-w-0 flex-1 break-words">
            <span className="text-muted">Not saved:</span> <span className="line-through">{text}</span>
          </span>
        </div>
      );
    }
    return (
      <div className={row}>
        <span className="min-w-0 flex-1 break-words">
          <span className="font-medium text-fg">Remembered:</span> {text}
        </span>
        {undoable && undoButton("Don't save")}
      </div>
    );
  }

  // Updated: "Updated: 4 → 6", undone back to the earlier wording.
  if (undone) {
    return (
      <div className={row}>
        <span className="min-w-0 flex-1 break-words">
          <span className="font-medium text-fg">Change undone:</span> {previous ?? text}
        </span>
      </div>
    );
  }
  return (
    <div className={row}>
      <span className="min-w-0 flex-1 break-words">
        <span className="font-medium text-fg">Updated:</span> {previous ? <s>{previous}</s> : null}
        {previous ? " → " : ""}
        {text}
      </span>
      {undoable && undoButton("Undo")}
    </div>
  );
}

/** A plain grey note for actions with no card of their own (a new experience, a saved goal). */
export function ActionNote({ children }: { children: ReactNode }) {
  return <div className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">{children}</div>;
}
