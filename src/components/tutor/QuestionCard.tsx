"use client";

import type { AskQuestion } from "@/lib/tutor/actions";

/** A question from the tutor, with optional quick replies. A reply is sent as the student's own message. */
export function QuestionCard({ action, onReply, disabled }: { action: AskQuestion; onReply(text: string): void; disabled: boolean }) {
  return (
    <div className="space-y-2.5">
      <p className="text-sm leading-relaxed text-fg">{action.question}</p>
      {action.chips && action.chips.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {action.chips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={disabled}
              onClick={() => onReply(chip)}
              className="min-h-9 rounded-full border border-accent px-3.5 text-sm text-accent hover:bg-accent-soft disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
