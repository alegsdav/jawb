import { describe, expect, it } from "vitest";
import { FIXTURE_MASTER, FIXTURE_PROFILE } from "@/lib/tutor/fixtures";
import { estimateTokens, selectMemory, type RetrievalOptions } from "@/lib/tutor/retrieval";
import { buildTutorContext, fullMemoryTokens, type TutorContextInput } from "@/lib/tutor/prompt";
import type { Experience } from "@/lib/tutor/types";
import type { Fact } from "@/lib/types";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const NONCE = "fixednonce0000000000";

const experience = (n: number, title: string, entry_id: string | null): Experience => ({
  id: id(n), kind: "work", title, org: "Org", dates: null, location: null, entry_id,
  created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z",
});

/** A fact with a long text, so that a few dozen of them are well over a small budget. */
const fact = (n: number, over: Partial<Fact> = {}): Fact => ({
  id: id(0x1000 + n), text: `Fact number ${n}: ${"detail ".repeat(30)}`, source: "tutor", active: true, resume_id: null,
  bullet_id: null, entry_id: null, experience_id: null, message_id: null,
  created_at: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(), updated_at: "2026-11-01T00:00:00.000Z", ...over,
});

const base = (over: Partial<TutorContextInput> = {}): TutorContextInput => ({
  profile: { ...FIXTURE_PROFILE, settings: {} },
  daySummary: "",
  experiences: [],
  facts: [],
  master: FIXTURE_MASTER,
  history: [],
  text: "I also led the robotics demo day",
  nonce: NONCE,
  ...over,
});

describe("estimateTokens", () => {
  it("is a quarter of the characters, rounded up", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });
});

describe("selectMemory", () => {
  // Facts 0..29: fact n has vector [n, 1], so its cosine with the query [1, 0] grows with n.
  const facts = Array.from({ length: 30 }, (_, n) => fact(n));
  const factVectors = new Map(facts.map((f, n) => [f.id, [n, 1]]));
  const opts = (over: Partial<Pick<RetrievalOptions, "topK" | "queryVector" | "focusExperienceId" | "experienceVectors">> = {}) => ({
    topK: 3,
    queryVector: [1, 0],
    factVectors,
    experienceVectors: new Map<string, number[]>(),
    ...over,
  });

  it("keeps the topK most similar active facts, in their original order", () => {
    const sel = selectMemory({ experiences: [], facts }, opts());
    expect(sel.facts.map((f) => f.id)).toEqual([id(0x1000 + 27), id(0x1000 + 28), id(0x1000 + 29)]);
    expect(sel.omittedFacts).toBe(27);
  });

  it("always keeps every active fact linked to the focus experience, and never an inactive one", () => {
    const focusExp = experience(1, "Focus", "entfocus");
    const linked = fact(0, { experience_id: focusExp.id });
    const inactive = fact(29, { active: false });
    const all = [linked, inactive, ...facts.slice(1, 29)];
    const sel = selectMemory({ experiences: [focusExp], facts: all }, opts({ focusExperienceId: focusExp.id }));
    expect(sel.facts.map((f) => f.id)).toContain(linked.id);
    expect(sel.facts.map((f) => f.id)).not.toContain(inactive.id);
  });

  it("puts the focus experience first, then the others by similarity", () => {
    const a = experience(1, "A", "ea");
    const b = experience(2, "B", "eb");
    const c = experience(3, "C", "ec");
    const sel = selectMemory(
      { experiences: [a, b, c], facts: [] },
      opts({ focusExperienceId: c.id, experienceVectors: new Map([[a.id, [0, 1]], [b.id, [1, 0]]]) }),
    );
    expect(sel.experiences.map((e) => e.id)).toEqual([c.id, b.id, a.id]);
  });

  it("without a query vector, ranks facts by recency (newest first)", () => {
    const sel = selectMemory({ experiences: [], facts }, opts({ queryVector: null }));
    expect(sel.facts.map((f) => f.id)).toEqual([id(0x1000 + 27), id(0x1000 + 28), id(0x1000 + 29)]);
  });

  it("ranks a fact with no vector below every fact that has one", () => {
    const bare = fact(40);
    const sel = selectMemory({ experiences: [], facts: [...facts, bare] }, opts({ topK: 1 }));
    expect(sel.facts.map((f) => f.id)).toEqual([id(0x1000 + 29)]);
  });
});

