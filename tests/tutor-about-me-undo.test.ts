/**
 * The undo of a delete re-creates the row. A deleted row's id is gone, so the restore ops must never carry it: the
 * server answers with a new row, and the About Me tab swaps the temporary row for it.
 */
import { describe, expect, it } from "vitest";
import { restoreExperienceOps, restoreFactOps } from "@/lib/tutor/aboutMeTree";
import type { Fact } from "@/lib/types";
import type { Experience } from "@/lib/tutor/types";

const fact = (over: Partial<Fact> = {}): Fact => ({
  id: "deleted-fact-id", text: "Built a checker", source: "manual", active: true, resume_id: null, bullet_id: null,
  entry_id: null, experience_id: "exp-1", source_label: null, message_id: null, created_at: "", updated_at: "", ...over,
});

const exp: Experience = {
  id: "deleted-exp-id", kind: "work", title: "Intern", org: "Acme", dates: "2024", location: "Boston",
  entry_id: null, created_at: "", updated_at: "",
};

describe("restoreFactOps", () => {
  it("re-creates a deleted fact without its id", () => {
    const ops = restoreFactOps(fact());
    expect(ops).toEqual([{ op: "fact.upsert", fact: { text: "Built a checker", experience_id: "exp-1" } }]);
    expect(JSON.stringify(ops)).not.toContain("deleted-fact-id");
  });

  it("a fact with no experience is re-created with experience_id null", () => {
    expect(restoreFactOps(fact({ experience_id: null }))).toEqual([
      { op: "fact.upsert", fact: { text: "Built a checker", experience_id: null } },
    ]);
  });
});

describe("restoreExperienceOps", () => {
  const TMP = "tmp-abc12345";
  const kept = [{ id: "kept-fact", text: "Cut ETL time" }];
  const saved = [{ text: "Saved bullet" }];
  const ops = restoreExperienceOps(exp, TMP, kept, saved);

  it("creates the experience without the deleted id", () => {
    expect(ops[0]).toEqual({
      op: "experience.upsert",
      experience: { kind: "work", title: "Intern", org: "Acme", dates: "2024", location: "Boston", entry_id: null },
    });
    expect(JSON.stringify(ops[0])).not.toContain("deleted-exp-id");
  });

  it("links the kept facts and the saved bullets to the temporary id, never to the deleted id", () => {
    expect(ops.slice(1)).toEqual([
      { op: "fact.upsert", fact: { id: "kept-fact", text: "Cut ETL time", experience_id: TMP } },
      { op: "bullet.save", experience_id: TMP, text: "Saved bullet" },
    ]);
    expect(JSON.stringify(ops)).not.toContain("deleted-exp-id");
  });

  it("the experience comes first, so the temporary id is known before the ops that use it", () => {
    expect(ops[0].op).toBe("experience.upsert");
  });
});
