import { describe, expect, it } from "vitest";
import {
  applyDocOp, cloneEntryTemplate, type DocOpContext, type DocOpResult, type EntryTemplate, type LibraryUpdate,
} from "@/lib/tutor/docOps";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";

// Step 0: the signatures and types only. Workstream A replaces the throwing bodies; these tests then change.
describe("docOps (Step 0 signatures)", () => {
  it("exports the operations", () => {
    expect(typeof applyDocOp).toBe("function");
    expect(typeof cloneEntryTemplate).toBe("function");
  });

  it("describes each library update with the memory op it maps to", () => {
    const updates: LibraryUpdate[] = [
      { op: "experience.offResume", experience_id: "e1", bullets: ["Built a thing"] },
      { op: "experience.toResume", experience_id: "e1", entry_id: "entnew1" },
      { op: "bullet.toResume", saved_bullet_id: "s1", entry_id: "entnew1", bullet_id: "bulnew1" },
      { op: "bullet.offResume", bullet_id: "bulnew1", experience_id: "e1", text: "Built a thing" },
    ];
    expect(updates.map((u) => u.op)).toEqual([
      "experience.offResume", "experience.toResume", "bullet.toResume", "bullet.offResume",
    ]);
  });

  it("types the context, the result and the entry template", () => {
    const ctx: DocOpContext = { experiences: [], savedBullets: [] };
    const template: EntryTemplate = { blocks: [] };
    const result: DocOpResult | null = null;
    expect(ctx.experiences).toEqual([]);
    expect(template.blocks).toEqual([]);
    expect(result).toBeNull();
  });

  it("is not implemented yet", () => {
    expect(() => cloneEntryTemplate(FIXTURE_MASTER, "secexper")).toThrow("not implemented: workstream A");
  });
});
