import { describe, expect, it } from "vitest";
import {
  ACTION_TOOL_SCHEMAS, JOB_ONLY_ACTIONS, TutorActionSchema, toolNamesFor, validateAction,
  type TutorAction, type ValidationContext,
} from "@/lib/tutor/actions";
import { applyDocOp, type DocOpContext } from "@/lib/tutor/docOps";
import { FIXTURE_EXPERIENCES, FIXTURE_FACTS, FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { masterIdsOf } from "@/lib/tutor/masterIds";
import { resumeDoc, resumeToPlainText, withDoc } from "@/lib/resume";
import type { DocJSON } from "@/lib/doc/types";
import type { Resume } from "@/lib/types";
import type { TutorScope } from "@/lib/tutor/types";

const uid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const NOT_OWNED = uid(0xfffff);
const SAVED = uid(0x5a1);
const FACT = FIXTURE_FACTS[0].id;
const EXP = FIXTURE_EXPERIENCES[0].id;
const JOB_PREFIX = "job-";

const JOB_SCOPE: TutorScope = { kind: "job", job_id: uid(0x10b) };
const MASTER_SCOPE: TutorScope = { kind: "master" };

function renameIds(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(renameIds);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      key === "id" && typeof value === "string" ? `${JOB_PREFIX}${value}` : renameIds(value),
    ]),
  );
}

function jobCopyOf(master: Resume): Resume {
  return withDoc(master, renameIds(resumeDoc(master)) as DocJSON);
}

function contextFor(
  resume: Resume,
  scope: "master" | "job",
  requirementIds: string[] = [],
  savedBulletIds: string[] = [],
): ValidationContext {
  return {
    scope,
    ownedFactIds: new Set(FIXTURE_FACTS.map((f) => f.id)),
    ownedExperienceIds: new Set(FIXTURE_EXPERIENCES.map((e) => e.id)),
    factsById: new Map(FIXTURE_FACTS.map((f) => [f.id, f])),
    ...masterIdsOf(resume),
    requirementIds: new Set(requirementIds),
    savedBulletIds: new Set(savedBulletIds),
    docText: resumeToPlainText(resume),
  };
}

const jobCopy = jobCopyOf(FIXTURE_MASTER);
const masterCtx = contextFor(FIXTURE_MASTER, "master");
const jobCtx = contextFor(jobCopy, "job", ["r1", "r2"], [SAVED]);

const reasonOf = (action: TutorAction, ctx: ValidationContext): string => {
  const result = validateAction(action, ctx);
  return result.ok ? "ok" : result.reason;
};

const jobActions = (requirement_ids?: string[]): TutorAction[] => [
  { type: "propose_edit", bullet_id: "job-bulletl1", after: "Cut it", why: "Clearer", sources: [], requirement_ids },
  { type: "replace_entry", entry_id: "job-entlumen", experience_id: EXP, requirement_ids },
  { type: "move_entry", entry_id: "job-entlumen", direction: "down", requirement_ids },
  { type: "add_bullet", entry_id: "job-entlumen", text: "Wrote the nightly export", requirement_ids },
  { type: "remove_bullet", bullet_id: "job-bulletl2", requirement_ids },
  { type: "reorder_bullets", entry_id: "job-entlumen", bullet_ids: ["job-bulletl3", "job-bulletl1", "job-bulletl2"], requirement_ids },
  { type: "swap_bullet", bullet_id: "job-bulletl2", text: "Cut the export to 2 minutes", fact_ids: [FACT], why: "Stronger", requirement_ids },
  { type: "move_section", section_id: "job-secexper", direction: "down", requirement_ids },
  { type: "add_skill", text: "Kubernetes", fact_ids: [FACT], requirement_ids },
  { type: "set_headline", text: "Data intern", why: "Matches the role", requirement_ids },
];

