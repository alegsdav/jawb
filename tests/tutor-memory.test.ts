import { describe, expect, it, vi } from "vitest";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { applyPatch, deleteAllMemory, LIST_CONFLICT, loadMemory, memoryFailure, MemoryError, saveTutorFact, undoFact, updateFactText } from "@/lib/tutor/memory";
import { MemoryPatchSchema, type MemoryPatch } from "@/lib/tutor/api-contract";
import { fakeMemoryStore, seedBullet, seedExperience, seedFact, seedMessage } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

async function expectStatus(p: Promise<unknown>, status: number) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(MemoryError);
  expect((err as MemoryError).status).toBe(status);
}

describe("loadMemory", () => {
  it("creates the profile with defaults on first read and returns only this student's rows", async () => {
    const { store, state } = fakeMemoryStore();
    seedExperience(state, OTHER, { kind: "work", title: "Someone else's job" });
    seedFact(state, OTHER, { text: "Someone else's fact", source: "manual" });
    seedFact(state, ME, { text: "Knows SQL", source: "manual" });

    const memory = await loadMemory(store, ME);

    expect(memory.profile).toEqual({
      summary: "", goals: [], avoid: [], skills: [], settings: {}, priorities: { strengths: [], gaps: [], weakest_bullet_ids: [] },
      data_consent: false, onboarded_at: null,
    });
    expect(memory.experiences).toEqual([]);
    expect(memory.facts.map((f) => f.text)).toEqual(["Knows SQL"]);
    expect(memory.saved_bullets).toEqual([]);
    expect(state.profiles).toHaveLength(1);
  });
});

describe("applyPatch: profile", () => {
  it("writes only the fields it is given", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", goals: ["Data engineering internship"], settings: { brutal: true } }, FIXTURE_MASTER);
    await applyPatch(store, ME, { op: "profile", summary: "Junior CS student" }, FIXTURE_MASTER);
    const profile = (await loadMemory(store, ME)).profile;
    expect(profile.goals).toEqual(["Data engineering internship"]);
    expect(profile.settings).toEqual({ brutal: true });
    expect(profile.summary).toBe("Junior CS student");
    expect(profile.data_consent).toBe(false);
  });

  it("sets data_consent", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", data_consent: true }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).profile.data_consent).toBe(true);
  });
});

describe("applyPatch: experience.upsert", () => {
  it("creates a 'not on resume' experience with no entry id", async () => {
    const { store } = fakeMemoryStore();
    const r = await applyPatch(store, ME, { op: "experience.upsert", experience: { kind: "other", title: "Volunteer math tutor" } }, FIXTURE_MASTER);
    expect(r.experience).toMatchObject({ kind: "other", title: "Volunteer math tutor", entry_id: null });
  });

  it("creates an experience for an entry on the master", async () => {
    const { store } = fakeMemoryStore();
    const r = await applyPatch(
      store, ME,
      { op: "experience.upsert", experience: { kind: "work", title: "Lab assistant", entry_id: "entcampu" } },
      FIXTURE_MASTER,
    );
    expect(r.experience?.entry_id).toBe("entcampu");
  });

  it("rejects an entry id that is not on the master (404)", async () => {
    const { store } = fakeMemoryStore();
    await expectStatus(
      applyPatch(store, ME, { op: "experience.upsert", experience: { kind: "work", title: "x", entry_id: "nope1234" } }, FIXTURE_MASTER),
      404,
    );
    await expectStatus(
      applyPatch(store, ME, { op: "experience.upsert", experience: { kind: "work", title: "x", entry_id: "entlumen" } }, null),
      404,
    );
  });

  it("rejects a second experience for the same master entry (409)", async () => {
    const { store, state } = fakeMemoryStore();
    seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    await expectStatus(
      applyPatch(store, ME, { op: "experience.upsert", experience: { kind: "work", title: "Again", entry_id: "entlumen" } }, FIXTURE_MASTER),
      409,
    );
  });

  it("updates an owned experience in place", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "other", title: "Tutor", org: null });
    const r = await applyPatch(store, ME, { op: "experience.upsert", experience: { id: e.id, kind: "leadership", title: "Math tutor", org: "Learning center" } }, FIXTURE_MASTER);
    expect(r.experience).toMatchObject({ id: e.id, kind: "leadership", title: "Math tutor", org: "Learning center" });
  });

  it("refuses to update another student's experience (404) and writes nothing", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    await expectStatus(
      applyPatch(store, ME, { op: "experience.upsert", experience: { id: theirs.id, kind: "work", title: "Hacked" } }, FIXTURE_MASTER),
      404,
    );
    expect(state.experiences.find((x) => x.id === theirs.id)?.title).toBe("Theirs");
  });
});

