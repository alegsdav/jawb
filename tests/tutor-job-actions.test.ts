import { describe, expect, it } from "vitest";
import {
  ACTION_TOOL_SCHEMAS, JOB_ONLY_ACTIONS, TutorActionSchema, toolNamesFor, validateAction,
  type TutorAction, type ValidationContext,
  recordEntryMove,
  recordEntryRemoval,
} from "@/lib/tutor/actions";
import { applyDocOp, type DocOpContext } from "@/lib/tutor/docOps";
import { FIXTURE_EXPERIENCES, FIXTURE_FACTS, FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { masterIdsOf } from "@/lib/tutor/masterIds";
import { fullValidate, type GuardContext } from "@/lib/tutor/guard";
import { bulletTextMap, emptyResume, resumeDoc, resumeEntryLines, withDoc } from "@/lib/resume";
import { buildDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import type { DocJSON } from "@/lib/doc/types";
import type { Resume } from "@/lib/types";
import type { TutorScope } from "@/lib/tutor/types";

const uid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const NOT_OWNED = uid(0xfffff);
const SAVED = uid(0x5a1);
const FACT = FIXTURE_FACTS[0].id;
const ETL_FACT = FIXTURE_FACTS[1].id;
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
    savedBullets: new Map(savedBulletIds.map((id) => [id, "Saved bullet text"])),
    docText: resumeEntryLines(resume).join("\n"),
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
  { type: "add_skill", text: "pandas", fact_ids: [ETL_FACT], requirement_ids },
  { type: "cut", targets: [{ bullet_id: "job-bulletl2" }], why: "Page length", requirement_ids },
];

describe("the new action schemas", () => {
  const samples: Record<(typeof JOB_ONLY_ACTIONS)[number], Record<string, unknown>> = {
    swap_bullet: { bullet_id: "bulletl2", text: "Cut the export", saved_bullet_id: SAVED, why: "Stronger" },
    move_section: { section_id: "secexper", direction: "up" },
    add_skill: { text: "Python", fact_ids: [FACT] },
    cut: { targets: [{ bullet_id: "bulletl2" }, { entry_id: "entcampu" }], why: "One page" },
  };

  it("parses each new action in TutorActionSchema and ACTION_TOOL_SCHEMAS", () => {
    expect(JOB_ONLY_ACTIONS).toEqual(["swap_bullet", "move_section", "add_skill", "cut"]);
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
    expect(TutorActionSchema.safeParse({ type: "add_skill", text: "x", fact_ids: [], requirement_ids: nine }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "add_skill", text: "x", fact_ids: [], requirement_ids: ["x".repeat(17)] }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "add_skill", text: "x", fact_ids: [], requirement_ids: ["r1"] }).success).toBe(true);
  });

  it("checks the text limit on add_skill", () => {
    expect(TutorActionSchema.safeParse({ type: "add_skill", text: "x".repeat(61), fact_ids: [] }).success).toBe(false);
    expect(TutorActionSchema.safeParse({ type: "add_skill", text: "x".repeat(60), fact_ids: [] }).success).toBe(true);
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
      { type: "cut", targets: [{ bullet_id: "bulletl2" }], why: "One page" },
    ];
    for (const action of refused) expect(reasonOf(action, masterCtx), action.type).toBe("only a job's tutor can do that");
  });

  it("drops requirement_ids from a master action instead of refusing it", () => {
    const withReqs: TutorAction[] = [
      { type: "propose_edit", bullet_id: "bulletl1", after: "Cut it", why: "Clearer", sources: [], requirement_ids: ["r1"] },
      { type: "replace_entry", entry_id: "entlumen", experience_id: EXP, requirement_ids: ["r1"] },
      { type: "move_entry", entry_id: "entlumen", direction: "down", requirement_ids: ["r1"] },
      { type: "add_bullet", entry_id: "entlumen", text: "Wrote the nightly export", requirement_ids: ["r1"] },
      { type: "remove_bullet", bullet_id: "bulletl1", requirement_ids: ["r1"] },
      { type: "reorder_bullets", entry_id: "entlumen", bullet_ids: ["bulletl3", "bulletl1", "bulletl2"], requirement_ids: ["r1"] },
    ];
    for (const action of withReqs) {
      const result = validateAction(action, masterCtx);
      expect(result.ok, action.type).toBe(true);
      if (result.ok) expect("requirement_ids" in result.action ? result.action.requirement_ids : undefined).toBeUndefined();
    }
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
    expect(reasonOf({ type: "add_skill", text: "Data intern", fact_ids: [FACT], requirement_ids: ["r1"] }, noPosting))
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

const NO_SKILL = "a skill needs a cited fact, a resume line or the student's own message that names it";

describe("add_skill", () => {
  it("accepts a skill named in a fact the student owns", () => {
    expect(reasonOf({ type: "add_skill", text: "pandas", fact_ids: [ETL_FACT] }, jobCtx)).toBe("ok");
  });

  it("refuses a skill whose cited fact does not name it", () => {
    expect(reasonOf({ type: "add_skill", text: "Kubernetes", fact_ids: [FACT] }, jobCtx)).toBe(NO_SKILL);
  });

  it("accepts a skill whose text is already on the resume, ignoring case", () => {
    expect(reasonOf({ type: "add_skill", text: "Python", fact_ids: [] }, jobCtx)).toBe("ok");
    expect(reasonOf({ type: "add_skill", text: "PYTHON", fact_ids: [] }, jobCtx)).toBe("ok");
  });

  it("refuses a skill with neither a fact nor text on the resume", () => {
    expect(reasonOf({ type: "add_skill", text: "Haskell", fact_ids: [] }, jobCtx)).toBe(NO_SKILL);
  });

  it("matches a skill on the resume as a whole word, not inside another word", () => {
    expect(reasonOf({ type: "add_skill", text: "Pyth", fact_ids: [] }, jobCtx)).toBe(NO_SKILL);
  });

  it("does not count the header or a section heading as a resume line", () => {
    expect(reasonOf({ type: "add_skill", text: "EXPERIENCE", fact_ids: [] }, jobCtx)).toBe(NO_SKILL);
    expect(reasonOf({ type: "add_skill", text: "github", fact_ids: [] }, jobCtx)).toBe(NO_SKILL);
  });

  it("does not count a skill named only in the contact line", () => {
    const resume = resumeWithLines("Shipped C++ firmware");
    const ctx = contextFor({ ...resume, header: { ...resume.header, contact: "jane@example.com | GitHub | LinkedIn" } }, "job");
    expect(reasonOf({ type: "add_skill", text: "GitHub", fact_ids: [] }, ctx)).toBe(NO_SKILL);
  });

  it("refuses a blank skill even though a blank string is in every text", () => {
    expect(reasonOf({ type: "add_skill", text: "   ", fact_ids: [] }, jobCtx)).toBe(NO_SKILL);
  });

  it("refuses a fact the student does not own", () => {
    expect(reasonOf({ type: "add_skill", text: "Haskell", fact_ids: [NOT_OWNED] }, jobCtx)).toBe("a cited fact does not exist");
  });

  it("refuses C when the resume only says C++", () => {
    const ctx = contextFor(resumeWithLines("Shipped C++ firmware"), "job");
    expect(reasonOf({ type: "add_skill", text: "C", fact_ids: [] }, ctx)).toBe(NO_SKILL);
  });

  it("accepts Tableau when it is only in an entry's location", () => {
    const ctx = contextFor(resumeWithLines("Analytics Desk\tTableau", "Analyst\tJun 2025 – Aug 2025"), "job");
    expect(reasonOf({ type: "add_skill", text: "Tableau", fact_ids: [] }, ctx)).toBe("ok");
  });

  it("accepts Tableau when it is on a skills line", () => {
    const ctx = contextFor(resumeWithLines("Tools\tTableau, Git"), "job");
    expect(reasonOf({ type: "add_skill", text: "Tableau", fact_ids: [] }, ctx)).toBe("ok");
  });

  it("refuses Google Cloud when Google and Cloud sit on different lines", () => {
    const ctx = contextFor(resumeWithLines("Interned at Google", "Cloud infrastructure notes"), "job");
    expect(reasonOf({ type: "add_skill", text: "Google Cloud", fact_ids: [] }, ctx)).toBe(NO_SKILL);
  });

  it("needs the skill's exact form, so an English verb or a plural does not back it", () => {
    const ctx = contextFor(resumeWithLines("The weekly report goes to leadership", "Excels at mentoring", "Built dashboards"), "job");
    expect(reasonOf({ type: "add_skill", text: "Go", fact_ids: [] }, ctx)).toBe(NO_SKILL);
    expect(reasonOf({ type: "add_skill", text: "Excel", fact_ids: [] }, ctx)).toBe(NO_SKILL);
    expect(reasonOf({ type: "add_skill", text: "dashboard", fact_ids: [] }, ctx)).toBe(NO_SKILL);
    expect(reasonOf({ type: "add_skill", text: "dashboards", fact_ids: [] }, ctx)).toBe("ok");
  });

  it("accepts a skill that a cited fact names even when the resume does not", () => {
    const ctx = contextFor(resumeWithLines("Shipped C++ firmware"), "job");
    expect(reasonOf({ type: "add_skill", text: "pandas", fact_ids: [ETL_FACT] }, ctx)).toBe("ok");
  });

  it("strips the keyword chip prefix and returns the bare skill name", () => {
    const base = contextFor(resumeWithLines("Shipped Python ETL"), "job");
    const ctx = { ...base, userTexts: ["add Missing from your resume:Linux to skills"] };
    const r = validateAction({ type: "add_skill", text: "Missing from your resume:Linux", fact_ids: [] }, ctx);
    expect(r.ok && r.action.type === "add_skill" && r.action.text).toBe("Linux");
    const onResume = validateAction({ type: "add_skill", text: "  on your resume:  Python ", fact_ids: [] }, base);
    expect(onResume.ok && onResume.action.type === "add_skill" && onResume.action.text).toBe("Python");
  });

  it("refuses a comma or semicolon list in one add_skill call", () => {
    const ctx = { ...contextFor(resumeWithLines("Shipped Python ETL"), "job"), userTexts: ["add Linux, Docker to skills"] };
    expect(reasonOf({ type: "add_skill", text: "Linux, Docker", fact_ids: [] }, ctx)).toBe("add_skill takes one bare skill name per call");
    expect(reasonOf({ type: "add_skill", text: "Linux; Docker", fact_ids: [] }, ctx)).toBe("add_skill takes one bare skill name per call");
  });

  it("accepts a backed skill name that contains a comma", () => {
    const ctx = contextFor(resumeWithLines("Microsoft Office (Word, Excel)"), "job");
    expect(reasonOf({ type: "add_skill", text: "Microsoft Office (Word, Excel)", fact_ids: [] }, ctx)).toBe("ok");
  });

  it("accepts skills the student asked for in this message, with no fact", () => {
    const base = contextFor(resumeWithLines("Shipped Python ETL"), "job");
    const ctx = { ...base, userTexts: ["add C++ and Linux to skills"] };
    expect(reasonOf({ type: "add_skill", text: "C++", fact_ids: [] }, ctx)).toBe("ok");
    expect(reasonOf({ type: "add_skill", text: "Linux", fact_ids: [] }, ctx)).toBe("ok");
    expect(reasonOf({ type: "add_skill", text: "C", fact_ids: [] }, ctx)).toBe(NO_SKILL);
  });

  it("accepts a skill copied from a keyword chip's prefix once the bare name is sent", () => {
    const base = contextFor(resumeWithLines("Shipped Python ETL"), "job");
    const ctx = { ...base, userTexts: ["add Missing from your resume:Linux to skills"] };
    expect(reasonOf({ type: "add_skill", text: "Linux", fact_ids: [] }, ctx)).toBe("ok");
  });

  it("refuses a skill that neither a fact, the resume nor the student's words name", () => {
    const base = contextFor(resumeWithLines("Shipped Python ETL"), "job");
    const ctx = { ...base, userTexts: ["add Linux to skills"] };
    expect(reasonOf({ type: "add_skill", text: "Kubernetes", fact_ids: [] }, ctx)).toBe(NO_SKILL);
    expect(reasonOf({ type: "add_skill", text: "Kubernetes", fact_ids: [] }, base)).toBe(NO_SKILL);
  });
});

function resumeWithLines(...texts: string[]): Resume {
  const para = (id: string, text: string): FlatEntry => ({
    node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false,
  });
  const heading = (id: string, text: string): FlatEntry => ({
    node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
  });
  return withDoc(emptyResume(), buildDoc([
    heading("secskill", "SKILLS"),
    ...texts.map((text, i) => para(`skill${i}`, text)),
  ]));
}

describe("cut", () => {
  it("refuses a bullet of an entry the same cut removes", () => {
    const action: TutorAction = { type: "cut", targets: [{ entry_id: "job-entlumen" }, { bullet_id: "job-bulletl2" }], why: "One page" };
    expect(reasonOf(action, jobCtx)).toBe("cut names a bullet of an entry it also cuts");
  });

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
    const masterCtxDocOps: DocOpContext = { experiences: [linked("entlumen")], savedBullets: [], scope: "master" };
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
    const master = applyDocOp(FIXTURE_MASTER, { type: "replace_entry", entry_id: "entlumen", experience_id: OTHER.id }, { experiences, savedBullets: [], scope: "master" });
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

describe("the number guard on job text", () => {
  const guardCtx: GuardContext = { ...jobCtx, bulletTexts: bulletTextMap(jobCopy) };
  const accepted = (input: Record<string, unknown>, toolName: string) => {
    const result = fullValidate({ toolName, input }, guardCtx);
    if (!result.ok) throw new Error(result.reason);
    return result.action;
  };

  it("replaces a number on swap_bullet that no cited fact or the bullet backs", () => {
    const action = accepted({ bullet_id: "job-bulletl2", text: "Cut ETL runtime by 90% for 2M users", fact_ids: [ETL_FACT], why: "Stronger" }, "swap_bullet");
    expect(action.type === "swap_bullet" && action.text).toMatch(/^Cut ETL runtime by \[#/);
  });

  it("keeps a number on swap_bullet that a cited fact backs", () => {
    const action = accepted({ bullet_id: "job-bulletl2", text: "Cut nightly ETL runtime by 40%", fact_ids: [ETL_FACT], why: "Stronger" }, "swap_bullet");
    expect(action.type === "swap_bullet" && action.text).toBe("Cut nightly ETL runtime by 40%");
  });

  it("takes a saved bullet's text from the student's library, not the model", () => {
    const action = accepted({ bullet_id: "job-bulletl2", saved_bullet_id: SAVED, text: "Invented 99% win", why: "Stronger" }, "swap_bullet");
    expect(action.type === "swap_bullet" && action.text).toBe("Saved bullet text");
  });
});

describe("move_entry keeps entries newest first in a job", () => {
  const NEWEST_FIRST = /Keep entries newest first: ask the student, and set break_order only after they agree in a later message/;
  const ordered = (sections: { id: string; dates: string }[], scope: "master" | "job" = "job"): ValidationContext => ({
    ...contextFor(FIXTURE_MASTER, scope),
    masterEntryIds: new Set(sections.map((s) => s.id)),
    entriesBySection: new Map([["secexper", sections]]),
  });
  const newestFirst = [
    { id: "new", dates: "Sep 2025 – Present" },
    { id: "mid", dates: "Jun 2024 – Aug 2024" },
    { id: "old", dates: "2022" },
  ];

  it("rejects a move that puts an older entry above a newer one", () => {
    expect(reasonOf({ type: "move_entry", entry_id: "new", direction: "down" }, ordered(newestFirst))).toMatch(NEWEST_FIRST);
  });

  it("allows the same move when the student agreed to break the order", () => {
    expect(reasonOf({ type: "move_entry", entry_id: "new", direction: "down", break_order: true }, ordered(newestFirst))).toBe("ok");
  });

  it("allows the same move on the master, where the order is not checked", () => {
    expect(reasonOf({ type: "move_entry", entry_id: "new", direction: "down" }, ordered(newestFirst, "master"))).toBe("ok");
  });

  it("allows a move in a section that was already out of order", () => {
    const outOfOrder = [
      { id: "a", dates: "2020" },
      { id: "b", dates: "2024" },
      { id: "c", dates: "2022" },
    ];
    expect(reasonOf({ type: "move_entry", entry_id: "c", direction: "up" }, ordered(outOfOrder))).toBe("ok");
  });

  it("allows a move of an entry whose dates cannot be read", () => {
    const unreadable = [
      { id: "new", dates: "2025" },
      { id: "tbd", dates: "To be confirmed" },
      { id: "old", dates: "2020" },
    ];
    expect(reasonOf({ type: "move_entry", entry_id: "tbd", direction: "down" }, ordered(unreadable))).toBe("ok");
  });

  it("checks a second move in the same message against the order the first one left", () => {
    const ctx = ordered([
      { id: "a", dates: "Sep 2025 – Present" },
      { id: "b", dates: "May 23 – Aug 23" },
      { id: "c", dates: "2022" },
    ]);
    expect(reasonOf({ type: "move_entry", entry_id: "c", direction: "up" }, ctx)).toBe("ok");
    recordEntryMove(ctx.entriesBySection, "c", "up");
    expect(reasonOf({ type: "move_entry", entry_id: "c", direction: "up" }, ctx)).toMatch(NEWEST_FIRST);
  });

  it("forgets an entry removed earlier in the message", () => {
    const ctx = ordered(newestFirst);
    recordEntryRemoval(ctx.entriesBySection, "mid");
    expect(ctx.entriesBySection.get("secexper")?.map((e) => e.id)).toEqual(["new", "old"]);
    expect(reasonOf({ type: "move_entry", entry_id: "old", direction: "up" }, ctx)).toMatch(NEWEST_FIRST);
  });

  it("allows a move that keeps the order when two entries share an end date", () => {
    const tied = [
      { id: "a", dates: "2024" },
      { id: "b", dates: "2024" },
    ];
    expect(reasonOf({ type: "move_entry", entry_id: "b", direction: "up" }, ordered(tied))).toBe("ok");
  });
});
