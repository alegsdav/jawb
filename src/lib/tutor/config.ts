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
  /** Minimum time between two nudges, per nudge level. `off` sends none, so it has no interval. */
  nudgeMinIntervalMs: { on: number; low: number };
  /** How long an entry must sit idle after an edit before the tutor re-checks its changed bullets. */
  editIdleMs: number;
  /** A bullet edit is material when at least this many words changed (typos don't count). */
  materialMinChangedWords: number;
  /** Any added, removed or changed number is material, whatever the word count. Fixed, not configurable. */
  materialAnyNumberChange: true;
  /** Cosine similarity at or above which a new fact is linked to an experience silently. */
  autolinkHighCosine: number;
  /** At or above this (and below high) the tutor asks which experience a fact belongs to. Below it: unlinked. */
  autolinkMediumCosine: number;
  /** Token budget for the memory block; above it, retrieval replaces "everything" (spec §1.5). */
  retrievalTokenBudget: number;
  /** How many of the most similar facts retrieval keeps. */
  retrievalTopK: number;
  /** Tutor messages per rolling hour and per rolling 24 hours (per-user overrides live in ai_quotas). */
  tutorLimits: { hour: number; day: number };
  /** Logging of suggestion choices. Off unless TUTOR_PREF_LOGGING is on (spec §1.7). */
  prefLogging: boolean;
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
};

/** A whole number >= 1, from a plain decimal string. Anything else is `fallback`. */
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

/** A decimal in [0, 1] (cosine thresholds). */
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

/**
 * The tutor's configuration from the environment (TUTOR_* overrides). Pure: pass an env object in tests.
 * The two cosine thresholds must keep medium < high; if an override breaks that, both return to their defaults.
 */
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
  };
}