describe("the new action schemas", () => {
  const samples: Record<(typeof JOB_ONLY_ACTIONS)[number], Record<string, unknown>> = {
    swap_bullet: { bullet_id: "bulletl2", text: "Cut the export", saved_bullet_id: SAVED, why: "Stronger" },
    move_section: { section_id: "secexper", direction: "up" },
    add_skill: { text: "Python", fact_ids: [FACT] },
    set_headline: { text: "Data intern", why: "Matches the role" },
    cut: { targets: [{ bullet_id: "bulletl2" }, { entry_id: "entcampu" }], why: "One page" },
  };

  it("parses each new action in TutorActionSchema and ACTION_TOOL_SCHEMAS", () => {
    expect(JOB_ONLY_ACTIONS).toEqual(["swap_bullet", "move_section", "add_skill", "set_headline", "cut"]);
    for (const name of JOB_ONLY_ACTIONS) {
      expect(Object.keys(ACTION_TOOL_SCHEMAS)).toContain(name);
      expect(ACTION_TOOL_SCHEMAS[name].safeParse(samples[name]).success, name).toBe(true);
      expect(TutorActionSchema.safeParse({ type: name, ...samples[name] }).success, name).toBe(true);
    }
  });

  it("defaults fact_ids to an empty list on swap_bullet", () => {
    const parsed = TutorActionSchema.parse({ type: "swap_bullet", bullet_id: "bulletl2", text: "x", saved_bullet_id: SAVED, why: "y" });
    expect(parsed).toMatchObject({ type: "swap_bullet", fact_ids: [] });
  });

  it("caps fact_ids at four and requirement_ids at eight entries of up to 16 characters", () => {
    const five = Array.from({ length: 5 }, (_, i) => uid(0x100 + i));
    expect(TutorActionSchema.safeParse({ type: "add_skill", text: "Go", fact_ids: five }).success).toBe(false);
    const nine = Array.from({ length: 9 }, (_, i) => `r${i + 1}`);
    expect(TutorActionSchema.safeParse({ type: "set_headline", text: "x", why: "y", requirement_ids: nine }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "set_headline", text: "x", why: "y", requirement_ids: ["x".repeat(17)] }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "set_headline", text: "x", why: "y", requirement_ids: ["r1"] }).success).toBe(true);
  });

  it("checks the text limits on add_skill and set_headline", () => {
    expect(TutorActionSchema.safeParse({ type: "add_skill", text: "x".repeat(61), fact_ids: [] }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "set_headline", text: "x".repeat(121), why: "y" }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "set_headline", text: "x".repeat(120), why: "y" }).success).toBe(true);
  });

  it("limits cut to one to six targets, each naming exactly one id", () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ bullet_id: `b${i}` }));
    expect(TutorActionSchema.safeParse({ type: "cut", targets: [], why: "x" }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "cut", targets: seven, why: "x" }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "cut", targets: [{ bullet_id: "b1", entry_id: "e1" }], why: "x" }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "cut", targets: [{}], why: "x" }).success).toBe(false);
  });

  it("accepts only up or down on move_section", () => {
    expect(TutorActionSchema.safeParse({ type: "move_section", section_id: "secexper", direction: "left" }).success).toBe(false);
  });
});

describe("toolNamesFor", () => {
  it("excludes every job-only action in master scope", () => {
    const names = toolNamesFor(MASTER_SCOPE);
    for (const name of JOB_ONLY_ACTIONS) expect(names).not.toContain(name);
    expect(names).toContain("propose_edit");
    expect(names).toContain("edit_entry");
    expect(names).toHaveLength(Object.keys(ACTION_TOOL_SCHEMAS).length - JOB_ONLY_ACTIONS.length);
  });

  it("includes every action in job scope", () => {
    const names = toolNamesFor(JOB_SCOPE);
    for (const name of JOB_ONLY_ACTIONS) expect(names).toContain(name);
    expect(names.sort()).toEqual(Object.keys(ACTION_TOOL_SCHEMAS).sort());
  });
});

