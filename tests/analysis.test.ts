import { describe, expect, it } from "vitest";
import { mergeAnalysis, normalizeAnalysis, normalizeMasterAnalysis, stripBulletIds } from "@/lib/analysis";
import { formatAnswers } from "@/lib/answers";
import type { Analysis } from "@/lib/types";

describe("normalizeAnalysis", () => {
  it("accepts a valid fit bucket", () => {
    expect(normalizeAnalysis({ fit: "strong" }).fit).toBe("strong");
    expect(normalizeAnalysis({ fit: " Stretch " }).fit).toBe("stretch");
  });

  it("maps a legacy fit_score to a bucket", () => {
    expect(normalizeAnalysis({ fit_score: 82 }).fit).toBe("strong");
    expect(normalizeAnalysis({ fit_score: 60 }).fit).toBe("possible");
    expect(normalizeAnalysis({ fit_score: 20 }).fit).toBe("stretch");
    expect(normalizeAnalysis({ fit_score: "77" }).fit).toBe("strong");
    expect(normalizeAnalysis({ fit: "great", fit_score: 10 }).fit).toBe("stretch");
  });

  it("defaults fit to possible and never outputs fit_score or bank_suggestions", () => {
    const a = normalizeAnalysis({ fit_score: "", bank_suggestions: [{ bank_id: "x" }] }) as Record<string, unknown>;
    expect(a.fit).toBe("possible");
    expect(a).not.toHaveProperty("fit_score");
    expect(a).not.toHaveProperty("bank_suggestions");
  });

  it("does not throw on garbage", () => {
    for (const junk of [null, undefined, 42, "text", [], { keywords: "x", gaps: [null, 3], bullets: [null], questions: "?" }]) {
      expect(() => normalizeAnalysis(junk)).not.toThrow();
      const a = normalizeAnalysis(junk);
      expect(a.fit).toBe("possible");
      expect(Array.isArray(a.keywords.matched)).toBe(true);
      expect(Array.isArray(a.questions)).toBe(true);
    }
  });

  it("strips b: prefixes from bullet ids and drops bullets without one", () => {
    const a = normalizeAnalysis({
      bullets: [
        { bullet_id: "b:abc123", rating: "weak", note: "n", rewrite: "r" },
        { bullet_id: "[b:def456]", rating: "nonsense" },
        { bullet_id: "ghi789", rating: "strong" },
        { rating: "weak" },
      ],
    });
    expect(a.bullets.map((x) => x.bullet_id)).toEqual(["abc123", "def456", "ghi789"]);
    expect(a.bullets.map((x) => x.rating)).toEqual(["weak", "ok", "strong"]);
  });

  it("fills question ids and drops empty questions; coerces gap severity", () => {
    const a = normalizeAnalysis({
      questions: [{ question: "How many users?" }, { id: "x", question: "" }],
      gaps: [{ issue: "No SQL", severity: "urgent" }],
    });
    expect(a.questions).toEqual([{ id: "q0", question: "How many users?", why: "" }]);
    expect(a.gaps[0].severity).toBe("medium");
  });

  it("keeps stored user state (answers, dismissed, analyzed_at)", () => {
    const a = normalizeAnalysis({ fit_score: 90, answers: { q1: "12" }, dismissed: ["b1"], analyzed_at: "2026-01-01T00:00:00.000Z" });
    expect(a.answers).toEqual({ q1: "12" });
    expect(a.dismissed).toEqual(["b1"]);
    expect(a.analyzed_at).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("normalizeAnalysis: why", () => {
  it("parses and cleans the why of each bullet, like its note", () => {
    const a = normalizeAnalysis({
      bullets: [{ bullet_id: "b:b1", rating: "weak", note: "n", rewrite: "Cut hours by [X%]", why: "Leads with the result; names [b:b2] tools." }],
    });
    expect(a.bullets[0].why).toBe("Leads with the result; names tools.");
  });

  it("defaults why to empty for bullets without one (old analyses)", () => {
    const a = normalizeAnalysis({ bullets: [{ bullet_id: "b1", rating: "ok", note: "", rewrite: "" }, { bullet_id: "b2", rating: "ok", note: "", rewrite: "x", why: null }] });
    expect(a.bullets.map((b) => b.why)).toEqual(["", ""]);
  });
});

describe("mergeAnalysis", () => {
  const fresh = (): Analysis =>
    normalizeAnalysis({
      fit: "possible",
      verdict: "ok",
      questions: [
        { id: "q1", question: "How many users did the dashboard have?", why: "metric" },
        { id: "q2", question: "Did you use Docker?", why: "keyword" },
      ],
    });

  it("timestamps, re-ids questions and resets dismissed when there is no previous analysis", () => {
    const now = new Date("2026-11-13T10:00:00.000Z");
    const out = mergeAnalysis(null, fresh(), now);
    expect(out.analyzed_at).toBe(now.toISOString());
    expect(out.dismissed).toEqual([]);
    expect(out.answers).toEqual({});
    expect(out.questions.map((q) => q.id)).toEqual([`q${now.getTime()}_0`, `q${now.getTime()}_1`]);
  });

  it("carries answered questions and their answers over, and drops unanswered ones", () => {
    const prev: Analysis = {
      ...normalizeAnalysis({ fit: "stretch" }),
      questions: [
        { id: "old1", question: "How many users did the dashboard have?", why: "" },
        { id: "old2", question: "What was the team size?", why: "" },
      ],
      answers: { old1: "About 40 analysts", old2: "   " },
      dismissed: ["b1", "b2"],
      analyzed_at: "2026-01-01T00:00:00.000Z",
    };
    const now = new Date("2026-11-13T10:00:00.000Z");
    const out = mergeAnalysis(prev, fresh(), now);
    expect(out.fit).toBe("possible");
    // The re-asked question is already answered, so it isn't duplicated.
    expect(out.questions.map((q) => q.question)).toEqual(["How many users did the dashboard have?", "Did you use Docker?"]);
    expect(out.questions[0].id).toBe("old1");
    expect(out.answers).toEqual({ old1: "About 40 analysts" });
    expect(out.dismissed).toEqual([]);
    expect(out.analyzed_at).toBe(now.toISOString());
    expect(formatAnswers(out)).toBe("Q: How many users did the dashboard have?\nA: About 40 analysts");
  });

  it("does not mutate its inputs", () => {
    const prev: Analysis = { ...fresh(), answers: { q1: "40" } };
    const snapshot = JSON.stringify(prev);
    mergeAnalysis(prev, fresh(), new Date());
    expect(JSON.stringify(prev)).toBe(snapshot);
  });
});

describe("stripBulletIds", () => {
  it("removes a bullet id and its 'in bullet' lead-in, then tidies the punctuation", () => {
    expect(stripBulletIds("replace [X%] in bullet b:u2ze00dz.")).toBe("replace [X%].");
    expect(stripBulletIds("In bullet b:abc123, what stack did you use?")).toBe("What stack did you use?");
    expect(stripBulletIds("[b:abc123]: what changed?")).toBe("What changed?");
    expect(stripBulletIds("Weak, see b:abc123, add a metric")).toBe("Weak, see, add a metric");
  });

  it("removes a bracketed id at the start and trims the result", () => {
    expect(stripBulletIds("[b:abc] is weak")).toBe("Is weak");
  });

  it("removes 'bullet' and 'for bullet' lead-ins and bracketed ids", () => {
    expect(stripBulletIds("Tighten the verb for bullet [b:abc_1-2], then add a number.")).toBe("Tighten the verb, then add a number.");
    expect(stripBulletIds("Bullet [b:xyz] needs a metric")).toBe("Needs a metric");
  });

  it("leaves a sentence without an id unchanged", () => {
    const plain = "Lead with the dashboard  you built  in Excel.";
    expect(stripBulletIds(plain)).toBe(plain);
    expect(stripBulletIds("Web:app and mob:tile are fine, and so is sub-b:x.")).toBe("Web:app and mob:tile are fine, and so is sub-b:x.");
  });

  it("never touches other words", () => {
    expect(stripBulletIds("Bullets in your bullet list")).toBe("Bullets in your bullet list");
  });
});

describe("normalizeAnalysis: no bullet ids in user-facing text", () => {
  const leaky = {
    verdict: "Strong fit. Fix bullet b:u2ze00dz first.",
    strengths: ["Owns the [b:abc] dashboard work"],
    gaps: [{ issue: "No metric in b:xyz1", severity: "high", fix: "Add a number in bullet b:xyz1." }],
    bullets: [{ bullet_id: "b:u2ze00dz", rating: "weak", note: "Weak, see [b:u2ze00dz]", rewrite: "Built the [b:keep] dashboard" }],
    questions: [{ id: "q1", question: "How many users for bullet b:u2ze00dz?", why: "Metric for b:u2ze00dz", bullet_id: "b:u2ze00dz", placeholder: "[X%]" }],
  };

  it("strips ids from verdict, strengths, gaps, bullet notes and questions", () => {
    const a = normalizeAnalysis(leaky);
    expect(a.verdict).toBe("Strong fit. Fix first.");
    expect(a.strengths).toEqual(["Owns the dashboard work"]);
    expect(a.gaps[0]).toEqual({ issue: "No metric in", severity: "high", fix: "Add a number." });
    expect(a.bullets[0].note).toBe("Weak, see");
    expect(a.questions[0].question).toBe("How many users?");
    expect(a.questions[0].why).toBe("Metric for");
  });

  it("keeps bullet_id, rewrite and placeholder links intact", () => {
    const a = normalizeAnalysis(leaky);
    expect(a.bullets[0].bullet_id).toBe("u2ze00dz");
    expect(a.bullets[0].rewrite).toBe("Built the [b:keep] dashboard");
    expect(a.questions[0].bullet_id).toBe("u2ze00dz");
    expect(a.questions[0].placeholder).toBe("[X%]");
  });
});

describe("normalizeMasterAnalysis", () => {
  const bullets = [
    { bullet_id: "a", rating: "strong" as const, note: "", rewrite: "" },
    { bullet_id: "b", rating: "ok" as const, note: "", rewrite: "" },
    { bullet_id: "c", rating: "weak" as const, note: "", rewrite: "" },
    { bullet_id: "d", rating: "weak" as const, note: "", rewrite: "" },
    { bullet_id: "e", rating: "ok" as const, note: "", rewrite: "" },
  ];

  it("keeps the given weakest order, drops unknown and strong ids, and dedupes", () => {
    const out = normalizeMasterAnalysis({ bullets, weakest: ["d", "a", "zz", "c", "d", "b"] });
    expect(out.weakest).toEqual(["d", "c", "b"]);
  });

  it("caps weakest at five", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ bullet_id: `x${i}`, rating: "weak", note: "", rewrite: "" }));
    const out = normalizeMasterAnalysis({ bullets: many, weakest: many.map((b) => b.bullet_id) });
    expect(out.weakest).toHaveLength(5);
    expect(out.weakest[0]).toBe("x0");
  });

  it("derives weakest from the ratings when the model gave none: weak first, then ok, in bullet order, max 5", () => {
    expect(normalizeMasterAnalysis({ bullets }).weakest).toEqual(["c", "d", "b", "e"]);
    expect(normalizeMasterAnalysis({ bullets, weakest: [] }).weakest).toEqual(["c", "d", "b", "e"]);
    // Only strong ids given: none usable, so derive.
    expect(normalizeMasterAnalysis({ bullets, weakest: ["a"] }).weakest).toEqual(["c", "d", "b", "e"]);
    const many = Array.from({ length: 7 }, (_, i) => ({ bullet_id: `w${i}`, rating: i < 2 ? "ok" : "weak", note: "", rewrite: "" }));
    expect(normalizeMasterAnalysis({ bullets: many }).weakest).toEqual(["w2", "w3", "w4", "w5", "w6"]);
  });

  it("strips [b:ID] tokens from weakest and bullet ids, and from user-facing text", () => {
    const out = normalizeMasterAnalysis({
      verdict: "Fix [b:b1] first.",
      bullets: [{ bullet_id: "[b:b1]", rating: "weak", note: "Duties", rewrite: "" }],
      weakest: ["[b:b1]"],
    });
    expect(out.weakest).toEqual(["b1"]);
    expect(out.bullets[0].bullet_id).toBe("b1");
    expect(out.verdict).not.toContain("b:");
  });

  it("is defensive: any junk becomes a complete, empty review", () => {
    expect(normalizeMasterAnalysis(null)).toEqual({ verdict: "", weakest: [], strengths: [], gaps: [], bullets: [], questions: [] });
    expect(normalizeMasterAnalysis("nope")).toEqual(normalizeMasterAnalysis(null));
    const out = normalizeMasterAnalysis({ gaps: [{ issue: "x", severity: "bogus" }], strengths: [null, "A"], questions: [{ question: "" }] });
    expect(out.gaps).toEqual([{ issue: "x", severity: "medium", fix: "" }]);
    expect(out.strengths).toEqual(["A"]);
    expect(out.questions).toEqual([]);
  });

  it("keeps the user's answers, dismissals and timestamp from a stored review", () => {
    const out = normalizeMasterAnalysis({ bullets: [], answers: { q1: 300 }, dismissed: ["b1", ""], analyzed_at: "2026-01-01T00:00:00.000Z" });
    expect(out.answers).toEqual({ q1: "300" });
    expect(out.dismissed).toEqual(["b1"]);
    expect(out.analyzed_at).toBe("2026-01-01T00:00:00.000Z");
  });
});

