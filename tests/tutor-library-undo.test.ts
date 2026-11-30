/**
 * The library side of a resume change and of its Undo (v2.5 §2): the inverse ops (inverseLibraryUpdates), the memory ops
 * they send (libraryPatchOps), and the server applying them (applyPatch). A removed bullet's saved copy must leave About
 * Me when the bullet goes back on the resume; an experience taken off must come back at its entry with its saved bullets
 * gone.
 */
import { describe, expect, it } from "vitest";
import { applyDocOp, inverseLibraryUpdates, libraryPatchOps, type DocOpContext, type LibraryUpdate } from "@/lib/tutor/docOps";
import { applyPatch } from "@/lib/tutor/memory";
import type { MemoryPatch } from "@/lib/tutor/api-contract";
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

/** One work entry "entry1" with two bullets, under an Experience heading. */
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
const ctx: DocOpContext = { experiences: [EXP], savedBullets: [] };

describe("inverseLibraryUpdates", () => {
  it("an experience taken off goes back on at its entry, and each of its saved bullets leaves About Me", () => {
    const off: LibraryUpdate = { op: "experience.offResume", experience_id: EXP.id, bullets: ["Built the sniffer", "Cut costs 20%"], entry_id: "entry1" };
    expect(inverseLibraryUpdates([off])).toEqual([
      { op: "experience.toResume", experience_id: EXP.id, entry_id: "entry1" },
      { op: "bullet.unsave", experience_id: EXP.id, text: "Built the sniffer" },
      { op: "bullet.unsave", experience_id: EXP.id, text: "Cut costs 20%" },
    ]);
  });

  it("an experience put on comes off again, keeping it in About Me (no bullets saved)", () => {
    const on: LibraryUpdate = { op: "experience.toResume", experience_id: EXP.id, entry_id: "entry1" };
    expect(inverseLibraryUpdates([on])).toEqual([
      { op: "experience.offResume", experience_id: EXP.id, bullets: [], entry_id: "entry1" },
    ]);
  });

  it("a removed resume bullet's saved copy is unsaved by its text", () => {
    const off: LibraryUpdate = { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%" };
    expect(inverseLibraryUpdates([off])).toEqual([{ op: "bullet.unsave", experience_id: EXP.id, text: "Cut costs 20%" }]);
  });

  it("reverses the order of a list: a replace's pair is undone as the new entry comes off before the old one goes back", () => {
    const updates: LibraryUpdate[] = [
      { op: "experience.offResume", experience_id: "exp-old", bullets: ["Shipped calls"], entry_id: "e-old" },
      { op: "experience.toResume", experience_id: "exp-new", entry_id: "e-new" },
    ];
    expect(inverseLibraryUpdates(updates)).toEqual([
      { op: "experience.offResume", experience_id: "exp-new", bullets: [], entry_id: "e-new" },
      { op: "experience.toResume", experience_id: "exp-old", entry_id: "e-old" },
      { op: "bullet.unsave", experience_id: "exp-old", text: "Shipped calls" },
    ]);
  });

  it("returns nothing for an empty list", () => {
    expect(inverseLibraryUpdates([])).toEqual([]);
  });
});

describe("libraryPatchOps", () => {
  it("sends a removed bullet's library side forward, and its inverse as the Undo", () => {
    const off: LibraryUpdate = { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%" };
    expect(libraryPatchOps([off])).toEqual([
      { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%" },
    ]);
    expect(libraryPatchOps([off], { undo: true })).toEqual([
      { op: "bullet.unsave", experience_id: EXP.id, text: "Cut costs 20%" },
    ]);
  });

  it("a bullet.toResume is sent by About Me itself, so docOps sends none", () => {
    expect(libraryPatchOps([{ op: "bullet.toResume", saved_bullet_id: "s1", entry_id: "entry1", bullet_id: "x" }])).toEqual([]);
  });
});

describe("the resume change and its Undo", () => {
  it("removing a bullet records a bullet.offResume, and undoing it unsaves the copy", () => {
    const res = applyDocOp(RESUME, { type: "remove_bullet", bullet_id: "b2" }, ctx);
    expect(libraryPatchOps(res.library)).toEqual([
      { op: "bullet.offResume", bullet_id: "b2", experience_id: EXP.id, text: "Cut costs 20%" },
    ]);
    expect(libraryPatchOps(res.library, { undo: true })).toEqual([
      { op: "bullet.unsave", experience_id: EXP.id, text: "Cut costs 20%" },
    ]);
  });

  it("the server: a removed bullet's copy is saved, then unsaved by the Undo; a second Undo is harmless", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const other = seedExperience(state, ME, { kind: "work", title: "Other", entry_id: null });
    const apply = (patch: MemoryPatch) => applyPatch(store, ME, patch, RESUME);
    const forward = libraryPatchOps(applyDocOp(RESUME, { type: "remove_bullet", bullet_id: "b2" }, { experiences: [exp], savedBullets: [] }).library);
    for (const op of forward) await apply(op);
    expect(state.bullets.map((b) => b.text)).toEqual(["Cut costs 20%"]);

    const undo = libraryPatchOps(applyDocOp(RESUME, { type: "remove_bullet", bullet_id: "b2" }, { experiences: [exp], savedBullets: [] }).library, { undo: true });
    for (const op of undo) await apply(op);
    expect(state.bullets).toEqual([]);
    for (const op of undo) await apply(op);
    expect(state.bullets).toEqual([]);
    // A copy under another experience with the same text is not the one this Undo removes.
    seedBullet(state, ME, other.id, "Cut costs 20%");
    for (const op of undo) await apply(op);
    expect(state.bullets.map((b) => b.experience_id)).toEqual([other.id]);
  });

  it("the server: an experience taken off and undone comes back at its entry, and its saved bullets leave About Me", async () => {
    const { store, state } = fakeMemoryStore();
    const exp = seedExperience(state, ME, { kind: "work", title: "Engineer", org: "Acme", entry_id: "entry1" });
    const apply = (patch: MemoryPatch) => applyPatch(store, ME, patch, RESUME);

    const off: LibraryUpdate = { op: "experience.offResume", experience_id: exp.id, bullets: ["Built the sniffer", "Cut costs 20%"], entry_id: "entry1" };
    for (const op of libraryPatchOps([off])) await apply(op);
    expect(state.experiences.find((e) => e.id === exp.id)?.entry_id).toBeNull();
    expect(state.bullets.map((b) => b.text).sort()).toEqual(["Built the sniffer", "Cut costs 20%"]);

    for (const op of libraryPatchOps([off], { undo: true })) await apply(op);
    expect(state.experiences.find((e) => e.id === exp.id)?.entry_id).toBe("entry1");
    expect(state.bullets).toEqual([]);
  });
});