describe("applyPatch: experience.delete", () => {
  it("deletes an owned experience with its saved bullets, and unlinks its facts", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "project", title: "Trailhead" });
    seedBullet(state, ME, e.id, "Added offline caching");
    const fact = seedFact(state, ME, { text: "Built offline caching", source: "manual", experience_id: e.id });

    await applyPatch(store, ME, { op: "experience.delete", id: e.id }, FIXTURE_MASTER);

    expect(state.experiences).toEqual([]);
    expect(state.bullets).toEqual([]);
    expect(state.facts.find((f) => f.id === fact.id)?.experience_id).toBeNull();
  });

  it("404s on another student's experience and keeps it", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    await expectStatus(applyPatch(store, ME, { op: "experience.delete", id: theirs.id }, FIXTURE_MASTER), 404);
    expect(state.experiences).toHaveLength(1);
  });
});

describe("applyPatch: fact.upsert", () => {
  it("adds a manual fact, linked to an owned experience (taking its master entry)", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    const r = await applyPatch(store, ME, { op: "fact.upsert", fact: { text: "Cut ETL time by 40%", experience_id: e.id } }, FIXTURE_MASTER);
    expect(r.fact).toMatchObject({ text: "Cut ETL time by 40%", source: "manual", active: true, experience_id: e.id, entry_id: "entlumen" });
  });

  it("adds a fact with a placeholder as a draft (inactive)", async () => {
    const { store } = fakeMemoryStore();
    const r = await applyPatch(store, ME, { op: "fact.upsert", fact: { text: "Cut latency by [N]%" } }, FIXTURE_MASTER);
    expect(r.fact?.active).toBe(false);
  });

  it("refuses a foreign experience on insert (404)", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    await expectStatus(applyPatch(store, ME, { op: "fact.upsert", fact: { text: "x", experience_id: theirs.id } }, FIXTURE_MASTER), 404);
    expect(state.facts).toHaveLength(0);
  });

  it("edits an owned fact's text and re-derives its active flag", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Knows Python", source: "manual" });
    const r = await applyPatch(store, ME, { op: "fact.upsert", fact: { id: f.id, text: "Knows Python and SQL [level]" } }, FIXTURE_MASTER);
    expect(r.fact).toMatchObject({ id: f.id, text: "Knows Python and SQL [level]", active: false });
  });

  it("links an owned fact to an owned experience, and unlinks it with null", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    const f = seedFact(state, ME, { text: "Knows Python", source: "manual" });
    const linked = await applyPatch(store, ME, { op: "fact.upsert", fact: { id: f.id, text: f.text, experience_id: e.id } }, FIXTURE_MASTER);
    expect(linked.fact).toMatchObject({ experience_id: e.id, entry_id: "entlumen" });
    const unlinked = await applyPatch(store, ME, { op: "fact.upsert", fact: { id: f.id, text: f.text, experience_id: null } }, FIXTURE_MASTER);
    expect(unlinked.fact).toMatchObject({ experience_id: null, entry_id: null });
  });

  it("refuses to edit another student's fact (404)", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedFact(state, OTHER, { text: "Theirs", source: "manual" });
    await expectStatus(applyPatch(store, ME, { op: "fact.upsert", fact: { id: theirs.id, text: "Mine now" } }, FIXTURE_MASTER), 404);
    expect(state.facts.find((x) => x.id === theirs.id)?.text).toBe("Theirs");
  });

  it("refuses to retype a fact that mirrors a resume bullet (400)", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, {
      text: "Built a checker", source: "resume", resume_id: "master", bullet_id: "bulletl1", entry_id: "entlumen",
    });
    await expectStatus(applyPatch(store, ME, { op: "fact.upsert", fact: { id: f.id, text: "Something else" } }, FIXTURE_MASTER), 400);
    const e = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    const r = await applyPatch(store, ME, { op: "fact.upsert", fact: { id: f.id, text: f.text, experience_id: e.id } }, FIXTURE_MASTER);
    expect(r.fact).toMatchObject({ experience_id: e.id, entry_id: "entlumen", bullet_id: "bulletl1" });
  });

  it("refuses an empty text (400)", async () => {
    const { store } = fakeMemoryStore();
    await expectStatus(applyPatch(store, ME, { op: "fact.upsert", fact: { text: "   " } }, FIXTURE_MASTER), 400);
  });
});

