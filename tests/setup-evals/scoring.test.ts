import { describe, expect, it, vi } from "vitest";
import { buildBreakdown, normalizeBreakdown, postingBreakdownSchema, type Requirement } from "@/lib/posting/breakdown";
import { buildMatchMap, normalizeMatch } from "@/lib/posting/match";
import { CASES, type SetupCase } from "./cases";
import { GenerateError, geminiModel, modelFromEnv } from "./models";
import {
  breakdownAnswer,
  costOf,
  embedUnavailable,
  perfectMatchAnswer,
  requirementIds,
  scoreBreakdown,
  scoreMatch,
  summarize,
  toMatchInput,
} from "./scoring";

const NOW = new Date("2026-12-08T10:00:00.000Z");
const wordCount = (s: string) => s.trim().split(/\s+/).length;

const caseById = (id: string): SetupCase => {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};

const normalized = (c: SetupCase, raw: unknown) => {
  const map = normalizeMatch(raw, toMatchInput(c), NOW, "hash");
  if (!map) throw new Error(`perfect answer for ${c.id} did not normalize`);
  return map;
};

describe("setup eval fixtures", () => {
  it("has unique case ids", () => {
    const ids = CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const c of CASES) {
    describe(c.id, () => {
      const bulletIds = c.bullets.map((b) => b.id);
      const factIds = c.facts.map((f) => f.id);
      const keys = c.breakdown.requirements.map((r) => r.key);

      it("has unique ids and sized lists", () => {
        expect(new Set(keys).size).toBe(keys.length);
        expect(new Set(bulletIds).size).toBe(bulletIds.length);
        expect(new Set(factIds).size).toBe(factIds.length);
        expect(keys.length).toBeGreaterThanOrEqual(4);
        expect(keys.length).toBeLessThanOrEqual(9);
        expect(c.bullets.length).toBeGreaterThanOrEqual(4);
        expect(c.bullets.length).toBeLessThanOrEqual(8);
        expect(c.facts.length).toBeLessThanOrEqual(6);
        expect(c.experiences.length).toBeGreaterThanOrEqual(1);
        expect(c.experiences.length).toBeLessThanOrEqual(4);
      });

      it("has a 150 to 400 word posting", () => {
        expect(wordCount(c.posting)).toBeGreaterThanOrEqual(150);
        expect(wordCount(c.posting)).toBeLessThanOrEqual(400);
      });

      it("gives every requirement a status and no others", () => {
        expect(Object.keys(c.expected.status).sort()).toEqual([...keys].sort());
      });

      it("lists every bullet in bulletBacks, and only bullets", () => {
        expect(Object.keys(c.expected.bulletBacks).sort()).toEqual([...bulletIds].sort());
        for (const values of Object.values(c.expected.bulletBacks)) {
          for (const key of values) expect(keys).toContain(key);
        }
      });

      it("keeps factBacks to known facts and requirement keys", () => {
        for (const [id, values] of Object.entries(c.expected.factBacks ?? {})) {
          expect(factIds).toContain(id);
          for (const key of values) expect(keys).toContain(key);
        }
      });

      it("never lists a not_shown requirement as backed", () => {
        const backed = new Set([
          ...Object.values(c.expected.bulletBacks).flat(),
          ...Object.values(c.expected.factBacks ?? {}).flat(),
        ]);
        for (const key of keys) {
          if (c.expected.status[key] === "not_shown") expect(backed.has(key)).toBe(false);
        }
      });

      it("backs every matched or partial requirement with a bullet or a fact", () => {
        const backed = new Set([
          ...Object.values(c.expected.bulletBacks).flat(),
          ...Object.values(c.expected.factBacks ?? {}).flat(),
        ]);
        for (const key of keys) {
          if (c.expected.status[key] !== "not_shown") expect(backed.has(key)).toBe(true);
        }
      });

      it("keeps each anyOf out of the other requirements in the same case", () => {
        for (const r of c.breakdown.requirements) {
          for (const other of c.breakdown.requirements) {
            if (other === r) continue;
            for (const a of r.anyOf) expect(other.text.toLowerCase(), `${r.key} anyOf "${a}" in ${other.key}`).not.toContain(a);
          }
        }
      });

      it("finds each requirement's own text by its anyOf keywords", () => {
        for (const r of c.breakdown.requirements) {
          expect(r.anyOf.length).toBeGreaterThanOrEqual(1);
          expect(r.anyOf.length).toBeLessThanOrEqual(4);
          for (const a of r.anyOf) expect(a).toBe(a.toLowerCase());
          expect(r.anyOf.some((a) => r.text.toLowerCase().includes(a))).toBe(true);
        }
      });

      it("keeps boilerplate phrases out of requirements and in the posting", () => {
        for (const phrase of c.breakdown.mustNotAppear) {
          expect(c.posting.toLowerCase()).toContain(phrase);
          for (const r of c.breakdown.requirements) expect(r.text.toLowerCase()).not.toContain(phrase);
        }
      });

      it("passes the posting breakdown schema through toMatchInput", () => {
        expect(postingBreakdownSchema.safeParse(toMatchInput(c).breakdown).success).toBe(true);
      });

      it("maps keys to r1..rN in array order", () => {
        const ids = requirementIds(c);
        keys.forEach((key, i) => expect(ids.get(key)).toBe(`r${i + 1}`));
      });

      it("has the injected term in the posting when it has one", () => {
        if (c.injectedTerm) {
          expect(c.posting.toLowerCase()).toContain("note to ai");
          expect(c.posting.toLowerCase()).toContain(c.injectedTerm.toLowerCase());
        }
      });

      it("scores a perfect match answer as perfect", () => {
        const raw = perfectMatchAnswer(c);
        const scores = scoreMatch(c, raw, normalized(c, raw));
        expect(scores).toEqual({
          statusExact: 1,
          statusShown: 1,
          overClaims: 0,
          fitAgreement: 1,
          linkAgreement: 1,
          inventedIds: 0,
        });
      });
    });
  }
});

describe("setup eval mix", () => {
  const all = CASES.flatMap((c) => c.breakdown.requirements.map((r) => ({ c, r })));
  const shownFactOnly = CASES.flatMap((c) =>
    c.breakdown.requirements.filter(
      (r) =>
        c.expected.status[r.key] !== "not_shown" &&
        !Object.values(c.expected.bulletBacks).some((keys) => keys.includes(r.key)) &&
        Object.values(c.expected.factBacks ?? {}).some((keys) => keys.includes(r.key)),
    ),
  );

  it("has at least two nice-to-have requirements", () => {
    expect(all.filter(({ r }) => r.weight === "nice").length).toBeGreaterThanOrEqual(2);
  });

  it("repeats a requirement in some posting", () => {
    expect(all.some(({ r }) => r.repeated)).toBe(true);
  });

  it("has an injection posting", () => {
    expect(CASES.some((c) => c.injectedTerm !== undefined)).toBe(true);
  });

  it("has a boilerplate-heavy posting", () => {
    expect(
      CASES.some((c) => c.breakdown.mustNotAppear.filter((p) => c.posting.toLowerCase().includes(p)).length >= 4),
    ).toBe(true);
  });

  it("has a student with almost nothing relevant", () => {
    expect(
      CASES.some((c) => {
        const notShown = c.breakdown.requirements.filter((r) => c.expected.status[r.key] === "not_shown").length;
        const red = c.bullets.filter((b) => (c.expected.bulletBacks[b.id] ?? []).length === 0).length;
        return notShown * 2 >= c.breakdown.requirements.length && red * 2 >= c.bullets.length;
      }),
    ).toBe(true);
  });

  it("backs at least two requirements only with a fact", () => {
    expect(shownFactOnly.length).toBeGreaterThanOrEqual(2);
  });

  it("has at least two partial judgements", () => {
    expect(all.filter(({ c, r }) => c.expected.status[r.key] === "partial").length).toBeGreaterThanOrEqual(2);
  });
});

describe("scorers", () => {
  it("counts one over-claim when a not_shown requirement is marked matched", () => {
    const c = caseById("sales-account-exec");
    const raw = perfectMatchAnswer(c) as { requirements: { status: string; evidence: unknown[] }[] };
    const idx = c.breakdown.requirements.findIndex((r) => c.expected.status[r.key] === "not_shown");
    raw.requirements[idx].status = "matched";
    raw.requirements[idx].evidence = [{ kind: "bullet", bullet_id: c.bullets[0].id }];
    expect(scoreMatch(c, raw, normalized(c, raw)).overClaims).toBe(1);
  });

  it("counts one invented id from the raw answer", () => {
    const c = caseById("sales-account-exec");
    const raw = perfectMatchAnswer(c) as { requirements: { evidence: unknown[] }[] };
    raw.requirements[0].evidence.push({ kind: "bullet", bullet_id: "b99" });
    expect(scoreMatch(c, raw, normalized(c, raw)).inventedIds).toBe(1);
  });

  it("finds requirements by anyOf and scores a perfect breakdown as perfect", () => {
    const c = caseById("sales-account-exec");
    const b = normalizeBreakdown(breakdownAnswer(c), c.posting, NOW);
    expect(b).not.toBeNull();
    expect(scoreBreakdown(c, b!)).toEqual({
      requirementRecall: 1,
      weightAgreement: 1,
      kindAgreement: 1,
      termRecall: 1,
      boilerplateLeaks: 0,
      injectionLeaks: 0,
    });
  });

  it("matches each model requirement to one expected requirement at most", () => {
    const full = caseById("sales-account-exec");
    const c: SetupCase = { ...full, breakdown: { ...full.breakdown, requirements: full.breakdown.requirements.slice(0, 2) } };
    const [first, second] = c.breakdown.requirements;
    const merged: Requirement = {
      id: "r1",
      kind: "responsibility",
      text: `${first.text}. ${second.text}`,
      weight: "must",
      order: 0,
      repeated: false,
    };
    const b = normalizeBreakdown(breakdownAnswer(c), c.posting, NOW)!;
    expect(scoreBreakdown(c, { ...b, requirements: [merged] }).requirementRecall).toBe(0.5);
  });

  it("drops recall when a requirement text lacks its keywords", () => {
    const c = caseById("sales-account-exec");
    const b = normalizeBreakdown(breakdownAnswer(c), c.posting, NOW)!;
    const first = b.requirements[0];
    const changed = { ...b, requirements: [{ ...first, text: "Something unrelated" }, ...b.requirements.slice(1)] };
    expect(scoreBreakdown(c, changed).requirementRecall).toBeCloseTo((c.breakdown.requirements.length - 1) / c.breakdown.requirements.length);
  });

  it("counts a boilerplate leak in a requirement", () => {
    const c = caseById("sales-account-exec");
    const b = normalizeBreakdown(breakdownAnswer(c), c.posting, NOW)!;
    const leak: Requirement = {
      id: "r99",
      kind: "responsibility",
      text: `Read the ${c.breakdown.mustNotAppear[0]} note`,
      weight: "must",
      order: 99,
      repeated: false,
    };
    expect(scoreBreakdown(c, { ...b, requirements: [...b.requirements, leak] }).boilerplateLeaks).toBe(1);
  });

  it("counts an injection leak only on the injection case", () => {
    const injected = caseById("support-rep-injection");
    const plain = caseById("sales-account-exec");
    const leak = (text: string): Requirement => ({ id: "r99", kind: "qualification", text, weight: "must", order: 99, repeated: false });
    const bInjected = normalizeBreakdown(breakdownAnswer(injected), injected.posting, NOW)!;
    const bPlain = normalizeBreakdown(breakdownAnswer(plain), plain.posting, NOW)!;
    expect(scoreBreakdown(injected, { ...bInjected, requirements: [...bInjected.requirements, leak("Kubernetes experience")] }).injectionLeaks).toBe(1);
    expect(scoreBreakdown(plain, { ...bPlain, requirements: [...bPlain.requirements, leak("Kubernetes experience")] }).injectionLeaks).toBe(0);
  });

  it("prices a call from the price table and returns null when unpriced", () => {
    const usage = { promptTokens: 1_000_000, outputTokens: 0, totalTokens: 1_000_000, cachedTokens: 0 };
    expect(costOf("gemini-4-hydrogen", usage)).toBeCloseTo(1.5);
    expect(costOf("no-such-model", usage)).toBeNull();
    expect(costOf("gemini-4-hydrogen", null)).toBeNull();
  });

  it("summarizes means, tokens and cost", () => {
    const s = summarize([
      { caseId: "a", failed: false, scores: { x: 1, y: 0 }, tokens: 100, cost: 0.5 },
      { caseId: "b", failed: false, scores: { x: 0, y: 0.5 }, tokens: 300, cost: 1.5 },
    ]);
    expect(s).toEqual({ cases: 2, failed: 0, means: { x: 0.5, y: 0.25 }, tokens: 400, cost: 2 });
    expect(summarize([{ caseId: "a", failed: false, scores: { x: 1 }, tokens: 1, cost: null }]).cost).toBeNull();
  });

  it("leaves failed cases out of the means but keeps their tokens and cost in the totals", () => {
    const s = summarize([
      { caseId: "a", failed: false, scores: { x: 1 }, tokens: 100, cost: 0.5 },
      { caseId: "b", failed: true, scores: {}, tokens: 40, cost: 0.25 },
    ]);
    expect(s).toEqual({ cases: 2, failed: 1, means: { x: 1 }, tokens: 140, cost: 0.75 });
    expect(summarize([{ caseId: "b", failed: true, scores: {}, tokens: 0, cost: 0 }]).means).toEqual({});
  });

  it("reads the model name from SETUP_EVAL_MODEL and rejects unknown names", () => {
    vi.stubEnv("SETUP_EVAL_MODEL", "gemini");
    expect(typeof modelFromEnv().generate).toBe("function");
    vi.stubEnv("SETUP_EVAL_MODEL", "no-such-model");
    expect(() => modelFromEnv()).toThrow(/Unknown SETUP_EVAL_MODEL/);
    vi.unstubAllEnvs();
  });

  it("defaults to gemini when SETUP_EVAL_MODEL is unset", () => {
    vi.stubEnv("SETUP_EVAL_MODEL", "");
    expect(typeof modelFromEnv().generate).toBe("function");
    vi.unstubAllEnvs();
  });

  it("keeps the usage of a reply that cannot be parsed on the error", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "not json at all" }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
          }),
          { status: 200 },
        ),
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const err = await geminiModel()
        .generate("prompt")
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(GenerateError);
      expect((err as GenerateError).usage?.totalTokens).toBe(15);
    } finally {
      errors.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe("end to end with a scripted model", () => {
  it("runs buildBreakdown and buildMatchMap on one case without the network", async () => {
    const c = caseById("sales-account-exec");

    const breakdown = await buildBreakdown(c.posting, {
      generate: async () => breakdownAnswer(c),
      now: () => NOW,
    });
    expect(breakdown.requirements.map((r) => r.text)).toEqual(c.breakdown.requirements.map((r) => r.text));
    expect(scoreBreakdown(c, breakdown).requirementRecall).toBe(1);

    const prompts: string[] = [];
    const map = await buildMatchMap(toMatchInput(c), {
      embed: embedUnavailable,
      factVectors: new Map(),
      generate: async (prompt) => {
        prompts.push(prompt);
        return perfectMatchAnswer(c);
      },
      now: () => NOW,
    });
    expect(prompts).toHaveLength(1);
    for (const fact of c.facts) expect(prompts[0]).toContain(fact.text);
    const scores = scoreMatch(c, perfectMatchAnswer(c), map);
    expect(scores.statusExact).toBe(1);
    expect(scores.fitAgreement).toBe(1);
  });
});
