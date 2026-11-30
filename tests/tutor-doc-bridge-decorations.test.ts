import { describe, expect, it } from "vitest";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Decoration } from "@tiptap/pm/view";
import type { DocJSON, DocInline } from "../src/lib/doc/types";
import { paragraph } from "../src/lib/doc/model";
import { docFromJSON } from "../src/lib/doc/extensions";
import type { BulletFeedback } from "../src/lib/analysis";
import { RATING, bulletInfo, pendingInfo, DISCUSSING_CLASS } from "../src/components/docDecorations";
import { buildHighlights, sameOptions, type HighlightOptions } from "../src/components/aiHighlights";

const base: HighlightOptions = { showHighlights: true, showChanges: false, quiet: false };
const master: HighlightOptions = { ...base, mode: "master" };

const para = (id: string, content: string | DocInline[]) =>
  typeof content === "string"
    ? paragraph(content, { attrs: { id } })
    : { type: "paragraph" as const, attrs: { id, textAlign: null }, content };

function docOf(...paras: ReturnType<typeof para>[]): PMNode {
  const json: DocJSON = { type: "doc", content: paras };
  return docFromJSON(json);
}

/** Start position (before the paragraph node) of child `index`. */
function paraStart(d: PMNode, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += d.child(i).nodeSize;
  return pos;
}

type Attrs = { class?: string };
const cls = (d: Decoration): string => (d as unknown as { type: { attrs?: Attrs } }).type.attrs?.class ?? "";
/** A decoration's inline style ("" for widgets and classes). */
const styleOf = (d: Decoration): string => (d as unknown as { type: { attrs?: { style?: string } } }).type.attrs?.style ?? "";
const decos = (d: PMNode, opts: Partial<HighlightOptions> = {}): Decoration[] => buildHighlights(d, { ...base, ...opts }).find();

const RATING_TINTS = new Set(Object.values(RATING).map((r) => r.tint));
const isRatingTint = (x: Decoration) => RATING_TINTS.has(cls(x));

const fb = (rating: BulletFeedback["rating"], over: Partial<BulletFeedback> = {}): BulletFeedback => ({
  state: "current", rating, note: "note", suggestion: "", why: "", ...over,
});

const doc = docOf(
  para("h1", "Ada Lovelace"),
  para("b1", "Wrote [metric] things"),
  para("b2", "Designed the notation"),
);

/**
 * A heading, then entry e1 (title line, then the bullet list with b1), and entry e3 (title only). The heading keeps e1
 * from being read as the name line.
 */
const withList = docOf(
  para("h", "EXPERIENCE"),
  para("e1", "Analytical Engine\tLondon"),
  { type: "bulletList", content: [{ type: "listItem", content: [para("b1", "Wrote notes")] }] } as unknown as ReturnType<typeof para>,
  para("e3", "Lecture Series\tOxford"),
);

describe("master mode: no rating colours", () => {
  it("a rated bullet gets no rating tint on the master, in any rating", () => {
    for (const rating of ["strong", "ok", "weak"] as const) {
      const set = decos(doc, { ...master, feedback: { b2: fb(rating) } });
      expect(set.filter(isRatingTint)).toEqual([]);
    }
  });

  it("the job mode still draws the rating tint for the same input (unchanged)", () => {
    const set = decos(doc, { feedback: { b2: fb("weak") } });
    expect(set.filter(isRatingTint).map(cls)).toEqual([RATING.weak.tint]);
  });

  it("placeholders are still marked on the master", () => {
    const set = decos(doc, master);
    expect(set.filter((x) => cls(x) === "doc-ph").map((x) => [x.from, x.to])).toEqual([
      [paraStart(doc, 1) + 1 + "Wrote ".length, paraStart(doc, 1) + 1 + "Wrote [metric]".length],
    ]);
  });
});

describe("master mode: the discussing marker", () => {
  it("the focused paragraph gets the discussing class, as one node decoration", () => {
    const set = decos(doc, { ...master, focusId: "b2" });
    const marked = set.filter((x) => cls(x).includes("doc-discussing"));
    expect(marked).toHaveLength(1);
    expect(marked[0].from).toBe(paraStart(doc, 2));
    expect(marked[0].to).toBe(paraStart(doc, 2) + doc.child(2).nodeSize);
  });

  it("the discussing marker uses the accent outline class too", () => {
    expect(DISCUSSING_CLASS.split(" ")).toEqual(["doc-discussing", "doc-focus"]);
  });

  it("no focus, or an id that is not on the page, marks nothing", () => {
    expect(decos(doc, { ...master, focusId: null }).filter((x) => cls(x).includes("doc-discussing"))).toEqual([]);
    expect(decos(doc, { ...master, focusId: "missing" }).filter((x) => cls(x).includes("doc-discussing"))).toEqual([]);
  });

  it("the discussing marker works with highlights off, and the document is unchanged", () => {
    const before = JSON.stringify(doc.toJSON());
    expect(decos(doc, { ...master, showHighlights: false, focusId: "b1" }).filter((x) => cls(x).includes("doc-discussing"))).toHaveLength(1);
    expect(JSON.stringify(doc.toJSON())).toBe(before);
  });
});

