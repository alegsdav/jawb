import { describe, expect, it, vi } from "vitest";
import { backfillExperiences, backfillNeeded, kindForSection, masterEntryIds, runBackfill } from "@/lib/tutor/backfill";
import { cosine, dedupeFact, normalizeForDedupe } from "@/lib/tutor/memory";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import type { Fact, Resume } from "@/lib/types";
import type { Experience } from "@/lib/tutor/types";
import { fakeMemoryStore, seedExperience, seedFact } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const ENTRY_IDS = ["entlumen", "entcampu", "enttrail", "entrobo1", "entuwedu"];

/** Experiences as the database would hold them after a backfill (one per master entry). */
const asExperiences = (ids: string[]): Experience[] =>
  ids.map((entry_id, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, kind: "other", title: entry_id, org: null, dates: null,
    location: null, entry_id, created_at: "", updated_at: "",
  }));

const fact = (over: Partial<Fact> & { id: string; text: string }): Fact => ({
  source: "manual", active: true, resume_id: null, bullet_id: null, entry_id: null, experience_id: null, message_id: null,
  created_at: "", updated_at: "", ...over,
});

describe("kindForSection", () => {
  it.each([
    ["EXPERIENCE", "work"],
    ["Work Experience", "work"],
    ["Employment", "work"],
    ["Projects", "project"],
    ["Project Highlights", "project"],
    ["Leadership & Activities", "leadership"],
    ["Activities", "leadership"],
    ["Involvement", "leadership"],
    ["Volunteer Experience", "leadership"],
    ["Education", "education"],
    ["Skills", "other"],
    ["Honors & Awards", "other"],
    ["Networking", "other"],
    ["", "other"],
  ])("maps %j to %s", (heading, kind) => {
    expect(kindForSection(heading)).toBe(kind);
  });
});

describe("backfillExperiences", () => {
  it("creates one experience per master entry with the section's kind and the entry's role, org, dates and place", () => {
    const plan = backfillExperiences(FIXTURE_MASTER, [], []);
    expect(plan.toCreate.map((e) => e.entry_id)).toEqual(ENTRY_IDS);
    expect(plan.toCreate.map((e) => e.kind)).toEqual(["work", "work", "project", "leadership", "education"]);
    expect(plan.toCreate[0]).toEqual({
      kind: "work",
      title: "Software Engineering Intern",
      org: "Lumen Analytics",
      dates: "Jun 2025 – Aug 2025",
      location: "Seattle, WA",
      entry_id: "entlumen",
    });
  });

  it("is idempotent: entries that already have an experience are skipped", () => {
    const existing = asExperiences(ENTRY_IDS);
    const plan = backfillExperiences(FIXTURE_MASTER, existing, []);
    expect(plan.toCreate).toEqual([]);
    expect(backfillNeeded(FIXTURE_MASTER, existing)).toBe(false);
  });

  it("creates only the entries that are missing", () => {
    const plan = backfillExperiences(FIXTURE_MASTER, asExperiences(["entlumen", "enttrail"]), []);
    expect(plan.toCreate.map((e) => e.entry_id)).toEqual(["entcampu", "entrobo1", "entuwedu"]);
    expect(backfillNeeded(FIXTURE_MASTER, asExperiences(["entlumen"]))).toBe(true);
  });

  it("links unlinked facts to the experience of their entry_id, and leaves linked or unknown-entry facts alone", () => {
    const facts = [
      fact({ id: "f1", text: "Cut ETL runtime", entry_id: "entlumen" }),
      fact({ id: "f2", text: "Already linked", entry_id: "entlumen", experience_id: "some-experience" }),
      fact({ id: "f3", text: "Unknown entry", entry_id: "nope1234" }),
      fact({ id: "f4", text: "No entry" }),
    ];
    const plan = backfillExperiences(FIXTURE_MASTER, [], facts);
    expect(plan.factLinks).toEqual([{ fact_id: "f1", entry_id: "entlumen" }]);
  });

  it("links facts to experiences that this same plan creates", () => {
    const plan = backfillExperiences(FIXTURE_MASTER, [], [fact({ id: "f1", text: "Led a team", entry_id: "entrobo1" })]);
    expect(plan.factLinks).toEqual([{ fact_id: "f1", entry_id: "entrobo1" }]);
  });

  it("returns nothing for a master with no entries", () => {
    const empty: Resume = { header: { name: "", contact: "" }, sections: [] };
    expect(backfillExperiences(empty, [], [])).toEqual({ toCreate: [], toUnlink: [], toDelete: [], toRefresh: [], relink: [], factLinks: [] });
    expect(masterEntryIds(empty).size).toBe(0);
    expect(backfillNeeded(empty, [])).toBe(false);
  });
});

