"use client";

import { useState } from "react";
import type { MemoryPatch } from "@/lib/tutor/api-contract";
import type { TutorSettings } from "@/lib/tutor/types";

/** The one-time question (spec v2 §1.7). Shown after the first pick, only if the student was never asked. */
export const CONSENT_QUESTION =
  "Help improve Jawb by sharing which suggestions you pick? Anonymized. Your facts and resume are never shared.";

export type ConsentState = { asked: boolean; granted: boolean; settings: TutorSettings };

/** Reads the consent flags from the student's memory. Null when it can't be read; the card then stays hidden. */
export async function readConsentState(): Promise<ConsentState | null> {
  try {
    const res = await fetch("/api/tutor/memory", { cache: "no-store" });
    if (!res.ok) return null;
    const memory = (await res.json()) as { profile?: { data_consent?: boolean; settings?: TutorSettings } };
    const settings = memory.profile?.settings ?? {};
    return {
      asked: settings.consent_asked === true,
      granted: memory.profile?.data_consent === true,
      settings,
    };
  } catch {
    return null;
  }
}

/** Saves the answer and marks the question as asked. Keeps the other settings as they were. */
async function saveConsent(granted: boolean, settings: TutorSettings): Promise<boolean> {
  const patch: MemoryPatch = { op: "profile", data_consent: granted, settings: { ...settings, consent_asked: true } };
  try {
    const res = await fetch("/api/tutor/memory", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Sends one pick to the server, which decides whether to keep it. Fire and forget: the client never waits for it and
 * shows nothing when it fails. Context is left empty; the server fills it from the student's own memory.
 */
export function sendChoice(shown: string[], picked: number): void {
  try {
    void fetch("/api/tutor/choice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shown, picked, context: {} }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Logging is best effort; the pick has already been applied.
  }
}

/** Inline card under the examples: [Yes] [No thanks]. Either answer is saved and the card then goes away. */
export function ConsentCard({ settings, onAnswered }: { settings: TutorSettings; onAnswered: () => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = async (granted: boolean) => {
    setSaving(true);
    setError(null);
    const ok = await saveConsent(granted, settings);
    setSaving(false);
    if (ok) onAnswered();
    else setError("Couldn't save that. Try again.");
  };

  return (
    <div role="group" aria-label="Sharing suggestion choices" className="mt-3 rounded-xl border border-border bg-surface-2 p-3">
      <p className="text-sm text-fg">{CONSENT_QUESTION}</p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={() => void answer(true)}
          disabled={saving}
          className="min-h-11 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          Yes
        </button>
        <button
          type="button"
          onClick={() => void answer(false)}
          disabled={saving}
          className="min-h-11 rounded-lg border border-border px-3 py-2 text-sm text-fg hover:bg-surface disabled:opacity-60"
        >
          No thanks
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
