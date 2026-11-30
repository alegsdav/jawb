import { describe, expect, it } from "vitest";
import { bulletTextMap } from "@/lib/resume";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { loadMemory } from "@/lib/tutor/memory";
import { FOLDER_LABEL } from "@/lib/tutor/aboutMeTree";
import { fakeMemoryStore, seedFact } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const ON_RESUME = [...bulletTextMap(FIXTURE_MASTER).values()][0];

describe("loadMemory returns every fact, copies of resume bullets included", () => {
  it("a fact that copies a resume bullet is still returned; About Me decides what to show", async () => {
    const { store, state } = fakeMemoryStore();
    seedFact(state, ME, { text: ON_RESUME, source: "resume" });
    seedFact(state, ME, { text: "Dean's List every semester", source: "manual" });

    const memory = await loadMemory(store, ME);

    expect(memory.facts.map((f) => f.text).sort()).toEqual([ON_RESUME, "Dean's List every semester"].sort());
    expect((await store.listFacts(ME)).length).toBe(2);
  });

  it("returns the profile, experiences and saved bullets as they are stored", async () => {
    const { store } = fakeMemoryStore();
    const memory = await loadMemory(store, ME);
    expect(memory.experiences).toEqual([]);
    expect(memory.saved_bullets).toEqual([]);
    expect(memory.profile.goals).toEqual([]);
  });
});

describe("About Me folder label", () => {
  it("names the loose-facts folder Other things you've told me", () => {
    expect(FOLDER_LABEL.unsorted).toBe("Other things you've told me");
  });
});