describe("master scope", () => {
  it("refuses each job-only action", () => {
    const refused: TutorAction[] = [
      { type: "swap_bullet", bullet_id: "bulletl2", text: "Cut the export", fact_ids: [FACT], why: "Stronger" },
      { type: "move_section", section_id: "secexper", direction: "up" },
      { type: "add_skill", text: "Python", fact_ids: [FACT] },
      { type: "set_headline", text: "Data intern", why: "Matches the role" },
      { type: "cut", targets: [{ bullet_id: "bulletl2" }], why: "One page" },
    ];
    for (const action of refused) expect(reasonOf(action, masterCtx), action.type).toBe("only a job's tutor can do that");
  });

  it("refuses any non-empty requirement_ids on a master action", () => {
    const withReqs: TutorAction[] = [
      { type: "propose_edit", bullet_id: "bulletl1", after: "Cut it", why: "Clearer", sources: [], requirement_ids: ["r1"] },
      { type: "replace_entry", entry_id: "entlumen", experience_id: EXP, requirement_ids: ["r1"] },
      { type: "move_entry", entry_id: "entlumen", direction: "down", requirement_ids: ["r1"] },
      { type: "add_bullet", entry_id: "entlumen", text: "Wrote the nightly export", requirement_ids: ["r1"] },
      { type: "remove_bullet", bullet_id: "bulletl1", requirement_ids: ["r1"] },
      { type: "reorder_bullets", entry_id: "entlumen", bullet_ids: ["bulletl3", "bulletl1", "bulletl2"], requirement_ids: ["r1"] },
    ];
    for (const action of withReqs) expect(reasonOf(action, masterCtx), action.type).toBe("requirement_ids only apply to a job");
  });

  it("accepts an empty requirement_ids list on a master action", () => {
    const action: TutorAction = { type: "propose_edit", bullet_id: "bulletl1", after: "Cut it", why: "Clearer", sources: [], requirement_ids: [] };
    expect(reasonOf(action, masterCtx)).toBe("ok");
  });
});

describe("job scope requirement ids", () => {
  it("accepts every job action whose requirement ids are in the posting", () => {
    for (const action of jobActions(["r1", "r2"])) expect(reasonOf(action, jobCtx), action.type).toBe("ok");
    for (const action of jobActions()) expect(reasonOf(action, jobCtx), action.type).toBe("ok");
  });

  it("refuses a requirement id that is not in the posting breakdown", () => {
    for (const action of jobActions(["r9"])) {
      expect(reasonOf(action, jobCtx), action.type).toBe("a requirement id is not in this posting");
    }
  });

  it("refuses any requirement id when the posting has none", () => {
    const noPosting = contextFor(jobCopy, "job");
    expect(reasonOf({ type: "set_headline", text: "Data intern", why: "x", requirement_ids: ["r1"] }, noPosting))
      .toBe("a requirement id is not in this posting");
  });
});

describe("an action aimed at the job copy never reaches the master", () => {
  it("refuses master-only ids in job scope and accepts the job copy's ids", () => {
    expect(jobCtx.masterBulletIds.has("bulletl1")).toBe(false);
    expect(jobCtx.masterBulletIds.has("job-bulletl1")).toBe(true);

    const masterOnly: TutorAction[] = [
      { type: "propose_edit", bullet_id: "bulletl1", after: "Cut it", why: "Clearer", sources: [] },
      { type: "remove_bullet", bullet_id: "bulletl1" },
      { type: "remove_entry", entry_id: "entlumen" },
      { type: "replace_entry", entry_id: "entlumen", experience_id: EXP },
      { type: "move_section", section_id: "secexper", direction: "up" },
      { type: "swap_bullet", bullet_id: "bulletl1", text: "Cut it", fact_ids: [FACT], why: "Stronger" },
      { type: "cut", targets: [{ bullet_id: "bulletl1" }], why: "One page" },
      { type: "cut", targets: [{ entry_id: "entcampu" }], why: "One page" },
    ];
    const reasons = masterOnly.map((a) => reasonOf(a, jobCtx));
    expect(reasons.every((r) => r !== "ok")).toBe(true);
    expect(reasons).toContain("bullet_id is not on the resume");
    expect(reasons).toContain("entry_id is not on the resume");
    expect(reasons).toContain("section_id is not on the resume");

    const jobIds: TutorAction[] = [
      { type: "propose_edit", bullet_id: "job-bulletl1", after: "Cut it", why: "Clearer", sources: [] },
      { type: "remove_bullet", bullet_id: "job-bulletl1" },
      { type: "remove_entry", entry_id: "job-entlumen" },
      { type: "replace_entry", entry_id: "job-entlumen", experience_id: EXP },
      { type: "move_section", section_id: "job-secexper", direction: "up" },
      { type: "swap_bullet", bullet_id: "job-bulletl1", text: "Cut it", fact_ids: [FACT], why: "Stronger" },
      { type: "cut", targets: [{ bullet_id: "job-bulletl1" }], why: "One page" },
      { type: "cut", targets: [{ entry_id: "job-entcampu" }], why: "One page" },
    ];
    for (const action of jobIds) expect(reasonOf(action, jobCtx), action.type).toBe("ok");
  });

  it("refuses job-copy ids in master scope and accepts the master's ids", () => {
    expect(masterCtx.masterBulletIds.has("job-bulletl1")).toBe(false);

    expect(reasonOf({ type: "propose_edit", bullet_id: "job-bulletl1", after: "Cut it", why: "Clearer", sources: [] }, masterCtx))
      .toBe("bullet_id is not on the resume");
    expect(reasonOf({ type: "remove_bullet", bullet_id: "job-bulletl1" }, masterCtx)).toBe("bullet_id is not on the resume");
    expect(reasonOf({ type: "move_entry", entry_id: "job-entlumen", direction: "down" }, masterCtx)).toBe("entry_id is not on the resume");
    expect(reasonOf({ type: "replace_entry", entry_id: "job-entlumen", experience_id: EXP }, masterCtx)).toBe("entry_id is not on the resume");
    expect(reasonOf({ type: "add_bullet", entry_id: "job-entlumen", text: "Wrote the nightly export" }, masterCtx))
      .toBe("entry_id is not on the resume");

    expect(reasonOf({ type: "propose_edit", bullet_id: "bulletl1", after: "Cut it", why: "Clearer", sources: [] }, masterCtx)).toBe("ok");
    expect(reasonOf({ type: "remove_bullet", bullet_id: "bulletl1" }, masterCtx)).toBe("ok");
    expect(reasonOf({ type: "move_entry", entry_id: "entlumen", direction: "down" }, masterCtx)).toBe("ok");
    expect(reasonOf({ type: "replace_entry", entry_id: "entlumen", experience_id: EXP }, masterCtx)).toBe("ok");
  });
});

