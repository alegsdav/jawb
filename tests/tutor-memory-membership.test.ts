import { describe, expect, it } from "vitest";
import { buildDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { emptyResume, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import { applyPatch, MemoryError } from "@/lib/tutor/memory";
import { MemoryPatchSchema, type MemoryPatch } from "@/lib/tutor/api-contract";
import { fakeMemoryStore, seedBullet, seedExperience } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const plain = (id: string, text: string): FlatEntry => ({ node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false });
const heading = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
});
const bullet = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: "bulletList", depth: 1, bullet: true,
});

/** A master with one entry ("entlumen", under EXPERIENCE) on it. "entnew" is not on it. */
const MASTER: Resume = withDoc(
  emptyResume(),
  buildDoc([
    heading("secexper", "EXPERIENCE"),
    plain("entlumen", "Lumen Analytics\tSeattle, WA"),
    bullet("bulletl1", "Built a data-quality checker in Python"),
  ]),
) as Resume;

function setup() {
  const { store, state } = fakeMemoryStore();
  const lumen = seedExperience(state, ME, { kind: "work", title: "Software Engineering Intern", org: "Lumen Analytics", entry_id: null });
  const campus = seedExperience(state, ME, { kind: "work", title: "Campus tutor" });
  const foreign = seedExperience(state, OTHER, { kind: "work", title: "Someone else's job" });
  return { store, state, lumen, campus, foreign };
}

const apply = (store: ReturnType<typeof setup>["store"], patch: MemoryPatch, master: Resume | null = MASTER) =>
  applyPatch(store, ME, patch, master);

const rejects = (p: Promise<unknown>, status: number) => expect(p).rejects.toMatchObject({ status });

describe("experience.toResume", () => {
  it("links the experience to the entry on the master", async () => {
    const { store, lumen } = setup();
    const r = await apply(store, { op: "experience.toResume", id: lumen.id, entry_id: "entlumen" });
    expect(r.experience?.entry_id).toBe("entlumen");
    expect((await store.getExperience(ME, lumen.id))?.entry_id).toBe("entlumen");
  });

  it("refuses an entry that is not on the saved master yet (409: the client saves and retries)", async () => {
    const { store, lumen } = setup();
    await rejects(apply(store, { op: "experience.toResume", id: lumen.id, entry_id: "entnew" }), 409);
    await rejects(apply(store, { op: "experience.toResume", id: lumen.id, entry_id: "entlumen" }, null), 409);
    expect((await store.getExperience(ME, lumen.id))?.entry_id).toBeNull();
  });

  it("is a no-op when the same entry is already linked", async () => {
    const { store, lumen } = setup();
    await apply(store, { op: "experience.toResume", id: lumen.id, entry_id: "entlumen" });
    await expect(apply(store, { op: "experience.toResume", id: lumen.id, entry_id: "entlumen" })).resolves.toBeDefined();
  });

  it("refuses an entry another experience already has (the unique link), for either experience", async () => {
    const { store, lumen, campus, state } = setup();
    seedExperience(state, ME, { kind: "work", title: "Other", entry_id: "entlumen" });
    await rejects(apply(store, { op: "experience.toResume", id: lumen.id, entry_id: "entlumen" }), 409);
    await rejects(apply(store, { op: "experience.toResume", id: campus.id, entry_id: "entlumen" }), 409);
  });

  it("404s for an experience that is not the student's", async () => {
    const { store, foreign } = setup();
    await rejects(apply(store, { op: "experience.toResume", id: foreign.id, entry_id: "entlumen" }), 404);
  });
});

describe("experience.offResume", () => {
  it("unlinks the entry, keeps the experience, and saves its removed bullets once each", async () => {
    const { store, state, lumen } = setup();
    await apply(store, { op: "experience.toResume", id: lumen.id, entry_id: "entlumen" });
    const r = await apply(store, {
      op: "experience.offResume", id: lumen.id, bullets: ["Built a data-quality checker in Python", "  Sped up the ETL job  ", ""],
    });
    expect(r.experience?.entry_id).toBeNull();
    expect((await store.getExperience(ME, lumen.id))?.title).toBe("Software Engineering Intern");
    expect(state.bullets.filter((b) => b.experience_id === lumen.id).map((b) => b.text)).toEqual([
      "Built a data-quality checker in Python", "Sped up the ETL job",
    ]);

    // A retry (or an undo and redo) saves nothing twice, even with different spacing or case.
    await apply(store, { op: "experience.offResume", id: lumen.id, bullets: ["built a data-quality checker in python"] });
    expect(state.bullets.filter((b) => b.experience_id === lumen.id)).toHaveLength(2);
  });

  it("is fine on an experience that is already off the resume", async () => {
    const { store, campus } = setup();
    await expect(apply(store, { op: "experience.offResume", id: campus.id })).resolves.toMatchObject({ experience: { entry_id: null } });
  });

  it("404s for an experience that is not the student's", async () => {
    const { store, foreign, state } = setup();
    await rejects(apply(store, { op: "experience.offResume", id: foreign.id, bullets: ["x"] }), 404);
    expect(state.bullets).toHaveLength(0);
  });
});

