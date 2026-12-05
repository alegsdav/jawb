import { describe, expect, it } from "vitest";
import { bulletInfo } from "@/components/docDecorations";
import { isMatchMap, matchFeedback, rewriteNote } from "@/lib/posting/highlights";
import type { MatchMap } from "@/lib/posting/match";
import type { Resume } from "@/lib/types";

const resume = (texts: Record<string, string>): Resume => ({
  version: 2,
  header: { name: "A", contact: "" },
  sections: [
    {
      id: "s",
      title: "Experience",
      items: [{ id: "i", title: "Co", subtitle: "", location: "", dates: "", bullets: Object.entries(texts).map(([id, text]) => ({ id, text })) }],
    },
  ],
});

const map = (bullets: MatchMap["bullets"]): MatchMap => ({
  version: 1,
  requirements: [],
  bullets,
  inputs_hash: "h",
  created_at: "2026-01-01T00:00:00.000Z",
});

const fit = (bullet_id: string, fitValue: "green" | "yellow" | "red", reason = "Because."): MatchMap["bullets"][number] => ({
  bullet_id,
  fit: fitValue,
  requirement_ids: [],
  reason,
});

describe("matchFeedback", () => {
  it("maps fit to rating and uses the reason as the note, with no suggestion", () => {
    const out = matchFeedback(
      map([fit("b1", "green", "Strong match."), fit("b2", "yellow", "Partly there."), fit("b3", "red", "Not shown.")]),
      resume({ b1: "One", b2: "Two", b3: "Three" }),
    );
    expect(out).toEqual({
      b1: { state: "current", rating: "strong", note: "Strong match.", suggestion: "", why: "" },
      b2: { state: "current", rating: "ok", note: "Partly there.", suggestion: "", why: "" },
      b3: { state: "current", rating: "weak", note: "Not shown.", suggestion: "", why: "" },
    });
  });

  it("marks a bullet stale when its text differs from the loaded text, and current when it matches ignoring surrounding whitespace", () => {
    const out = matchFeedback(
      map([fit("b1", "green"), fit("b2", "green")]),
      resume({ b1: "Edited text", b2: "  Same text \n" }),
      new Map([["b1", "Original text"], ["b2", "Same text"]]),
    );
    expect(out.b1.state).toBe("stale");
    expect(out.b2.state).toBe("current");
  });

  it("treats every bullet as current when there is no loaded map", () => {
    const out = matchFeedback(map([fit("b1", "red")]), resume({ b1: "Anything" }), null);
    expect(out.b1.state).toBe("current");
  });

  it("gives no entry for a mapped bullet that is not on the resume", () => {
    const out = matchFeedback(map([fit("gone", "green")]), resume({ b1: "Here" }));
    expect(out).toEqual({});
  });

  it("gives no entry for a resume bullet that the map does not mention", () => {
    const out = matchFeedback(map([fit("b1", "green")]), resume({ b1: "Here", b2: "Not mapped" }));
    expect(Object.keys(out)).toEqual(["b1"]);
  });

  it("gives no fb for a stale entry, so the bullet gets no tint", () => {
    const out = matchFeedback(map([fit("b1", "green", "Strong.")]), resume({ b1: "Edited" }), new Map([["b1", "Old"]]));
    const info = bulletInfo("b1", "Edited", { feedback: out });
    expect(info.fb).toBeNull();
    expect(info.view?.state).toBe("stale");
  });

  it("gives fb for a current entry", () => {
    const out = matchFeedback(map([fit("b1", "green", "Strong.")]), resume({ b1: "Same" }), new Map([["b1", "Same"]]));
    expect(bulletInfo("b1", "Same", { feedback: out }).fb).toMatchObject({ rating: "strong", note: "Strong." });
  });
});

