"use client";

import { useState } from "react";
import type { ShowExamples } from "@/lib/tutor/actions";
import type { DocBridge } from "./contracts";

/**
 * Example bullets to show what "strong" looks like. They are not the student's facts: picking one puts it into the
 * document as a pending suggestion, and the other examples are dropped (never stored). Numbers the student has not
 * given become placeholders when applied (the bridge's number guard).
 */
export function ExamplesCard({ action, bridge }: { action: ShowExamples; bridge: DocBridge }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = (index: number) => {
    const result = bridge.applyEdit(
      { bullet_id: action.for_bullet_id, entry_id: action.for_entry_id, after: action.bullets[index], why: "Example", sources: [] },
      { source: "example" },
    );
    if (result.ok) {
      setError(null);
      setPicked(index);
    } else {
      setError(result.error);
    }
  };

  const shown = picked === null ? action.bullets.map((text, index) => ({ text, index })) : [{ text: action.bullets[picked], index: picked }];

  return (
    <div className="rounded-xl border border-dashed border-accent/60 bg-surface p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Examples — not your facts yet</p>
      <p className="mt-1 text-sm text-fg">{action.topic}</p>
      <ul className="mt-2 space-y-1.5">
        {shown.map(({ text, index }) => (
          <li key={index}>
            <button
              type="button"
              onClick={() => pick(index)}
              disabled={picked !== null}
              aria-pressed={picked === index}
              className={`w-full rounded-lg border px-3 py-2.5 text-left text-sm leading-snug transition-colors ${
                picked === index
                  ? "border-accent bg-accent-soft text-fg"
                  : "border-border text-fg hover:border-accent/60 hover:bg-surface-2 disabled:hover:border-border disabled:hover:bg-transparent"
              }`}
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
      {picked === null ? (
        <p className="mt-2 text-xs text-muted">Pick one to try it on your resume. Numbers you haven&apos;t told me become placeholders.</p>
      ) : (
        <p className="mt-2 text-xs text-muted">Added to your resume as a suggestion — accept or reject it there.</p>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