describe("runBackfill", () => {
  it("creates the experiences and links facts; a second run changes nothing", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Cut ETL runtime by 40%", source: "tutor", entry_id: "entlumen" });

    const first = await runBackfill(store, ME, FIXTURE_MASTER);
    expect(first).toEqual({ created: 5, unlinked: 0, linked: 1, deleted: 0 });
    expect(state.experiences.map((e) => e.entry_id)).toEqual(ENTRY_IDS);
    const lumen = state.experiences.find((e) => e.entry_id === "entlumen");
    expect(state.facts.find((x) => x.id === f.id)?.experience_id).toBe(lumen?.id);

    const second = await runBackfill(store, ME, FIXTURE_MASTER);
    expect(second).toEqual({ created: 0, unlinked: 0, linked: 0, deleted: 0 });
    expect(state.experiences).toHaveLength(5);
  });

  it("does nothing without a master resume", async () => {
    const { store, state } = fakeMemoryStore();
    expect(await runBackfill(store, ME, null)).toEqual({ created: 0, unlinked: 0, linked: 0, deleted: 0 });
    expect(state.experiences).toEqual([]);
  });

  it("treats a concurrent creation of the same experience (unique violation) as done", async () => {
    const { store, state } = fakeMemoryStore();
    const insert = store.insertExperience.bind(store);
    store.insertExperience = async (userId, row) => {
      if (row.entry_id === "entlumen") seedExperience(state, userId, { kind: "work", title: "Created elsewhere", entry_id: "entlumen" });
      return insert(userId, row);
    };
    const result = await runBackfill(store, ME, FIXTURE_MASTER);
    expect(result.created).toBe(4);
    expect(state.experiences.filter((e) => e.entry_id === "entlumen")).toHaveLength(1);
  });

  it("rethrows errors that are not a unique violation", async () => {
    const { store } = fakeMemoryStore();
    store.insertExperience = vi.fn(async () => {
      throw Object.assign(new Error("boom"), { code: "XX000" });
    });
    await expect(runBackfill(store, ME, FIXTURE_MASTER)).rejects.toThrow("boom");
  });
});

describe("dedupeFact", () => {
  const candidates = [
    fact({ id: "c1", text: "Knows Python." }),
    fact({ id: "c2", text: "Prefers backend work" }),
  ];

  it("normalizes case, whitespace and trailing punctuation", () => {
    expect(normalizeForDedupe("  Knows   PYTHON. ")).toBe("knows python");
  });

  it("matches an exact (normalized) duplicate without embedding", async () => {
    const embed = vi.fn(async () => [1, 0]);
    const id = await dedupeFact("knows python", candidates, embed, new Map([["c1", [1, 0]]]));
    expect(id).toBe("c1");
    expect(embed).not.toHaveBeenCalled();
  });

  it("matches a near duplicate by embedding cosine >= 0.92", async () => {
    const vectors = new Map([["c1", [1, 0, 0]], ["c2", [0, 1, 0]]]);
    const id = await dedupeFact("Likes backend engineering", candidates, async () => [0.99, 0.1, 0], vectors);
    expect(id).toBe("c1");
  });

  it("returns the most similar match when several pass the threshold", async () => {
    const vectors = new Map([["c1", [1, 0, 0]], ["c2", [0.97, 0.24, 0]]]);
    const id = await dedupeFact("x", candidates, async () => [0.98, 0.2, 0], vectors);
    expect(id).toBe("c2");
  });

  it("returns null below the threshold", async () => {
    const vectors = new Map([["c1", [1, 0, 0]], ["c2", [0, 1, 0]]]);
    expect(await dedupeFact("Something else", candidates, async () => [0.5, 0.5, 0], vectors)).toBeNull();
  });

  it("returns null without an embedding function or without vectors (no network needed)", async () => {
    const vectors = new Map([["c1", [1, 0, 0]]]);
    expect(await dedupeFact("Something else", candidates, undefined, vectors)).toBeNull();
    expect(await dedupeFact("Something else", candidates, async () => [1, 0, 0])).toBeNull();
  });

  it("returns null when the embedding call fails", async () => {
    const vectors = new Map([["c1", [1, 0, 0]]]);
    expect(await dedupeFact("Something else", candidates, async () => { throw new Error("offline"); }, vectors)).toBeNull();
  });

  it("ignores candidates that have no vector", async () => {
    const vectors = new Map([["c2", [1, 0, 0]]]);
    expect(await dedupeFact("x", candidates, async () => [1, 0, 0], vectors)).toBe("c2");
  });
});

describe("cosine", () => {
  it("is 1 for parallel, 0 for orthogonal and for empty or zero vectors", () => {
    expect(cosine([2, 0], [5, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([], [])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});
