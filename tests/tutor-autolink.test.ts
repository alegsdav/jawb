import { describe, expect, it, vi } from "vitest";
import {
  ASK_MAX_CANDIDATES,
  ENSURE_EMBED_LIMIT,
  bulletsForEntry,
  ensureExperienceVectors,
  experienceEmbeddingText,
  linkDecision,
  pendingLinkFrom,
  type ExperienceVector,
} from "@/lib/tutor/autolink";
import { FIXTURE_MASTER } from "@/lib/tutor/fixtures";
import type { TutorMessage } from "@/lib/tutor/types";
import type { Fact } from "@/lib/types";

// Vectors are chosen so cosine against [1, 0] is a known ratio: x / sqrt(x^2 + y^2).
// [24, 7] -> 0.96, [4, 3] -> 0.8, [7, 24] -> 0.28. Exact in floating point, so the threshold tests are not flaky.
const exp = (id: string, title: string, vec: number[]): ExperienceVector => ({ id, title, vec });
const FACT = [1, 0];
const CFG = { autolinkHighCosine: 0.85, autolinkMediumCosine: 0.7 };

describe("linkDecision", () => {
  it("links silently when the best match reaches the high threshold", () => {
    const d = linkDecision(FACT, [exp("a", "Campus IT", [24, 7]), exp("b", "Lumen", [7, 24])], CFG);
    expect(d).toEqual({ kind: "link", experience_id: "a" });
  });

  it("links when the best cosine equals the high threshold exactly", () => {
    const d = linkDecision(FACT, [exp("a", "Campus IT", [24, 7])], { ...CFG, autolinkHighCosine: 0.96 });
    expect(d).toEqual({ kind: "link", experience_id: "a" });
  });

  it("asks with the candidates when the best match is between medium and high", () => {
    const d = linkDecision(FACT, [exp("a", "Campus IT", [4, 3])], CFG);
    expect(d).toEqual({ kind: "ask", candidates: [{ experience_id: "a", title: "Campus IT" }] });
  });

  it("asks when the best cosine equals the medium threshold exactly", () => {
    const d = linkDecision(FACT, [exp("a", "Campus IT", [4, 3])], { ...CFG, autolinkMediumCosine: 0.8 });
    expect(d.kind).toBe("ask");
  });

  it("returns none when nothing reaches the medium threshold", () => {
    expect(linkDecision(FACT, [exp("a", "Campus IT", [7, 24])], CFG)).toEqual({ kind: "none" });
  });

  it("returns none with no experiences, or when the only match is a zero vector", () => {
    expect(linkDecision(FACT, [], CFG)).toEqual({ kind: "none" });
    expect(linkDecision(FACT, [exp("z", "Empty", [0, 0])], CFG)).toEqual({ kind: "none" });
  });

  it("never links when two experiences tie at the top, even above the high threshold", () => {
    const d = linkDecision(FACT, [exp("a", "Campus IT", [24, 7]), exp("b", "Lumen", [24, 7])], CFG);
    expect(d.kind).toBe("ask");
    if (d.kind !== "ask") return;
    expect(d.candidates.map((c) => c.experience_id)).toEqual(["a", "b"]);
  });

  it("breaks ties between equal medium matches by input order", () => {
    const d = linkDecision(FACT, [exp("first", "First", [4, 3]), exp("second", "Second", [8, 6])], CFG);
    expect(d).toEqual({
      kind: "ask",
      candidates: [
        { experience_id: "first", title: "First" },
        { experience_id: "second", title: "Second" },
      ],
    });
  });

  it("offers the best candidates first and at most ASK_MAX_CANDIDATES of them", () => {
    const many = [
      exp("e1", "One", [4, 3]), // 0.80
      exp("e2", "Two", [3, 2.5]), // ~0.77
      exp("e3", "Three", [5, 4.2]), // ~0.76
      exp("e4", "Four", [2, 1.8]), // ~0.74
    ];
    const d = linkDecision(FACT, many, CFG);
    expect(d.kind).toBe("ask");
    if (d.kind !== "ask") return;
    expect(d.candidates).toHaveLength(ASK_MAX_CANDIDATES);
    expect(d.candidates[0].experience_id).toBe("e1");
  });

  it("skips experiences below the medium threshold when others qualify", () => {
    const d = linkDecision(FACT, [exp("low", "Low", [7, 24]), exp("mid", "Mid", [4, 3])], CFG);
    expect(d).toEqual({ kind: "ask", candidates: [{ experience_id: "mid", title: "Mid" }] });
  });
});

describe("experienceEmbeddingText", () => {
  it("is 'title — org: bullets and facts', and just the title when there is nothing else", () => {
    expect(experienceEmbeddingText({ title: "Software Intern", org: "Lumen" }, ["Built a pipeline"], ["Cut build time by 40%"])).toBe(
      "Software Intern — Lumen: Built a pipeline; Cut build time by 40%",
    );
    expect(experienceEmbeddingText({ title: "Tutor", org: null }, [], [])).toBe("Tutor");
  });

  it("caps the summary length and collapses whitespace", () => {
    const text = experienceEmbeddingText({ title: "T", org: null }, ["x".repeat(5000)], ["a   b\n c"]);
    expect(text.length).toBeLessThanOrEqual(1500 + 3);
    expect(experienceEmbeddingText({ title: "T", org: null }, [], ["a   b\n c"])).toBe("T: a b c");
  });
});

