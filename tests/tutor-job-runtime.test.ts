import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { masterIdsOf } from "@/lib/tutor/masterIds";
import { FIXTURE_MASTER, FIXTURE_PROFILE } from "@/lib/tutor/fixtures";
import { runTutorTurn, type JobTutorData, type TutorContextData, type TutorDeps } from "@/lib/tutor/runtime";
import { CHIP_INTENTS, JOB_RULES } from "@/lib/tutor/prompt";
import { NOT_ASKED_REASON } from "@/lib/tutor/guard";
import { toolNamesFor, JOB_ONLY_ACTIONS, type TutorActionResult } from "@/lib/tutor/actions";
import type { PostingBreakdown } from "@/lib/posting/breakdown";
import type { MatchMap } from "@/lib/posting/match";
import type { TutorMessage, TutorProfile } from "@/lib/tutor/types";

const uid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SAVED_BULLET = uid(0x970);
const JOB_ID = "6f1c2a4e-9b3d-4e8a-8c1f-2d5e7a9b0c11";
const BULLET_ID = [...masterIdsOf(FIXTURE_MASTER).masterBulletIds][0];

const breakdown: PostingBreakdown = {
  version: 1,
  overview: "Data analyst intern.",
  requirements: [
    { id: "r1", kind: "qualification", text: "SQL for reporting", weight: "must", order: 0, repeated: false },
    { id: "r2", kind: "responsibility", text: "Dashboards for managers", weight: "nice", order: 1, repeated: false },
  ],
  screening_terms: ["SQL"],
  source_hash: "hash",
  created_at: "2026-12-01T10:00:00.000Z",
};

const match: MatchMap = {
  version: 1,
  requirements: [
    { requirement_id: "r1", status: "not_shown", evidence: [], on_page: false, reason: "No SQL on the copy." },
    { requirement_id: "r2", status: "partial", evidence: [], on_page: false, reason: "Dashboards only in passing." },
  ],
  bullets: [{ bullet_id: BULLET_ID, fit: "red", requirement_ids: [], reason: "Backs nothing in this posting." }],
  inputs_hash: "inputs",
  created_at: "2026-12-01T10:00:00.000Z",
};

const JOB: JobTutorData = {
  id: JOB_ID,
  title: "Data Analyst Intern",
  company: "Lumen",
  breakdown,
  match,
  savedBullets: [{ id: SAVED_BULLET, text: "Saved bullet" }],
  research: null,
  name: null,
  location: "",
  status: "to_apply",
  deadline: null,
};

function jobStore(job: JobTutorData | null = JOB) {
  const messages: TutorMessage[] = [];
  const skills: string[] = [];
  let n = 0;
  const profile = { ...FIXTURE_PROFILE, onboarded_at: "2026-11-01T09:00:00.000Z", settings: {} } as TutorProfile;
  const context = (): TutorContextData => ({
    profile,
    daySummary: "",
    todayUserTurns: 1,
    experiences: [],
    facts: [],
    master: FIXTURE_MASTER,
    history: messages.slice(),
    ...(job ? { job } : {}),
  });
  const meter = { add: vi.fn(), usage: {} as never };
  const deps = {
    loadContext: vi.fn(async () => context()),
    saveMessage: vi.fn(async (m: { role: "user" | "assistant"; content: string; actions: TutorMessage["actions"] }) => {
      const row: TutorMessage = { id: uid(0x800 + ++n), created_at: new Date(Date.UTC(2026, 11, 1, 9, n)).toISOString(), ...m };
      messages.push(row);
      return row;
    }),
    findOpener: vi.fn(async () => null),
    hasAnyMessage: vi.fn(async () => false),
    setDaySummary: vi.fn(async () => {}),
    setSettings: vi.fn(async () => {}),
    addSkill: vi.fn(async (name: string) => {
      const key = name.trim().toLowerCase();
      if (skills.some((s) => s.trim().toLowerCase() === key)) return { added: false, full: false };
      if (skills.length >= 50) return { added: false, full: true };
      skills.push(name);
      return { added: true, full: false };
    }),
    withBudget: vi.fn(async <T,>(_action: string, fn: (m: typeof meter) => Promise<T>): Promise<T> => fn(meter)),
  };
  return { deps: deps as unknown as TutorDeps, raw: deps, messages, skills };
}

