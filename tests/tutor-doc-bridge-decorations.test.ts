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

describe("options", () => {
  it("sameOptions tells the master from the job page (an undefined mode is the job page)", () => {
    expect(sameOptions(master, base)).toBe(false);
    expect(sameOptions(base, { ...base, mode: "job" })).toBe(true);
    expect(sameOptions(master, { ...base, mode: "master" })).toBe(true);
  });
});

describe("pendingInfo (the card's view of a pending suggestion)", () => {
  it("without a pending suggestion the card's info is unchanged", () => {
    const info = bulletInfo("b2", "Designed the notation", {});
    expect(pendingInfo(info, undefined)).toBe(info);
  });

  it("a pending rewrite shows its text and why, with no rating, and opens the card", () => {
    const info = pendingInfo(bulletInfo("b2", "Designed the notation", {}), { text: "Designed the notation for 3 teams", why: "Adds scope.", isNew: false });
    expect(info).toMatchObject({ suggestion: "Designed the notation for 3 teams", why: "Adds scope.", isNew: true, fb: null, view: undefined });
  });

  it("a pending new bullet also shows its text and why", () => {
    const info = pendingInfo(bulletInfo("n1", "Built a demo", {}), { text: "Built a demo", why: "Shows the work.", isNew: true });
    expect(info).toMatchObject({ suggestion: "Built a demo", why: "Shows the work.", isNew: true });
  });
});