describe("applyPatch: fact.delete", () => {
  it("deletes an owned fact and 404s on another student's", async () => {
    const { store, state } = fakeMemoryStore();
    const mine = seedFact(state, ME, { text: "Mine", source: "manual" });
    const theirs = seedFact(state, OTHER, { text: "Theirs", source: "manual" });
    await applyPatch(store, ME, { op: "fact.delete", id: mine.id }, FIXTURE_MASTER);
    expect(state.facts.map((f) => f.id)).toEqual([theirs.id]);
    await expectStatus(applyPatch(store, ME, { op: "fact.delete", id: theirs.id }, FIXTURE_MASTER), 404);
    expect(state.facts).toHaveLength(1);
  });
});

describe("applyPatch: bullet.save and bullet.delete", () => {
  it("saves a bullet under an owned experience", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "project", title: "Trailhead" });
    const r = await applyPatch(store, ME, { op: "bullet.save", experience_id: e.id, text: "  Added sync conflict resolver  " }, FIXTURE_MASTER);
    expect(r.bullet).toMatchObject({ experience_id: e.id, text: "Added sync conflict resolver" });
  });

  it("refuses a bullet under another student's experience (404)", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    await expectStatus(applyPatch(store, ME, { op: "bullet.save", experience_id: theirs.id, text: "x" }, FIXTURE_MASTER), 404);
    expect(state.bullets).toHaveLength(0);
  });

  it("deletes an owned bullet and 404s on another student's", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "project", title: "Trailhead" });
    const mine = seedBullet(state, ME, e.id, "Mine");
    const theirOwner = seedExperience(state, OTHER, { kind: "project", title: "Theirs" });
    const theirs = seedBullet(state, OTHER, theirOwner.id, "Theirs");
    await applyPatch(store, ME, { op: "bullet.delete", id: mine.id }, FIXTURE_MASTER);
    expect(state.bullets.map((b) => b.id)).toEqual([theirs.id]);
    await expectStatus(applyPatch(store, ME, { op: "bullet.delete", id: theirs.id }, FIXTURE_MASTER), 404);
  });

  it("treats a malformed id as not found (404)", async () => {
    const { store } = fakeMemoryStore();
    await expectStatus(applyPatch(store, ME, { op: "bullet.delete", id: "not-a-uuid" }, FIXTURE_MASTER), 404);
    await expectStatus(applyPatch(store, ME, { op: "experience.delete", id: "nope" } as MemoryPatch, FIXTURE_MASTER), 404);
  });
});

