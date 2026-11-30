import { describe, expect, it } from "vitest";
import { bulletTextMap } from "@/lib/resume";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { factsOffResume, loadMemory } from "@/lib/tutor/memory";
import { FOLDER_LABEL } from "@/lib/tutor/aboutMeTree";
import type { Fact } from "@/lib/types";
import { fakeMemoryStore, seedFact } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const ON_RESUME = [...bulletTextMap(FIXTURE_MASTER).values()][0];

const fact = (text: string, over: Partial<Fact> = {}): Fact =>
  ({
    id: text, text, source: "manual", active: true, resume_id: null, bullet_id: null, entry_id: null,
    experience_id: null, message_id: null, created_at: "2026-11-20T15:00:00.000Z", updated_at: "2026-11-20T15:00:00.000Z",
    ...over,
  }) as Fact;

describe("factsOffResume: a copy of a resume bullet is not shown twice", () => {
  it("hides a fact whose text equals a master bullet, ignoring case, spacing and trailing punctuation", () => {
    const copy = fact(`  ${ON_RESUME.toUpperCase()}.  `);
    expect(factsOffResume([copy], FIXTURE_MASTER)).toEqual([]);
  });

  it("keeps a similar but different fact", () => {
    const similar = fact(`${ON_RESUME} across three teams`);
    expect(factsOffResume([similar], FIXTURE_MASTER)).toEqual([similar]);
  });

  it("keeps a fact that is not on the resume at all", () => {
    const dean = fact("Dean's List every semester");
    expect(factsOffResume([dean], FIXTURE_MASTER)).toEqual([dean]);
  });

  it("hides only the copies and keeps the rest in order", () => {
    const copy = fact(ON_RESUME, { id: "copy" });
    const keep = fact("Dean's List every semester", { id: "keep" });
    expect(factsOffResume([copy, keep], FIXTURE_MASTER).map((f) => f.id)).toEqual(["keep"]);
  });

  it("with no master, leaves every fact in", () => {
    const copy = fact(ON_RESUME);
    expect(factsOffResume([copy], null)).toEqual([copy]);
    expect(factsOffResume([copy], undefined)).toEqual([copy]);
  });
});

describe("loadMemory: the About Me memory hides copies, the database keeps them", () => {
  it("returns the memory without the on-resume copy, and the row is still in the store", async () => {
    const { store, state } = fakeMemoryStore();
    seedFact(state, ME, { text: ON_RESUME, source: "resume" });
    seedFact(state, ME, { text: "Dean's List every semester", source: "manual" });

    const memory = await loadMemory(store, ME, FIXTURE_MASTER);

    expect(memory.facts.map((f) => f.text)).toEqual(["Dean's List every semester"]);
    expect(state.facts.map((f) => f.text).sort()).toEqual([ON_RESUME, "Dean's List every semester"].sort());
    expect((await store.listFacts(ME)).length).toBe(2);
  });

  it("without a master, returns every fact", async () => {
    const { store, state } = fakeMemoryStore();
    seedFact(state, ME, { text: ON_RESUME, source: "resume" });
    expect((await loadMemory(store, ME)).facts).toHaveLength(1);
  });
});

describe("About Me folder label", () => {
  it("names the loose-facts folder Other things you've told me", () => {
    expect(FOLDER_LABEL.unsorted).toBe("Other things you've told me");
  });
});
