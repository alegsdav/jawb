"use client";

import type { UndoEntry } from "@/lib/tutor/useTutor";

/** "Remembered 1 fact just now · Undo": the undo strip above the composer. Undoes the most recent change. */
export function UndoStack({ entries, onUndo }: { entries: UndoEntry[]; onUndo(entry: UndoEntry): void }) {
  if (entries.length === 0) return null;
  const latest = entries[entries.length - 1];
  const n = entries.length;
  const allSaved = entries.every((e) => e.kind === "saved");
  const what = allSaved ? "Remembered" : "Updated";
  const noun = n === 1 ? (allSaved ? "fact" : "change") : allSaved ? "facts" : "changes";
  return (
    <div role="status" className="flex items-center gap-2 px-3 pb-2 text-xs text-muted">
      <span className="min-w-0 flex-1">
        {what} {n} {noun} just now
      </span>
      <button type="button" onClick={() => onUndo(latest)} className="min-h-9 shrink-0 rounded px-2 font-medium text-accent hover:underline">
        Undo
      </button>
    </div>
  );
}
