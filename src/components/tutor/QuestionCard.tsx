"use client";

import { useState } from "react";
import type { AskQuestion, ProposeEdit } from "@/lib/tutor/actions";
import { nudgeChipOutcome } from "@/lib/tutor/nudges";
import { CHECKIN_ID_PREFIX, checkinChipOutcome, checkinSnoozeUntil } from "@/lib/tutor/checkin";
import { saveTutorSettings } from "@/lib/tutor/nudgeClient";
import { MEMORY_CHANGED_EVENT } from "@/lib/tutor/aboutMeTree";

export type NudgeQuestion = {
  edit: ProposeEdit | null;
  apply(edit: ProposeEdit): { ok: true } | { ok: false; error: string };
  onPicked(): void;
};

export function QuestionCard({
  action,
  actionId,
  onReply,
  disabled,
  answered = false,
  nudge,
}: {
  action: AskQuestion;
  actionId?: string;
  onReply(text: string): void;
  disabled: boolean;
  answered?: boolean;
  nudge?: NudgeQuestion;
}) {
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isCheckin = actionId?.startsWith(CHECKIN_ID_PREFIX) === true;

  const pickCheckin = async (chip: string) => {
    const outcome = checkinChipOutcome(chip);
    if (outcome.kind === "send") {
      onReply(outcome.text);
      return;
    }
    const snooze = outcome.kind === "snooze";
    setSaving(true);
    const ok = await saveTutorSettings(snooze ? { checkin_snoozed_until: checkinSnoozeUntil(new Date()) } : { checkin: "off" });
    setSaving(false);
    if (!ok) {
      setError("Couldn't save that. Try again.");
      return;
    }
    setError(null);
    window.dispatchEvent(new Event(MEMORY_CHANGED_EVENT));
    setSettled(snooze ? "Okay, I'll check in next month." : "Okay, no more check-ins.");
  };

  const pick = (chip: string) => {
    if (isCheckin) {
      void pickCheckin(chip);
      return;
    }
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
            const inert = answered || settled !== null || (nudge !== undefined && nudgeChipOutcome(chip, nudge.edit).kind === "none");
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
                disabled={disabled || saving}
                onClick={() => pick(chip)}
                className="min-h-9 rounded-full border border-accent px-3.5 text-sm text-accent hover:bg-accent-soft disabled:opacity-50"
              >
                {chip}
              </button>
            );
          })}
        </div>
      ) : null}
      {settled ? <p className="text-xs text-muted">{settled}</p> : null}
      {error ? (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
