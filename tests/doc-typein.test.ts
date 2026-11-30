import { describe, expect, it } from "vitest";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { DecorationSet } from "@tiptap/pm/view";
import type { DocJSON } from "../src/lib/doc/types";
import { paragraph } from "../src/lib/doc/model";
import { docFromJSON } from "../src/lib/doc/extensions";
import {
  TYPE_IN_FADE_MS, TYPE_IN_WORD_MS, buildTypeIn, typeInDurationMs,
} from "../src/components/aiHighlights";

/** A document of paragraphs with the given ids and texts. */
function docOf(...paras: [string, string][]): PMNode {
  const json: DocJSON = { type: "doc", content: paras.map(([id, text]) => paragraph(text, { attrs: { id } })) };
  return docFromJSON(json);
}

/** A decoration's attributes (class, style): PM keeps them on its type. */
const attrsOf = (d: unknown) => (d as { type: { attrs: Record<string, string> } }).type.attrs;

/** The inline word decorations, in order: their text and their inline style. */
function words(set: DecorationSet, doc: PMNode) {
  return set
    .find()
    .filter((d) => attrsOf(d).class === "doc-typein-word")
    .map((d) => ({ text: doc.textBetween(d.from, d.to), style: attrsOf(d).style }));
}

describe("type-in reveal decorations", () => {
  it("draws one word decoration per word of the inserted paragraphs, each at its own delay", () => {
    const doc = docOf(["p1", "Built the sniffer"], ["p2", "Cut costs 20%"], ["other", "Left alone"]);
    const set = buildTypeIn(doc, { n: 1, ids: ["p1", "p2"] });
    const got = words(set, doc);
    expect(got.map((w) => w.text)).toEqual(["Built", "the", "sniffer", "Cut", "costs", "20%"]);
    expect(got[0].style).toBe(`animation-delay: 0ms, ${6 * TYPE_IN_WORD_MS}ms`);
    expect(got[5].style).toBe(`animation-delay: ${5 * TYPE_IN_WORD_MS}ms, ${6 * TYPE_IN_WORD_MS}ms`);
  });

  it("changes nothing in the document (decorations only)", () => {
    const doc = docOf(["p1", "Built the sniffer"]);
    buildTypeIn(doc, { n: 1, ids: ["p1"] });
    expect(doc.textContent).toBe("Built the sniffer");
  });

  it("flashes the flash paragraphs as a node decoration, and skips ids that are not in the document", () => {
    const doc = docOf(["keep", "Kept line"], ["p1", "New line"]);
    const set = buildTypeIn(doc, { n: 2, ids: ["p1", "gone"], flash: ["keep"] });
    const flashes = set.find().filter((d) => attrsOf(d).class === "doc-typein-flash");
    expect(flashes).toHaveLength(1);
    expect(flashes[0].from).toBe(0);
    expect(words(set, doc).map((w) => w.text)).toEqual(["New", "line"]);
  });

  it("runs for the words plus the fade, so the page can clear it when done", () => {
    const doc = docOf(["p1", "one two three"]);
    expect(typeInDurationMs(doc, { n: 1, ids: ["p1"] })).toBe(3 * TYPE_IN_WORD_MS + TYPE_IN_FADE_MS);
  });
});