describe("buildTutorContext retrieval", () => {
  const facts = Array.from({ length: 30 }, (_, n) => fact(n));
  const factVectors = new Map(facts.map((f, n) => [f.id, [n, 1]]));
  const focusExp = experience(1, "Robotics lead", "entrobo1");
  const otherExp = experience(2, "Help desk", "entcampu");
  const focusFact = fact(0, { experience_id: focusExp.id });
  const all = [focusFact, ...facts.slice(1)];
  const retrieval = (over: Partial<RetrievalOptions> = {}): RetrievalOptions => ({
    budgetTokens: 100,
    topK: 3,
    queryVector: [1, 0],
    factVectors,
    experienceVectors: new Map(),
    focusExperienceId: focusExp.id,
    ...over,
  });

  it("is identical to the unretrieved context when the memory is within the budget", () => {
    const input = base({ experiences: [focusExp, otherExp], facts: all });
    const plain = buildTutorContext(input);
    const within = buildTutorContext({ ...input, retrieval: retrieval({ budgetTokens: fullMemoryTokens(input) + 1 }) });
    expect(within).toEqual(plain);
  });

  it("over the budget: the focus, the top facts and the focus's own facts, and a note on what was left out", () => {
    const input = base({ experiences: [otherExp, focusExp], facts: all });
    const ctx = buildTutorContext({ ...input, retrieval: retrieval() });
    expect(ctx.system).toContain(`fact ${id(0x1000 + 29)}`);
    expect(ctx.system).toContain(`fact ${id(0x1000 + 27)}`);
    expect(ctx.system).toContain(`fact ${focusFact.id}`);
    expect(ctx.system).not.toContain(`fact ${id(0x1000 + 10)}`);
    expect(ctx.system).toContain("Older facts not shown: 26.");
    // The focus experience is listed before the other one.
    expect(ctx.system.indexOf(focusExp.id)).toBeLessThan(ctx.system.indexOf(otherExp.id));
  });

  it("still fences the memory as data", () => {
    const ctx = buildTutorContext({ ...base({ experiences: [focusExp], facts: all }), retrieval: retrieval() });
    expect(ctx.system).toContain(`<memory_data nonce="${NONCE}">`);
    expect(ctx.system).toContain(`</memory_data nonce="${NONCE}">`);
  });

  it("the profile and goals stay in full when retrieval applies", () => {
    const ctx = buildTutorContext({ ...base({ experiences: [focusExp], facts: all }), retrieval: retrieval() });
    expect(ctx.system).toContain(`Target goals: ${FIXTURE_PROFILE.goals.join("; ")}`);
    expect(ctx.system).toContain(`Topics not to bring up: ${FIXTURE_PROFILE.avoid.join("; ")}`);
  });
});

describe("buildTutorContext pending link", () => {
  const f = fact(0, { experience_id: null });
  const candidates = [{ experience_id: id(5), title: "Robotics lead" }];

  it("tells the model the open question, with the fact and candidate ids, as fenced data", () => {
    const ctx = buildTutorContext(base({ facts: [f], pendingLink: { fact: f, candidates } }));
    expect(ctx.prompt).toContain("Open question from your last message");
    expect(ctx.prompt).toContain(`fact ${f.id}`);
    expect(ctx.prompt).toContain(`experience ${id(5)}: Robotics lead`);
    expect(ctx.prompt).toContain(`<link_data nonce="${NONCE}">`);
    // It comes before the student's new message.
    expect(ctx.prompt.indexOf("Open question")).toBeLessThan(ctx.prompt.indexOf("The student's new message"));
  });

  it("is absent when there is no open question", () => {
    const ctx = buildTutorContext(base({ facts: [f] }));
    expect(ctx.prompt).not.toContain("Open question");
  });
});
