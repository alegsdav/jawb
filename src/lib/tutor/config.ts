/**
 * Every tunable number of the Resume Tutor v2, in one place (spec §1, §2). Nothing else in the tutor code
 * hard-codes these. Each has a TUTOR_* env override; a bad value (not a number, negative, out of range, or
 * a threshold pair in the wrong order) falls back to the default, never throws.
 *
 * Pure: no imports from the server, so client code can use the defaults. Server code should call
 * `tutorConfig()` (it reads process.env); the client can't see server env, so it gets the defaults.
 */

export type NudgeLevel = "on" | "low" | "off";

export type TutorConfig = {
  nudgeMinIntervalMs: { on: number; low: number };
  editIdleMs: number;
  materialMinChangedWords: number;
  materialAnyNumberChange: true;
  autolinkHighCosine: number;
  autolinkMediumCosine: number;
  retrievalTokenBudget: number;
  retrievalTopK: number;
  tutorLimits: { hour: number; day: number };
  prefLogging: boolean;
  checkinDays: number;
};

export const TUTOR_CONFIG_DEFAULTS: TutorConfig = {
  nudgeMinIntervalMs: { on: 10 * 60 * 1000, low: 24 * 60 * 60 * 1000 },
  editIdleMs: 10_000,
  materialMinChangedWords: 3,
  materialAnyNumberChange: true,
  autolinkHighCosine: 0.85,
  autolinkMediumCosine: 0.7,
  retrievalTokenBudget: 20_000,
  retrievalTopK: 40,
  tutorLimits: { hour: 60, day: 300 },
  prefLogging: false,
  checkinDays: 90,
};

const posInt = (raw: string | undefined, fallback: number): number => {
  const s = raw?.trim() ?? "";
  if (!/^\d+$/.test(s)) return fallback;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 1 ? n : fallback;
};

/** A whole number >= 0 (0 is meaningful for limits: it turns the feature off for that bucket). */
const nonNegInt = (raw: string | undefined, fallback: number): number => {
  const s = raw?.trim() ?? "";
  if (!/^\d+$/.test(s)) return fallback;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : fallback;
};

const unit = (raw: string | undefined, fallback: number): number => {
  const s = raw?.trim() ?? "";
  if (!/^(0|1)(\.\d+)?$|^\.\d+$/.test(s)) return fallback;
  const n = Number(s);
  return n >= 0 && n <= 1 ? n : fallback;
};

const flag = (raw: string | undefined, fallback: boolean): boolean => {
  const s = raw?.trim().toLowerCase() ?? "";
  if (s === "on" || s === "true" || s === "1") return true;
  if (s === "off" || s === "false" || s === "0") return false;
  return fallback;
};

export function tutorConfig(env: Record<string, string | undefined> = process.env): TutorConfig {
  const d = TUTOR_CONFIG_DEFAULTS;
  let high = unit(env.TUTOR_AUTOLINK_HIGH_COSINE, d.autolinkHighCosine);
  let medium = unit(env.TUTOR_AUTOLINK_MEDIUM_COSINE, d.autolinkMediumCosine);
  if (!(medium < high)) {
    high = d.autolinkHighCosine;
    medium = d.autolinkMediumCosine;
  }
  return {
    nudgeMinIntervalMs: {
      on: posInt(env.TUTOR_NUDGE_ON_INTERVAL_MS, d.nudgeMinIntervalMs.on),
      low: posInt(env.TUTOR_NUDGE_LOW_INTERVAL_MS, d.nudgeMinIntervalMs.low),
    },
    editIdleMs: posInt(env.TUTOR_EDIT_IDLE_MS, d.editIdleMs),
    materialMinChangedWords: posInt(env.TUTOR_MATERIAL_MIN_WORDS, d.materialMinChangedWords),
    materialAnyNumberChange: true,
    autolinkHighCosine: high,
    autolinkMediumCosine: medium,
    retrievalTokenBudget: posInt(env.TUTOR_RETRIEVAL_TOKEN_BUDGET, d.retrievalTokenBudget),
    retrievalTopK: posInt(env.TUTOR_RETRIEVAL_TOP_K, d.retrievalTopK),
    tutorLimits: {
      hour: nonNegInt(env.TUTOR_HOUR_LIMIT, d.tutorLimits.hour),
      day: nonNegInt(env.TUTOR_DAY_LIMIT, d.tutorLimits.day),
    },
    prefLogging: flag(env.TUTOR_PREF_LOGGING, d.prefLogging),
    checkinDays: posInt(env.TUTOR_CHECKIN_DAYS, d.checkinDays),
  };
}