describe("swap_bullet", () => {
  const swap = (fields: Partial<Extract<TutorAction, { type: "swap_bullet" }>>): TutorAction => ({
    type: "swap_bullet",
    bullet_id: "job-bulletl2",
    text: "Cut the export to 2 minutes",
    fact_ids: [],
    why: "Stronger",
    ...fields,
  });

  it("accepts a saved bullet of the student's", () => {
    expect(reasonOf(swap({ saved_bullet_id: SAVED }), jobCtx)).toBe("ok");
  });

  it("accepts facts the student owns", () => {
    expect(reasonOf(swap({ fact_ids: [FACT] }), jobCtx)).toBe("ok");
  });

  it("refuses when it has neither a saved bullet nor a fact", () => {
    expect(reasonOf(swap({}), jobCtx)).toBe("swap_bullet needs a saved bullet or a fact");
  });

  it("refuses a saved bullet that is not the student's", () => {
    expect(reasonOf(swap({ saved_bullet_id: NOT_OWNED }), jobCtx)).toBe("saved_bullet_id is not the student's");
  });

  it("refuses a fact the student does not own", () => {
    expect(reasonOf(swap({ fact_ids: [NOT_OWNED] }), jobCtx)).toBe("a cited fact does not exist");
    expect(reasonOf(swap({ saved_bullet_id: SAVED, fact_ids: [NOT_OWNED] }), jobCtx)).toBe("a cited fact does not exist");
  });

  it("refuses a bullet that is not on the job copy", () => {
    expect(reasonOf(swap({ bullet_id: "bulletl2", fact_ids: [FACT] }), jobCtx)).toBe("bullet_id is not on the resume");
  });
});

