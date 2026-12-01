import { describe, expect, it } from "vitest";
import { MemoryPatchSchema } from "@/lib/tutor/api-contract";
import { clampPriorityList, PRIORITY_MAX_CHARS, PRIORITY_MAX_ITEMS, trimPriorityList } from "@/lib/tutor/priorities";
import { toProfile } from "@/lib/tutor/memory";

const LONG = "Several bullets run 28–35 words, so the line-by-line read slows down and the key result gets buried. ".repeat(4);

describe("priorities: the PATCH schema accepts model-written lists", () => {
  it("passes a profile PATCH with the real long items (over 200 chars, under 600)", () => {
    const item = LONG.trim();
    expect(item.length).toBeGreaterThan(200);
    expect(item.length).toBeLessThanOrEqual(PRIORITY_MAX_CHARS);
    const r = MemoryPatchSchema.safeParse({ op: "profile", priorities: { gaps: [item, item], strengths: [item] } });
    expect(r.success).toBe(true);
  });

  it("trims whitespace and drops empty items before validating", () => {
    const r = MemoryPatchSchema.safeParse({ op: "profile", priorities: { gaps: ["  a gap  ", "", "   "] } });
    expect(r.success).toBe(true);
    if (r.success && r.data.op === "profile") expect(r.data.priorities?.gaps).toEqual(["a gap"]);
  });

  it("accepts up to 20 items and rejects 21", () => {
    const twenty = Array.from({ length: PRIORITY_MAX_ITEMS }, (_, i) => `gap ${i}`);
    expect(MemoryPatchSchema.safeParse({ op: "profile", priorities: { gaps: twenty } }).success).toBe(true);
    const twentyOne = [...twenty, "one more"];
    expect(MemoryPatchSchema.safeParse({ op: "profile", priorities: { gaps: twentyOne } }).success).toBe(false);
  });

  it("rejects an item over 600 chars (the writer clamps it; the API does not)", () => {
    const over = "x".repeat(PRIORITY_MAX_CHARS + 1);
    expect(MemoryPatchSchema.safeParse({ op: "profile", priorities: { strengths: [over] } }).success).toBe(false);
  });

  it("the other profile lists keep their 200-char limit", () => {
    expect(MemoryPatchSchema.safeParse({ op: "profile", goals: ["x".repeat(201)] }).success).toBe(false);
  });
});

describe("priorities: the writer clamps to the same limits", () => {
  it("clampPriorityList cuts an over-long item to 600 chars", () => {
    const [out] = clampPriorityList(["y".repeat(900)]);
    expect(out.length).toBe(PRIORITY_MAX_CHARS);
  });

  it("clamped output always passes the PATCH schema", () => {
    const raw = [LONG, "z".repeat(5000), "   ", 42, ...Array.from({ length: 30 }, (_, i) => `item ${i}`)];
    const clamped = clampPriorityList(raw);
    expect(clamped.length).toBe(PRIORITY_MAX_ITEMS);
    expect(MemoryPatchSchema.safeParse({ op: "profile", priorities: { gaps: clamped, strengths: clamped } }).success).toBe(true);
  });

  it("trimPriorityList trims and drops empties without truncating", () => {
    expect(trimPriorityList([" a ", "", 3, "b".repeat(700)])).toEqual(["a", "b".repeat(700)]);
  });

  it("the read side clamps stored legacy rows so an edit round-trips", () => {
    const legacy = { strengths: ["s".repeat(900)], gaps: Array.from({ length: 25 }, (_, i) => ` g${i} `) };
    const profile = toProfile({
      summary: "",
      goals: [],
      avoid: [],
      skills: [],
      settings: {},
      priorities: legacy,
      data_consent: false,
      onboarded_at: null,
      day_summary: null,
      day_summary_at: null,
    } as never);
    expect(profile.priorities.strengths[0].length).toBe(PRIORITY_MAX_CHARS);
    expect(profile.priorities.gaps.length).toBe(PRIORITY_MAX_ITEMS);
    const { strengths, gaps } = profile.priorities;
    expect(MemoryPatchSchema.safeParse({ op: "profile", priorities: { strengths, gaps } }).success).toBe(true);
  });
});
