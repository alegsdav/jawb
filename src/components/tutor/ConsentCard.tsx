"use client";

import { useState } from "react";
import type { MemoryPatch } from "@/lib/tutor/api-contract";
import type { TutorSettings } from "@/lib/tutor/types";
import { parseConsentState, type ConsentState } from "@/lib/tutor/consent";

export { consentToAsk, parseConsentState, type ConsentState } from "@/lib/tutor/consent";

export const CONSENT_QUESTION =
  "Help improve Jawb by sharing which suggestions you pick? Anonymized. Your facts and resume are never shared.";

export async function readConsentState(): Promise<ConsentState | null> {
  try {
    const res = await fetch("/api/tutor/memory", { cache: "no-store" });
    if (!res.ok) {
      console.warn("tutor consent check failed:", res.status);
      return null;
    }
    return parseConsentState(await res.json());
  } catch (e) {
    console.warn("tutor consent check failed:", e);
    return null;
  }
}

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

export function sendChoice(shown: string[], picked: number): void {
  try {
    void fetch("/api/tutor/choice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shown, picked, context: {} }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
  }
}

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
