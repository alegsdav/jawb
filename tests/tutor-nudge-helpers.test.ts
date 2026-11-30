import { describe, expect, it } from "vitest";
import type { ProposeEdit } from "@/lib/tutor/actions";
import {
  NUDGE_APPLY_CHIP,
  NUDGE_ID_PREFIX,
  findProposeEdit,
  isNudgeParts,
  nextFewerNudges,
  nudgeChipOutcome,
  nudgeLevelOf,
  withNudgeLevel,
} from "@/lib/tutor/nudges";
import { NUDGE_CHIPS } from "@/lib/tutor/react";
import { consentToAsk, parseConsentState } from "@/lib/tutor/consent";

const edit: ProposeEdit = {
  bullet_id: "bulletl1",
  after: "Cut ingest errors by 30% with a Python data-quality checker",
  why: "Leads with the result.",
  sources: [],
} as ProposeEdit;

const editPart = (id: string, action: unknown) => ({ type: "data-action", data: { id, action } });

describe("nudge chips", () => {
  it("the nudge's Apply chip applies the nudge's own edit (not a chat message)", () => {
    expect(nudgeChipOutcome("Apply it", edit)).toEqual({ kind: "apply", edit });
  });

  it("a nudge with no edit has nothing for Apply to do", () => {
    expect(nudgeChipOutcome("Apply it", null)).toEqual({ kind: "none" });
  });

  it("Show me examples is sent as the student's message, edit or not", () => {
    expect(nudgeChipOutcome("Show me examples", edit)).toEqual({ kind: "send", text: "Show me examples" });
    expect(nudgeChipOutcome("Show me examples", null)).toEqual({ kind: "send", text: "Show me examples" });
  });

  it("the server's nudge chips are the ones the client maps (Apply it is the apply chip)", () => {
    expect(NUDGE_CHIPS).toContain(NUDGE_APPLY_CHIP);
    expect(NUDGE_CHIPS).toEqual([NUDGE_APPLY_CHIP, "Show me examples"]);
  });

  it("findProposeEdit returns the propose_edit among a message's actions, and null without one", () => {
    const nudgeId = `${NUDGE_ID_PREFIX}1`;
    expect(findProposeEdit([{ type: "text" }, editPart(nudgeId, { type: "propose_edit", ...edit }), editPart(`${nudgeId}b`, { type: "ask_question", question: "Want this version?", chips: ["Apply it"] })])).toMatchObject({
      type: "propose_edit",
      bullet_id: "bulletl1",
    });
    expect(findProposeEdit([editPart(nudgeId, { type: "show_examples", topic: "x", bullets: ["a", "b"] })])).toBeNull();
    expect(findProposeEdit([{ type: "text" }])).toBeNull();
  });

  it("isNudgeParts recognises a message by its nudge action id", () => {
    expect(isNudgeParts([editPart(`${NUDGE_ID_PREFIX}abc`, { type: "propose_edit" })])).toBe(true);
    expect(isNudgeParts([editPart("save-1", { type: "save_fact" })])).toBe(false);
  });
});

describe("nudge level", () => {
  const memory = (settings: object) => ({ profile: { settings } });

  it("reads the stored level from the loaded memory", () => {
    expect(nudgeLevelOf(memory({ nudges: "low" }))).toBe("low");
    expect(nudgeLevelOf(memory({ nudges: "off" }))).toBe("off");
    expect(nudgeLevelOf(memory({ nudges: "on" }))).toBe("on");
  });

  it("defaults to on when unset or not a level, and is null before the memory loads", () => {
    expect(nudgeLevelOf(memory({}))).toBe("on");
    expect(nudgeLevelOf(memory({ nudges: "loud" }))).toBe("on");
    expect(nudgeLevelOf(null)).toBeNull();
    expect(nudgeLevelOf(undefined)).toBeNull();
  });

  it("Fewer nudges steps on, low, off (off stays off)", () => {
    expect(nextFewerNudges("on")).toBe("low");
    expect(nextFewerNudges("low")).toBe("off");
    expect(nextFewerNudges("off")).toBe("off");
  });

  it("withNudgeLevel sets only the level and keeps the other settings and memory", () => {
    const before = { profile: { summary: "s", settings: { brutal: true, nudges: "on" as const } }, facts: [1] };
    const after = withNudgeLevel(before, "low");
    expect(after.profile.settings).toEqual({ brutal: true, nudges: "low" });
    expect(after.profile.summary).toBe("s");
    expect(after.facts).toBe(before.facts);
    expect(before.profile.settings.nudges).toBe("on");
  });
});

describe("consent card", () => {
  const memoryBody = (settings: object, data_consent: boolean) => ({
    profile: { summary: "", settings, data_consent },
    experiences: [],
    facts: [],
    saved_bullets: [],
  });

  it("parses the GET /api/tutor/memory shape (profile.settings and profile.data_consent)", () => {
    expect(parseConsentState(memoryBody({ nudges: "low" }, false))).toEqual({
      asked: false,
      granted: false,
      settings: { nudges: "low" },
    });
    expect(parseConsentState(memoryBody({ consent_asked: true }, true))).toMatchObject({ asked: true, granted: true });
  });

  it("a profile without settings reads as never asked; a body without a profile reads as unknown", () => {
    expect(parseConsentState({ profile: { data_consent: false } })).toEqual({ asked: false, granted: false, settings: {} });
    expect(parseConsentState({ experiences: [] })).toBeNull();
    expect(parseConsentState(null)).toBeNull();
    expect(parseConsentState("nope")).toBeNull();
  });

  it("asks only when the student was never asked and has not granted consent", () => {
    const ask = parseConsentState(memoryBody({ nudges: "on" }, false));
    expect(consentToAsk(ask)).toEqual({ nudges: "on" });
    expect(consentToAsk(parseConsentState(memoryBody({ consent_asked: true }, false)))).toBeNull();
    expect(consentToAsk(parseConsentState(memoryBody({}, true)))).toBeNull();
    expect(consentToAsk(null)).toBeNull();
  });
});
