import { describe, expect, it } from "vitest";
import { fullValidate, guardEditNumbers, type GuardContext } from "@/lib/tutor/guard";
import { FIXTURE_FACTS, FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { bulletTextMap } from "@/lib/resume";
import { masterIdsOf } from "@/lib/tutor/masterIds";

const uid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const F1 = uid(0x7001);

function ctx(): GuardContext {
  const facts = [{ ...FIXTURE_FACTS[0], id: F1, text: "Cut CI build time by 40%" }];
  return {
    scope: "master",
    ownedFactIds: new Set([F1]),
    ownedExperienceIds: new Set(),
    ...masterIdsOf(FIXTURE_MASTER),
    factsById: new Map(facts.map((f) => [f.id, f])),
    requirementIds: new Set(),
    savedBullets: new Map(),
    docText: "",
    bulletTexts: bulletTextMap(FIXTURE_MASTER),
  };
}

describe("guardEditNumbers", () => {
  it("turns an unbacked count into a labelled benchmark placeholder, keeping the model's number as the hint", () => {
    expect(guardEditNumbers("Served 1,000+ users on launch day", [])).toEqual({
      text: "Served [# users — strong: 1,000+] on launch day",
      placeholders: ["[# users — strong: 1,000+]"],
    });
  });

  it("keeps a number that a cited fact states, with the same unit", () => {
    expect(guardEditNumbers("Cut build time by 40%", ["Cut build time by 40%"]).text).toBe("Cut build time by 40%");
    expect(guardEditNumbers("Cut build time by 40%", ["Cut build time by 30%"]).text).toBe("Cut build time by [#% — strong: 40%]");
  });

  it("treats 2,000 and 2000 as the same number", () => {
    expect(guardEditNumbers("Reached 2,000 members", ["Reached 2000 members"]).text).toBe("Reached 2,000 members");
  });

  it("with no sources, every number is a placeholder", () => {
    const g = guardEditNumbers("Grew sign-ups 3x across 5 campuses", []);
    expect(g.placeholders).toHaveLength(2);
    expect(g.text).toBe("Grew sign-ups [#x — strong: 3x] across [# campuses — strong: 5]");
  });

  it("a year is a number like any other, and a bracketed slot is left alone", () => {
    expect(guardEditNumbers("Built tooling in 2025 for [N users]", [])).toEqual({
      text: "Built tooling in [# — strong: 2025] for [N users]",
      placeholders: ["[# — strong: 2025]"],
    });
  });

  it("number words are not numbers: they are never placeholdered", () => {
    expect(guardEditNumbers("Doubled sign-ups", []).text).toBe("Doubled sign-ups");
    expect(guardEditNumbers("Led five teams", []).text).toBe("Led five teams");
  });
});

describe("fullValidate", () => {
  it("drops a model-supplied message_id and any other unknown field", () => {
    const v = fullValidate({ toolName: "save_fact", input: { text: "Mentors 4 students", message_id: uid(1), extra: true } }, ctx());
    expect(v).toEqual({ ok: true, action: { type: "save_fact", text: "Mentors 4 students" } });
  });

  it("rejects a tool name that is not an action", () => {
    expect(fullValidate({ toolName: "delete_everything", input: {} }, ctx()).ok).toBe(false);
  });

  it("replaces the model's before with the master's text for a bullet rewrite", () => {
    const v = fullValidate(
      { toolName: "propose_edit", input: { bullet_id: "bulletl2", before: "made up text", after: "Sped up ETL", why: "Clearer", sources: [] } },
      ctx(),
    );
    expect(v.ok && v.action.type === "propose_edit" && v.action.before).toBe("Sped up the nightly ETL job by rewriting a pandas join");
  });

  it("rejects a cited fact that is not the student's", () => {
    const v = fullValidate(
      { toolName: "propose_edit", input: { bullet_id: "bulletl2", after: "Sped up ETL", why: "x", sources: [{ kind: "fact", fact_id: uid(0x7999) }] } },
      ctx(),
    );
    expect(v.ok).toBe(false);
  });

  it("cleans ask_question chips and set_goal goals (trim, drop blanks, dedupe, cap)", () => {
    const q = fullValidate({ toolName: "ask_question", input: { question: "Which?", chips: [" Data ", "Data", "", "Backend"] } }, ctx());
    expect(q.ok && q.action).toEqual({ type: "ask_question", question: "Which?", chips: ["Data", "Backend"] });
    const g = fullValidate({ toolName: "set_goal", input: { goals: ["Data analyst", "Data analyst", "  "] } }, ctx());
    expect(g.ok && g.action).toEqual({ type: "set_goal", goals: ["Data analyst"] });
    const none = fullValidate({ toolName: "ask_question", input: { question: "Which?", chips: [" "] } }, ctx());
    expect(none.ok && none.action).toEqual({ type: "ask_question", question: "Which?", chips: undefined });
  });

  it("rejects a rewrite that grows past the length limit once placeholders are added", () => {
    const long = Array.from({ length: 30 }, (_, i) => `${i + 11}`).join(" ");
    const v = fullValidate({ toolName: "propose_edit", input: { entry_id: "entlumen", after: long, why: "x", sources: [] } }, ctx());
    expect(v.ok).toBe(false);
  });

  it("keeps a number the student just typed in a rewrite they asked for, and placeholders it otherwise", () => {
    const edit = { toolName: "propose_edit", input: { bullet_id: "bulletl2", after: "Cut load time by 40%", why: "Asked", sources: [] } };
    const kept = fullValidate(edit, { ...ctx(), userTexts: ["make it say I cut load time by 40%"] });
    expect(kept.ok && kept.action.type === "propose_edit" && kept.action.after).toBe("Cut load time by 40%");
    const placeholdered = fullValidate(edit, ctx());
    expect(placeholdered.ok && placeholdered.action.type === "propose_edit" && placeholdered.action.after).toBe("Cut load time by [#% — strong: 40%]");
  });
});
