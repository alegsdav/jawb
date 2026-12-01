import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { simulateReadableStream } from "ai";
import { MockEmbeddingModelV4, MockLanguageModelV4 } from "ai/test";
import type { TutorActionResult } from "@/lib/tutor/actions";
import { TUTOR_CONFIG_DEFAULTS } from "@/lib/tutor/config";
import { FIXTURE_MASTER, FIXTURE_PROFILE } from "@/lib/tutor/fixtures";
import { saveTutorFact } from "@/lib/tutor/memory";
import { runTutorTurn, type TurnOptions, type TutorDeps } from "@/lib/tutor/runtime";
import type { TutorMessage } from "@/lib/tutor/types";
import { fakeMemoryStore, newUuid, seedExperience } from "./tutor-memory-fake";

// The save path with fakes: the model is AI SDK's mock, the embedder a mock returning 768-dim vectors, and the store
// is the in-memory memory fake (through the real saveTutorFact). Vectors are [x, y, 0, ...], so the cosine with the
// fact vector [1, 0] is x / sqrt(x^2 + y^2): [24, 7] -> 0.96 (link), [4, 3] -> 0.8 (ask), [7, 24] -> 0.28 (none).

const USER = "student";
const vec = (x: number, y: number) => [x, y, ...new Array(766).fill(0)];
const FACT_VEC = vec(1, 0);

const usage = {
  inputTokens: { total: 20, noCache: 20, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};
const stream = (chunks: unknown[]) => ({ stream: simulateReadableStream({ chunks: chunks as never[] }) });
const textStream = (text: string) =>
  stream([
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish", finishReason: { unified: "stop", raw: undefined }, logprobs: undefined, usage },
  ]);
const callStream = (toolName: string, input: unknown, toolCallId = "call-1") =>
  stream([
    { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) },
    { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, logprobs: undefined, usage },
  ]);
const modelFor = (...steps: unknown[]) => new MockLanguageModelV4({ doStream: steps as never });

/** The embedder: `pick` gives the vector for each text. Every call is recorded. */
const embedderFor = (pick: (text: string) => number[]) => {
  const doEmbed = vi.fn(async ({ values }: { values: string[] }) => ({ embeddings: values.map(pick), warnings: [] }));
  return { doEmbed, model: new MockEmbeddingModelV4({ doEmbed } as never) as never };
};

type Seed = { title: string; org?: string | null; entry_id?: string | null; vec?: number[] };

function harness(seed: Seed[] = []) {
  const mem = fakeMemoryStore();
  const ids: string[] = [];
  for (const e of seed) {
    const row = seedExperience(mem.state, USER, { title: e.title, org: e.org ?? "Lumen", kind: "work", entry_id: e.entry_id ?? null });
    ids.push(row.id);
    if (e.vec) mem.state.experienceEmbeddings.set(row.id, e.vec);
  }
  const messages: TutorMessage[] = [];
  const linkCalls: Array<{ fact: string; experience: string; entry: string | null }> = [];
  const saveVectorCalls: string[] = [];
  const deps = {
    loadContext: async () => ({
      profile: { ...FIXTURE_PROFILE, settings: {}, onboarded_at: "2026-11-01T00:00:00.000Z" },
      daySummary: "",
      todayUserTurns: 1,
      experiences: await mem.store.listExperiences(USER),
      facts: await mem.store.listFacts(USER),
      master: FIXTURE_MASTER,
      history: messages.slice(),
    }),
    saveMessage: async (m: { role: "user" | "assistant"; content: string; actions: TutorMessage["actions"] }) => {
      const row: TutorMessage = { id: newUuid(), created_at: new Date().toISOString(), ...m };
      messages.push(row);
      mem.state.messages.push({ id: row.id, user_id: USER });
      return row;
    },
    findOpener: async () => null,
    saveFact: (f: Parameters<typeof saveTutorFact>[2], embed?: Parameters<typeof saveTutorFact>[3]) =>
      saveTutorFact(mem.store, USER, f, embed),
    updateFact: async () => {
      throw new Error("not used here");
    },
    linkFact: async (fact_id: string, experience_id: string, entry_id: string | null) => {
      linkCalls.push({ fact: fact_id, experience: experience_id, entry: entry_id });
      await mem.store.updateFact(USER, fact_id, { experience_id, entry_id });
      return (await mem.store.getFact(USER, fact_id))!;
    },
    loadVectors: async () => ({ facts: new Map(mem.state.embeddings), experiences: new Map(mem.state.experienceEmbeddings) }),
    saveExperienceVector: async (experience_id: string, vector: number[]) => {
      saveVectorCalls.push(experience_id);
      await mem.store.setExperienceEmbedding(USER, experience_id, vector);
    },
    withBudget: async (_action: string, fn: (m: { add: () => void }) => Promise<unknown>) => fn({ add: () => {} }),
  };
  return { deps: deps as unknown as TutorDeps, mem, messages, linkCalls, saveVectorCalls, ids };
}

