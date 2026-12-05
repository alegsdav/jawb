import { describe, expect, it } from "vitest";
import { ACTION_TOOL_SCHEMAS, TutorActionSchema, validateAction, type TutorAction, type ValidationContext } from "@/lib/tutor/actions";
import {
  FIXTURE_ACTIONS, FIXTURE_EXPERIENCES, FIXTURE_FACTS, FIXTURE_MASTER, FIXTURE_MEMORY,
} from "@/lib/tutor/fixtures";
import { masterIdsOf } from "@/lib/tutor/masterIds";
import { resumeToPlainText } from "@/lib/resume";

const NOT_OWNED = "00000000-0000-4000-8000-0000000fffff";

function ctxFromFixtures(): ValidationContext {
  return {
    scope: "master",
    ownedFactIds: new Set(FIXTURE_FACTS.map((f) => f.id)),
    ownedExperienceIds: new Set(FIXTURE_EXPERIENCES.map((e) => e.id)),
    ...masterIdsOf(FIXTURE_MASTER),
    factsById: new Map(FIXTURE_FACTS.map((f) => [f.id, f])),
    requirementIds: new Set(),
    savedBulletIds: new Set(),
    docText: resumeToPlainText(FIXTURE_MASTER),
  };
}

const parse = (action: unknown) => TutorActionSchema.safeParse(action);

describe("TutorActionSchema", () => {
  it("accepts every action type in the fixture thread", () => {
    const types = new Set(FIXTURE_ACTIONS.map((a) => a.type));
    const original = ["save_fact", "update_fact", "link_fact", "create_experience", "propose_edit", "show_examples", "ask_question", "set_goal"];
    expect([...types].sort()).toEqual(original.sort());
    for (const action of FIXTURE_ACTIONS) expect(parse(action).success).toBe(true);
  });

  it("rejects an unknown type and a missing type", () => {
    expect(parse({ type: "delete_everything" }).success).toBe(false);
    expect(parse({ text: "no type here" }).success).toBe(false);
  });

  it("enforces the text limits on save_fact", () => {
    expect(parse({ type: "save_fact", text: "" }).success).toBe(false);
    expect(parse({ type: "save_fact", text: "x".repeat(301) }).success).toBe(false);
    expect(parse({ type: "save_fact", text: "x".repeat(300) }).success).toBe(true);
  });

  it("requires uuids for fact and experience ids", () => {
    expect(parse({ type: "update_fact", fact_id: "not-a-uuid", text: "Fine" }).success).toBe(false);
    expect(parse({ type: "link_fact", fact_id: FIXTURE_FACTS[0].id }).success).toBe(false);
    expect(parse({ type: "link_fact", fact_id: FIXTURE_FACTS[0].id, experience_id: FIXTURE_EXPERIENCES[0].id }).success).toBe(true);
  });

  it("checks the create_experience kind and title", () => {
    expect(parse({ type: "create_experience", kind: "hobby", title: "Chess" }).success).toBe(false);
    expect(parse({ type: "create_experience", kind: "other", title: "" }).success).toBe(false);
    expect(parse({ type: "create_experience", kind: "other", title: "Chess" }).success).toBe(true);
  });

  it("requires a citing source kind on propose_edit and a non-empty after and why", () => {
    const base = { type: "propose_edit", after: "Did a thing", why: "Clearer", sources: [] };
    expect(parse(base).success).toBe(true);
    expect(parse({ ...base, sources: [{ kind: "fact" }] }).success).toBe(false);
    expect(parse({ ...base, sources: [{ kind: "posting" }] }).success).toBe(true);
    expect(parse({ ...base, after: "" }).success).toBe(false);
    expect(parse({ ...base, why: "" }).success).toBe(false);
  });

  it("requires two to four example bullets", () => {
    const base = { type: "show_examples", topic: "Outcomes" };
    expect(parse({ ...base, bullets: ["one"] }).success).toBe(false);
    expect(parse({ ...base, bullets: ["one", "two"] }).success).toBe(true);
    expect(parse({ ...base, bullets: ["a", "b", "c", "d", "e"] }).success).toBe(false);
  });

  it("caps quick-reply chips at four", () => {
    expect(parse({ type: "ask_question", question: "Start where?", chips: ["a", "b", "c", "d", "e"] }).success).toBe(false);
    expect(parse({ type: "ask_question", question: "Start where?", chips: ["a", "b"] }).success).toBe(true);
    expect(parse({ type: "ask_question", question: "Start where?" }).success).toBe(true);
  });

  it("caps goals at ten", () => {
    expect(parse({ type: "set_goal", goals: Array.from({ length: 11 }, (_, i) => `goal ${i}`) }).success).toBe(false);
    expect(parse({ type: "set_goal", goals: [] }).success).toBe(true);
  });
});

describe("ACTION_TOOL_SCHEMAS", () => {
  it("has one input schema per action, without the type field", () => {
    for (const [name, schema] of Object.entries(ACTION_TOOL_SCHEMAS)) {
      expect(Object.keys(schema.shape)).not.toContain("type");
      expect(parse({ type: name, ...sampleFor(name) }).success).toBe(true);
    }
  });
});

