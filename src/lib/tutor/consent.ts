import type { TutorSettings } from "./types";

export type ConsentState = { asked: boolean; granted: boolean; settings: TutorSettings };

export function parseConsentState(memory: unknown): ConsentState | null {
  if (!memory || typeof memory !== "object") return null;
  const profile = (memory as { profile?: unknown }).profile;
  if (!profile || typeof profile !== "object") return null;
  const p = profile as { data_consent?: unknown; settings?: unknown };
  const settings: TutorSettings = p.settings && typeof p.settings === "object" && !Array.isArray(p.settings) ? (p.settings as TutorSettings) : {};
  return {
    asked: settings.consent_asked === true,
    granted: p.data_consent === true,
    settings,
  };
}

/**
 * The settings to keep when the consent card should be asked (never asked, and not granted), or null when it should not
 * be shown. The card is shown after the student's first pick, so this is called with the state read at that pick.
 */
export function consentToAsk(state: ConsentState | null): TutorSettings | null {
  if (!state || state.asked || state.granted) return null;
  return state.settings;
}