describe("master mode: pending rewrites are inline (old struck, new after it)", () => {
  const pending = { b2: { text: "Designed the notation for 3 teams", why: "Adds scope." } };

  it("the old text gets a struck inline decoration over the whole paragraph text", () => {
    const set = decos(doc, { ...master, pending });
    const from = paraStart(doc, 2) + 1;
    const struck = set.filter((x) => styleOf(x).includes("line-through"));
    expect(struck.map((x) => [x.from, x.to])).toEqual([[from, from + "Designed the notation".length]]);
  });

  it("the new text is a widget at the end of the paragraph's text (from equals to)", () => {
    const set = decos(doc, { ...master, pending });
    const end = paraStart(doc, 2) + 1 + "Designed the notation".length;
    const widgets = set.filter((x) => x.from === x.to && x.from === end);
    expect(widgets).toHaveLength(1);
  });

  it("nothing is drawn for a rewrite on the job page, and the document is unchanged", () => {
    const before = JSON.stringify(doc.toJSON());
    const job = decos(doc, { pending });
    expect(job.filter((x) => styleOf(x).includes("line-through"))).toEqual([]);
    expect(JSON.stringify(doc.toJSON())).toBe(before);
  });
});

describe("master mode: pending new bullets are rows at the end of their entry", () => {
  it("after the entry's last bullet (the item's end), inside the list", () => {
    const set = decos(withList, { ...master, pendingNew: { e1: { text: "Built a demo", why: "Shows work." } } });
    // The list is the third block: heading, title line, then the list.
    const listStart = paraStart(withList, 2);
    const itemEnd = listStart + 1 + withList.child(2).child(0).nodeSize;
    const rows = set.filter((x) => x.from === x.to && x.from === itemEnd);
    expect(rows).toHaveLength(1);
  });

  it("an entry with no bullets gets its row after the title line", () => {
    const set = decos(withList, { ...master, pendingNew: { e3: { text: "Gave a lecture", why: "x" } } });
    // The title line of e3 is the last block: its row goes after it, at the end of the document.
    expect(set.filter((x) => x.from === x.to && x.from === withList.content.size)).toHaveLength(1);
  });

  it("an entry that is not on the page draws nothing, and nothing is added to the document", () => {
    const before = JSON.stringify(withList.toJSON());
    const set = decos(withList, { ...master, pendingNew: { gone: { text: "x", why: "y" } } });
    expect(set.filter((x) => x.from === x.to)).toEqual([]);
    expect(JSON.stringify(withList.toJSON())).toBe(before);
  });

  it("the job page never draws new-bullet rows", () => {
    const set = decos(withList, { pendingNew: { e1: { text: "Built a demo", why: "x" } } });
    expect(set.filter((x) => x.from === x.to)).toEqual([]);
  });
});

describe("options", () => {
  it("sameOptions tells the master from the job page (an undefined mode is the job page)", () => {
    expect(sameOptions(master, base)).toBe(false);
    expect(sameOptions(base, { ...base, mode: "job" })).toBe(true);
    expect(sameOptions(master, { ...base, mode: "master" })).toBe(true);
  });

  it("sameOptions sees a change in the pending rewrites or new bullets, and ignores the action handlers", () => {
    const a = { ...master, pending: { b1: { text: "x", why: "y" } } };
    expect(sameOptions(a, { ...master, pending: { b1: { text: "x", why: "y" } } })).toBe(true);
    expect(sameOptions(a, { ...master, pending: { b1: { text: "z", why: "y" } } })).toBe(false);
    expect(sameOptions(master, { ...master, pendingNew: { e1: { text: "x", why: "y" } } })).toBe(false);
    expect(sameOptions(master, { ...master, pendingActions: { accept: () => {}, reject: () => {} } })).toBe(true);
  });
});

describe("pendingInfo (the card's view of a pending rewrite)", () => {
  it("without a pending suggestion the card's info is unchanged", () => {
    const info = bulletInfo("b2", "Designed the notation", {});
    expect(pendingInfo(info, undefined)).toBe(info);
  });

  it("a pending rewrite shows its text and why, with no rating, and opens the card", () => {
    const info = pendingInfo(bulletInfo("b2", "Designed the notation", {}), { text: "Designed the notation for 3 teams", why: "Adds scope." });
    expect(info).toMatchObject({ suggestion: "Designed the notation for 3 teams", why: "Adds scope.", isNew: true, fb: null, view: undefined });
  });
});
