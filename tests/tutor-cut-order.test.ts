import { describe, expect, it } from "vitest";
import { buildDoc, paragraph, type FlatEntry } from "@/lib/doc/model";
import { cutOrder } from "@/lib/tutor/cutOrder";
import type { MatchMap } from "@/lib/posting/match";
import { emptyResume, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";

const plain = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: null, depth: 0, bullet: false,
});
const heading = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id, borderBottom: true } }), listType: null, depth: 0, bullet: false,
});
const bullet = (id: string, text: string): FlatEntry => ({
  node: paragraph(text, { attrs: { id } }), listType: "bulletList", depth: 1, bullet: true,
});

const resume = (...lines: FlatEntry[]): Resume =>
  withDoc(emptyResume(), buildDoc([plain("hdr", "Maya Okafor"), heading("sec", "EXPERIENCE"), ...lines]));

const matchWith = (fits: Record<string, "red" | "yellow" | "green">, texts: Record<string, string> = {}): MatchMap => ({
  version: 1,
  requirements: [],
  bullets: Object.entries(fits).map(([bullet_id, fit]) => ({
    bullet_id,
    fit,
    requirement_ids: [],
    reason: "Reason.",
    ...(texts[bullet_id] !== undefined ? { text: texts[bullet_id] } : {}),
  })),
  inputs_hash: "inputs",
  created_at: "2026-12-01T10:00:00.000Z",
});

const ids = (rows: { bullet_id: string }[]) => rows.map((r) => r.bullet_id);

describe("cutOrder", () => {
  const copy = resume(
    plain("eA", "Lumen\tSeattle"),
    bullet("a1", "A one"),
    bullet("a2", "A two"),
    plain("eB", "Campus\tSeattle"),
    bullet("b1", "B one"),
    bullet("b2", "B two"),
    bullet("b3", "B three"),
  );

  it("lists red, then yellow, then green, then bullets the fit check hasn't rated", () => {
    const match = matchWith({ a1: "green", a2: "red", b1: "yellow", b2: "red" });
    expect(ids(cutOrder(copy, match))).toEqual(["b2", "a2", "b1"]);
    const rows = cutOrder(copy, matchWith({ a1: "red", b1: "green", b2: "green" }));
    expect(rows.map((r) => `${r.bullet_id}:${r.fit}`)).toEqual(["a1:red", "b2:green", "b1:green"]);
  });

  it("treats a bullet missing from the map, or reworded since the fit check, as unrated", () => {
    const rows = cutOrder(copy, matchWith({ a1: "red", a2: "red", b1: "red", b2: "red" }, { b2: "B two, before", b1: "B one" }));
    expect(rows.find((c) => c.bullet_id === "b3")?.fit).toBe("unrated");
    expect(rows.find((c) => c.bullet_id === "b1")?.fit).toBe("red");
    const none = cutOrder(copy, null);
    expect(none.every((c) => c.fit === "unrated")).toBe(true);
    const reworded = cutOrder(
      resume(plain("e", "Entry\tSeattle"), bullet("x1", "X one"), bullet("x2", "X two, tailored")),
      matchWith({ x1: "green", x2: "red" }, { x2: "X two" }),
    );
    expect(reworded.map((r) => `${r.bullet_id}:${r.fit}`)).toEqual(["x1:green"]);
  });

  it("always leaves each entry one bullet, never lists a sole bullet, and skips empty-text bullets", () => {
    const sparse = resume(
      plain("eSole", "Solo\tSeattle"),
      bullet("sole", "The only bullet"),
      plain("eBlank", "Blank\tSeattle"),
      bullet("blank", "   "),
      bullet("real", "Real bullet"),
      bullet("other", "Other bullet"),
    );
    expect(ids(cutOrder(sparse, matchWith({ sole: "red", blank: "red", real: "green", other: "green" })))).toEqual(["other"]);
    const pair = resume(plain("e", "Entry\tSeattle"), bullet("x1", "X one"), bullet("x2", "X two"));
    expect(ids(cutOrder(pair, matchWith({ x1: "red", x2: "red" })))).toEqual(["x2"]);
  });

  it("puts the bigger entry first on a tie, then the later bullet, then document order", () => {
    const tie = resume(
      plain("eSmall", "Small\tSeattle"),
      bullet("s1", "Small one"),
      bullet("s2", "Small two"),
      plain("eBig", "Big\tSeattle"),
      bullet("g1", "Big one"),
      bullet("g2", "Big two"),
      bullet("g3", "Big three"),
    );
    const all = matchWith({ s1: "yellow", s2: "yellow", g1: "yellow", g2: "yellow", g3: "yellow" });
    expect(ids(cutOrder(tie, all))).toEqual(["g3", "g2", "s2"]);
  });

  it("keeps document order for equal bullets in different entries of equal size", () => {
    const equal = resume(
      plain("e1", "First\tSeattle"),
      bullet("f1", "F one"),
      bullet("f2", "F two"),
      plain("e2", "Second\tSeattle"),
      bullet("h1", "H one"),
      bullet("h2", "H two"),
    );
    expect(ids(cutOrder(equal, null))).toEqual(["f2", "h2"]);
  });

  it("returns at most limit candidates", () => {
    expect(cutOrder(copy, null)).toHaveLength(3);
    expect(cutOrder(copy, null, 2)).toHaveLength(2);
    expect(cutOrder(copy, null, 0)).toEqual([]);
  });

  it("returns the entry id and the trimmed text", () => {
    const [first] = cutOrder(copy, matchWith({ b2: "red" }));
    expect(first).toEqual({ bullet_id: "b2", entry_id: "eB", fit: "red", text: "B two" });
  });
});
