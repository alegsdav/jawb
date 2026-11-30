import { describe, expect, it } from "vitest";
import { backfillExperiences, backfillNeeded, isExperienceSection, runBackfill } from "@/lib/tutor/backfill";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { applyPatch, deleteAllMemory, MemoryError, undoFact, updateFactText } from "@/lib/tutor/memory";
import type { Fact, Item, Resume, Section } from "@/lib/types";
import { fakeMemoryStore, seedExperience, seedFact } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";

const item = (id: string, title = id): Item => ({ id, title, subtitle: "", location: "", dates: "", bullets: [] });

/** A master with the given sections, each as [heading, entry ids]. */
const masterWith = (sections: [string, string[]][]): Resume => ({
  header: { name: "Maya", contact: "" },
  sections: sections.map(([title, ids], i): Section => ({ id: `sec${i}`, title, items: ids.map((id) => item(id)) })),
});

async function expectStatus(p: Promise<unknown>, status: number) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(MemoryError);
  expect((err as MemoryError).status).toBe(status);
}

describe("sections that are not experiences", () => {
  it.each(["Skills", "Technical Skills", "Interests", "Languages", "Coursework", "Relevant Coursework", "Summary", "Objective", "Profile", "Certifications"])(
    "%s is skipped",
    (heading) => {
      expect(isExperienceSection(heading)).toBe(false);
      const master = masterWith([[heading, ["skillx01"]]]);
      expect(backfillExperiences(master, [], []).toCreate).toEqual([]);
      expect(backfillNeeded(master, [])).toBe(false);
    },
  );

  it("Honors & Awards is kept, as kind other", () => {
    const plan = backfillExperiences(masterWith([["Honors & Awards", ["honor001"]]]), [], []);
    expect(plan.toCreate.map((e) => [e.entry_id, e.kind])).toEqual([["honor001", "other"]]);
  });

  it("an experience can't be attached to an entry in a skipped section (404)", async () => {
    const { store, state } = fakeMemoryStore();
    const master = masterWith([["Skills", ["skill001"]]]);
    await expectStatus(
      applyPatch(store, ME, { op: "experience.upsert", experience: { kind: "work", title: "x", entry_id: "skill001" } }, master),
      404,
    );
    expect(state.experiences).toHaveLength(0);
  });

  it("creates no experience for the fixture's entries under skipped headings (none are in the fixture)", () => {
    expect(backfillExperiences(FIXTURE_MASTER, [], []).toCreate).toHaveLength(5);
  });
});

describe("unlinking: an experience whose entry left the resume becomes 'Not on resume'", () => {
  it("plans the unlink and reports it as needed", () => {
    const { state } = fakeMemoryStore();
    const gone = seedExperience(state, ME, { kind: "work", title: "Old job", entry_id: "gone1234" });
    expect(backfillNeeded(FIXTURE_MASTER, [gone])).toBe(true);
    const plan = backfillExperiences(FIXTURE_MASTER, [gone], []);
    expect(plan.toUnlink).toEqual([gone.id]);
  });

  it("deletes an experience whose entry moved into a skipped section when it holds nothing", () => {
    const { state } = fakeMemoryStore();
    const moved = seedExperience(state, ME, { kind: "work", title: "Was a job", entry_id: "skill001" });
    const master = masterWith([["Skills", ["skill001"]]]);
    expect(backfillNeeded(master, [moved])).toBe(true);
    expect(backfillExperiences(master, [moved], []).toDelete).toEqual([moved.id]);
    expect(backfillExperiences(master, [moved], []).toUnlink).toEqual([]);
  });

  it("unlinks it instead when a fact still belongs to it", () => {
    const { state } = fakeMemoryStore();
    const moved = seedExperience(state, ME, { kind: "work", title: "Was a job", entry_id: "skill001" });
    const master = masterWith([["Skills", ["skill001"]]]);
    const held = [{ id: "f1", experience_id: moved.id, entry_id: null } as unknown as Fact];
    expect(backfillExperiences(master, [moved], held)).toMatchObject({ toDelete: [], toUnlink: [moved.id] });
  });

  it("runBackfill unlinks (never deletes) and a second run changes nothing", async () => {
    const { store, state } = fakeMemoryStore();
    const gone = seedExperience(state, ME, { kind: "work", title: "Old job", entry_id: "gone1234" });
    const result = await runBackfill(store, ME, FIXTURE_MASTER);
    expect(result.unlinked).toBe(1);
    const kept = state.experiences.find((e) => e.id === gone.id);
    expect(kept?.entry_id).toBeNull();
    expect(kept?.title).toBe("Old job");
    expect(await runBackfill(store, ME, FIXTURE_MASTER)).toEqual({ created: 0, unlinked: 0, linked: 0, deleted: 0 });
  });

  it("with no master at all, nothing is unlinked", async () => {
    const { store, state } = fakeMemoryStore();
    const kept = seedExperience(state, ME, { kind: "work", title: "Job", entry_id: "entlumen" });
    await runBackfill(store, ME, null);
    expect(state.experiences.find((e) => e.id === kept.id)?.entry_id).toBe("entlumen");
  });
});

