import { describe, expect, it } from "vitest";
import {
  ACTION_TOOL_SCHEMAS, StructuralActionSchema, TutorActionSchema, validateAction, type TutorAction, type TutorActionResult,
  type ValidationContext,
} from "@/lib/tutor/actions";
import { FIXTURE_EXPERIENCES, FIXTURE_FACTS, FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { masterIdsOf } from "@/lib/tutor/masterIds";
import { resumeToPlainText } from "@/lib/resume";

const NOT_OWNED = "00000000-0000-4000-8000-0000000fffff";
const OWNED = FIXTURE_EXPERIENCES[0].id;
const LUMEN = "entlumen";
const LUMEN_BULLETS = ["bulletl1", "bulletl2", "bulletl3"];
const CAMPUS = "entcampu";
const CAMPUS_BULLET = "bulletc1";
const EXPERIENCE_SECTION = "secexper";

function ctx(): ValidationContext {
  return {
    scope: "master",
    ownedFactIds: new Set(FIXTURE_FACTS.map((f) => f.id)),
    ownedExperienceIds: new Set(FIXTURE_EXPERIENCES.map((e) => e.id)),
    factsById: new Map(FIXTURE_FACTS.map((f) => [f.id, f])),
    ...masterIdsOf(FIXTURE_MASTER),
    requirementIds: new Set(),
    savedBulletIds: new Set(),
    docText: resumeToPlainText(FIXTURE_MASTER),
  };
}

const parse = (action: unknown) => TutorActionSchema.safeParse(action);
const verdict = (action: TutorAction) => validateAction(action, ctx());

describe("structural action schemas", () => {
  const samples: TutorAction[] = [
    { type: "add_entry", section_id: EXPERIENCE_SECTION, experience_id: OWNED, after_entry_id: LUMEN },
    { type: "replace_entry", entry_id: LUMEN, experience_id: OWNED },
    { type: "remove_entry", entry_id: LUMEN },
    { type: "move_entry", entry_id: CAMPUS, direction: "up" },
    { type: "add_bullet", entry_id: LUMEN, text: "Wrote the nightly export", after_bullet_id: "bulletl1" },
    { type: "remove_bullet", bullet_id: "bulletl2" },
    { type: "reorder_bullets", entry_id: LUMEN, bullet_ids: ["bulletl3", "bulletl1", "bulletl2"] },
    { type: "edit_entry", entry_id: LUMEN, title: "Data Intern", dates: "Jun 2025 – Aug 2025" },
  ];

  it("lists all eight structural actions in ACTION_TOOL_SCHEMAS and TutorActionSchema", () => {
    const names = ["add_entry", "replace_entry", "remove_entry", "move_entry", "add_bullet", "remove_bullet", "reorder_bullets", "edit_entry"];
    for (const name of names) expect(Object.keys(ACTION_TOOL_SCHEMAS)).toContain(name);
    expect(samples.map((s) => s.type).sort()).toEqual([...names].sort());
    expect(StructuralActionSchema.options.map((o) => o.shape.type.value).sort()).toEqual([...names].sort());
  });

  it("accepts a well-formed sample of each action through TutorActionSchema and StructuralActionSchema", () => {
    for (const sample of samples) {
      expect(parse(sample).success, sample.type).toBe(true);
      expect(StructuralActionSchema.safeParse(sample).success, sample.type).toBe(true);
    }
  });

  it("gives each action a tool schema that matches its body", () => {
    for (const sample of samples) {
      const { type, ...body } = sample;
      expect(ACTION_TOOL_SCHEMAS[type].safeParse(body).success, type).toBe(true);
    }
  });

  it("rejects an unknown structural type", () => {
    expect(parse({ type: "delete_entry", entry_id: LUMEN }).success).toBe(false);
  });

  it("caps ids at 64 characters", () => {
    expect(parse({ type: "remove_entry", entry_id: "x".repeat(64) }).success).toBe(true);
    expect(parse({ type: "remove_entry", entry_id: "x".repeat(65) }).success).toBe(false);
    expect(parse({ type: "remove_bullet", bullet_id: "" }).success).toBe(false);
    expect(parse({ type: "add_bullet", entry_id: LUMEN, text: "x", after_bullet_id: "x".repeat(65) }).success).toBe(false);
  });

  it("caps bullet text at 400 characters and rejects empty text", () => {
    expect(parse({ type: "add_bullet", entry_id: LUMEN, text: "x".repeat(400) }).success).toBe(true);
    expect(parse({ type: "add_bullet", entry_id: LUMEN, text: "x".repeat(401) }).success).toBe(false);
    expect(parse({ type: "add_bullet", entry_id: LUMEN, text: "" }).success).toBe(false);
  });

  it("caps title, org and location at 120 and dates at 60", () => {
    expect(parse({ type: "edit_entry", entry_id: LUMEN, title: "x".repeat(120) }).success).toBe(true);
    expect(parse({ type: "edit_entry", entry_id: LUMEN, title: "x".repeat(121) }).success).toBe(false);
    expect(parse({ type: "edit_entry", entry_id: LUMEN, title: "" }).success).toBe(false);
    expect(parse({ type: "edit_entry", entry_id: LUMEN, org: "x".repeat(121) }).success).toBe(false);
    expect(parse({ type: "edit_entry", entry_id: LUMEN, location: "x".repeat(121) }).success).toBe(false);
    expect(parse({ type: "edit_entry", entry_id: LUMEN, dates: "x".repeat(60) }).success).toBe(true);
    expect(parse({ type: "edit_entry", entry_id: LUMEN, dates: "x".repeat(61) }).success).toBe(false);
  });

  it("allows at most 30 bullet ids in a reorder, and at least one", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `b${i}`);
    expect(parse({ type: "reorder_bullets", entry_id: LUMEN, bullet_ids: ids(30) }).success).toBe(true);
    expect(parse({ type: "reorder_bullets", entry_id: LUMEN, bullet_ids: ids(31) }).success).toBe(false);
    expect(parse({ type: "reorder_bullets", entry_id: LUMEN, bullet_ids: [] }).success).toBe(false);
  });

  it("only moves an entry up or down", () => {
    expect(parse({ type: "move_entry", entry_id: LUMEN, direction: "down" }).success).toBe(true);
    expect(parse({ type: "move_entry", entry_id: LUMEN, direction: "left" }).success).toBe(false);
  });

  it("requires uuids for experience ids", () => {
    expect(parse({ type: "replace_entry", entry_id: LUMEN, experience_id: "not-a-uuid" }).success).toBe(false);
    expect(parse({ type: "add_entry", section_id: EXPERIENCE_SECTION, experience_id: "nope" }).success).toBe(false);
  });

  it("requires a section for add_entry and an entry for the rest", () => {
    expect(parse({ type: "add_entry", experience_id: OWNED }).success).toBe(false);
    expect(parse({ type: "replace_entry", experience_id: OWNED }).success).toBe(false);
    expect(parse({ type: "add_bullet", text: "x" }).success).toBe(false);
  });
});