describe("add_skill", () => {
  it("accepts a skill backed by a fact the student owns", () => {
    expect(reasonOf({ type: "add_skill", text: "Kubernetes", fact_ids: [FACT] }, jobCtx)).toBe("ok");
  });

  it("accepts a skill whose text is already on the resume, ignoring case", () => {
    expect(reasonOf({ type: "add_skill", text: "Python", fact_ids: [] }, jobCtx)).toBe("ok");
    expect(reasonOf({ type: "add_skill", text: "PYTHON", fact_ids: [] }, jobCtx)).toBe("ok");
  });

  it("refuses a skill with neither a fact nor text on the resume", () => {
    expect(reasonOf({ type: "add_skill", text: "Haskell", fact_ids: [] }, jobCtx)).toBe("a skill needs a fact or text already on the resume");
  });

  it("matches a skill on the resume as a whole word, not inside another word", () => {
    expect(reasonOf({ type: "add_skill", text: "Pyth", fact_ids: [] }, jobCtx)).toBe("a skill needs a fact or text already on the resume");
  });

  it("refuses a blank skill even though a blank string is in every text", () => {
    expect(reasonOf({ type: "add_skill", text: "   ", fact_ids: [] }, jobCtx)).toBe("a skill needs a fact or text already on the resume");
  });

  it("refuses a fact the student does not own", () => {
    expect(reasonOf({ type: "add_skill", text: "Haskell", fact_ids: [NOT_OWNED] }, jobCtx)).toBe("a cited fact does not exist");
  });
});

describe("cut", () => {
  it("accepts bullets and entries of the job copy together", () => {
    expect(reasonOf({ type: "cut", targets: [{ bullet_id: "job-bulletl2" }, { entry_id: "job-entcampu" }], why: "One page" }, jobCtx)).toBe("ok");
  });

  it("refuses a bullet id that is not on the copy", () => {
    expect(reasonOf({ type: "cut", targets: [{ bullet_id: "nope" }], why: "One page" }, jobCtx)).toBe("bullet_id is not on the resume");
  });

  it("refuses an entry id that is not on the copy", () => {
    expect(reasonOf({ type: "cut", targets: [{ entry_id: "nope" }], why: "One page" }, jobCtx)).toBe("entry_id is not on the resume");
  });

  it("refuses the same target twice", () => {
    expect(reasonOf({ type: "cut", targets: [{ bullet_id: "job-bulletl2" }, { bullet_id: "job-bulletl2" }], why: "One page" }, jobCtx))
      .toBe("cut repeats a target");
    expect(reasonOf({ type: "cut", targets: [{ entry_id: "job-entcampu" }, { entry_id: "job-entcampu" }], why: "One page" }, jobCtx))
      .toBe("cut repeats a target");
  });
});

describe("docOps in job scope", () => {
  const linked = (entry: string) => ({ ...FIXTURE_EXPERIENCES[0], entry_id: entry });
  const OTHER = FIXTURE_EXPERIENCES[1];

  it("remove_entry returns no library updates in job scope, and the same op in master scope still does", () => {
    const masterCtxDocOps: DocOpContext = { experiences: [linked("entlumen")], savedBullets: [] };
    const master = applyDocOp(FIXTURE_MASTER, { type: "remove_entry", entry_id: "entlumen" }, masterCtxDocOps);
    expect(master.library).toEqual([expect.objectContaining({ op: "experience.offResume", experience_id: EXP, entry_id: "entlumen" })]);

    const job = applyDocOp(jobCopy, { type: "remove_entry", entry_id: "job-entlumen" }, { experiences: [linked("job-entlumen")], savedBullets: [], scope: "job" });
    expect(job.library).toEqual([]);
    expect(job.removed.length).toBeGreaterThan(0);

    const explicitMaster = applyDocOp(FIXTURE_MASTER, { type: "remove_entry", entry_id: "entlumen" }, { ...masterCtxDocOps, scope: "master" });
    expect(explicitMaster.library).toEqual(master.library);
  });

  it("replace_entry returns no library updates in job scope, and the same op in master scope still does", () => {
    const experiences = [linked("entlumen"), OTHER];
    const master = applyDocOp(FIXTURE_MASTER, { type: "replace_entry", entry_id: "entlumen", experience_id: OTHER.id }, { experiences, savedBullets: [] });
    expect(master.library.map((u) => u.op)).toEqual(["experience.offResume", "experience.toResume"]);

    const jobExperiences = [linked("job-entlumen"), OTHER];
    const job = applyDocOp(jobCopy, { type: "replace_entry", entry_id: "job-entlumen", experience_id: OTHER.id }, {
      experiences: jobExperiences,
      savedBullets: [],
      scope: "job",
    });
    expect(job.library).toEqual([]);
    expect(job.inserted.length).toBeGreaterThan(0);
  });
});