describe("isMatchMap", () => {
  const valid = map([fit("b1", "green")]);

  it("accepts a valid map", () => {
    expect(isMatchMap(valid)).toBe(true);
  });

  it("rejects null, a string, and a map with a bad fit", () => {
    expect(isMatchMap(null)).toBe(false);
    expect(isMatchMap("match")).toBe(false);
    expect(isMatchMap({ ...valid, bullets: [{ ...valid.bullets[0], fit: "purple" }] })).toBe(false);
  });

  it("rejects a map without a requirements array or with a non-string bullet_id", () => {
    expect(isMatchMap({ bullets: [] })).toBe(false);
    expect(isMatchMap({ ...valid, bullets: [{ ...valid.bullets[0], bullet_id: 7 }] })).toBe(false);
  });
  it("judges staleness against the text the map was built from when it has one", () => {
    const built = { ...fit("b1", "red", "Not shown."), text: "Old wording" };
    const loaded = new Map([["b1", "New wording"]]);
    expect(matchFeedback(map([built]), resume({ b1: "New wording" }), loaded).b1.state).toBe("stale");
    expect(matchFeedback(map([built]), resume({ b1: " Old wording " }), loaded).b1.state).toBe("current");
  });

  it("rejects a map of another version", () => {
    expect(isMatchMap({ ...map([fit("b1", "green")]), version: 2 })).toBe(false);
  });
});

describe("matchFeedback with rewritten bullets", () => {
  it("rates a rewritten bullet current and strong with its note, even when the map has no fit for it", () => {
    const rewritten = new Map([["b1", { text: "New wording", note: "Rewritten for: SQL." }]]);
    const out = matchFeedback(map([]), resume({ b1: "New wording" }), null, rewritten);
    expect(out.b1).toEqual({ state: "current", rating: "strong", note: "Rewritten for: SQL.", suggestion: "", why: "" });
  });

  it("falls back to the map's fit when the rewritten bullet's text has been edited since", () => {
    const rewritten = new Map([["b1", { text: "New wording", note: "Rewritten for: SQL." }]]);
    const out = matchFeedback(map([fit("b1", "red", "Not shown.")]), resume({ b1: "Edited again" }), null, rewritten);
    expect(out.b1).toEqual({ state: "current", rating: "weak", note: "Not shown.", suggestion: "", why: "" });
  });

  it("gives way to a newer fit check of the same wording", () => {
    const rewritten = new Map([["b1", { text: "New wording", note: "Rewritten for: SQL." }]]);
    const rated = { ...fit("b1", "red", "Still vague."), text: "New wording" };
    const out = matchFeedback(map([rated]), resume({ b1: "New wording" }), null, rewritten);
    expect(out.b1.rating).toBe("weak");
    expect(out.b1.note).toBe("Still vague.");
  });
});

describe("rewriteNote, tidy", () => {
  it("names a requirement once and trims its text", () => {
    const reqs = [{ id: "r1", text: " SQL " }, { id: "r2", text: "Build dashboards." }];
    expect(rewriteNote(["r1", "r1"], reqs)).toBe("Rewritten for: SQL.");
    expect(rewriteNote(["r2", "r1"], reqs)).toBe("Rewritten for: Build dashboards; SQL.");
  });
});

describe("rewriteNote", () => {
  const requirements = [
    { id: "r1", text: "Build dashboards" },
    { id: "r2", text: "SQL for reporting" },
    { id: "r3", text: "Present findings" },
  ];

  it("says the bullet was rewritten for the job when no id matches a requirement", () => {
    expect(rewriteNote(["nope"], requirements)).toBe("Rewritten for this job.");
    expect(rewriteNote(undefined, requirements)).toBe("Rewritten for this job.");
  });

  it("names the one matching requirement and ends with a period", () => {
    expect(rewriteNote(["r2"], requirements)).toBe("Rewritten for: SQL for reporting.");
  });

  it("uses only the first two matching requirements, in the order of the ids", () => {
    expect(rewriteNote(["r3", "r1", "r2"], requirements)).toBe("Rewritten for: Present findings; Build dashboards.");
  });

  it("does not add a second period when the requirement text already ends in punctuation", () => {
    expect(rewriteNote(["r1"], [{ id: "r1", text: "Build dashboards?" }])).toBe("Rewritten for: Build dashboards.");
  });
});
