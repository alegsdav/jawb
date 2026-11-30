"use client";

import { useState } from "react";
import type { AskQuestion, ProposeEdit } from "@/lib/tutor/actions";
import { nudgeChipOutcome } from "@/lib/tutor/nudges";

/** What a nudge's question needs from its message: the nudge's own edit and what to do with it. */
export type NudgeQuestion = {
  /** The nudge's propose_edit, or null when the nudge has none (its "Apply it" then does nothing). */
  edit: ProposeEdit | null;
  /** Applies the edit to the document (the same path as the edit card's Apply). */
  apply(edit: ProposeEdit): { ok: true } | { ok: false; error: string };
  /** Called after a chip was used, so the question stops offering its chips. */
  onPicked(): void;
};

/**
 * A question from the tutor, with optional quick replies. A reply is sent as the student's own message. Once the student
 * has written anything after the question, its replies are muted and do nothing (`answered`). On a nudge (`nudge`), "Apply it"
 * applies the nudge's edit instead of sending a message; the other replies are sent as usual.
 */
export function QuestionCard({
  action,
  onReply,
  disabled,
  answered = false,
  nudge,
}: {
  action: AskQuestion;
  onReply(text: string): void;
  disabled: boolean;
  answered?: boolean;
  nudge?: NudgeQuestion;
}) {
  const [error, setError] = useState<string | null>(null);

  const pick = (chip: string) => {
    if (!nudge) {
      onReply(chip);
      return;
    }
    const outcome = nudgeChipOutcome(chip, nudge.edit);
    if (outcome.kind === "apply") {
      const result = nudge.apply(outcome.edit);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError(null);
      nudge.onPicked();
      return;
    }
    if (outcome.kind === "send") {
      onReply(outcome.text);
      nudge.onPicked();
    }
  };

  return (
    <div className="space-y-2.5">
      <p className="text-sm leading-relaxed text-fg">{action.question}</p>
      {action.chips && action.chips.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {action.chips.map((chip) => {
            const inert = answered || (nudge !== undefined && nudgeChipOutcome(chip, nudge.edit).kind === "none");
            return inert ? (
              <span
                key={chip}
                aria-disabled="true"
                className="min-h-9 cursor-default rounded-full border border-border px-3.5 py-2 text-sm text-muted"
              >
                {chip}
              </span>
            ) : (
              <button
                key={chip}
                type="button"
                disabled={disabled}
                onClick={() => pick(chip)}
                className="min-h-9 rounded-full border border-accent px-3.5 text-sm text-accent hover:bg-accent-soft disabled:opacity-50"
              >
                {chip}
              </button>
            );
          })}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
