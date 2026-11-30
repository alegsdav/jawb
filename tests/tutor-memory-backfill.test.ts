import { describe, expect, it, vi } from "vitest";
import { backfillExperiences, backfillNeeded, kindForSection, looksLikeDates, masterEntryIds, runBackfill } from "@/lib/tutor/backfill";
import { paragraph } from "@/lib/doc/model";
import { withDoc } from "@/lib/resume";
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
    expect(backfillExperiences(empty, [], [])).toEqual({ toCreate: [], toUnlink: [], toDelete: [], toRefresh: [], relink: [], toSwap: [], factLinks: [] });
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

describe("looksLikeDates", () => {
  it.each(["June 2026 - Present", "Aug. 2026 - Present", "Dec. 2024 – June 2025", "Expected June 2028", "2024", "2024-Expected June 2028", "Summer 2025", "Present", "–"])(
    "reads %j as dates",
    (text) => expect(looksLikeDates(text)).toBe(true),
  );

  it.each(["Saratoga, CA", "Seattle, WA", "Fall River, MA", "Juneau, AK", "Marin County, CA", "Open source", "Remote", "Summer", ""])(
    "reads %j as a place",
    (text) => expect(looksLikeDates(text)).toBe(false),
  );
});

/** One work entry under an Experience heading, its two lines laid out as given (the entry's id is "e1"). */
function layoutMaster(first: string, second: string): Resume {
  return withDoc({ header: { name: "", contact: "" }, sections: [] }, {
    type: "doc",
    content: [
      paragraph("Experience", { attrs: { id: "h-exp", borderBottom: true } }),
      paragraph(first, { attrs: { id: "e1" } }),
      paragraph(second, { attrs: { id: "e1s" } }),
      { type: "bulletList", content: [{ type: "listItem", content: [paragraph("Built it", { attrs: { id: "e1b" } })] }] },
    ],
  });
}

describe("dates and location of a mirrored entry, by content", () => {
  it("dates on the first line (Org<TAB>Dates over Role<TAB>Location)", () => {
    const row = backfillExperiences(layoutMaster("Acme\tJune 2026 - Present", "Engineer\tSaratoga, CA"), [], []).toCreate[0];
    expect(row).toMatchObject({ title: "Engineer", org: "Acme", dates: "June 2026 - Present", location: "Saratoga, CA" });
  });

  it("dates on the second line (Org<TAB>Location over Role<TAB>Dates)", () => {
    const row = backfillExperiences(layoutMaster("Acme\tSaratoga, CA", "Engineer\tJune 2026 - Present"), [], []).toCreate[0];
    expect(row).toMatchObject({ title: "Engineer", org: "Acme", dates: "June 2026 - Present", location: "Saratoga, CA" });
  });

  it("a single line with dates and no place has no location", () => {
    const row = backfillExperiences(layoutMaster("Acme\tJune 2026 - Present", "Engineer"), [], []).toCreate[0];
    expect(row).toMatchObject({ dates: "June 2026 - Present", location: null });
  });
});

describe("runBackfill corrects swapped dates and location", () => {
  it("exchanges the values of a mirrored experience that is clearly swapped, and nothing else", async () => {
    const { store, state } = fakeMemoryStore();
    const swapped = seedExperience(state, ME, {
      kind: "work", title: "Software Engineering Intern", org: "Lumen Analytics", dates: "Seattle, WA", location: "Jun 2025 – Aug 2025", entry_id: "entlumen",
    });
    // Dates that look right (a year) are a user's edit: not touched, whatever the location holds.
    const edited = seedExperience(state, ME, { kind: "work", title: "Campus IT", dates: "Summer 2025", location: "Seattle, WA", entry_id: "entcampu" });
    // Not mirrored from the resume: never changed by the backfill.
    const loose = seedExperience(state, ME, { kind: "other", title: "Not on resume", dates: "Seattle, WA", location: "2024", entry_id: null });

    await runBackfill(store, ME, FIXTURE_MASTER);
    const at = (id: string) => state.experiences.find((e) => e.id === id);
    expect(at(swapped.id)).toMatchObject({ dates: "Jun 2025 – Aug 2025", location: "Seattle, WA" });
    expect(at(edited.id)).toMatchObject({ dates: "Summer 2025", location: "Seattle, WA" });
    expect(at(loose.id)).toMatchObject({ dates: "Seattle, WA", location: "2024" });

    await runBackfill(store, ME, FIXTURE_MASTER);
    expect(at(swapped.id)).toMatchObject({ dates: "Jun 2025 – Aug 2025", location: "Seattle, WA" });
  });

  it("the plan names the swapped experience and its corrected values", () => {
    const row = { id: "x1", kind: "work" as const, title: "Intern", org: "Lumen Analytics", dates: "Seattle, WA", location: "Jun 2025 – Aug 2025", entry_id: "entlumen", created_at: "", updated_at: "" };
    expect(backfillExperiences(FIXTURE_MASTER, [row], []).toSwap).toEqual([{ id: "x1", dates: "Jun 2025 – Aug 2025", location: "Seattle, WA" }]);
    expect(backfillNeeded(FIXTURE_MASTER, [row])).toBe(true);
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
