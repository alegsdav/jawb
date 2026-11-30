import { describe, expect, it } from "vitest";
import { outlineFromDoc } from "@/lib/doc/outline";
import { paragraph } from "@/lib/doc/model";
import type { DocBlock, DocJSON, DocMark } from "@/lib/doc/types";
import { resumeDoc, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import type { ProposeEdit } from "@/lib/tutor/actions";
import {
  GONE_BULLET, GONE_ENTRY, addBulletToEntry, countPlaceholders, guardNumbers, numberKey, prepareEdit, resolveTarget,
  withPending, withoutPending, type PendingMap,
} from "@/lib/tutor/docBridge";

const p = (id: string, text: string, opts: { bold?: boolean; border?: boolean } = {}): DocBlock => {
  const marks: DocMark[] | undefined = opts.bold ? [{ type: "bold" }] : undefined;
  return paragraph(text, { marks, attrs: { id, ...(opts.border ? { borderBottom: true } : {}) } });
};
/** Consecutive bullets as one list. */
const bullets = (...items: [string, string][]): DocBlock => ({
  type: "bulletList",
  content: items.map(([id, text]) => ({ type: "listItem", content: [paragraph(text, { attrs: { id } })] })),
});

/**
 * Name, contact, EXPERIENCE (a rule-free caps heading), two entries with bullets and one entry with none:
 *   e1 "Analytical Engine\tLondon": b1, b2 · e2 "Analytical Society\tCambridge": b3 · e3 "Lecture Series\tOxford": none
 */
function resumeOf(...extra: DocBlock[]): Resume {
  const doc: DocJSON = {
    type: "doc",
    content: [
      p("name", "Ada Lovelace", { bold: true }),
      p("contact", "ada@example.com"),
      p("h-exp", "EXPERIENCE", { border: true }),
      p("e1", "Analytical Engine\tLondon"),
      bullets(["b1", "Wrote notes on the engine"], ["b2", "Led 3 projects"]),
      p("e2", "Analytical Society\tCambridge"),
      bullets(["b3", "Grew membership to 40 members"]),
      p("e3", "Lecture Series\tOxford"),
      ...extra,
    ],
  };
  return withDoc({ header: { name: "", contact: "" }, sections: [] }, doc);
}

const edit = (over: Partial<ProposeEdit>): ProposeEdit => ({
  after: "Rewritten bullet",
  why: "It names the result.",
  sources: [],
  ...over,
});

describe("resolveTarget", () => {
  it("a bullet resolves to its entry and section, with its text", () => {
    expect(resolveTarget(resumeOf(), { bullet_id: "b2" })).toEqual({
      kind: "bullet", bullet_id: "b2", entry_id: "e1", section_id: "h-exp", text: "Led 3 projects",
    });
  });

  it("an entry resolves to its title line, with its section", () => {
    expect(resolveTarget(resumeOf(), { entry_id: "e2" })).toEqual({
      kind: "entry", entry_id: "e2", section_id: "h-exp", title: "Analytical Society",
    });
  });

  it("an entry with no bullets still resolves", () => {
    expect(resolveTarget(resumeOf(), { entry_id: "e3" })).toMatchObject({ kind: "entry", title: "Lecture Series" });
  });

  it("ids that are not on the resume, and no ids at all, resolve to nothing", () => {
    expect(resolveTarget(resumeOf(), { bullet_id: "gone" })).toBeNull();
    expect(resolveTarget(resumeOf(), { entry_id: "gone" })).toBeNull();
    expect(resolveTarget(resumeOf(), {})).toBeNull();
  });

  it("a bullet id is not an entry id, and an entry id is not a bullet", () => {
    expect(resolveTarget(resumeOf(), { entry_id: "b1" })).toBeNull();
    expect(resolveTarget(resumeOf(), { bullet_id: "e1" })).toBeNull();
  });
});

describe("prepareEdit", () => {
  it("a rewrite (bullet_id) keeps its text and targets that bullet", () => {
    const r = prepareEdit(resumeOf(), edit({ bullet_id: "b1", after: "Wrote notes that shaped the engine" }), "edit");
    expect(r).toEqual({
      ok: true,
      edit: { kind: "rewrite", bullet_id: "b1", text: "Wrote notes that shaped the engine", why: "It names the result." },
    });
  });

  it("a new bullet (entry_id only) targets that entry", () => {
    const r = prepareEdit(resumeOf(), edit({ entry_id: "e1", after: "Built a demo" }), "edit");
    expect(r).toEqual({ ok: true, edit: { kind: "new", entry_id: "e1", text: "Built a demo", why: "It names the result." } });
  });

  it("a bullet_id that is not on the resume is refused with the plain message", () => {
    expect(prepareEdit(resumeOf(), edit({ bullet_id: "gone" }), "edit")).toEqual({ ok: false, error: GONE_BULLET });
    expect(GONE_BULLET).toBe("That bullet is no longer on your resume");
  });

  it("an entry_id that is not on the resume is refused", () => {
    expect(prepareEdit(resumeOf(), edit({ entry_id: "gone" }), "edit")).toEqual({ ok: false, error: GONE_ENTRY });
  });

  it("an edit with neither target, or an empty text, is refused", () => {
    expect(prepareEdit(resumeOf(), edit({}), "edit").ok).toBe(false);
    expect(prepareEdit(resumeOf(), edit({ bullet_id: "b1", after: "   " }), "edit")).toEqual({ ok: false, error: "The edit is empty." });
  });

  it("an example turns every number into a labelled placeholder", () => {
    const r = prepareEdit(resumeOf(), edit({ entry_id: "e1", after: "Grew membership to 1,000+ members in 2 years" }), "example");
    expect(r).toMatchObject({ ok: true, edit: { text: "Grew membership to [# — strong: 1,000+] members in [# — strong: 2] years" } });
  });

  it("an example leaves numbers already inside [brackets] alone", () => {
    const r = prepareEdit(resumeOf(), edit({ bullet_id: "b3", after: "Cut costs [team size] by 40%" }), "example");
    expect(r).toMatchObject({ ok: true, edit: { text: "Cut costs [team size] by [# — strong: 40%]" } });
  });

  it("an edit keeps a number only when a fact it cites has it; other numbers become placeholders", () => {
    const facts = [{ id: "f1", text: "Grew membership to 40 members" }];
    const cited = edit({ bullet_id: "b3", after: "Grew membership to 40 members in 2 years", sources: [{ kind: "fact", fact_id: "f1" }] });
    expect(prepareEdit(resumeOf(), cited, "edit", facts)).toMatchObject({
      ok: true, edit: { text: "Grew membership to 40 members in [# — strong: 2] years" },
    });
  });

  it("an edit with no sources turns every number into a placeholder, and so does a cited fact that is not known", () => {
    const uncited = edit({ bullet_id: "b3", after: "Grew membership to 40 members" });
    expect(prepareEdit(resumeOf(), uncited, "edit", [{ id: "f1", text: "40" }])).toMatchObject({
      ok: true, edit: { text: "Grew membership to [# — strong: 40] members" },
    });
    const unknown = edit({ bullet_id: "b3", after: "Grew membership to 40 members", sources: [{ kind: "fact", fact_id: "nope" }] });
    expect(prepareEdit(resumeOf(), unknown, "edit", [{ id: "f1", text: "40" }])).toMatchObject({
      ok: true, edit: { text: "Grew membership to [# — strong: 40] members" },
    });
  });

  it("digits inside a word are not numbers (Q3, 3rd, v2), and a placeholder is never guarded twice", () => {
    const r = prepareEdit(resumeOf(), edit({ entry_id: "e1", after: "Shipped the Q3 release, the 3rd milestone [# — strong: 9]" }), "example");
    expect(r).toMatchObject({ ok: true, edit: { text: "Shipped the Q3 release, the 3rd milestone [# — strong: 9]" } });
  });
});

describe("guardNumbers", () => {
  it("keys drop commas and plus signs, so 1,000+ matches 1000", () => {
    expect(numberKey("1,000+")).toBe("1000");
    expect(guardNumbers("Grew to 1,000+", new Set(["1000"]))).toBe("Grew to 1,000+");
    expect(guardNumbers("Grew to 1,000+", new Set())).toBe("Grew to [# — strong: 1,000+]");
  });

  it("is idempotent", () => {
    const once = guardNumbers("Saved 40% across 3 teams", new Set());
    expect(guardNumbers(once, new Set())).toBe(once);
  });
});

describe("addBulletToEntry", () => {
  it("adds a bullet at the end of the entry's bullets, in its list", () => {
    const next = addBulletToEntry(resumeOf(), "e1", "new1", "Built a demo");
    expect(next).not.toBeNull();
    const e1 = outlineFromDoc(resumeDoc(next!)).sections[0].items.find((it) => it.id === "e1");
    expect(e1?.bullets.map((b) => [b.id, b.text])).toEqual([
      ["b1", "Wrote notes on the engine"],
      ["b2", "Led 3 projects"],
      ["new1", "Built a demo"],
    ]);
  });

  it("does not touch the other entries", () => {
    const next = addBulletToEntry(resumeOf(), "e1", "new1", "Built a demo");
    const e2 = outlineFromDoc(resumeDoc(next!)).sections[0].items.find((it) => it.id === "e2");
    expect(e2?.bullets.map((b) => b.id)).toEqual(["b3"]);
  });

  it("starts a bullet list under an entry that has none", () => {
    const next = addBulletToEntry(resumeOf(), "e3", "new3", "Gave a lecture");
    const e3 = outlineFromDoc(resumeDoc(next!)).sections[0].items.find((it) => it.id === "e3");
    expect(e3?.bullets).toEqual([{ id: "new3", text: "Gave a lecture" }]);
  });

  it("an entry that is not on the resume gives nothing", () => {
    expect(addBulletToEntry(resumeOf(), "gone", "new", "x")).toBeNull();
  });

  it("a [placeholder] in the new bullet's text is a placeholder in the document", () => {
    const next = addBulletToEntry(resumeOf(), "e1", "new1", "Built a [demo]");
    expect(countPlaceholders(next!)).toBe(1);
  });
});

describe("countPlaceholders", () => {
  it("counts [brackets] in bullets only", () => {
    const r = resumeOf(bullets(["b9", "Grew [metric] by [x]"]));
    expect(countPlaceholders(r)).toBe(2);
  });

  it("is zero for a resume with none, and header or title brackets do not count", () => {
    expect(countPlaceholders(resumeOf())).toBe(0);
    const withBracketedTitle: Resume = withDoc(
      { header: { name: "", contact: "" }, sections: [] },
      { type: "doc", content: [p("h", "Ada [name]"), p("h2", "EXPERIENCE", { border: true }), p("t", "Engine\tLondon"), bullets(["x", "Plain bullet"])] },
    );
    expect(countPlaceholders(withBracketedTitle)).toBe(0);
  });
});

describe("pending suggestions", () => {
  const one = { text: "Rewritten", why: "Why", isNew: false };

  it("withPending adds or replaces one bullet and leaves the others", () => {
    const start: PendingMap = { b2: one };
    const next = withPending(start, "b1", one);
    expect(next).toEqual({ b2: one, b1: one });
    expect(start).toEqual({ b2: one });
    expect(withPending(next, "b1", { ...one, text: "Newer" }).b1.text).toBe("Newer");
  });

  it("withoutPending removes one bullet without changing the map it was given", () => {
    const start: PendingMap = { b1: one, b2: one };
    const next = withoutPending(start, "b1");
    expect(next).toEqual({ b2: one });
    expect(start).toEqual({ b1: one, b2: one });
  });

  it("withoutPending for a bullet with no suggestion returns the same map", () => {
    const start: PendingMap = { b1: one };
    expect(withoutPending(start, "b9")).toBe(start);
  });
});
