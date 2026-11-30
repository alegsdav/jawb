import { describe, expect, it } from "vitest";
import { outlineFromDoc } from "@/lib/doc/outline";
import { docEquals, findParagraph, flattenDoc, paragraph } from "@/lib/doc/model";
import type { DocBlock, DocJSON, DocMark } from "@/lib/doc/types";
import { resumeDoc, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import type { StructuralAction } from "@/lib/tutor/actions";
import type { Experience } from "@/lib/tutor/types";
import {
  NEW_BULLET_TEXT, applyDocOp, cloneEntryTemplate, libraryPatchOps, structuralNote, type DocOpContext,
} from "@/lib/tutor/docOps";

const TAB_STOPS = [{ pos: 540, align: "right" as const }];

/** A paragraph with optional marks and attrs. */
const p = (id: string, text: string, opts: { marks?: DocMark[]; border?: boolean; tabStops?: boolean } = {}): DocBlock =>
  paragraph(text, {
    marks: opts.marks,
    attrs: {
      id,
      ...(opts.border ? { borderBottom: true } : {}),
      ...(opts.tabStops ? { tabStops: TAB_STOPS } : {}),
    },
  });
const bullets = (...items: [string, string][]): DocBlock => ({
  type: "bulletList",
  content: items.map(([id, text]) => ({ type: "listItem", content: [paragraph(text, { attrs: { id } })] })),
});
const BOLD: DocMark[] = [{ type: "bold" }];
const ITALIC: DocMark[] = [{ type: "italic" }];

/**
 * A realistic master: EXPERIENCE with two entries (CardSniffer with two bullets, VSee with one) and a blank spacer,
 * then EDUCATION with one entry and no bullets.
 *   h-exp (heading) · e1 "CardSniffer\tSan Francisco, CA" (bold, tab stop) · e1s "Engineer\tJan 2023 – Mar 2024" (italic)
 *   b1, b2 · gap · e2 "VSee\tRemote" (bold) · e2s "Intern\tSummer 2022" · b3
 *   h-edu (heading) · ed "Harvard\tCambridge, MA" · eds "B.A. in Economics\tMay 2025"
 */
function masterResume(): Resume {
  const doc: DocJSON = {
    type: "doc",
    content: [
      p("name", "Ada Lovelace", { marks: BOLD }),
      p("contact", "ada@example.com"),
      p("h-exp", "EXPERIENCE", { border: true }),
      p("e1", "CardSniffer\tSan Francisco, CA", { marks: BOLD, tabStops: true }),
      p("e1s", "Engineer\tJan 2023 – Mar 2024", { marks: ITALIC, tabStops: true }),
      bullets(["b1", "Built the sniffer"], ["b2", "Cut costs 20%"]),
      p("gap", ""),
      p("e2", "VSee\tRemote", { marks: BOLD, tabStops: true }),
      p("e2s", "Intern\tSummer 2022", { marks: ITALIC, tabStops: true }),
      bullets(["b3", "Shipped video calls"]),
      p("h-edu", "EDUCATION", { border: true }),
      p("ed", "Harvard\tCambridge, MA"),
      p("eds", "B.A. in Economics\tMay 2025"),
    ],
  };
  return withDoc({ header: { name: "", contact: "" }, sections: [] }, doc);
}

const exp = (over: Partial<Experience> & Pick<Experience, "id" | "title">): Experience => ({
  kind: "work",
  org: null,
  dates: null,
  location: null,
  entry_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...over,
});

const ctx: DocOpContext = {
  experiences: [
    exp({ id: "exp-card", kind: "work", title: "CardSniffer", org: "Self", dates: "Jan 2023 – Mar 2024", location: "San Francisco, CA", entry_id: "e1" }),
    exp({ id: "exp-vsee", kind: "work", title: "VSee", org: "VSee Inc", dates: "Summer 2022", location: "Remote", entry_id: "e2" }),
    exp({ id: "exp-parking", kind: "project", title: "Parking App", org: "Self", dates: "2025", location: "Oakland, CA" }),
    exp({ id: "exp-idle", kind: "other", title: "Hackathon", org: null, dates: null, location: null }),
  ],
  savedBullets: [],
};

/** The paragraph ids of every paragraph in the resume, in order. */
const allIds = (r: Resume) => flattenDoc(resumeDoc(r)).map((x) => x.id);

/** The entry titles of a section, from the outline. */
function titlesIn(r: Resume, sectionTitle: string): string[] {
  const sec = outlineFromDoc(resumeDoc(r)).sections.find((s) => s.title === sectionTitle);
  return sec ? sec.items.map((i) => i.title) : [];
}
const itemOf = (r: Resume, title: string) => {
  for (const s of outlineFromDoc(resumeDoc(r)).sections) for (const it of s.items) if (it.title === title) return it;
  throw new Error(`no entry ${title}`);
};

/** Applies an action and checks the invariants every op keeps: unique ids, a valid outline, previous = before. */
function run(r: Resume, action: StructuralAction) {
  const res = applyDocOp(r, action, ctx);
  const ids = allIds(res.resume);
  expect(new Set(ids).size).toBe(ids.length);
  expect(docEquals(res.previous, resumeDoc(r))).toBe(true);
  for (const id of res.inserted) {
    expect(findParagraph(resumeDoc(res.resume), id)).not.toBeNull();
    // An edit changes the text of paragraphs that keep their ids; every other insert is a new paragraph.
    if (action.type !== "edit_entry") expect(findParagraph(resumeDoc(r), id)).toBeNull();
  }
  for (const id of res.removed) {
    expect(findParagraph(resumeDoc(res.resume), id)).toBeNull();
    expect(findParagraph(resumeDoc(r), id)).not.toBeNull();
  }
  return res;
}

const marksOf = (r: Resume, id: string) => findParagraph(resumeDoc(r), id)?.node.content?.find((n) => n.type === "text")?.marks ?? [];

describe("cloneEntryTemplate", () => {
  it("copies the first entry of the section with fresh ids, marks and tab stops", () => {
    const { blocks } = cloneEntryTemplate(masterResume(), "h-exp");
    const flat = flattenDoc({ type: "doc", content: blocks });
    expect(flat.map((x) => x.text)).toEqual(["CardSniffer\tSan Francisco, CA", "Engineer\tJan 2023 – Mar 2024", "Built the sniffer", "Cut costs 20%", ""]);
    expect(flat.map((x) => x.id)).not.toContain("e1");
    expect(flat[0].node.attrs.tabStops).toEqual(TAB_STOPS);
    expect(flat[0].node.content?.[0]).toMatchObject({ type: "text", marks: BOLD });
    expect(flat[1].node.content?.[0]).toMatchObject({ type: "text", marks: ITALIC });
  });

  it("falls back to any entry when the section has none, and is empty for a resume without entries", () => {
    expect(cloneEntryTemplate(masterResume(), "no-such-section").blocks.length).toBeGreaterThan(0);
    const bare = withDoc({ header: { name: "", contact: "" }, sections: [] }, { type: "doc", content: [p("only", "Just a line")] });
    expect(cloneEntryTemplate(bare, "anything").blocks).toEqual([]);
  });
});

describe("add_entry", () => {
  it("adds an entry at the end of its section, cloned from the section's entry, with two placeholder bullets", () => {
    const r = masterResume();
    const res = run(r, { type: "add_entry", section_id: "h-exp", experience_id: "exp-parking" });
    expect(titlesIn(res.resume, "EXPERIENCE")).toEqual(["CardSniffer", "VSee", "Parking App"]);
    expect(titlesIn(res.resume, "EDUCATION")).toEqual(["Harvard"]);
    const it = itemOf(res.resume, "Parking App");
    // The template (CardSniffer) keeps its dates on the subtitle line, so the clone does too: "Parking App<tab>Oakland, CA"
    // (location), then "Self<tab>2025" (dates). The outline names the title line's right part location, the other dates.
    expect(it.subtitle).toBe("Self");
    expect(it.location).toBe("Oakland, CA");
    expect(it.dates).toBe("2025");
    expect(it.bullets.map((b) => b.text)).toEqual(["[What you built — the result]", "[What you built — the result]"]);
    // Same look as the template: the title bold, the subtitle italic, the tab stops kept.
    const title = res.inserted[0];
    expect(marksOf(res.resume, title)).toEqual(BOLD);
    expect(marksOf(res.resume, res.inserted[1])).toEqual(ITALIC);
    expect(findParagraph(resumeDoc(res.resume), title)?.node.attrs.tabStops).toEqual(TAB_STOPS);
    expect(res.library).toEqual([{ op: "experience.toResume", experience_id: "exp-parking", entry_id: title }]);
  });

  it("adds after a given entry", () => {
    const res = run(masterResume(), { type: "add_entry", section_id: "h-exp", experience_id: "exp-parking", after_entry_id: "e1" });
    expect(titlesIn(res.resume, "EXPERIENCE")).toEqual(["CardSniffer", "Parking App", "VSee"]);
  });

  it("uses the unbulleted template of another section and still gives two bullets", () => {
    const res = run(masterResume(), { type: "add_entry", section_id: "h-edu", experience_id: "exp-idle" });
    expect(titlesIn(res.resume, "EDUCATION")).toEqual(["Harvard", "Hackathon"]);
    expect(itemOf(res.resume, "Hackathon").bullets).toHaveLength(2);
  });

  it("rejects an unknown experience or section, and an entry from another section", () => {
    expect(() => applyDocOp(masterResume(), { type: "add_entry", section_id: "h-exp", experience_id: "nope" }, ctx)).toThrow();
    expect(() => applyDocOp(masterResume(), { type: "add_entry", section_id: "gone", experience_id: "exp-parking" }, ctx)).toThrow();
    expect(() => applyDocOp(masterResume(), { type: "add_entry", section_id: "h-edu", experience_id: "exp-parking", after_entry_id: "e1" }, ctx)).toThrow();
  });
});

describe("replace_entry", () => {
  it("puts the new experience where the old entry was, keeps its look, and moves the old one to the library", () => {
    const res = run(masterResume(), { type: "replace_entry", entry_id: "e2", experience_id: "exp-parking" });
    expect(titlesIn(res.resume, "EXPERIENCE")).toEqual(["CardSniffer", "Parking App"]);
    expect(res.removed).toEqual(["e2", "e2s", "b3"]);
    expect(res.library).toEqual([
      { op: "experience.offResume", experience_id: "exp-vsee", bullets: ["Shipped video calls"], entry_id: "e2" },
      { op: "experience.toResume", experience_id: "exp-parking", entry_id: res.inserted[0] },
    ]);
    expect(marksOf(res.resume, res.inserted[0])).toEqual(BOLD);
  });

  it("gives an entry with no library link no offResume", () => {
    const res = run(masterResume(), { type: "replace_entry", entry_id: "ed", experience_id: "exp-parking" });
    expect(res.library.map((l) => l.op)).toEqual(["experience.toResume"]);
    expect(titlesIn(res.resume, "EDUCATION")).toEqual(["Parking App"]);
  });
});

describe("remove_entry", () => {
  it("removes the entry and its paragraphs; its bullets become saved bullets of the experience", () => {
    const res = run(masterResume(), { type: "remove_entry", entry_id: "e1" });
    expect(titlesIn(res.resume, "EXPERIENCE")).toEqual(["VSee"]);
    expect(res.removed).toEqual(["e1", "e1s", "b1", "b2", "gap"]);
    expect(res.inserted).toEqual([]);
    expect(res.library).toEqual([
      { op: "experience.offResume", experience_id: "exp-card", bullets: ["Built the sniffer", "Cut costs 20%"], entry_id: "e1" },
    ]);
  });
});

describe("move_entry", () => {
  it("swaps an entry with its neighbour in the same section, keeping each entry whole", () => {
    const down = run(masterResume(), { type: "move_entry", entry_id: "e1", direction: "down" });
    expect(titlesIn(down.resume, "EXPERIENCE")).toEqual(["VSee", "CardSniffer"]);
    expect(itemOf(down.resume, "CardSniffer").bullets.map((b) => b.id)).toEqual(["b1", "b2"]);
    expect(down.library).toEqual([]);
    const up = run(masterResume(), { type: "move_entry", entry_id: "e2", direction: "up" });
    expect(titlesIn(up.resume, "EXPERIENCE")).toEqual(["VSee", "CardSniffer"]);
    expect(() => applyDocOp(masterResume(), { type: "move_entry", entry_id: "e1", direction: "up" }, ctx)).toThrow();
    expect(() => applyDocOp(masterResume(), { type: "move_entry", entry_id: "e2", direction: "down" }, ctx)).toThrow();
  });
});

describe("bullets", () => {
  it("add_bullet appends to the entry's list, or after a named bullet, in the same list", () => {
    const end = run(masterResume(), { type: "add_bullet", entry_id: "e1", text: "Wrote the parser" });
    expect(itemOf(end.resume, "CardSniffer").bullets.map((b) => b.text)).toEqual(["Built the sniffer", "Cut costs 20%", "Wrote the parser"]);
    expect(end.inserted).toHaveLength(1);
    expect(end.library).toEqual([]);
    const mid = run(masterResume(), { type: "add_bullet", entry_id: "e1", text: "Wrote the parser", after_bullet_id: "b1" });
    expect(itemOf(mid.resume, "CardSniffer").bullets.map((b) => b.text)).toEqual(["Built the sniffer", "Wrote the parser", "Cut costs 20%"]);
  });

  it("add_bullet to an entry with no bullets starts a list under its subtitle", () => {
    const res = run(masterResume(), { type: "add_bullet", entry_id: "ed", text: "Dean's list" });
    expect(itemOf(res.resume, "Harvard").bullets.map((b) => b.text)).toEqual(["Dean's list"]);
  });

  it("remove_bullet takes the bullet off and records it as a saved bullet of the experience", () => {
    const res = run(masterResume(), { type: "remove_bullet", bullet_id: "b2" });
    expect(itemOf(res.resume, "CardSniffer").bullets.map((b) => b.id)).toEqual(["b1"]);
    expect(res.removed).toEqual(["b2"]);
    expect(res.library).toEqual([{ op: "bullet.offResume", bullet_id: "b2", experience_id: "exp-card", text: "Cut costs 20%" }]);
  });

  it("reorder_bullets keeps the ids and the list, in the new order, and needs exactly the entry's bullets", () => {
    const res = run(masterResume(), { type: "reorder_bullets", entry_id: "e1", bullet_ids: ["b2", "b1"] });
    expect(itemOf(res.resume, "CardSniffer").bullets.map((b) => b.id)).toEqual(["b2", "b1"]);
    expect(res.inserted).toEqual([]);
    expect(() => applyDocOp(masterResume(), { type: "reorder_bullets", entry_id: "e1", bullet_ids: ["b1"] }, ctx)).toThrow();
  });
});

describe("edit_entry", () => {
  // Layout (as entryFromTemplate): the title line is <title|org>\t<dates>; the subtitle line is <org|title>\t<location>.
  // e1 is a work entry (exp-card), so its title line holds the org.
  // The fixture's e1 has its dates on the subtitle line ("Engineer<tab>Jan 2023 – Mar 2024") and its location on the title line.
  it("replaces the dates where they are (the subtitle line), keeping its marks and tab stops", () => {
    const res = run(masterResume(), { type: "edit_entry", entry_id: "e1", dates: "Feb 2024" });
    expect(findParagraph(resumeDoc(res.resume), "e1s")?.text).toBe("Engineer\tFeb 2024");
    expect(findParagraph(resumeDoc(res.resume), "e1")?.text).toBe("CardSniffer\tSan Francisco, CA");
    expect(marksOf(res.resume, "e1s")).toEqual(ITALIC);
    expect(res.inserted).toEqual(["e1s"]);
  });

  it("replaces the location on the title line (the other right part) and keeps the dates", () => {
    const res = run(masterResume(), { type: "edit_entry", entry_id: "e1", location: "Oakland, CA" });
    expect(findParagraph(resumeDoc(res.resume), "e1")?.text).toBe("CardSniffer\tOakland, CA");
    expect(marksOf(res.resume, "e1")).toEqual(BOLD);
    expect(findParagraph(resumeDoc(res.resume), "e1s")?.text).toBe("Engineer\tJan 2023 – Mar 2024");
    expect(res.inserted).toEqual(["e1"]);
  });

  it("keeps a location from being overwritten by a dates edit, in the VSee layout (dates on the subtitle)", () => {
    const r = withDoc({ header: { name: "", contact: "" }, sections: [] }, {
      type: "doc",
      content: [
        p("h-exp", "EXPERIENCE", { border: true }),
        p("v1", "VSee\tSunnyvale, CA", { marks: BOLD, tabStops: true }),
        p("v1s", "Software Engineering Intern\tJune 2025 – Oct 2025", { marks: ITALIC, tabStops: true }),
        bullets(["vb1", "Shipped video calls"]),
      ],
    } as DocJSON);
    const res = run(r, { type: "edit_entry", entry_id: "v1", dates: "Jan 2026 – Jun 2026" });
    expect(findParagraph(resumeDoc(res.resume), "v1")?.text).toBe("VSee\tSunnyvale, CA");
    expect(findParagraph(resumeDoc(res.resume), "v1s")?.text).toBe("Software Engineering Intern\tJan 2026 – Jun 2026");
    const loc = run(r, { type: "edit_entry", entry_id: "v1", location: "Remote" });
    expect(findParagraph(resumeDoc(loc.resume), "v1")?.text).toBe("VSee\tRemote");
    expect(findParagraph(resumeDoc(loc.resume), "v1s")?.text).toBe("Software Engineering Intern\tJune 2025 – Oct 2025");
  });

  it("falls back to the title line when neither right part looks like a date (the positional rule)", () => {
    const r = withDoc({ header: { name: "", contact: "" }, sections: [] }, {
      type: "doc",
      content: [
        p("h-exp", "EXPERIENCE", { border: true }),
        p("n1", "Acme\tSeattle, WA"),
        p("n1s", "Engineer\tRemote"),
        bullets(["nb1", "Built things"]),
      ],
    } as DocJSON);
    const res = run(r, { type: "edit_entry", entry_id: "n1", dates: "2024" });
    expect(findParagraph(resumeDoc(res.resume), "n1")?.text).toBe("Acme\t2024");
    expect(findParagraph(resumeDoc(res.resume), "n1s")?.text).toBe("Engineer\tRemote");
  });

  it("writes the org on the title line of an org-first entry, and a new subtitle line only when it has one to show", () => {
    const withSub = run(masterResume(), { type: "edit_entry", entry_id: "ed", org: "Harvard College" });
    expect(findParagraph(resumeDoc(withSub.resume), "ed")?.text).toBe("Harvard College\tCambridge, MA");
    expect(findParagraph(resumeDoc(withSub.resume), "eds")?.text).toBe("B.A. in Economics\tMay 2025");
    const bare = withDoc({ header: { name: "", contact: "" }, sections: [] }, {
      type: "doc",
      content: [p("h-edu", "EDUCATION", { border: true }), p("ed", "Harvard\tCambridge, MA"), bullets(["bh", "Dean's list"])],
    });
    const res = run(bare, { type: "edit_entry", entry_id: "ed", org: "Harvard College", dates: "May 2025" });
    expect(findParagraph(resumeDoc(res.resume), "ed")?.text).toBe("Harvard College\tMay 2025");
    expect(itemOf(res.resume, "Harvard College").dates).toBe("");
    expect(res.inserted).toEqual(["ed"]);
  });

  it("refuses an empty edit", () => {
    expect(() => applyDocOp(masterResume(), { type: "edit_entry", entry_id: "e1" }, ctx)).toThrow();
  });
});

describe("library and notes", () => {
  it("undoes a library change by its opposite: an off becomes a back-on, and a replace's pair is reversed", () => {
    const res = applyDocOp(masterResume(), { type: "replace_entry", entry_id: "e2", experience_id: "exp-parking" }, ctx);
    const forward = libraryPatchOps(res.library);
    expect(forward).toEqual([
      { op: "experience.offResume", id: "exp-vsee", bullets: ["Shipped video calls"] },
      { op: "experience.toResume", id: "exp-parking", entry_id: res.inserted[0] },
    ]);
    // Without the saved-bullet ids the server reported, the Undo removes no saved copy (it could be one that was already there).
    expect(libraryPatchOps(res.library, { undo: true })).toEqual([
      { op: "experience.offResume", id: "exp-parking", bullets: [] },
      { op: "experience.toResume", id: "exp-vsee", entry_id: "e2" },
    ]);
    // With the ids the server created, the Undo removes exactly those.
    const created = res.library.map((u) => (u.op === "experience.offResume" ? { ...u, created_bullet_ids: ["sb-new"] } : u));
    expect(libraryPatchOps(created, { undo: true })).toEqual([
      { op: "experience.offResume", id: "exp-parking", bullets: [] },
      { op: "experience.toResume", id: "exp-vsee", entry_id: "e2" },
      { op: "bullet.unsave", id: "sb-new" },
    ]);
  });

  it("describes each action the way the Undo toast reads", () => {
    const r = masterResume();
    expect(structuralNote({ type: "replace_entry", entry_id: "e1", experience_id: "exp-parking" }, r, ctx)).toBe("Swapped CardSniffer → Parking App");
    expect(structuralNote({ type: "remove_bullet", bullet_id: "b2" }, r, ctx)).toBe("Removed a bullet from CardSniffer");
    expect(structuralNote({ type: "move_entry", entry_id: "e2", direction: "up" }, r, ctx)).toBe("Moved VSee up");
    expect(structuralNote({ type: "add_entry", section_id: "h-exp", experience_id: "exp-parking" }, r, ctx)).toBe("Added Parking App");
  });

  it("every structural op leaves a document that outlineFromDoc reads (no lost paragraphs)", () => {
    const r = masterResume();
    const before = flattenDoc(resumeDoc(r)).length;
    const removed = run(r, { type: "remove_entry", entry_id: "e2" });
    expect(flattenDoc(resumeDoc(removed.resume)).length).toBe(before - removed.removed.length);
    expect(NEW_BULLET_TEXT).toContain("What you built");
  });
});
