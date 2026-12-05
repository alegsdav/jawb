import { describe, expect, it } from "vitest";
import { jobPlan } from "@/lib/tutor/jobPlan";
import type { PostingBreakdown } from "@/lib/posting/breakdown";
import type { MatchMap } from "@/lib/posting/match";

const breakdown: PostingBreakdown = {
  version: 1,
  overview: "Data analyst intern.",
  requirements: [
    { id: "r1", kind: "responsibility", text: "Build dashboards", weight: "must", order: 0, repeated: false },
    { id: "r2", kind: "qualification", text: "SQL", weight: "must", order: 1, repeated: false },
    { id: "r3", kind: "qualification", text: "Tableau", weight: "nice", order: 2, repeated: false },
  ],
  screening_terms: [],
  source_hash: "hash",
  created_at: "2026-12-01T10:00:00.000Z",
};

const match: MatchMap = {
  version: 1,
  requirements: [
    { requirement_id: "r1", status: "matched", evidence: [], on_page: true, reason: "" },
    { requirement_id: "r2", status: "not_shown", evidence: [], on_page: false, reason: "" },
    { requirement_id: "r3", status: "not_shown", evidence: [], on_page: false, reason: "" },
  ],
  bullets: [
    { bullet_id: "b1", fit: "red", requirement_ids: [], reason: "" },
    { bullet_id: "b2", fit: "yellow", requirement_ids: [], reason: "" },
    { bullet_id: "b3", fit: "red", requirement_ids: [], reason: "" },
  ],
  inputs_hash: "inputs",
  created_at: "2026-12-01T10:00:00.000Z",
};

describe("jobPlan (client)", () => {
  it("counts red and yellow only for bullets in onCopy when given the copy's bullet ids", () => {
    expect(jobPlan({ breakdown, match }, new Set(["b1", "b2"]))).toMatchObject({ red: 1, yellow: 1 });
    expect(jobPlan({ breakdown, match })).toMatchObject({ red: 2, yellow: 1 });
  });

  it("counts missing must-haves and nice-to-haves from requirements whose status is not_shown", () => {
    expect(jobPlan({ breakdown, match })).toMatchObject({ missingMust: 1, missingNice: 1 });
    expect(jobPlan({ breakdown, match: null })).toMatchObject({ missingMust: 2, missingNice: 1 });
  });

  it("is mustCovered only when every must-have responsibility has a status other than not_shown", () => {
    expect(jobPlan({ breakdown, match }).mustCovered).toBe(true);
    const uncovered: MatchMap = {
      ...match,
      requirements: match.requirements.map((r) => (r.requirement_id === "r1" ? { ...r, status: "not_shown" } : r)),
    };
    expect(jobPlan({ breakdown, match: uncovered }).mustCovered).toBe(false);
  });
});
