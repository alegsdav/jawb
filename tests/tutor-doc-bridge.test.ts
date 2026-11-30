import { describe, expect, it } from "vitest";
import { outlineFromDoc } from "@/lib/doc/outline";
import { paragraph } from "@/lib/doc/model";
import type { DocBlock, DocJSON, DocMark } from "@/lib/doc/types";
import { bulletTextMap, resumeDoc, withDoc } from "@/lib/resume";
import type { Resume } from "@/lib/types";
import type { ProposeEdit } from "@/lib/tutor/actions";
import {
  GONE_BULLET, GONE_ENTRY, addBulletToEntry, applyPreparedEdit, countPlaceholders, guardNumbers, numberKey, prepareEdit,
  removeBullet, resolveTarget, setBulletText, undoApplied, withoutPending, type PendingMap,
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
    const r = prepareEdit(resumeOf(), edit({ entry_id: "e1", after: "Grew membership to 1,000+ members in 2019" }), "example");
    expect(r).toMatchObject({ ok: true, edit: { text: "Grew membership to [# members — strong: 1,000+] in [# — strong: 2019]" } });
  });

  it("an example leaves numbers already inside [brackets] alone, and backs a number the target bullet states", () => {
    // b3 says "Grew membership to 40 members": its 40 backs the 40% (the rule compares values, not units).
    const r = prepareEdit(resumeOf(), edit({ bullet_id: "b3", after: "Cut costs [team size] by 40%" }), "example");
    expect(r).toMatchObject({ ok: true, edit: { text: "Cut costs [team size] by 40%" } });
    const s = prepareEdit(resumeOf(), edit({ bullet_id: "b3", after: "Cut costs [team size] by 50%" }), "example");
    expect(s).toMatchObject({ ok: true, edit: { text: "Cut costs [team size] by [#% — strong: 50%]" } });
  });

  it("an example placeholders durations and dates alike", () => {
    const r = prepareEdit(resumeOf(), edit({ entry_id: "e1", after: "Led 7 teams over 3 years, Summer 2026" }), "example");
    expect(r).toMatchObject({ ok: true, edit: { text: "Led [# teams — strong: 7] over [# years — strong: 3], Summer [# — strong: 2026]" } });
  });

  it("an edit keeps a number that a cited fact has; a number no source backs becomes a placeholder", () => {
    const facts = [{ id: "f1", text: "Grew membership to 40 members" }];
    const cited = edit({ entry_id: "e2", after: "Grew membership to 40 members across 7 cities", sources: [{ kind: "fact", fact_id: "f1" }] });
    expect(prepareEdit(resumeOf(), cited, "edit", facts)).toMatchObject({
      ok: true, edit: { text: "Grew membership to 40 members across [# cities — strong: 7]" },
    });
  });

  it("an edit keeps a number that is in the target bullet's current text or in `before`", () => {
    // b3's current text is "Grew membership to 40 members"; `before` is the text the edit replaces.
    const fromBullet = edit({ bullet_id: "b3", after: "Grew membership to 40 members in 2 years" });
    expect(prepareEdit(resumeOf(), fromBullet, "edit")).toMatchObject({ ok: true, edit: { text: "Grew membership to 40 members in [# years — strong: 2]" } });
    // `before` ("Ran 12 sessions") is not b1's text ("Wrote notes on the engine"), so it backs nothing.
    const fromBefore = edit({ bullet_id: "b1", before: "Ran 12 sessions", after: "Ran 12 sessions a week" });
    expect(prepareEdit(resumeOf(), fromBefore, "edit")).toMatchObject({ ok: true, edit: { text: "Ran [# sessions — strong: 12] a week" } });
  });

  it("a number that only appears on the resume elsewhere is not backed (negative): it becomes a placeholder", () => {
    // 40 is in b3, not in the target b1 or in a cited fact.
    const e = edit({ bullet_id: "b1", after: "Wrote notes for 40 students" });
    expect(prepareEdit(resumeOf(), e, "edit")).toMatchObject({ ok: true, edit: { text: "Wrote notes for [# students — strong: 40]" } });
  });

  it("an edit with a cited fact that is not known backs nothing", () => {
    const unknown = edit({ bullet_id: "b1", after: "Grew to 40 members", sources: [{ kind: "fact", fact_id: "nope" }] });
    expect(prepareEdit(resumeOf(), unknown, "edit", [{ id: "f1", text: "40" }])).toMatchObject({
      ok: true, edit: { text: "Grew to [# members — strong: 40]" },
    });
  });

  it("a year is a number like any other: unbacked years are placeholders", () => {
    const r = prepareEdit(resumeOf(), edit({ bullet_id: "b1", after: "Built it in 2024, not 1800 or 9999" }), "edit");
    expect(r).toMatchObject({ ok: true, edit: { text: "Built it in [# — strong: 2024], not [# — strong: 1800] or [# — strong: 9999]" } });
  });

  it("digits inside a word are not numbers (Q3, 3rd), and a placeholder is never guarded twice", () => {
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

  it("no number is special: years, dates and 5K are placeholdered when unbacked", () => {
    expect(guardNumbers("Summer 2026", new Set())).toBe("Summer [# — strong: 2026]");
    expect(guardNumbers("Ran a 5K in 2019", new Set())).toBe("Ran a [# — strong: 5K] in [# — strong: 2019]");
    expect(guardNumbers("Ran a 5K in 2019", new Set(["5000", "2019"]))).toBe("Ran a 5K in 2019");
  });

  it("is idempotent", () => {
    const once = guardNumbers("Saved 40% across 3 teams", new Set());
    expect(once).toBe("Saved [#% — strong: 40%] across [# teams — strong: 3]");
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

describe("applying a tutor edit to the resume, and undoing it", () => {
  const rewrite = { kind: "rewrite" as const, bullet_id: "b1", text: "Rewritten", why: "Why" };
  const newBullet = { kind: "new" as const, entry_id: "e1", text: "Built a demo", why: "Why" };
  const entryBullets = (r: Resume, entry: string) =>
    outlineFromDoc(resumeDoc(r)).sections.flatMap((s) => s.items).find((it) => it.id === entry)?.bullets.map((b) => b.id) ?? [];

  it("a rewrite replaces its bullet's text at once, and keeps the other bullets", () => {
    const result = applyPreparedEdit(resumeOf(), rewrite, "nb");
    expect(result?.applied).toEqual({ kind: "rewrite", bullet_id: "b1", previous: "Wrote notes on the engine" });
    expect(bulletTextMap(result!.resume).get("b1")).toBe("Rewritten");
    expect(bulletTextMap(result!.resume).get("b2")).toBe("Led 3 projects");
  });

  it("undoing a rewrite puts the previous text back", () => {
    const result = applyPreparedEdit(resumeOf(), rewrite, "nb")!;
    const back = undoApplied(result.resume, result.applied);
    expect(back && bulletTextMap(back).get("b1")).toBe("Wrote notes on the engine");
  });

  it("a new bullet is added at the end of its entry under the given id, and undo removes it", () => {
    const result = applyPreparedEdit(resumeOf(), newBullet, "nb");
    expect(result?.applied).toEqual({ kind: "new", bullet_id: "nb" });
    expect(entryBullets(result!.resume, "e1")).toEqual(["b1", "b2", "nb"]);
    const back = undoApplied(result!.resume, result!.applied);
    expect(back && entryBullets(back, "e1")).toEqual(["b1", "b2"]);
  });

  it("undo does nothing when the bullet is gone (the student already removed it)", () => {
    const result = applyPreparedEdit(resumeOf(), newBullet, "nb")!;
    const removed = removeBullet(result.resume, "nb")!;
    expect(undoApplied(removed, result.applied)).toBeNull();
  });

  it("an edit whose bullet is no longer on the resume applies to nothing", () => {
    expect(applyPreparedEdit(resumeOf(), { ...rewrite, bullet_id: "gone" }, "nb")).toBeNull();
    expect(applyPreparedEdit(resumeOf(), { ...newBullet, entry_id: "gone" }, "nb")).toBeNull();
  });

  it("setBulletText and removeBullet change one paragraph and return null for an unknown id", () => {
    expect(setBulletText(resumeOf(), "b9", "x")).toBeNull();
    expect(removeBullet(resumeOf(), "b9")).toBeNull();
    expect(entryBullets(removeBullet(resumeOf(), "b2")!, "e1")).toEqual(["b1"]);
  });

  it("withoutPending removes one key without changing the map it was given, and returns the same map for a missing key", () => {
    const one = { text: "Rewritten", why: "Why" };
    const start: PendingMap = { b1: one, b2: one };
    expect(withoutPending(start, "b1")).toEqual({ b2: one });
    expect(start).toEqual({ b1: one, b2: one });
    expect(withoutPending(start, "b9")).toBe(start);
  });
});
