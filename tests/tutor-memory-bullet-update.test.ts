import { describe, expect, it } from "vitest";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { MemoryPatchSchema } from "@/lib/tutor/api-contract";
import { applyPatch, loadMemory, MemoryError } from "@/lib/tutor/memory";
import { fakeMemoryStore, seedBullet, seedExperience } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const UNKNOWN = "33333333-3333-4333-8333-333333333333";

async function expectStatus(p: Promise<unknown>, status: number) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(MemoryError);
  expect((err as MemoryError).status).toBe(status);
}

describe("applyPatch: bullet.update", () => {
  it("changes the text of the existing row in place", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Trailhead" });
    const b = seedBullet(state, ME, e.id, "Old wording");

    const r = await applyPatch(store, ME, { op: "bullet.update", id: b.id, text: "New wording" }, FIXTURE_MASTER);

    expect(r.bullet).toEqual({ id: b.id, experience_id: e.id, text: "New wording", created_at: b.created_at });
    expect(state.bullets).toHaveLength(1);
    expect((await loadMemory(store, ME)).saved_bullets).toEqual([r.bullet]);
  });

  it("trims the text", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Trailhead" });
    const b = seedBullet(state, ME, e.id, "Old wording");

    const r = await applyPatch(store, ME, { op: "bullet.update", id: b.id, text: "  Trimmed text  " }, FIXTURE_MASTER);

    expect(r.bullet?.text).toBe("Trimmed text");
    expect(state.bullets[0].text).toBe("Trimmed text");
  });

  it("refuses whitespace-only text with a 400 and leaves the bullet unchanged", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Trailhead" });
    const b = seedBullet(state, ME, e.id, "Old wording");

    await expectStatus(applyPatch(store, ME, { op: "bullet.update", id: b.id, text: "   " }, FIXTURE_MASTER), 400);
    expect(state.bullets[0].text).toBe("Old wording");
  });

  it("returns 404 for an unknown uuid and for a non-uuid id", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Trailhead" });
    seedBullet(state, ME, e.id, "Old wording");

    await expectStatus(applyPatch(store, ME, { op: "bullet.update", id: UNKNOWN, text: "x" }, FIXTURE_MASTER), 404);
    await expectStatus(applyPatch(store, ME, { op: "bullet.update", id: "not-a-uuid", text: "x" }, FIXTURE_MASTER), 404);
    expect(state.bullets[0].text).toBe("Old wording");
  });

  it("returns 404 for another student's bullet and leaves it unchanged", async () => {
    const { store, state } = fakeMemoryStore();
    const theirs = seedExperience(state, OTHER, { kind: "work", title: "Theirs" });
    const b = seedBullet(state, OTHER, theirs.id, "Their wording");

    await expectStatus(applyPatch(store, ME, { op: "bullet.update", id: b.id, text: "Hijacked" }, FIXTURE_MASTER), 404);
    expect(state.bullets.find((x) => x.id === b.id)?.text).toBe("Their wording");
  });

  it("keeps exactly one bullet with the original text when the write fails", async () => {
    const { store, state } = fakeMemoryStore();
    const e = seedExperience(state, ME, { kind: "work", title: "Trailhead" });
    const b = seedBullet(state, ME, e.id, "Old wording");
    store.updateBullet = async () => {
      throw new Error("database unavailable");
    };

    await expect(applyPatch(store, ME, { op: "bullet.update", id: b.id, text: "New wording" }, FIXTURE_MASTER)).rejects.toThrow(
      "database unavailable",
    );
    const saved = (await loadMemory(store, ME)).saved_bullets;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ id: b.id, text: "Old wording" });
  });
});

describe("MemoryPatchSchema: bullet.update", () => {
  const id = "44444444-4444-4444-8444-444444444444";

  it("accepts a valid bullet.update", () => {
    expect(MemoryPatchSchema.safeParse({ op: "bullet.update", id, text: "Built a sync resolver" }).success).toBe(true);
  });

  it("rejects a non-uuid id", () => {
    expect(MemoryPatchSchema.safeParse({ op: "bullet.update", id: "not-a-uuid", text: "Built a sync resolver" }).success).toBe(false);
  });

  it("rejects empty text", () => {
    expect(MemoryPatchSchema.safeParse({ op: "bullet.update", id, text: "" }).success).toBe(false);
  });
});