describe("validateAction", () => {
  const ctx = ctxFromFixtures();
  const ok = (a: TutorAction) => expect(validateAction(a, ctx).ok).toBe(true);
  const rejected = (a: TutorAction) => {
    const result = validateAction(a, ctx);
    expect(result.ok).toBe(false);
    return result.ok ? "" : result.reason;
  };

  it("accepts every fixture action (their ids are the student's and on the master)", () => {
    for (const action of FIXTURE_ACTIONS) ok(action);
  });

  it("accepts actions that name no ids", () => {
    ok({ type: "create_experience", kind: "other", title: "Chess club" });
    ok({ type: "ask_question", question: "Anything else?" });
    ok({ type: "set_goal", goals: ["Backend internship"] });
  });

  it("rejects a fact id that is not the student's", () => {
    rejected({ type: "update_fact", fact_id: NOT_OWNED, text: "Changed" });
    rejected({ type: "link_fact", fact_id: NOT_OWNED, experience_id: FIXTURE_EXPERIENCES[0].id });
  });

  it("rejects an experience id that is not the student's", () => {
    rejected({ type: "save_fact", text: "Mentored a student", experience_id: NOT_OWNED });
    rejected({ type: "link_fact", fact_id: FIXTURE_FACTS[0].id, experience_id: NOT_OWNED });
  });

  it("rejects bullet and entry ids that are not on the current master", () => {
    rejected({
      type: "propose_edit", bullet_id: "nope0000", after: "Did a thing", why: "Clearer", sources: [],
    });
    rejected({
      type: "propose_edit", entry_id: "nope0000", after: "New bullet", why: "Clearer", sources: [],
    });
    rejected({ type: "show_examples", topic: "Outcomes", bullets: ["a", "b"], for_bullet_id: "nope0000" });
    rejected({ type: "show_examples", topic: "Outcomes", bullets: ["a", "b"], for_entry_id: "nope0000" });
  });

  it("rejects a cited fact that is not the student's, or that does not exist", () => {
    const cites = (fact_id: string): TutorAction => ({
      type: "propose_edit", bullet_id: "bulletl2", after: "Cut it", why: "Clearer",
      sources: [{ kind: "fact", fact_id }],
    });
    rejected(cites(NOT_OWNED));
    const withoutFact: ValidationContext = { ...ctx, factsById: new Map() };
    const result = validateAction(cites(FIXTURE_FACTS[1].id), withoutFact);
    expect(result.ok).toBe(false);
  });

  it("accepts a posting source with no fact ids", () => {
    ok({
      type: "propose_edit", bullet_id: "bulletl1", after: "Built a data-quality checker", why: "Matches the posting",
      sources: [{ kind: "posting" }],
    });
  });
});

describe("fixtures", () => {
  it("builds a memory with four or more experiences, one not on the resume, and about ten facts", () => {
    expect(FIXTURE_MEMORY.experiences.length).toBeGreaterThanOrEqual(4);
    expect(FIXTURE_MEMORY.experiences.some((e) => e.entry_id === null)).toBe(true);
    expect(FIXTURE_MEMORY.facts.length).toBeGreaterThanOrEqual(10);
  });
});

function sampleFor(name: string): Record<string, unknown> {
  const fact = FIXTURE_FACTS[0].id;
  const experience = FIXTURE_EXPERIENCES[0].id;
  const samples: Record<string, Record<string, unknown>> = {
    save_fact: { text: "Likes data work" },
    update_fact: { fact_id: fact, text: "Likes data work" },
    link_fact: { fact_id: fact, experience_id: experience },
    create_experience: { kind: "other", title: "Chess club" },
    propose_edit: { bullet_id: "bulletl2", after: "Cut it", why: "Clearer", sources: [{ kind: "fact", fact_id: fact }] },
    show_examples: { topic: "Outcomes", bullets: ["a", "b"] },
    ask_question: { question: "Where next?" },
    set_goal: { goals: ["Backend internship"] },
    add_entry: { section_id: "secexper", experience_id: experience, after_entry_id: "entlumen" },
    replace_entry: { entry_id: "entlumen", experience_id: experience },
    remove_entry: { entry_id: "entlumen" },
    move_entry: { entry_id: "entcampu", direction: "up" },
    add_bullet: { entry_id: "entlumen", text: "Wrote the nightly export" },
    remove_bullet: { bullet_id: "bulletl2" },
    reorder_bullets: { entry_id: "entlumen", bullet_ids: ["bulletl3", "bulletl1", "bulletl2"] },
    edit_entry: { entry_id: "entlumen", title: "Data Intern" },
    swap_bullet: { bullet_id: "bulletl2", text: "Cut the export to 2 minutes", fact_ids: [fact], why: "Stronger" },
    move_section: { section_id: "secexper", direction: "down" },
    add_skill: { text: "Python", fact_ids: [fact] },
    set_headline: { text: "Data intern", why: "Matches the role" },
    cut: { targets: [{ bullet_id: "bulletl2" }], why: "Page length" },
  };
  return samples[name];
}
