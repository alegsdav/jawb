import { describe, expect, it } from "vitest";
import { TUTOR_CONFIG_DEFAULTS, tutorConfig } from "@/lib/tutor/config";

describe("tutorConfig defaults", () => {
  it("matches the spec's numbers when no env is set", () => {
    expect(tutorConfig({})).toEqual({
      nudgeMinIntervalMs: { on: 600_000, low: 86_400_000 },
      editIdleMs: 10_000,
      materialMinChangedWords: 3,
      materialAnyNumberChange: true,
      autolinkHighCosine: 0.85,
      autolinkMediumCosine: 0.7,
      retrievalTokenBudget: 20_000,
      retrievalTopK: 40,
      tutorLimits: { hour: 60, day: 300 },
      prefLogging: false,
    });
    expect(tutorConfig({})).toEqual(TUTOR_CONFIG_DEFAULTS);
  });
});

describe("tutorConfig env overrides", () => {
  it("reads every TUTOR_* override", () => {
    const c = tutorConfig({
      TUTOR_NUDGE_ON_INTERVAL_MS: "120000",
      TUTOR_NUDGE_LOW_INTERVAL_MS: "3600000",
      TUTOR_EDIT_IDLE_MS: "2500",
      TUTOR_MATERIAL_MIN_WORDS: "5",
      TUTOR_AUTOLINK_HIGH_COSINE: "0.9",
      TUTOR_AUTOLINK_MEDIUM_COSINE: "0.75",
      TUTOR_RETRIEVAL_TOKEN_BUDGET: "8000",
      TUTOR_RETRIEVAL_TOP_K: "12",
      TUTOR_HOUR_LIMIT: "30",
      TUTOR_DAY_LIMIT: "100",
      TUTOR_PREF_LOGGING: "on",
    });
    expect(c).toMatchObject({
      nudgeMinIntervalMs: { on: 120_000, low: 3_600_000 },
      editIdleMs: 2500,
      materialMinChangedWords: 5,
      autolinkHighCosine: 0.9,
      autolinkMediumCosine: 0.75,
      retrievalTokenBudget: 8000,
      retrievalTopK: 12,
      tutorLimits: { hour: 30, day: 100 },
      prefLogging: true,
    });
  });

  it("bad values fall back to the default, one by one", () => {
    const d = TUTOR_CONFIG_DEFAULTS;
    const c = tutorConfig({
      TUTOR_NUDGE_ON_INTERVAL_MS: "soon",
      TUTOR_NUDGE_LOW_INTERVAL_MS: "-5",
      TUTOR_EDIT_IDLE_MS: "1e4",
      TUTOR_MATERIAL_MIN_WORDS: "0",
      TUTOR_RETRIEVAL_TOKEN_BUDGET: "",
      TUTOR_RETRIEVAL_TOP_K: "2.5",
      TUTOR_HOUR_LIMIT: "-1",
      TUTOR_DAY_LIMIT: "lots",
      TUTOR_PREF_LOGGING: "maybe",
    });
    expect(c.nudgeMinIntervalMs).toEqual(d.nudgeMinIntervalMs);
    expect(c.editIdleMs).toBe(d.editIdleMs);
    expect(c.materialMinChangedWords).toBe(d.materialMinChangedWords);
    expect(c.retrievalTokenBudget).toBe(d.retrievalTokenBudget);
    expect(c.retrievalTopK).toBe(d.retrievalTopK);
    expect(c.tutorLimits).toEqual(d.tutorLimits);
    expect(c.prefLogging).toBe(false);
  });

  it("cosine thresholds must be within [0, 1] and keep medium below high, else both default", () => {
    const d = TUTOR_CONFIG_DEFAULTS;
    expect(tutorConfig({ TUTOR_AUTOLINK_HIGH_COSINE: "1.5" })).toMatchObject({
      autolinkHighCosine: d.autolinkHighCosine,
      autolinkMediumCosine: d.autolinkMediumCosine,
    });
    // A valid high alone, but at or below the default medium: the pair is rejected together.
    expect(tutorConfig({ TUTOR_AUTOLINK_HIGH_COSINE: "0.6" })).toMatchObject({
      autolinkHighCosine: d.autolinkHighCosine,
      autolinkMediumCosine: d.autolinkMediumCosine,
    });
    expect(tutorConfig({ TUTOR_AUTOLINK_HIGH_COSINE: "0.9", TUTOR_AUTOLINK_MEDIUM_COSINE: "0.9" })).toMatchObject({
      autolinkHighCosine: d.autolinkHighCosine,
      autolinkMediumCosine: d.autolinkMediumCosine,
    });
    expect(tutorConfig({ TUTOR_AUTOLINK_MEDIUM_COSINE: "nan" }).autolinkMediumCosine).toBe(d.autolinkMediumCosine);
  });

  it("zero is a valid tutor limit (turns that bucket off) but not a valid idle time", () => {
    const c = tutorConfig({ TUTOR_HOUR_LIMIT: "0", TUTOR_DAY_LIMIT: "0", TUTOR_EDIT_IDLE_MS: "0" });
    expect(c.tutorLimits).toEqual({ hour: 0, day: 0 });
    expect(c.editIdleMs).toBe(TUTOR_CONFIG_DEFAULTS.editIdleMs);
  });

  it("trims whitespace and reads the flag in several spellings", () => {
    expect(tutorConfig({ TUTOR_EDIT_IDLE_MS: " 4000 " }).editIdleMs).toBe(4000);
    expect(tutorConfig({ TUTOR_PREF_LOGGING: "ON" }).prefLogging).toBe(true);
    expect(tutorConfig({ TUTOR_PREF_LOGGING: "true" }).prefLogging).toBe(true);
    expect(tutorConfig({ TUTOR_PREF_LOGGING: "off" }).prefLogging).toBe(false);
    expect(tutorConfig({ TUTOR_PREF_LOGGING: "0" }).prefLogging).toBe(false);
  });

  it("the number-change rule is fixed, not configurable", () => {
    expect(tutorConfig({ TUTOR_MATERIAL_ANY_NUMBER_CHANGE: "off" }).materialAnyNumberChange).toBe(true);
  });

  it("defaults the process env when no env is passed", () => {
    expect(typeof tutorConfig().editIdleMs).toBe("number");
  });
});