describe("undoFact", () => {
  it("deletes a just-saved tutor fact when there is no previous text", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Junior CS major", source: "tutor", created_at: new Date().toISOString() });
    await undoFact(store, ME, f.id);
    expect(state.facts).toEqual([]);
  });

  it("refuses to delete a tutor fact saved longer ago than the undo window (400), so a stale undo can't remove an old fact", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Led a team of 4", source: "tutor", created_at: "2025-01-01T00:00:00Z" });
    await expect(undoFact(store, ME, f.id)).rejects.toMatchObject({ status: 400 });
    expect(state.facts).toHaveLength(1);
  });

  it("restores the previous text of a corrected tutor fact", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Cut the job by 6 hours", source: "tutor" });
    await undoFact(store, ME, f.id, "Cut the job by 4 hours");
    expect(state.facts.find((x) => x.id === f.id)?.text).toBe("Cut the job by 4 hours");
  });

  it("refuses to delete or restore a fact the tutor did not save (400)", async () => {
    const { store, state } = fakeMemoryStore();
    const manual = seedFact(state, ME, { text: "Knows SQL", source: "manual" });
    const resume = seedFact(state, ME, { text: "Built a checker", source: "resume", resume_id: "m", bullet_id: "b1" });
    await expectStatus(undoFact(store, ME, manual.id), 400);
    await expectStatus(undoFact(store, ME, resume.id, "Something older"), 400);
    expect(state.facts).toHaveLength(2);
    expect(state.facts.find((x) => x.id === manual.id)?.text).toBe("Knows SQL");
  });

  it("404s on another student's fact and on a malformed id", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedFact(state, OTHER, { text: "Theirs", source: "tutor" });
    await expectStatus(undoFact(store, ME, theirs.id), 404);
    await expectStatus(undoFact(store, ME, "not-a-uuid"), 404);
    expect(state.facts).toHaveLength(1);
  });

  it("refuses an empty previous text (400)", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Something", source: "tutor" });
    await expectStatus(undoFact(store, ME, f.id, "   "), 400);
  });
});

describe("deleteAllMemory", () => {
  it("deletes this student's tutor memory and keeps the resume and their other facts", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    seedBullet(state, ME, exp.id, "Saved for later");
    const msg = seedMessage(state, ME);
    seedFact(state, ME, { text: "Tutor fact", source: "tutor", message_id: msg, experience_id: exp.id });
    const manual = seedFact(state, ME, { text: "Knows SQL", source: "manual", experience_id: exp.id });
    seedFact(state, ME, { text: "Built a checker", source: "resume", resume_id: "master", bullet_id: "b1", entry_id: "entlumen" });
    await store.ensureProfile(ME);

    const theirExp = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    seedBullet(state, OTHER, theirExp.id, "Theirs");
    const theirMsg = seedMessage(state, OTHER);
    seedFact(state, OTHER, { text: "Their tutor fact", source: "tutor", message_id: theirMsg });
    await store.ensureProfile(OTHER);

    await deleteAllMemory(store, ME);

    expect(state.experiences.map((e) => e.user_id)).toEqual([OTHER]);
    expect(state.bullets.map((b) => b.user_id)).toEqual([OTHER]);
    expect(state.messages.map((m) => m.user_id)).toEqual([OTHER]);
    expect(state.profiles.map((p) => p.user_id)).toEqual([OTHER]);
    const mine = state.facts.filter((f) => f.user_id === ME);
    expect(mine.map((f) => f.text).sort()).toEqual(["Built a checker", "Knows SQL"]);
    expect(mine.find((f) => f.id === manual.id)?.experience_id).toBeNull();
    expect(state.facts.filter((f) => f.user_id === OTHER).map((f) => f.text)).toEqual(["Their tutor fact"]);
  });
});

describe("updateFactText", () => {
  it("returns the previous text and writes the new one", async () => {
    const { store, state } = fakeMemoryStore();
    const f = seedFact(state, ME, { text: "Cut the job by 4 hours", source: "tutor" });
    const r = await updateFactText(store, ME, f.id, "Cut the job by 6 hours");
    expect(r).toEqual({ fact: expect.objectContaining({ id: f.id, text: "Cut the job by 6 hours" }), previous_text: "Cut the job by 4 hours" });
  });
});