describe("mirrored experiences can't be deleted or re-pointed while they are on the resume", () => {
  it("refuses to delete an experience with an entry (409), keeps it and its facts", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    const f = seedFact(state, ME, { text: "Cut ETL time", source: "manual", experience_id: exp.id });
    await expectStatus(applyPatch(store, ME, { op: "experience.delete", id: exp.id }, FIXTURE_MASTER), 409);
    expect(state.experiences).toHaveLength(1);
    expect(state.facts.find((x) => x.id === f.id)?.experience_id).toBe(exp.id);
  });

  it("the fact under a mirrored experience can still be deleted", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    const f = seedFact(state, ME, { text: "Cut ETL time", source: "manual", experience_id: exp.id });
    await applyPatch(store, ME, { op: "fact.delete", id: f.id }, FIXTURE_MASTER);
    expect(state.facts).toHaveLength(0);
  });

  it("after the entry is removed from the resume (unlinked), the experience can be deleted", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Old job", entry_id: "gone1234" });
    await runBackfill(store, ME, FIXTURE_MASTER);
    await applyPatch(store, ME, { op: "experience.delete", id: exp.id }, FIXTURE_MASTER);
    expect(state.experiences.some((e) => e.id === exp.id)).toBe(false);
  });

  it("refuses to change or clear the entry of a mirrored experience (409)", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    await expectStatus(
      applyPatch(store, ME, { op: "experience.upsert", experience: { id: exp.id, kind: "work", title: "Lumen", entry_id: "entcampu" } }, FIXTURE_MASTER),
      409,
    );
    await expectStatus(
      applyPatch(store, ME, { op: "experience.upsert", experience: { id: exp.id, kind: "work", title: "Lumen", entry_id: null } }, FIXTURE_MASTER),
      409,
    );
    expect(state.experiences[0].entry_id).toBe("entlumen");
  });

  it("still lets the student edit a mirrored experience's title and dates", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    const r = await applyPatch(
      store, ME,
      { op: "experience.upsert", experience: { id: exp.id, kind: "work", title: "Data intern", dates: "Summer 2025", entry_id: "entlumen" } },
      FIXTURE_MASTER,
    );
    expect(r.experience).toMatchObject({ title: "Data intern", dates: "Summer 2025", entry_id: "entlumen" });
  });
});

describe("delete all memory and the resume", () => {
  it("re-derives the on-resume experiences on the next read (they come from the resume, which is kept)", async () => {
    const { store, state } = fakeMemoryStore();
    seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    seedExperience(state, ME, { kind: "other", title: "Volunteer tutor" });
    await deleteAllMemory(store, ME);
    expect(state.experiences).toEqual([]);

    const result = await runBackfill(store, ME, FIXTURE_MASTER);
    expect(result.created).toBe(5);
    expect(state.experiences.map((e) => e.entry_id).filter(Boolean)).toHaveLength(5);
    // The not-on-resume experience is gone for good.
    expect(state.experiences.some((e) => e.title === "Volunteer tutor")).toBe(false);
  });
});

describe("fact linking is computed on every read", () => {
  it("links an unlinked fact even when every experience already exists", async () => {
    const { store, state } = fakeMemoryStore();
    for (const entry of ["entlumen", "entcampu", "enttrail", "entrobo1", "entuwedu"]) {
      seedExperience(state, ME, { kind: "work", title: entry, entry_id: entry });
    }
    const f = seedFact(state, ME, { text: "Led a team", source: "manual", entry_id: "entrobo1" });
    expect(backfillNeeded(FIXTURE_MASTER, state.experiences)).toBe(false);
    const result = await runBackfill(store, ME, FIXTURE_MASTER);
    expect(result).toEqual({ created: 0, unlinked: 0, linked: 1, deleted: 0 });
    expect(state.facts.find((x) => x.id === f.id)?.experience_id).toBe(state.experiences.find((e) => e.entry_id === "entrobo1")?.id);
  });
});

describe("stale embeddings are cleared whenever the text changes", () => {
  it("updateFactText clears the embedding in the same write", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Knows Python", source: "manual", embedding: [1, 0, 0] });
    await updateFactText(store, ME, f.id, "Knows Python and SQL");
    expect(state.embeddings.has(f.id)).toBe(false);
  });

  it("fact.upsert with a changed text clears it; with the same text it is kept", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Knows Python", source: "manual", embedding: [1, 0, 0] });
    await applyPatch(store, ME, { op: "fact.upsert", fact: { id: f.id, text: "Knows Python" } }, FIXTURE_MASTER);
    expect(state.embeddings.has(f.id)).toBe(true);
    await applyPatch(store, ME, { op: "fact.upsert", fact: { id: f.id, text: "Knows Python and Go" } }, FIXTURE_MASTER);
    expect(state.embeddings.has(f.id)).toBe(false);
  });

  it("an undo that restores previous text clears it", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Cut the job by 6 hours", source: "tutor", embedding: [0, 1, 0] });
    await undoFact(store, ME, f.id, "Cut the job by 4 hours");
    expect(state.embeddings.has(f.id)).toBe(false);
  });
});