const usage = {
  inputTokens: { total: 20, noCache: 20, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

const textStream = (text: string) => ({
  stream: simulateReadableStream({
    chunks: [
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: text },
      { type: "text-end", id: "t1" },
      { type: "finish", finishReason: { unified: "stop", raw: undefined }, logprobs: undefined, usage },
    ] as never[],
  }),
});

const callStream = (toolName: string, input: unknown, toolCallId = "call-1") => ({
  stream: simulateReadableStream({
    chunks: [
      { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) },
      { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, logprobs: undefined, usage },
    ] as never[],
  }),
});

const callsStream = (calls: Array<[string, unknown]>) => ({
  stream: simulateReadableStream({
    chunks: [
      ...calls.map(([toolName, input], i) => ({ type: "tool-call", toolCallId: `call-${i}`, toolName, input: JSON.stringify(input) })),
      { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, logprobs: undefined, usage },
    ] as never[],
  }),
});

const modelFor = (...steps: ReturnType<typeof textStream>[]) => new MockLanguageModelV4({ doStream: steps as never });

async function readActions(res: Response): Promise<TutorActionResult[]> {
  const body = await res.text();
  return body
    .split("\n\n")
    .map((frame) => frame.replace(/^data: /, "").trim())
    .filter((frame) => frame.startsWith("{"))
    .map((frame) => JSON.parse(frame) as { type: string; data?: unknown })
    .filter((part) => part.type === "data-action")
    .map((part) => part.data as TutorActionResult);
}

async function turn(store: ReturnType<typeof jobStore>, text: string, model: MockLanguageModelV4, opts: { onRejected?: () => void } = {}) {
  const res = await runTutorTurn(store.deps, { text }, model as never, { schedule: () => {}, onRejected: opts.onRejected });
  return readActions(res);
}

const offeredNames = (model: MockLanguageModelV4): string[] =>
  ((model.doStreamCalls[0] as unknown as { tools?: { name: string }[] }).tools ?? []).map((t) => t.name);