describe("saveTutorFact", () => {
  it("saves a tutor fact with the message it came from", async () => {
    const { store, state } = fakeMemoryStore();
    const msg = seedMessage(state, ME);
    const r = await saveTutorFact(store, ME, { text: "Junior CS major", message_id: msg });
    expect(r.duplicate).toBe(false);
    expect(r.fact).toMatchObject({ source: "tutor", message_id: msg, text: "Junior CS major" });
  });

  it("refuses a message that is not the student's (404)", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedMessage(state, OTHER);
    await expectStatus(saveTutorFact(store, ME, { text: "x", message_id: theirs }), 404);
    expect(state.facts).toHaveLength(0);
  });

  it("refuses an experience that is not the student's (404)", async () => {
    const { store, state } = fakeMemoryStore();
    const msg = seedMessage(state, ME);
    const theirs = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    await expectStatus(saveTutorFact(store, ME, { text: "x", experience_id: theirs.id, message_id: msg }), 404);
  });

  it("returns the existing fact instead of writing a duplicate", async () => {
    const { store, state } = fakeMemoryStore();
    const msg = seedMessage(state, ME);
    const existing = seedFact(state, ME, { text: "Knows Python.", source: "manual" });
    const r = await saveTutorFact(store, ME, { text: "  knows   python ", message_id: msg });
    expect(r).toEqual({ fact: expect.objectContaining({ id: existing.id }), duplicate: true });
    expect(state.facts).toHaveLength(1);
  });

  it("stores the embedding with a new fact", async () => {
    const { store, state } = fakeMemoryStore();
    const msg = seedMessage(state, ME);
    const r = await saveTutorFact(store, ME, { text: "Prefers backend work", message_id: msg }, async () => [0.1, 0.2, 0.3]);
    expect(state.embeddings.get(r.fact.id)).toEqual([0.1, 0.2, 0.3]);
  });
});

describe("memoryFailure", () => {
  it("maps a missing 0012 table or column to 503 with the migration hint", () => {
    const hint = "Run supabase/migrations/0012_tutor.sql first.";
    expect(memoryFailure({ code: "42P01", message: 'relation "public.experiences" does not exist' })).toEqual({ status: 503, error: hint });
    expect(memoryFailure({ code: "42703", message: "column facts.experience_id does not exist" })).toEqual({ status: 503, error: hint });
    expect(memoryFailure({ code: "PGRST205", message: "Could not find the table" })).toEqual({ status: 503, error: hint });
  });

  it("maps a MemoryError to its status, a unique violation to 409, and anything else to null", () => {
    expect(memoryFailure(new MemoryError(404, "x"))).toEqual({ status: 404, error: "x" });
    expect(memoryFailure({ code: "23505", message: "dup" })?.status).toBe(409);
    expect(memoryFailure(new Error("boom"))).toBeNull();
  });
});

describe("applyPatch: facts.fromMaterial", () => {
  it("saves each proposal as a material fact with the document's label, linked to an owned experience", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Lumen", entry_id: "entlumen" });
    const r = await applyPatch(
      store, ME,
      {
        op: "facts.fromMaterial",
        label: "Spring review",
        facts: [
          { text: "Cut ETL time by 40%", experience_id: e.id },
          { text: "Recognized by manager for clear client reporting", experience_id: null },
        ],
      },
      FIXTURE_MASTER,
    );
    expect(r.facts).toMatchObject([
      { text: "Cut ETL time by 40%", source: "material", source_label: "Spring review", active: true, experience_id: e.id, entry_id: "entlumen" },
      { text: "Recognized by manager for clear client reporting", source: "material", source_label: "Spring review", experience_id: null, entry_id: null },
    ]);
    expect(state.facts).toHaveLength(2);
  });

  it("saves the whole batch in one insert, so a failed write leaves no fact behind", async () => {
    const { store, state } = fakeMemoryStore();
    const insertFact = vi.spyOn(store, "insertFact");
    const insertFacts = vi.spyOn(store, "insertFacts").mockRejectedValueOnce(new Error("boom"));
    await expect(
      applyPatch(
        store, ME,
        { op: "facts.fromMaterial", label: "Review", facts: [{ text: "Built a checker" }, { text: "Led a team" }] },
        FIXTURE_MASTER,
      ),
    ).rejects.toThrow("boom");
    expect(insertFacts).toHaveBeenCalledTimes(1);
    expect(insertFact).not.toHaveBeenCalled();
    expect(state.facts).toHaveLength(0);
  });

  it("saves a proposal with a placeholder as a draft (inactive)", async () => {
    const { store } = fakeMemoryStore();
    const r = await applyPatch(store, ME, { op: "facts.fromMaterial", label: "Review", facts: [{ text: "Cut latency by [N]%" }] }, FIXTURE_MASTER);
    expect(r.facts?.[0]).toMatchObject({ active: false });
  });

  it("skips blank texts, texts the student already has (normalized) and repeats within the batch", async () => {
    const { store, state } = fakeMemoryStore();
    seedFact(state, ME, { text: "Knows SQL", source: "manual" });
    const r = await applyPatch(
      store, ME,
      {
        op: "facts.fromMaterial",
        label: "Review",
        facts: [
          { text: "   " },
          { text: "knows   sql" },
          { text: "Built a checker" },
          { text: "built a checker" },
        ],
      },
      FIXTURE_MASTER,
    );
    expect(r.facts?.map((f) => f.text)).toEqual(["Built a checker"]);
    expect(state.facts.map((f) => f.text)).toEqual(["Knows SQL", "Built a checker"]);
  });

  it("refuses another student's experience (404) and saves nothing, even for the other facts", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    await expectStatus(
      applyPatch(store, ME, { op: "facts.fromMaterial", label: "Review", facts: [{ text: "Built a checker" }, { text: "Led a team", experience_id: theirs.id }] }, FIXTURE_MASTER),
      404,
    );
    expect(state.facts).toHaveLength(0);
  });
});