describe("validateAction: structural actions", () => {
  it("accepts add_entry for the student's experience in a master section", () => {
    expect(verdict({ type: "add_entry", section_id: EXPERIENCE_SECTION, experience_id: OWNED }).ok).toBe(true);
    expect(verdict({ type: "add_entry", section_id: EXPERIENCE_SECTION, experience_id: OWNED, after_entry_id: CAMPUS }).ok).toBe(true);
  });

  it("rejects add_entry with a foreign experience, an unknown section, or an unknown after-entry", () => {
    expect(verdict({ type: "add_entry", section_id: EXPERIENCE_SECTION, experience_id: NOT_OWNED })).toMatchObject({ ok: false });
    expect(verdict({ type: "add_entry", section_id: "nosuchsec", experience_id: OWNED })).toMatchObject({ ok: false });
    expect(verdict({ type: "add_entry", section_id: EXPERIENCE_SECTION, experience_id: OWNED, after_entry_id: "nosuchent" })).toMatchObject({ ok: false });
  });

  it("does not accept an entry id as a section id, or a bullet id as an entry id", () => {
    expect(verdict({ type: "add_entry", section_id: LUMEN, experience_id: OWNED }).ok).toBe(false);
    expect(verdict({ type: "replace_entry", entry_id: "bulletl1", experience_id: OWNED }).ok).toBe(false);
  });

  it("accepts replace_entry for the student's experience on a master entry, and rejects the rest", () => {
    expect(verdict({ type: "replace_entry", entry_id: LUMEN, experience_id: OWNED }).ok).toBe(true);
    expect(verdict({ type: "replace_entry", entry_id: LUMEN, experience_id: NOT_OWNED })).toMatchObject({ ok: false });
    expect(verdict({ type: "replace_entry", entry_id: "nosuchent", experience_id: OWNED })).toMatchObject({ ok: false });
  });

  it("accepts remove_entry and move_entry on a master entry only", () => {
    expect(verdict({ type: "remove_entry", entry_id: LUMEN }).ok).toBe(true);
    expect(verdict({ type: "move_entry", entry_id: CAMPUS, direction: "down" }).ok).toBe(true);
    expect(verdict({ type: "remove_entry", entry_id: "nosuchent" })).toMatchObject({ ok: false });
    expect(verdict({ type: "move_entry", entry_id: "nosuchent", direction: "up" })).toMatchObject({ ok: false });
  });

  it("accepts add_bullet on a master entry, after one of that entry's own bullets", () => {
    expect(verdict({ type: "add_bullet", entry_id: LUMEN, text: "New bullet" }).ok).toBe(true);
    expect(verdict({ type: "add_bullet", entry_id: LUMEN, text: "New bullet", after_bullet_id: "bulletl2" }).ok).toBe(true);
  });

  it("rejects add_bullet on an unknown entry, or after a bullet that belongs to another entry", () => {
    expect(verdict({ type: "add_bullet", entry_id: "nosuchent", text: "x" })).toMatchObject({ ok: false });
    expect(verdict({ type: "add_bullet", entry_id: LUMEN, text: "x", after_bullet_id: CAMPUS_BULLET })).toMatchObject({ ok: false });
  });

  it("accepts remove_bullet on a master bullet and rejects an unknown one", () => {
    expect(verdict({ type: "remove_bullet", bullet_id: "bulletl3" }).ok).toBe(true);
    expect(verdict({ type: "remove_bullet", bullet_id: "nosuchbul" })).toMatchObject({ ok: false });
  });

  it("accepts a reorder that names the entry's bullets once each, in a new order", () => {
    expect(verdict({ type: "reorder_bullets", entry_id: LUMEN, bullet_ids: ["bulletl3", "bulletl1", "bulletl2"] }).ok).toBe(true);
  });

  it("rejects a reorder that drops, adds, repeats or mixes in bullets", () => {
    const reorder = (bullet_ids: string[]) => verdict({ type: "reorder_bullets", entry_id: LUMEN, bullet_ids });
    expect(reorder(["bulletl3", "bulletl1"])).toMatchObject({ ok: false });
    expect(reorder(["bulletl3", "bulletl1", "bulletl2", "bulletc1"])).toMatchObject({ ok: false });
    expect(reorder(["bulletl3", "bulletl3", "bulletl2"])).toMatchObject({ ok: false });
    expect(reorder(["bulletl3", "bulletl1", "nosuchbul"])).toMatchObject({ ok: false });
    expect(reorder([CAMPUS_BULLET])).toMatchObject({ ok: false });
  });

  it("rejects a reorder that keeps the current order, and one on an unknown entry", () => {
    expect(verdict({ type: "reorder_bullets", entry_id: LUMEN, bullet_ids: LUMEN_BULLETS })).toMatchObject({ ok: false });
    expect(verdict({ type: "reorder_bullets", entry_id: "nosuchent", bullet_ids: ["bulletl1"] })).toMatchObject({ ok: false });
  });

  it("accepts edit_entry that changes at least one field on a master entry", () => {
    expect(verdict({ type: "edit_entry", entry_id: LUMEN, title: "Data Intern" }).ok).toBe(true);
    expect(verdict({ type: "edit_entry", entry_id: LUMEN, org: "" }).ok).toBe(true);
    expect(verdict({ type: "edit_entry", entry_id: LUMEN, location: "Remote", dates: "2025" }).ok).toBe(true);
  });

  it("rejects edit_entry that changes nothing, or names an entry not on the master", () => {
    expect(verdict({ type: "edit_entry", entry_id: LUMEN })).toMatchObject({ ok: false });
    expect(verdict({ type: "edit_entry", entry_id: "nosuchent", title: "x" })).toMatchObject({ ok: false });
  });

  it("validates the structural actions a parsed model reply can carry", () => {
    const parsed = parse({ type: "remove_bullet", bullet_id: "bulletl1" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(validateAction(parsed.data, ctx()).ok).toBe(true);
  });
});

describe("TutorActionResult.applied auto and note", () => {
  it("carries the auto flag and the chat note on an applied structural action", () => {
    const result: TutorActionResult = {
      id: "t:1",
      action: { type: "remove_entry", entry_id: LUMEN },
      applied: { auto: true, note: "Edited your resume: removed Lumen Analytics" },
    };
    expect(result.applied?.auto).toBe(true);
    expect(result.applied?.note).toContain("removed");
  });
});