const systemText = (model: MockLanguageModelV4): string => {
  const prompt = (model.doStreamCalls[0] as unknown as { prompt: Array<{ role: string; content: unknown }> }).prompt;
  return prompt
    .filter((m) => m.role === "system")
    .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
    .join("\n");
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("runTutorTurn in job scope", () => {
  it("offers the job-only tools in job scope, and only the master tools in master scope", async () => {
    const jobModel = modelFor(textStream("Hi."));
    await turn(jobStore(), "Help me", jobModel);
    const jobNames = offeredNames(jobModel);
    for (const name of JOB_ONLY_ACTIONS) expect(jobNames).toContain(name);
    expect(jobNames).toEqual(toolNamesFor({ kind: "job", job_id: JOB_ID }));

    const masterModel = modelFor(textStream("Hi."));
    await turn(jobStore(null), "Help me", masterModel);
    const masterNames = offeredNames(masterModel);
    for (const name of JOB_ONLY_ACTIONS) expect(masterNames).not.toContain(name);
    expect(masterNames).toEqual(toolNamesFor({ kind: "master" }));
    expect(masterNames).toContain("propose_edit");
  });

  it("puts the posting breakdown and JOB_RULES in the system prompt", async () => {
    const model = modelFor(textStream("Hi."));
    await turn(jobStore(), "Help me", model);
    const system = systemText(model);
    expect(system).toContain(JOB_RULES);
    expect(system).toMatch(/<posting_breakdown nonce="[^"]+">\nJOB: Data Analyst Intern at Lumen\nOverview: [^\n]+\nScreening terms on the copy: [^\n]+\nScreening terms missing from the copy: [^\n]+\nr1 \[must\] qualification: SQL for reporting/);
    expect(system).toMatch(/<match_map nonce="[^"]+">\nr1 not_shown/);
  });

  it("a swap_bullet on the job copy that cites a known requirement reaches the client", async () => {
    const model = modelFor(
      callStream("swap_bullet", {
        bullet_id: BULLET_ID,
        text: "Built SQL reports for weekly manager reviews",
        saved_bullet_id: SAVED_BULLET,
        fact_ids: [],
        why: "Shows SQL reporting for r1.",
        requirement_ids: ["r1"],
      }),
      textStream("Swapped it in."),
    );
    const actions = await turn(jobStore(), "Swap the weak bullet", model);
    expect(actions).toHaveLength(1);
    expect(actions[0].action).toMatchObject({ type: "swap_bullet", bullet_id: BULLET_ID, requirement_ids: ["r1"] });    expect(actions[0].applied).toMatchObject({ auto: true });
    expect(actions[0].applied?.note).toMatch(/^Swapped a bullet/);
  });

  it("a swap_bullet that cites an unknown requirement id is rejected and never reaches the client", async () => {
    const onRejected = vi.fn();
    const model = modelFor(
      callStream("swap_bullet", {
        bullet_id: BULLET_ID,
        text: "Built SQL reports",
        saved_bullet_id: SAVED_BULLET,
        fact_ids: [],
        why: "Shows SQL.",
        requirement_ids: ["r99"],
      }),
      textStream("Okay."),
    );
    const actions = await turn(jobStore(), "Swap it", model, { onRejected });
    expect(actions).toEqual([]);
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ reason: "a requirement id is not in this posting" }));
  });

  it("a job without a breakdown has no requirement ids to cite", async () => {
    const onRejected = vi.fn();
    const model = modelFor(
      callStream("swap_bullet", {
        bullet_id: BULLET_ID,
        text: "Built SQL reports",
        saved_bullet_id: SAVED_BULLET,
        fact_ids: [],
        why: "Shows SQL.",
        requirement_ids: ["r1"],
      }),
      textStream("Okay."),
    );
    const actions = await turn(jobStore({ ...JOB, breakdown: null, match: null }), "Swap it", model, { onRejected });
    expect(actions).toEqual([]);
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ reason: "a requirement id is not in this posting" }));
  });
  it("takes a saved bullet's text from the library, not the model", async () => {
    const model = modelFor(
      callStream("swap_bullet", { bullet_id: BULLET_ID, text: "Invented text", saved_bullet_id: SAVED_BULLET, fact_ids: [], why: "Fits r1." }),
      textStream("Swapped it in."),
    );
    const actions = await turn(jobStore(), "Swap the weak bullet", model);
    expect(actions[0].action).toMatchObject({ type: "swap_bullet", text: "Saved bullet" });
  });

  it("refuses a job edit the student didn't ask for", async () => {
    const onRejected = vi.fn();
    const model = modelFor(callStream("cut", { targets: [{ bullet_id: BULLET_ID }], why: "One page." }), textStream("Okay."));
    const actions = await turn(jobStore(), "What do you think of this posting?", model, { onRejected });
    expect(actions).toEqual([]);
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ reason: NOT_ASKED_REASON }));
  });

  it("refuses a job edit on a bullet a cut removed earlier in the turn", async () => {
    const onRejected = vi.fn();
    const model = modelFor(
      callStream("cut", { targets: [{ bullet_id: BULLET_ID }], why: "One page." }, "call-1"),
      callStream("swap_bullet", { bullet_id: BULLET_ID, text: "x", saved_bullet_id: SAVED_BULLET, fact_ids: [], why: "Fits." }, "call-2"),
      textStream("Done."),
    );
    const actions = await turn(jobStore(), "Cut that bullet and swap it", model, { onRejected });
    expect(actions.map((a) => a.action.type)).toEqual(["cut"]);
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ reason: `${BULLET_ID} was removed earlier in this turn` }));
  });

  it("applies every skill the student names in one message, past the three-edit cap", async () => {
    const onRejected = vi.fn();
    const model = modelFor(
      callsStream([
        ["add_skill", { text: "Linux", fact_ids: [] }],
        ["add_skill", { text: "Git", fact_ids: [] }],
        ["add_skill", { text: "Docker", fact_ids: [] }],
        ["add_skill", { text: "Pandas", fact_ids: [] }],
      ]),
      textStream("Added."),
    );
    const actions = await turn(jobStore(), "add Linux, Git, Docker and Pandas to my skills", model, { onRejected });
    expect(actions.map((a) => a.action.type)).toEqual(["add_skill", "add_skill", "add_skill", "add_skill"]);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it("saves a skill sent with the keyword chip's prefix as the bare name", async () => {
    const model = modelFor(callsStream([["add_skill", { text: "Missing from your resume:Linux", fact_ids: [] }]]), textStream("Added."));
    const actions = await turn(jobStore(), "add Missing from your resume:Linux to skills", model);
    expect(actions.map((a) => a.action.type === "add_skill" && a.action.text)).toEqual(["Linux"]);
  });

  it("adds keywords pasted in one message when the next one says to add them", async () => {
    const store = jobStore();
    await turn(store, "Missing from your resume:Linux\nMissing from your resume:Docker", modelFor(textStream("Want these added?")));
    const onRejected = vi.fn();
    const model = modelFor(
      callsStream([
        ["add_skill", { text: "Linux", fact_ids: [] }],
        ["add_skill", { text: "Docker", fact_ids: [] }],
      ]),
      textStream("Added."),
    );
    const actions = await turn(store, "add them to my skills", model, { onRejected });
    expect(actions.map((a) => a.action.type === "add_skill" && a.action.text)).toEqual(["Linux", "Docker"]);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it("adds no skill in a turn where the student only asks a question", async () => {
    const onRejected = vi.fn();
    const model = modelFor(callsStream([["add_skill", { text: "Docker", fact_ids: [] }]]), textStream("Maybe."));
    const actions = await turn(jobStore(), "I've never used Docker, should I learn it?", model, { onRejected });
    expect(actions).toEqual([]);
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it("does not offer requirement_ids to the master tutor", async () => {
    const model = modelFor(textStream("Hi."));
    await turn(jobStore(null), "Hi", model);
    const tools = (model.doStreamCalls[0] as unknown as { tools?: { name: string; inputSchema: { properties?: Record<string, unknown> } }[] }).tools ?? [];
    const proposeEdit = tools.find((t) => t.name === "propose_edit");
    expect(proposeEdit?.inputSchema.properties).toBeDefined();
    expect(proposeEdit?.inputSchema.properties).not.toHaveProperty("requirement_ids");
  });
});

describe("job chips in master scope", () => {
  it("ignores a job chip on the master tutor: its intent never reaches the model", async () => {
    const model = modelFor(textStream("Hi."));
    const res = await runTutorTurn(jobStore(null).deps, { text: "Fix the red ones", chip: "fix_red" }, model as never, { schedule: () => {} });
    await res.text();
    const sent = JSON.stringify(model.doStreamCalls[0]);
    expect(sent).not.toContain(CHIP_INTENTS.fix_red);
    expect(sent).not.toContain("The student tapped a chip");
  });

  it("still sends a job chip's intent in job scope", async () => {
    const model = modelFor(textStream("Hi."));
    const res = await runTutorTurn(jobStore().deps, { text: "Fix the red ones", chip: "fix_red" }, model as never, { schedule: () => {} });
    await res.text();
    expect(JSON.stringify(model.doStreamCalls[0])).toContain(CHIP_INTENTS.fix_red);
  });
});

describe("save_skill (JAWB-109): About Me → Skills from the job tutor", () => {
  it("offers save_skill and writes the student's skill to About Me", async () => {
    const store = jobStore();
    const model = modelFor(callsStream([["save_skill", { text: "Figma" }]]), textStream("Saved."));
    const actions = await turn(store, "I know Figma, save it to my skills", model);
    expect(offeredNames(model)).toContain("save_skill");
    expect(actions.map((a) => a.action.type)).toEqual(["save_skill"]);
    expect(store.raw.addSkill).toHaveBeenCalledWith("Figma");
    expect(store.skills).toEqual(["Figma"]);
  });

  it("refuses a skill the student did not name, and writes nothing", async () => {
    const store = jobStore();
    const onRejected = vi.fn();
    const model = modelFor(callsStream([["save_skill", { text: "Rust" }]]), textStream("Okay."));
    const actions = await turn(store, "I know Figma", model, { onRejected });
    expect(actions).toEqual([]);
    expect(store.skills).toEqual([]);
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ reason: expect.stringMatching(/own message names it/) }));
  });
});