describe("MemoryPatchSchema: facts.fromMaterial limits", () => {
  const fact = (text = "Built a checker") => ({ text });
  const parse = (over: Record<string, unknown>) =>
    MemoryPatchSchema.safeParse({ op: "facts.fromMaterial", label: "Review", facts: [fact()], ...over });

  it("accepts a label of 1 to 80 characters and 1 to 12 facts", () => {
    expect(parse({ label: "x".repeat(80) }).success).toBe(true);
    expect(parse({ facts: Array.from({ length: 12 }, (_, i) => fact(`Fact ${i}`)) }).success).toBe(true);
  });

  it("refuses an empty or over-long label, and zero or 13 facts", () => {
    expect(parse({ label: "" }).success).toBe(false);
    expect(parse({ label: "   " }).success).toBe(false);
    expect(parse({ label: "x".repeat(81) }).success).toBe(false);
    expect(parse({ facts: [] }).success).toBe(false);
    expect(parse({ facts: Array.from({ length: 13 }, (_, i) => fact(`Fact ${i}`)) }).success).toBe(false);
  });

  it("refuses an empty or over-long fact text (400 chars), and a bad experience id", () => {
    expect(parse({ facts: [fact("")] }).success).toBe(false);
    expect(parse({ facts: [fact("x".repeat(401))] }).success).toBe(false);
    expect(parse({ facts: [{ text: "Built a checker", experience_id: "not-a-uuid" }] }).success).toBe(false);
    expect(parse({ facts: [{ text: "Built a checker", experience_id: null }] }).success).toBe(true);
  });
});

