/**
 * The library side of a resume change and of its Undo (v2.5 §2): the inverse ops (inverseLibraryUpdates), the memory ops
 * they send (libraryPatchOps), and the server applying them (applyPatch). A removed bullet's saved copy must leave About
 * Me when the bullet goes back on the resume; an experience taken off must come back at its entry with its saved bullets
 * gone. Undo removes only the saved bullets the forward send created: a copy that was already saved stays.
 */
import { describe, expect, it } from "vitest";
import { applyDocOp, inverseLibraryUpdates, libraryPatchOps, type DocOpContext, type LibraryUpdate } from "@/lib/tutor/docOps";
import { applyPatch } from "@/lib/tutor/memory";
import { MemoryPatchSchema, type MemoryPatch } from "@/lib/tutor/api-contract";
import { paragraph } from "@/lib/doc/model";
import type { DocBlock, DocJSON } from "@/lib/doc/types";
import { withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import type { Experience } from "@/lib/tutor/types";
import { fakeMemoryStore, seedBullet, seedExperience } from "./tutor-memory-fake";

const ME = "11111111-1111-4111-8111-111111111111";

const p = (id: string, text: string, border = false): DocBlock =>
  paragraph(text, { attrs: { id, ...(border ? { borderBottom: true } : {}) } });
const bullets = (...items: [string, string][]): DocBlock => ({
  type: "bulletList",
  content: items.map(([id, text]) => ({ type: "listItem", content: [paragraph(text, { attrs: { id } })] })),
});

const RESUME: Resume = withDoc({ header: { name: "", contact: "" }, sections: [] }, {
  type: "doc",
  content: [
    p("h-exp", "Experience", true),
    p("entry1", "Acme\tJan 2024 - Present"),
    p("role1", "Engineer\tSeattle, WA"),
    bullets(["b1", "Built the sniffer"], ["b2", "Cut costs 20%"]),
  ],
} satisfies DocJSON);

const EXP: Experience = {
  id: "00000000-0000-4000-8000-0000000000e1", kind: "work", title: "Engineer", org: "Acme", dates: "Jan 2024 - Present",
  location: "Seattle, WA", entry_id: "entry1", created_at: "", updated_at: "",
};
const ctx: DocOpContext = { experiences: [EXP], savedBullets: [], scope: "master" };

async function sendForward(
  updates: LibraryUpdate[],
  apply: (op: MemoryPatch) => Promise<{ created_bullet_ids?: string[] }>,
): Promise<LibraryUpdate[]> {
  const out: LibraryUpdate[] = [];
  for (const u of updates) {
    const created: string[] = [];
    for (const op of libraryPatchOps([u])) created.push(...((await apply(op)).created_bullet_ids ?? []));
    out.push(u.op === "experience.offResume" || u.op === "bullet.offResume" ? { ...u, created_bullet_ids: created } : u);
  }
  return out;
}

describe("inverseLibraryUpdates", () => {
  it("an experience taken off goes back on at its entry, and each saved bullet it created leaves About Me", () => {
    const off: LibraryUpdate = {
      op: "experience.offResume", experience_id: EXP.id, bullets: ["Built the sniffer", "Cut costs 20%"], entry_id: "entry1",
      created_bullet_ids: ["s1", "s2"],
    };
    expect(inverseLibraryUpdates([off])).toEqual([
      { op: "experience.toResume", experience_id: EXP.id, entry_id: "entry1" },
      { op: "bullet.unsave", id: "s1" },
      { op: "bullet.unsave", id: "s2" },
    ]);
  });

  it("a saved bullet that was already there when the experience came off is not removed by its Undo", () => {
    const off: LibraryUpdate = { op: "experience.offResume", experience_id: EXP.id, bullets: ["Built the sniffer"], entry_id: "entry1" };
    expect(inverseLibraryUpdates([off])).toEqual([{ op: "experience.toResume", experience_id: EXP.id, entry_id: "entry1" }]);
  });

  it("an experience put on comes off again, keeping it in About Me (no bullets saved)", () => {
    const on: LibraryUpdate = { op: "experience.toResume", experience_id: EXP.id, entry_id: "entry1" };
    expect(inverseLibraryUpdates([on])).toEqual([
      { op: "experience.offResume", experience_id: EXP.id, bullets: [], entry_id: "entry1" },
    ]);
  });

  it("a removed resume bullet's saved copy is unsaved by the id it created", () => {
    const off: LibraryUpdate = { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%", created_bullet_ids: ["s9"] };
    expect(inverseLibraryUpdates([off])).toEqual([{ op: "bullet.unsave", id: "s9" }]);
  });

  it("a removed bullet that reused an existing saved copy has nothing to undo", () => {
    const off: LibraryUpdate = { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%", created_bullet_ids: [] };
    expect(inverseLibraryUpdates([off])).toEqual([]);
  });

  it("reverses the order of a list: a replace's pair is undone as the new entry comes off before the old one goes back", () => {
    const updates: LibraryUpdate[] = [
      { op: "experience.offResume", experience_id: "exp-old", bullets: ["Shipped calls"], entry_id: "e-old", created_bullet_ids: ["s7"] },
      { op: "experience.toResume", experience_id: "exp-new", entry_id: "e-new" },
    ];
    expect(inverseLibraryUpdates(updates)).toEqual([
      { op: "experience.offResume", experience_id: "exp-new", bullets: [], entry_id: "e-new" },
      { op: "experience.toResume", experience_id: "exp-old", entry_id: "e-old" },
      { op: "bullet.unsave", id: "s7" },
    ]);
  });

  it("returns nothing for an empty list", () => {
    expect(inverseLibraryUpdates([])).toEqual([]);
  });
});

describe("libraryPatchOps", () => {
  it("sends a removed bullet's library side forward, and its inverse as the Undo (by id)", () => {
    const off: LibraryUpdate = { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%" };
    expect(libraryPatchOps([off])).toEqual([
      { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%" },
    ]);
    expect(libraryPatchOps([{ ...off, created_bullet_ids: ["s2"] }], { undo: true })).toEqual([{ op: "bullet.unsave", id: "s2" }]);
  });

  it("a bullet.toResume is sent by About Me itself, so docOps sends none", () => {
    expect(libraryPatchOps([{ op: "bullet.toResume", saved_bullet_id: "s1", entry_id: "entry1", bullet_id: "x" }])).toEqual([]);
  });
});

describe("the resume change and its Undo", () => {
  it("removing a bullet records a bullet.offResume; undoing it removes the copy the send created", () => {
    const res = applyDocOp(RESUME, { type: "remove_bullet", bullet_id: "b2" }, ctx);
    expect(libraryPatchOps(res.library)).toEqual([
      { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%" },
    ]);
    const sent: LibraryUpdate[] = res.library.map((u) => (u.op === "bullet.offResume" ? { ...u, created_bullet_ids: ["s-new"] } : u));
    expect(libraryPatchOps(sent, { undo: true })).toEqual([{ op: "bullet.unsave", id: "s-new" }]);
  });

  it("the server: a removed bullet's copy is saved, then removed by the Undo; a second Undo is harmless", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const apply = (patch: MemoryPatch) => applyPatch(store, ME, patch, RESUME);
    const forward = applyDocOp(RESUME, { type: "remove_bullet", bullet_id: "b2" }, { experiences: [exp], savedBullets: [], scope: "master" }).library;
    const sent = await sendForward(forward, apply);
    expect(state.bullets.map((b) => b.text)).toEqual(["Cut costs 20%"]);

    for (const op of libraryPatchOps(sent, { undo: true })) await apply(op);
    expect(state.bullets).toEqual([]);
    for (const op of libraryPatchOps(sent, { undo: true })) await apply(op);
    expect(state.bullets).toEqual([]);
  });

  it("the server: a saved copy that was there before the bullet came off survives the Undo", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const pre = seedBullet(state, ME, exp.id, "Cut costs 20%");
    const apply = (patch: MemoryPatch) => applyPatch(store, ME, patch, RESUME);
    const forward = applyDocOp(RESUME, { type: "remove_bullet", bullet_id: "b2" }, { experiences: [exp], savedBullets: [], scope: "master" }).library;
    const sent = await sendForward(forward, apply);
    expect(sent[0]).toMatchObject({ created_bullet_ids: [] });
    expect(state.bullets.map((b) => b.id)).toEqual([pre.id]);

    for (const op of libraryPatchOps(sent, { undo: true })) await apply(op);
    expect(state.bullets.map((b) => b.id)).toEqual([pre.id]);
  });

  it("the server: a copy under another experience with the same text is not the one the Undo removes", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const other = seedExperience(state, ME, { kind: "work", title: "Other", entry_id: null });
    const otherCopy = seedBullet(state, ME, other.id, "Cut costs 20%");
    const apply = (patch: MemoryPatch) => applyPatch(store, ME, patch, RESUME);
    const sent = await sendForward(applyDocOp(RESUME, { type: "remove_bullet", bullet_id: "b2" }, { experiences: [exp], savedBullets: [], scope: "master" }).library, apply);
    expect(state.bullets.map((b) => b.experience_id).sort()).toEqual([exp.id, other.id].sort());
    for (const op of libraryPatchOps(sent, { undo: true })) await apply(op);
    expect(state.bullets.map((b) => b.id)).toEqual([otherCopy.id]);
  });

  it("the server: an experience taken off and undone comes back at its entry, and the saved bullets it created leave About Me", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const kept = seedBullet(state, ME, exp.id, "Built the sniffer");
    const apply = (patch: MemoryPatch) => applyPatch(store, ME, patch, RESUME);

    const off: LibraryUpdate = { op: "experience.offResume", experience_id: exp.id, bullets: ["Built the sniffer", "Cut costs 20%"], entry_id: "entry1" };
    const sent = await sendForward([off], apply);
    expect(state.experiences.find((e) => e.id === exp.id)?.entry_id).toBeNull();
    expect(state.bullets.map((b) => b.text).sort()).toEqual(["Built the sniffer", "Cut costs 20%"]);

    for (const op of libraryPatchOps(sent, { undo: true })) await apply(op);
    expect(state.experiences.find((e) => e.id === exp.id)?.entry_id).toBe("entry1");
    expect(state.bullets.map((b) => b.id)).toEqual([kept.id]);
  });
});

describe("the bullet.unsave ops", () => {
  it("by id: removes that saved bullet, and an id already gone is not an error", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const b = seedBullet(state, ME, exp.id, "Shipped calls");
    const apply = (patch: MemoryPatch) => applyPatch(store, ME, patch, RESUME);
    await apply({ op: "bullet.unsave", id: b.id });
    expect(state.bullets).toEqual([]);
    await expect(apply({ op: "bullet.unsave", id: b.id })).resolves.toEqual({});
  });

  it("Undo removes only the copy it created, not a separately saved bullet with the same text", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const kept = seedBullet(state, ME, exp.id, "Shipped calls");
    const created = seedBullet(state, ME, exp.id, "Shipped calls");
    await applyPatch(store, ME, { op: "bullet.unsave", id: created.id }, RESUME);
    expect(state.bullets.map((b) => b.id)).toEqual([kept.id]);
  });

  it("the request schema refuses the old text form", () => {
    const exp = "00000000-0000-4000-8000-000000000001";
    expect(MemoryPatchSchema.safeParse({ op: "bullet.unsave", experience_id: exp, text: "Shipped calls" }).success).toBe(false);
    expect(MemoryPatchSchema.safeParse({ op: "bullet.unsave", id: exp }).success).toBe(true);
  });
});
