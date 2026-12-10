import { describe, expect, it } from "vitest";
import { bareSkill, validateAction, type ValidationContext } from "@/lib/tutor/actions";
import { FIXTURE_EXPERIENCES, FIXTURE_FACTS, FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { masterIdsOf } from "@/lib/tutor/masterIds";

function ctx(over: Partial<ValidationContext> = {}): ValidationContext {
  return {
    scope: "master",
    ownedFactIds: new Set(FIXTURE_FACTS.map((f) => f.id)),
    ownedExperienceIds: new Set(FIXTURE_EXPERIENCES.map((e) => e.id)),
    ...masterIdsOf(FIXTURE_MASTER),
    factsById: new Map(FIXTURE_FACTS.map((f) => [f.id, f])),
    requirementIds: new Set(),
    savedBullets: new Map(),
    docText: "",
    ...over,
  };
}

const save = (text: string) => ({ type: "save_skill" as const, text });

describe("save_skill: validation", () => {
  it("accepts a skill the student's own message names, and strips a resume prefix", () => {
    const r = validateAction(save("On your resume: Figma"), ctx({ userTexts: ["Add Figma to my skills"] }));
    expect(r).toEqual({ ok: true, action: { type: "save_skill", text: "Figma" } });
  });

  it("refuses a skill only a fact or the resume names, when the student did not say it", () => {
    const r = validateAction(
      save("Figma"),
      ctx({ userTexts: ["I made a poster last week"], factsById: new Map([[FIXTURE_FACTS[0].id, { ...FIXTURE_FACTS[0], text: "Built mockups in Figma" }]]), docText: "Figma" }),
    );
    expect(r).toEqual({ ok: false, reason: "a skill is saved only when the student's own message names it" });
  });

  it("refuses a comma or semicolon: one bare skill per call", () => {
    const r = validateAction(save("Figma, Sketch"), ctx({ userTexts: ["Figma and Sketch"] }));
    expect(r).toEqual({ ok: false, reason: "save_skill takes one bare skill name per call" });
  });

  it("accepts C++ when the student wrote it", () => {
    const r = validateAction(save("C++"), ctx({ userTexts: ["add C++ to skills"] }));
    expect(r).toEqual({ ok: true, action: { type: "save_skill", text: "C++" } });
  });

  it("refuses an empty name once the resume prefix is stripped", () => {
    const r = validateAction(save("On your resume:"), ctx({ userTexts: ["On your resume:"] }));
    expect(r).toEqual({ ok: false, reason: "a skill needs a name" });
  });

  it("refuses a skill only an earlier message named when this message asks for no edit", () => {
    const r = validateAction(save("Docker"), ctx({ userTexts: ["ok, what else?", "Do I need Docker for this job?"], editAsked: false }));
    expect(r).toEqual({ ok: false, reason: "a skill is saved only when the student's own message names it" });
  });

  it("accepts a skill an earlier message named when this message asks for the edit", () => {
    const r = validateAction(save("Docker"), ctx({ userTexts: ["add them to my skills", "Docker\nKubernetes"], editAsked: true }));
    expect(r).toEqual({ ok: true, action: { type: "save_skill", text: "Docker" } });
  });

  it("checks the length of the bare name, after a keyword-chip prefix is stripped", () => {
    const name = "Certified Kubernetes Application Developer";
    expect(validateAction(save(`Missing from your resume: ${name}`), ctx({ userTexts: [`add ${name}`] }))).toEqual({
      ok: true,
      action: { type: "save_skill", text: name },
    });
    const long = "x".repeat(61);
    expect(validateAction(save(long), ctx({ userTexts: [long] }))).toEqual({ ok: false, reason: "a skill name is at most 60 characters" });
  });

  it("checks the same way in a job's scope", () => {
    const r = validateAction(save("Linux"), ctx({ scope: "job", userTexts: ["I know Linux"] }));
    expect(r.ok).toBe(true);
  });
});

describe("bareSkill", () => {
  it("trims and strips the keyword-chip prefixes, case-insensitively", () => {
    expect(bareSkill("  Missing from your resume:  Docker ")).toBe("Docker");
    expect(bareSkill("on your resume: SQL")).toBe("SQL");
    expect(bareSkill("Python")).toBe("Python");
  });
});