describe("bulletsForEntry", () => {
  it("returns the master bullets of an entry, and none for an unknown or missing entry", () => {
    const entry = FIXTURE_MASTER.sections.flatMap((s) => s.items).find((it) => it.bullets.length > 0);
    expect(entry).toBeDefined();
    expect(bulletsForEntry(FIXTURE_MASTER, entry!.id)).toEqual(entry!.bullets.map((b) => b.text).filter((t) => t.trim()));
    expect(bulletsForEntry(FIXTURE_MASTER, "no-such-entry")).toEqual([]);
    expect(bulletsForEntry(FIXTURE_MASTER, null)).toEqual([]);
    expect(bulletsForEntry(null, entry!.id)).toEqual([]);
  });
});

describe("ensureExperienceVectors", () => {
  const exps = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, title: `T${i}`, org: null }));

  it("embeds only the experiences without a vector, and saves each one", async () => {
    const vectors = new Map([["e0", [1, 0]]]);
    const embed = vi.fn(async () => [0, 1]);
    const save = vi.fn<(id: string, vector: number[]) => Promise<void>>(async () => {});
    const n = await ensureExperienceVectors(exps(3), vectors, (e) => e.title, embed, save);
    expect(n).toBe(2);
    expect(embed).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.map((c) => c[0])).toEqual(["e1", "e2"]);
    expect(vectors.get("e2")).toEqual([0, 1]);
  });

  it(`makes at most ${ENSURE_EMBED_LIMIT} embedding calls per request`, async () => {
    const vectors = new Map<string, number[]>();
    const embed = vi.fn(async () => [1, 0]);
    const n = await ensureExperienceVectors(exps(15), vectors, (e) => e.title, embed, async () => {});
    expect(n).toBe(ENSURE_EMBED_LIMIT);
    expect(embed).toHaveBeenCalledTimes(ENSURE_EMBED_LIMIT);
    expect(vectors.size).toBe(ENSURE_EMBED_LIMIT);
  });

  it("skips an experience whose embedding fails, and carries on with the rest", async () => {
    const vectors = new Map<string, number[]>();
    const embed = vi.fn(async (text: string) => {
      if (text === "T0") throw new Error("provider down");
      return [1, 0];
    });
    const save = vi.fn<(id: string, vector: number[]) => Promise<void>>(async () => {});
    const n = await ensureExperienceVectors(exps(2), vectors, (e) => e.title, embed, save);
    expect(n).toBe(1);
    expect(vectors.has("e0")).toBe(false);
    expect(vectors.has("e1")).toBe(true);
  });

  it("keeps the vector in memory when saving it fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const vectors = new Map<string, number[]>();
    const n = await ensureExperienceVectors(exps(1), vectors, (e) => e.title, async () => [1, 0], async () => {
      throw new Error("db down");
    });
    expect(n).toBe(1);
    expect(vectors.get("e0")).toEqual([1, 0]);
    warn.mockRestore();
  });
});

describe("pendingLinkFrom", () => {
  const fact = (over: Partial<Fact> = {}): Fact => ({
    id: "f1", text: "Mentored 3 interns", source: "tutor", active: true, resume_id: null, bullet_id: null, entry_id: null,
    experience_id: null, message_id: null, created_at: "2026-11-30T10:00:00.000Z", updated_at: "2026-11-30T10:00:00.000Z", ...over,
  });
  const assistant = (actions: TutorMessage["actions"]): TutorMessage => ({
    id: "m2", role: "assistant", content: "Is this from your Campus IT?", actions, created_at: "2026-11-30T10:00:01.000Z",
  });
  const askResult = (f: Fact) => ({
    id: "t:link:f1",
    action: { type: "ask_question" as const, question: "Is this from your Campus IT?", chips: ["Campus IT", "Something else"] },
    applied: { fact: f, link_candidates: [{ experience_id: "e1", title: "Campus IT" }] },
  });

  it("reads the open question when the last message asked it and the fact is still unlinked", () => {
    const f = fact();
    const p = pendingLinkFrom([assistant([askResult(f)])], [f]);
    expect(p).toEqual({ fact: f, candidates: [{ experience_id: "e1", title: "Campus IT" }] });
  });

  it("is null when the fact has been linked since, or the last message is the student's", () => {
    const f = fact();
    expect(pendingLinkFrom([assistant([askResult(f)])], [fact({ experience_id: "e1" })])).toBeNull();
    const user: TutorMessage = { ...assistant([askResult(f)]), role: "user" };
    expect(pendingLinkFrom([user], [f])).toBeNull();
    expect(pendingLinkFrom([], [f])).toBeNull();
  });
});
