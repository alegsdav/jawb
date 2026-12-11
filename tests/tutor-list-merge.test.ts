import { describe, expect, it } from "vitest";
import type { MemoryPatch } from "@/lib/tutor/api-contract";
import { mergeListEdit, rebaseListOp, withListBase, withListsApplied, type ProfileOp } from "@/lib/tutor/listMerge";
import type { Memory, TutorProfile } from "@/lib/tutor/types";

const profile = (over: Partial<TutorProfile> & { strengths?: string[]; gaps?: string[] } = {}): TutorProfile => {
  const { strengths = [], gaps = [], ...rest } = over;
  return {
    summary: "",
    goals: [],
    avoid: [],
    skills: [],
    settings: {},
    data_consent: false,
    onboarded_at: null,
    ...rest,
    priorities: { strengths, gaps, weakest_bullet_ids: [] },
  };
};

const memoryWith = (p: TutorProfile): Memory => ({ profile: p, experiences: [], facts: [], saved_bullets: [], day_summary: "" });

describe("mergeListEdit", () => {
  it("adds an item the edit added", () => {
    expect(mergeListEdit(["A"], ["A", "B"], ["A"])).toEqual(["A", "B"]);
  });

  it("removes an item the edit removed", () => {
    expect(mergeListEdit(["A", "B"], ["A"], ["A", "B"])).toEqual(["A"]);
  });

  it("treats a rename as a remove plus an add, with the new name at the end", () => {
    expect(mergeListEdit(["Python"], ["Py"], ["Python", "SQL"])).toEqual(["SQL", "Py"]);
  });

  it("re-adds an item when its removal is undone", () => {
    expect(mergeListEdit(["A"], ["A", "B"], ["A"])).toEqual(["A", "B"]);
  });

  it("dedupes case-insensitively and ignores surrounding spaces", () => {
    expect(mergeListEdit([], ["python"], ["Python"])).toEqual(["Python"]);
    expect(mergeListEdit([], [" SQL "], ["sql"])).toEqual(["sql"]);
  });

  it("keeps a rename that only changes the capitals", () => {
    expect(mergeListEdit(["python", "SQL"], ["Python", "SQL"], ["python", "SQL", "Figma"])).toEqual(["SQL", "Figma", "Python"]);
  });

  it("keeps items another tab added", () => {
    expect(mergeListEdit(["A"], ["A", "B"], ["A", "C"])).toEqual(["A", "C", "B"]);
  });

  it("keeps the server's order and does not reorder on a removal", () => {
    expect(mergeListEdit(["A"], [], ["Z", "A", "Y"])).toEqual(["Z", "Y"]);
  });

  it("appends added items in the order they were edited", () => {
    expect(mergeListEdit(["A"], ["A", "C", "D"], ["X", "A", "Y"])).toEqual(["X", "A", "Y", "C", "D"]);
  });

  it("does not add an item that is already on the server", () => {
    expect(mergeListEdit(["A"], ["A", "B"], ["A", "B"])).toEqual(["A", "B"]);
  });
});

describe("withListBase", () => {
  it("copies the stored lists the op sends, and only those", () => {
    const p = profile({ goals: ["G"], skills: ["S"], strengths: ["St"], gaps: ["Gp"], avoid: ["Av"] });
    const op: MemoryPatch = { op: "profile", goals: ["G", "H"], priorities: { strengths: ["St"] } };
    expect(withListBase(op, p)).toEqual({ op: "profile", goals: ["G", "H"], priorities: { strengths: ["St"] }, base: { goals: ["G"], strengths: ["St"] } });
  });

  it("leaves an op without lists, and any other op, unchanged", () => {
    const p = profile({ goals: ["G"] });
    const settings: MemoryPatch = { op: "profile", settings: { brutal: true } };
    expect(withListBase(settings, p)).toBe(settings);
    const bullet: MemoryPatch = { op: "bullet.delete", id: "00000000-0000-4000-8000-000000000001" };
    expect(withListBase(bullet, p)).toBe(bullet);
  });
});

describe("undo of a removal", () => {
  it("merges with a list another tab moved, instead of restoring the stale list", () => {
    const op = withListBase({ op: "profile", goals: ["A", "B"] }, profile({ goals: ["A", "C"] }), { goals: ["A"] });
    expect(op).toEqual({ op: "profile", goals: ["A", "B"], base: { goals: ["A"] } });
    expect(rebaseListOp(op as ProfileOp, memoryWith(profile({ goals: ["A", "C"] })))).toEqual({
      op: "profile",
      goals: ["A", "C", "B"],
      base: { goals: ["A", "C"] },
    });
  });
});

describe("rebaseListOp", () => {
  it("merges the edit into the fresh list and makes the fresh list the new base", () => {
    const op: ProfileOp = { op: "profile", skills: ["SQL", "Figma"], base: { skills: ["SQL"] } };
    const fresh = memoryWith(profile({ skills: ["SQL", "Python"] }));
    expect(rebaseListOp(op, fresh)).toEqual({ op: "profile", skills: ["SQL", "Python", "Figma"], base: { skills: ["SQL", "Python"] } });
  });

  it("rebases the priority lists against the stored priorities", () => {
    const op: ProfileOp = { op: "profile", priorities: { gaps: [] }, base: { gaps: ["Tests"] } };
    const fresh = memoryWith(profile({ strengths: ["Ships"], gaps: ["Tests", "Docs"] }));
    expect(rebaseListOp(op, fresh)).toEqual({ op: "profile", priorities: { gaps: ["Docs"] }, base: { gaps: ["Tests", "Docs"] } });
  });

  it("does not change the op it was given", () => {
    const op: ProfileOp = { op: "profile", goals: ["B"], base: { goals: ["A"] } };
    rebaseListOp(op, memoryWith(profile({ goals: ["A", "C"] })));
    expect(op).toEqual({ op: "profile", goals: ["B"], base: { goals: ["A"] } });
  });
});

describe("withListsApplied", () => {
  it("shows the lists on top of a memory, keeping the other priorities", () => {
    const base = memoryWith(profile({ goals: ["G"], strengths: ["Ships"], gaps: ["Tests"] }));
    const out = withListsApplied(base, { op: "profile", goals: ["G", "H"], priorities: { gaps: ["Docs"] } });
    expect(out.profile.goals).toEqual(["G", "H"]);
    expect(out.profile.priorities).toEqual({ strengths: ["Ships"], gaps: ["Docs"], weakest_bullet_ids: [] });
    expect(base.profile.goals).toEqual(["G"]);
  });
});
