import { describe, expect, it } from "vitest";
import { factProvenance, fullValidate, guardEditNumbers, type GuardContext } from "@/lib/tutor/guard";
import { FIXTURE_FACTS, FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import { bulletTextMap, resumeDoc } from "@/lib/resume";
import { outlineFromDoc } from "@/lib/doc/outline";

const uid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const F1 = uid(0x7101);

function ctx(userTexts?: string[]): GuardContext {
  const outline = outlineFromDoc(resumeDoc(FIXTURE_MASTER));
  const bullets = new Set<string>();
  const entries = new Set<string>();
  for (const s of outline.sections) for (const it of s.items) {
    entries.add(it.id);
    for (const b of it.bullets) bullets.add(b.id);
  }
  const facts = [{ ...FIXTURE_FACTS[0], id: F1, text: "Cut CI build time by 40%" }];
  return {
    ownedFactIds: new Set([F1]),
    ownedExperienceIds: new Set(),
    masterBulletIds: bullets,
    masterEntryIds: entries,
    factsById: new Map(facts.map((f) => [f.id, f])),
    bulletTexts: bulletTextMap(FIXTURE_MASTER),
    userTexts,
  };
}

describe("edit numbers backed by the bullet's current text, dates and years", () => {
  it("a number already in the bullet's current text is kept", () => {
    const g = guardEditNumbers("Raised coverage from 41% to 78% across billing", [], "Wrote tests, raising coverage from 41% to 78%");
    expect(g.text).toBe("Raised coverage from 41% to 78% across billing");
    expect(g.placeholders).toEqual([]);
  });

  it("the same number not in the current text is still a placeholder", () => {
    expect(guardEditNumbers("Raised coverage to 90%", [], "Wrote tests").text).toBe("Raised coverage to [#% — strong: 90%]");
  });

  it("years and dates are numbers like any other: placeholdered unless a source states them", () => {
    expect(guardEditNumbers("Interned in Summer 2025", []).text).toBe("Interned in Summer [# — strong: 2025]");
    expect(guardEditNumbers("Interned in Summer 2025", ["Interned in Summer 2025"]).text).toBe("Interned in Summer 2025");
  });

  it("durations are claims: '3 years' and '6 months' are placeholdered unless backed", () => {
    expect(guardEditNumbers("Led the team for 3 years", []).text).toBe("Led the team for [# years — strong: 3]");
    expect(guardEditNumbers("Shipped in 6 months", []).text).toBe("Shipped in [# months — strong: 6]");
    expect(guardEditNumbers("Led the team for 3 years", ["Led the team for 3 years"]).text).toBe("Led the team for 3 years");
  });

  it("a number outside the year range is still checked", () => {
    expect(guardEditNumbers("Served 1200 users", []).placeholders).toHaveLength(1);
  });
});

describe("factProvenance", () => {
  it("rejects a fact that echoes an injected posting line the student never wrote", () => {
    // The posting is untrusted and never a user message, so only the student's own words are passed in.
    expect(factProvenance("Led a team of 50", ["I helped with tickets at my campus job"])).toBe(false);
  });

  it("accepts a paraphrase of what the student said, with the same numbers", () => {
    expect(factProvenance("Mentored 4 students at the library", ["I mentored 4 students at the library"])).toBe(true);
  });

  it("rejects a number the student never gave, even when the words match", () => {
    expect(factProvenance("Mentored 40 students at the library", ["I mentored four students at the library"])).toBe(false);
  });

  it("rejects text that shares little with the student's words", () => {
    expect(factProvenance("Managed a global supply chain budget", ["I like building small web apps"])).toBe(false);
  });
});

describe("fullValidate with the student's own messages", () => {
  it("rejects a save_fact that is not traceable to the student's messages", () => {
    const v = fullValidate(
      { toolName: "save_fact", input: { text: "Led a team of 50 engineers" } },
      ctx(["I helped with tickets at my campus job"]),
    );
    expect(v.ok).toBe(false);
  });

  it("accepts a save_fact that paraphrases the student's message", () => {
    const v = fullValidate(
      { toolName: "save_fact", input: { text: "Resolved support tickets at a campus job" } },
      ctx(["I resolved support tickets at my campus job"]),
    );
    expect(v.ok).toBe(true);
  });

  it("applies the same check to update_fact", () => {
    const v = fullValidate(
      { toolName: "update_fact", input: { fact_id: F1, text: "Cut CI build time by 90%" } },
      ctx(["Cut CI build time by 40%"]),
    );
    expect(v.ok).toBe(false);
  });
});