describe("applyPatch: profile settings and list compare-and-set", () => {
  it("merges settings into the stored ones, so a patch with one key keeps the rest", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", settings: { brutal: true, nudges: "low" } }, FIXTURE_MASTER);
    await applyPatch(store, ME, { op: "profile", settings: { build_mode: true } }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).profile.settings).toEqual({ brutal: true, nudges: "low", build_mode: true });
  });

  it("writes a list when the base matches the stored list", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", goals: ["A"] }, FIXTURE_MASTER);
    await applyPatch(store, ME, { op: "profile", goals: ["A", "B"], base: { goals: ["A"] } }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).profile.goals).toEqual(["A", "B"]);
  });

  it("refuses a list whose base is stale, and writes nothing from that patch", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", goals: ["A"] }, FIXTURE_MASTER);
    const stale: MemoryPatch = { op: "profile", goals: ["X", "B"], base: { goals: ["X"] }, settings: { checkin: "off" } };
    const err = await applyPatch(store, ME, stale, FIXTURE_MASTER).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(MemoryError);
    expect((err as MemoryError).status).toBe(409);
    expect((err as MemoryError).message).toBe(LIST_CONFLICT);
    const profile = (await loadMemory(store, ME)).profile;
    expect(profile.goals).toEqual(["A"]);
    expect(profile.settings).toEqual({});
  });

  it("refuses a priority list whose base is stale", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", priorities: { gaps: ["Tests"] } }, FIXTURE_MASTER);
    await expectStatus(
      applyPatch(store, ME, { op: "profile", priorities: { gaps: ["Docs"] }, base: { gaps: [] } }, FIXTURE_MASTER),
      409,
    );
    expect((await loadMemory(store, ME)).profile.priorities.gaps).toEqual(["Tests"]);
  });

  it("writes a list patch without a base unconditionally", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", skills: ["SQL"] }, FIXTURE_MASTER);
    await applyPatch(store, ME, { op: "profile", skills: ["Figma"] }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).profile.skills).toEqual(["Figma"]);
  });

  it("retries a settings write that lost a race, and keeps the key the other write set", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", settings: { brutal: true } }, FIXTURE_MASTER);
    let raced = false;
    const racing: typeof store = {
      ...store,
      async updateProfile(userId, patch, ifUpdatedAt) {
        if (!raced) {
          raced = true;
          await store.updateProfile(userId, { settings: { ...(await loadMemory(store, userId)).profile.settings, nudges: "low" } });
        }
        return store.updateProfile(userId, patch, ifUpdatedAt);
      },
    };
    await applyPatch(racing, ME, { op: "profile", settings: { build_mode: true } }, FIXTURE_MASTER);
    expect((await loadMemory(store, ME)).profile.settings).toEqual({ brutal: true, nudges: "low", build_mode: true });
  });

  it("a list write that loses a race to an unrelated change retries and does not return a 409", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", goals: ["A"] }, FIXTURE_MASTER);
    let raced = false;
    const racing: typeof store = {
      ...store,
      async updateProfile(userId, patch, ifUpdatedAt) {
        if (!raced) {
          raced = true;
          await store.updateProfile(userId, { day_summary: "Asked about SQL." });
        }
        return store.updateProfile(userId, patch, ifUpdatedAt);
      },
    };
    await expect(applyPatch(racing, ME, { op: "profile", goals: ["A", "B"], base: { goals: ["A"] } }, FIXTURE_MASTER)).resolves.toEqual({});
    const memory = await loadMemory(store, ME);
    expect(memory.profile.goals).toEqual(["A", "B"]);
    expect(memory.day_summary).toBe("Asked about SQL.");
  });

  it("refuses when the profile row changes between the read and the write", async () => {
    const { store } = fakeMemoryStore();
    await applyPatch(store, ME, { op: "profile", goals: ["A"] }, FIXTURE_MASTER);
    const racing: typeof store = {
      ...store,
      async updateProfile(userId, patch, ifUpdatedAt) {
        await store.updateProfile(userId, { summary: "written elsewhere" });
        return store.updateProfile(userId, patch, ifUpdatedAt);
      },
    };
    await expectStatus(applyPatch(racing, ME, { op: "profile", goals: ["A", "B"], base: { goals: ["A"] } }, FIXTURE_MASTER), 409);
    expect((await loadMemory(store, ME)).profile.goals).toEqual(["A"]);
  });
});

describe("updateProfile with ifUpdatedAt", () => {
  it("writes only when the row still has that updated_at", async () => {
    const { store } = fakeMemoryStore();
    await store.ensureProfile(ME);
    const current = (await store.getProfile(ME))!.updated_at;
    expect(await store.updateProfile(ME, { summary: "stale" }, "1999-01-01T00:00:00.000Z")).toBe(false);
    expect(await store.updateProfile(ME, { summary: "fresh" }, current)).toBe(true);
    expect((await store.getProfile(ME))!.summary).toBe("fresh");
  });

  it("bumps updated_at on every write", async () => {
    const { store } = fakeMemoryStore();
    await store.ensureProfile(ME);
    const before = (await store.getProfile(ME))!.updated_at;
    await store.updateProfile(ME, { summary: "x" });
    expect((await store.getProfile(ME))!.updated_at).not.toBe(before);
  });
});