async function readFrames(res: Response): Promise<Array<{ type: string; data?: unknown }>> {
  return (await res.text())
    .split("\n\n")
    .map((frame) => frame.replace(/^data: /, "").trim())
    .filter((frame) => frame.startsWith("{"))
    .map((frame) => JSON.parse(frame) as { type: string; data?: unknown });
}

async function runTurn(
  h: ReturnType<typeof harness>,
  text: string,
  model: MockLanguageModelV4,
  extra: Partial<TurnOptions> = {},
): Promise<TutorActionResult[]> {
  const tasks: Array<() => Promise<void>> = [];
  const res = await runTutorTurn(h.deps, { text }, model as never, { schedule: (t) => tasks.push(t), ...extra });
  return (await readFrames(res)).filter((f) => f.type === "data-action").map((f) => f.data as TutorActionResult);
}

const SAVE_TEXT = "I mentored 3 interns this summer";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("save_fact auto-link", () => {
  it("links a fact silently when an experience is a high match, and the card shows the link", async () => {
    const h = harness([{ title: "Software Engineering Intern", entry_id: "entlumen", vec: vec(24, 7) }]);
    const exp = h.mem.state.experiences[0];
    const { model: embedder } = embedderFor(() => FACT_VEC);
    const actions = await runTurn(h, SAVE_TEXT, modelFor(callStream("save_fact", { text: SAVE_TEXT }), textStream("Remembered.")), {
      embedder,
    });

    expect(h.linkCalls).toEqual([{ fact: expect.any(String), experience: exp.id, entry: "entlumen" }]);
    expect(actions.map((a) => a.action.type)).toEqual(["save_fact"]);
    expect(actions[0].applied?.fact?.experience_id).toBe(exp.id);
  });

  it("asks which experience a medium match belongs to, with the candidates as chips, and links nothing", async () => {
    const h = harness([{ title: "Campus IT Help Desk", entry_id: null, vec: vec(4, 3) }]);
    const { model: embedder } = embedderFor(() => FACT_VEC);
    const actions = await runTurn(h, SAVE_TEXT, modelFor(callStream("save_fact", { text: SAVE_TEXT })), { embedder });

    expect(h.linkCalls).toEqual([]);
    expect(actions.map((a) => a.action.type)).toEqual(["save_fact", "ask_question"]);
    expect(actions[0].applied?.fact?.experience_id).toBeNull();
    expect(actions[1].action).toEqual({
      type: "ask_question",
      question: "Is this from your Campus IT Help Desk?",
      chips: ["Campus IT Help Desk", "Something else"],
    });
    expect(actions[1].applied?.link_candidates).toEqual([{ experience_id: h.mem.state.experiences[0].id, title: "Campus IT Help Desk" }]);
    // The ask is stored with the reply, so the next turn can see it.
    expect(h.messages.at(-1)?.actions.map((a) => (a as { action: { type: string } }).action.type)).toEqual(["save_fact", "ask_question"]);
  });

  it("leaves the fact unlinked when nothing reaches the medium threshold", async () => {
    const h = harness([{ title: "Volunteer tutor", entry_id: null, vec: vec(7, 24) }]);
    const { model: embedder } = embedderFor(() => FACT_VEC);
    const actions = await runTurn(h, SAVE_TEXT, modelFor(callStream("save_fact", { text: SAVE_TEXT }), textStream("Remembered.")), {
      embedder,
    });
    expect(h.linkCalls).toEqual([]);
    expect(actions.map((a) => a.action.type)).toEqual(["save_fact"]);
    expect(actions[0].applied?.fact?.experience_id).toBeNull();
  });

  it("the next turn carries the open question, so the student's chip answer can be linked", async () => {
    const h = harness([{ title: "Campus IT Help Desk", entry_id: null, vec: vec(4, 3) }]);
    const { model: embedder } = embedderFor(() => FACT_VEC);
    const first = await runTurn(h, SAVE_TEXT, modelFor(callStream("save_fact", { text: SAVE_TEXT })), { embedder });
    const factId = first[0].applied!.fact!.id;
    const experienceId = h.mem.state.experiences[0].id;

    const second = modelFor(textStream("Linked it."));
    await runTurn(h, "Campus IT Help Desk", second as MockLanguageModelV4, { embedder });
    const sent = JSON.stringify((second.doStreamCalls[0] as unknown as { prompt: unknown }).prompt);
    expect(sent).toContain("Open question from your last message");
    expect(sent).toContain(factId);
    expect(sent).toContain(`experience ${experienceId}: Campus IT Help Desk`);
  });

  it("an embedding failure saves the fact and carries on: no link, no question", async () => {
    const h = harness([{ title: "Software Engineering Intern", entry_id: "entlumen", vec: vec(24, 7) }]);
    const embedder = new MockEmbeddingModelV4({
      doEmbed: async () => {
        throw new Error("provider down");
      },
    } as never);
    const actions = await runTurn(h, SAVE_TEXT, modelFor(callStream("save_fact", { text: SAVE_TEXT }), textStream("Saved.")), {
      embedder: embedder as never,
    });

    expect(h.mem.state.facts.map((f) => f.text)).toEqual([SAVE_TEXT]);
    expect(h.linkCalls).toEqual([]);
    expect(actions.map((a) => a.action.type)).toEqual(["save_fact"]);
    expect(h.messages.at(-1)?.role).toBe("assistant");
  });

  it("embeds the experiences that have no vector first (at most 10), then links on the result", async () => {
    const h = harness([
      { title: "Software Engineering Intern", entry_id: "entlumen" },
      { title: "Volunteer tutor", entry_id: null },
    ]);
    const { doEmbed, model: embedder } = embedderFor((t) =>
      t.startsWith("Software") ? vec(24, 7) : t.startsWith("Volunteer") ? vec(0, 1) : FACT_VEC,
    );
    const actions = await runTurn(h, SAVE_TEXT, modelFor(callStream("save_fact", { text: SAVE_TEXT }), textStream("Remembered.")), {
      embedder,
    });

    expect(h.saveVectorCalls.sort()).toEqual([...h.ids].sort());
    expect(h.linkCalls).toEqual([{ fact: expect.any(String), experience: h.ids[0], entry: "entlumen" }]);
    expect(actions[0].applied?.fact?.experience_id).toBe(h.ids[0]);
    // Two experience embeddings and the fact's own, and nothing else.
    expect(doEmbed).toHaveBeenCalledTimes(3);
  });

  it("an experience that fails to embed is skipped: the fact is still judged on the others", async () => {
    const h = harness([
      { title: "Software Engineering Intern", entry_id: "entlumen" },
      { title: "Volunteer tutor", entry_id: null, vec: vec(4, 3) },
    ]);
    const { model: embedder } = embedderFor((t) => {
      if (t.startsWith("Software")) throw new Error("no");
      return FACT_VEC;
    });
    const actions = await runTurn(h, SAVE_TEXT, modelFor(callStream("save_fact", { text: SAVE_TEXT })), { embedder });
    // The Software experience cannot be embedded, so the ensure pass skips it. The fact is still judged against the
    // volunteer experience, whose stored vector gives 0.8: a medium match, so the tutor asks.
    expect(h.saveVectorCalls).toEqual([]);
    expect(actions.map((a) => a.action.type)).toEqual(["save_fact", "ask_question"]);
  });
});

