import { describe, expect, it } from "vitest";
import { coverageSummary } from "@/lib/posting/coverage";
import type { PostingBreakdown, Requirement } from "@/lib/posting/breakdown";
import type { MatchMap, MatchStatus, RequirementMatch } from "@/lib/posting/match";

const req = (id: string, weight: Requirement["weight"], order: number, text = `Requirement ${id}`): Requirement => ({
  id, kind: "qualification", text, weight, order, repeated: false,
});

const breakdown = (requirements: Requirement[]): PostingBreakdown => ({
  version: 1,
  overview: "A role.",
  requirements,
  screening_terms: [],
  source_hash: "hash",
  created_at: "2026-01-01T00:00:00.000Z",
});

const match = (entries: [string, MatchStatus, string?][]): MatchMap => ({
  version: 1,
  requirements: entries.map(([requirement_id, status, reason]): RequirementMatch => ({
    requirement_id,
    status,
    evidence: [],
    on_page: false,
    reason: reason ?? `Reason for ${requirement_id}`,
  })),
  bullets: [],
  inputs_hash: "hash",
  created_at: "2026-01-01T00:00:00.000Z",
});

describe("coverage summary", () => {
  it("says all core requirements are covered, with the N=1 wording", () => {
    const b = breakdown([req("a", "must", 0), req("b", "must", 1), req("c", "must", 2)]);
    const m = match([["a", "matched"], ["b", "partial"], ["c", "matched"]]);
    expect(coverageSummary(b, m)?.sentence).toBe("You cover all 3 core requirements.");
    const one = breakdown([req("a", "must", 0)]);
    expect(coverageSummary(one, match([["a", "matched"]]))?.sentence).toBe("You cover the core requirement.");    expect(coverageSummary(one, match([["a", "not_shown"]]))?.sentence).toBe("The core requirement isn't shown yet: Requirement a.");
  });

  it("counts a missing match status as not shown, and names the first missing core requirement", () => {
    const b = breakdown([req("a", "must", 0), req("b", "must", 1, "ship a Terraform module.")]);
    const m = match([["a", "matched"]]);
    expect(coverageSummary(b, m)?.sentence).toBe("You cover 1 of 2 core requirements. Ship a Terraform module isn't shown yet.");
  });

  it("adds the count of the other missing core requirements", () => {
    const b = breakdown([
      req("a", "must", 0, "Lead the Q3 launch;"),
      req("b", "must", 1),
      req("c", "must", 2),
      req("d", "must", 3),
      req("e", "nice", 4, "Speak Dutch"),
    ]);
    const m = match([["a", "not_shown"], ["b", "matched"], ["c", "not_shown"], ["d", "partial"], ["e", "matched"]]);
    expect(coverageSummary(b, m)?.sentence).toBe(
      "You cover 2 of 4 core requirements. Lead the Q3 launch and 1 more aren't shown yet.",
    );
    const more = breakdown([req("a", "must", 0, "first thing"), req("b", "must", 1, "second thing"), req("c", "must", 2, "third thing!"), req("d", "must", 3)]);
    expect(coverageSummary(more, match([["d", "matched"]]))?.sentence).toBe(
      "You cover 1 of 4 core requirements. First thing and 2 more aren't shown yet.",
    );
  });

  it("falls back to every requirement as core when none is a must", () => {
    const b = breakdown([req("a", "nice", 0, "Go"), req("b", "nice", 1, "Rust")]);
    expect(coverageSummary(b, match([["a", "matched"], ["b", "matched"]]))?.sentence).toBe("You cover all 2 core requirements.");
    expect(coverageSummary(b, match([["a", "matched"]]))?.sentence).toBe("You cover 1 of 2 core requirements. Rust isn't shown yet.");
  });

  it("is null when either input is missing or there are no requirements", () => {
    const b = breakdown([req("a", "must", 0)]);
    const m = match([["a", "matched"]]);
    expect(coverageSummary(null, m)).toBeNull();
    expect(coverageSummary(b, null)).toBeNull();
    expect(coverageSummary(null, null)).toBeNull();
    expect(coverageSummary(breakdown([]), m)).toBeNull();
  });

  it("lists up to three reasons: core first, in posting order, skipping not shown, empty and repeated ones", () => {
    const b = breakdown([
      req("nice1", "nice", 0),
      req("must2", "must", 2),
      req("must1", "must", 1),
      req("must3", "must", 3),
      req("must4", "must", 4),
      req("must5", "must", 5),
      req("must6", "must", 6),
      req("must7", "must", 7),
    ]);
    const m = match([
      ["nice1", "matched", "Nice reason"],
      ["must1", "partial", "Must one"],
      ["must2", "matched", "Must two"],
      ["must3", "matched", "Must two"],
      ["must4", "matched", "   "],
      ["must5", "not_shown", "Hidden"],
      ["must6", "matched", "Must six"],
      ["must7", "matched", "Must seven"],
    ]);
    expect(coverageSummary(b, m)?.reasons).toEqual(["Must one", "Must two", "Must six"]);
  });

  it("returns no reasons when nothing is shown", () => {
    const b = breakdown([req("a", "must", 0), req("b", "must", 1)]);
    expect(coverageSummary(b, match([["a", "not_shown", "Nope"]]))?.reasons).toEqual([]);
  });

  it("keeps a deliberate lowercase start and survives malformed stored rows", () => {
    const b = breakdown([req("a", "must", 0), req("b", "must", 1, "iOS development")]);
    expect(coverageSummary(b, match([["a", "matched"]]))?.sentence).toBe("You cover 1 of 2 core requirements. iOS development isn't shown yet.");
    const bad = { ...match([["a", "matched"]]), requirements: [{ requirement_id: "a", status: "matched" }] } as unknown as MatchMap;
    expect(coverageSummary(b, bad)?.reasons).toEqual([]);
    const noText = breakdown([req("a", "must", 0), { ...req("b", "must", 1), text: undefined } as unknown as Requirement]);
    expect(coverageSummary(noText, match([["a", "matched"]]))?.sentence).toBe("You cover 1 of 2 core requirements. A requirement isn't shown yet.");
  });
});
