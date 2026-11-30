"use client";

import { useState } from "react";
import type { ShowExamples } from "@/lib/tutor/actions";
import { examplesTarget, type Target } from "@/lib/tutor/targets";
import type { TutorSettings } from "@/lib/tutor/types";
import type { DocBridge } from "./contracts";
import { ConsentCard, readConsentState, sendChoice } from "./ConsentCard";

/** Shown when an example names no bullet or entry and nothing is selected (B3): a hint, not an error. */
export const PICK_TARGET_HINT = "Click the experience in your resume you want this for, then pick again.";

/**
 * Example bullets to show what "strong" looks like. They are not the student's facts: picking one puts it into the
 * document at once, and the other examples are dropped (never stored). Numbers the student has not
 * given become placeholders when applied (the bridge's number guard).
 *
 * The target is the example's own (for_bullet_id / for_entry_id), else the student's selection (`selection`, the pane's
 * held selection). With neither, the card asks the student to pick an experience instead of failing.
 */
export function ExamplesCard({ action, bridge, selection }: { action: ShowExamples; bridge: DocBridge; selection?: Target | null }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  /** Set once the student has picked and was never asked about sharing choices: the settings to keep on answer. */
  const [askSettings, setAskSettings] = useState<TutorSettings | null>(null);

  const pick = (index: number) => {
    const target = examplesTarget(action, selection ?? bridge.selection);
    if (!target) {
      setHint(true);
      return;
    }
    const result = bridge.applyEdit(
      { bullet_id: target.bullet_id, entry_id: target.entry_id, after: action.bullets[index], why: "Example", sources: [] },
      { source: "example" },
    );
    if (result.ok) {
      setError(null);
      setHint(false);
      setPicked(index);
      // Every pick is sent; the server decides whether it is kept (consent and the logging flag).
      sendChoice(action.bullets, index);
      void readConsentState().then((state) => {
        if (state && !state.asked && !state.granted) setAskSettings(state.settings);
      });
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
        <p className="mt-2 text-xs text-muted">Applied to your resume.</p>
      )}
      {askSettings && picked !== null ? <ConsentCard settings={askSettings} onAnswered={() => setAskSettings(null)} /> : null}
      {hint && picked === null ? (
        <p role="status" className="mt-2 text-xs text-muted">
          {PICK_TARGET_HINT}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