describe("link_fact sets the experience's entry too", () => {
  it("writes entry_id from the experience, as well as experience_id", async () => {
    const h = harness([{ title: "Software Engineering Intern", entry_id: "entlumen", vec: vec(24, 7) }]);
    const fact = await h.mem.store.insertFact(USER, {
      text: "Built a dashboard", source: "tutor", active: true, experience_id: null, entry_id: null, message_id: null,
    });
    const exp = h.mem.state.experiences[0];
    const actions = await runTurn(h, "It belongs to the internship", modelFor(callStream("link_fact", { fact_id: fact.id, experience_id: exp.id }), textStream("Linked.")));
    expect(h.linkCalls).toEqual([{ fact: fact.id, experience: exp.id, entry: "entlumen" }]);
    expect(actions[0].applied?.fact?.experience_id).toBe(exp.id);
  });
});

describe("retrieval embeds the message only when the memory is over budget", () => {
  it("within the default budget: no message embedding", async () => {
    const h = harness([{ title: "Software Engineering Intern", entry_id: "entlumen", vec: vec(24, 7) }]);
    const { doEmbed, model: embedder } = embedderFor(() => FACT_VEC);
    await runTurn(h, "hi there", modelFor(textStream("Hi.")), { embedder });
    expect(doEmbed).not.toHaveBeenCalled();
  });

  it("over the budget: the message is embedded once and the prompt carries the fenced memory", async () => {
    const h = harness([{ title: "Software Engineering Intern", entry_id: "entlumen", vec: vec(24, 7) }]);
    const { doEmbed, model: embedder } = embedderFor(() => FACT_VEC);
    const model = modelFor(textStream("Hi."));
    await runTurn(h, "hi there", model, { embedder, config: { ...TUTOR_CONFIG_DEFAULTS, retrievalTokenBudget: 10 } });
    expect(doEmbed).toHaveBeenCalledTimes(1);
    expect(doEmbed.mock.calls[0][0].values).toEqual(["hi there"]);
    const system = JSON.stringify((model.doStreamCalls[0] as unknown as { prompt: unknown }).prompt);
    expect(system).toContain("memory_data");
  });

  it("over the budget with no embedding available: the turn still runs", async () => {
    const h = harness([{ title: "Software Engineering Intern", entry_id: "entlumen", vec: vec(24, 7) }]);
    const embedder = new MockEmbeddingModelV4({
      doEmbed: async () => {
        throw new Error("provider down");
      },
    } as never);
    const res = await runTurn(h, "hi there", modelFor(textStream("Hi.")), {
      embedder: embedder as never,
      config: { ...TUTOR_CONFIG_DEFAULTS, retrievalTokenBudget: 10 },
    });
    expect(res).toEqual([]);
    expect(h.messages.at(-1)?.content).toBe("Hi.");
  });
});