describe("bullet.toResume", () => {
  it("removes the saved bullet, which now lives on the resume", async () => {
    const { store, state, lumen } = setup();
    const b = seedBullet(state, ME, lumen.id, "Cut report time in half");
    await apply(store, { op: "bullet.toResume", saved_bullet_id: b.id, entry_id: "entlumen" });
    expect(state.bullets.find((x) => x.id === b.id)).toBeUndefined();
  });

  it("refuses an entry that is not on the saved master (409), and leaves the saved bullet alone", async () => {
    const { store, state, lumen } = setup();
    const b = seedBullet(state, ME, lumen.id, "Cut report time in half");
    await rejects(apply(store, { op: "bullet.toResume", saved_bullet_id: b.id, entry_id: "entnew" }), 409);
    expect(state.bullets.find((x) => x.id === b.id)).toBeDefined();
  });

  it("404s for a saved bullet that is not the student's, or does not exist", async () => {
    const { store, state, foreign } = setup();
    const theirs = seedBullet(state, OTHER, foreign.id, "Theirs");
    await rejects(apply(store, { op: "bullet.toResume", saved_bullet_id: theirs.id, entry_id: "entlumen" }), 404);
    await rejects(apply(store, { op: "bullet.toResume", saved_bullet_id: "33333333-3333-4333-8333-333333333333", entry_id: "entlumen" }), 404);
  });
});

describe("bullet.offResume", () => {
  it("keeps the resume bullet's text as a saved bullet of the experience", async () => {
    const { store, state, lumen } = setup();
    const r = await apply(store, {
      op: "bullet.offResume", bullet_id: "bulletl1", experience_id: lumen.id, text: "Built a data-quality checker in Python",
    });
    expect(r.bullet).toMatchObject({ experience_id: lumen.id, text: "Built a data-quality checker in Python" });
    expect(state.bullets).toHaveLength(1);
  });

  it("does not save the same text twice under one experience", async () => {
    const { store, state, lumen } = setup();
    const op = { op: "bullet.offResume", bullet_id: "bulletl1", experience_id: lumen.id, text: "Same text" } as const;
    await apply(store, op);
    await apply(store, op);
    expect(state.bullets).toHaveLength(1);
  });

  it("refuses blank text (400) and an experience that is not the student's (404)", async () => {
    const { store, lumen, foreign } = setup();
    await rejects(apply(store, { op: "bullet.offResume", bullet_id: "bulletl1", experience_id: lumen.id, text: "   " }), 400);
    await rejects(apply(store, { op: "bullet.offResume", bullet_id: "bulletl1", experience_id: foreign.id, text: "x" }), 404);
  });
});

describe("the membership ops are valid patches", () => {
  it("the schema accepts each op in the shape the client sends, and rejects one without its entry or text", () => {
    const id = "11111111-1111-4111-8111-aaaaaaaaaaaa";
    expect(MemoryPatchSchema.safeParse({ op: "experience.toResume", id, entry_id: "entlumen" }).success).toBe(true);
    expect(MemoryPatchSchema.safeParse({ op: "experience.toResume", id }).success).toBe(false);
    expect(MemoryPatchSchema.safeParse({ op: "experience.offResume", id, bullets: ["a"] }).success).toBe(true);
    expect(MemoryPatchSchema.safeParse({ op: "bullet.toResume", saved_bullet_id: id, entry_id: "entlumen" }).success).toBe(true);
    expect(MemoryPatchSchema.safeParse({ op: "bullet.offResume", bullet_id: "bulletl1", experience_id: id, text: "a" }).success).toBe(true);
    expect(MemoryPatchSchema.safeParse({ op: "bullet.offResume", bullet_id: "bulletl1", experience_id: id }).success).toBe(false);
  });

  it("errors are MemoryError with an HTTP status", () => {
    expect(new MemoryError(409, "x").status).toBe(409);
  });
});
